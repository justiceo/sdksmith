import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { HttpRecordingCassette } from "../recordings/cassette.js";
import { importInterceptors } from "../recordings/interceptors.js";
import type { PreloadMessage, RunnerMessage } from "../recordings/protocol.js";
import { serializeThrottleRules, throttleVariable } from "./throttle.js";
import type { OutboundThrottleRule, RunningServerMode, ServerLog } from "./types.js";

export interface ServerOptions {
  baseUrl: string;
  startCmd: string;
  buildCmd?: string;
  runningServer?: RunningServerMode;
  startupTimeout?: number;
  healthCheckInterval?: number;
  /** Decides what happens to the requests the server makes. */
  cassette?: HttpRecordingCassette;
  outboundThrottle?: OutboundThrottleRule[];
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
  /** Variables for the server and its build. An empty one is removed. */
  env?: Record<string, string>;
}

/** How long the preload's announcement may trail behind the first health check that passes. */
const recordingReadyTimeout = 2000;
const stopTimeout = 5000;
const healthCheckTimeout = 3000;

/** The server under test, when the run starts it. */
export class TestServer {
  private readonly options: ServerOptions;
  private child?: ChildProcess;
  private readonly logs: ServerLog[] = [];
  private isRecording = false;
  private readonly unrecorded = new Set<string>();
  private readonly killOnExit = () => this.kill("SIGKILL");

  constructor(options: ServerOptions) {
    this.options = options;
  }

  async start(): Promise<void> {
    const { baseUrl, buildCmd, runningServer = "reuse", signal } = this.options;
    if (this.isInstrumented) {
      // The preload needs them; missing there, the reason would be lost in the server's output.
      await importInterceptors();
    }
    if ((await this.healthProblem()) === undefined) {
      if (runningServer === "fail") {
        throw new Error(`A server is already running at ${baseUrl}.`);
      }
      if (runningServer === "reuse") {
        if (Object.keys(this.options.env ?? {}).length > 0) {
          throw new Error(
            `A server that already runs at ${baseUrl} does not use this run's storage. Stop it, or set runningServer ` +
              'to "kill".',
          );
        }
        if (this.isInstrumented) {
          throw new Error(
            `Recording and outboundThrottle need a server that sdksmith starts, but one already runs at ${baseUrl}. ` +
              'Stop it, or set runningServer to "kill".',
          );
        }
        this.progress(`Using the server already running at ${baseUrl}`);
        return;
      }
      killListener(this.port);
    }
    if (buildCmd) {
      this.progress(`Building: ${buildCmd}`);
      await runBuild(buildCmd, this.environment, signal);
    }
    this.progress(`Starting: ${this.options.startCmd}`);
    try {
      this.spawnServer();
      await this.untilReady();
      if (this.options.cassette) {
        await this.untilRecording();
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  /** Ends the server and what it started. Does nothing to a server that was already running. */
  async stop(): Promise<void> {
    const { child } = this;
    this.child = undefined;
    process.off("exit", this.killOnExit);
    if (!child) {
      return;
    }
    if (isAlive(child)) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      signalGroup(child, "SIGTERM");
      const isForced = await Promise.race([exited.then(() => false), sleep(stopTimeout, true, { ref: false })]);
      if (isForced) {
        signalGroup(child, "SIGKILL");
        await exited;
      }
    }
    // A wrapper such as `npm run` may exit before the server it started does.
    signalGroup(child, "SIGKILL");
    child.stdout?.destroy();
    child.stderr?.destroy();
  }

  logsFor(requestId: string): ServerLog[] {
    return this.logs.filter(({ message }) => message.includes(requestId));
  }

  /** Requests the server made in a way that recording cannot see into. */
  get unrecordedRequests(): string[] {
    return [...this.unrecorded];
  }

  private get isInstrumented(): boolean {
    return this.options.cassette !== undefined || (this.options.outboundThrottle ?? []).length > 0;
  }

  private get port(): string {
    const { port, protocol } = new URL(this.options.baseUrl);
    return port || (protocol === "https:" ? "443" : "80");
  }

  private get environment(): NodeJS.ProcessEnv {
    const { env = {} } = this.options;
    return Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([name]) => env[name] !== ""));
  }

  private progress(message: string): void {
    this.options.onProgress?.(message);
  }

  private kill(signal: NodeJS.Signals): void {
    if (this.child) {
      signalGroup(this.child, signal);
    }
  }

  private spawnServer(): void {
    const { cassette, outboundThrottle = [], startCmd } = this.options;
    const preloads = [
      ...(cassette ? [preloadUrl("../recordings/preload")] : []),
      ...(outboundThrottle.length > 0 ? [preloadUrl("./throttle-preload")] : []),
    ];
    const [command, ...args] = splitCommand(startCmd);
    const child = spawn(command!, args, {
      // Its own process group: Ctrl-C reaches only the runner, which can then run the teardown cases before stopping it.
      detached: process.platform !== "win32",
      stdio: cassette ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
      env: {
        ...this.environment,
        // biome-ignore lint/style/useNamingConvention: environment variables are upper case
        PORT: this.port,
        ...preloadVariables(preloads),
        ...(outboundThrottle.length > 0 && { [throttleVariable]: serializeThrottleRules(outboundThrottle) }),
      },
    });
    this.child = child;
    process.once("exit", this.killOnExit);
    child.on("error", (error) => this.log("stderr", `${startCmd}: ${error.message}`));
    child.on("message", (message) => this.receive(message as PreloadMessage));
    this.collect(child, "stdout");
    this.collect(child, "stderr");
  }

  private collect(child: ChildProcess, type: ServerLog["type"]): void {
    let partial = "";
    child[type]?.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (partial + chunk).split(/\r?\n/);
      partial = lines.pop() ?? "";
      for (const line of lines) {
        this.log(type, line);
      }
    });
    child[type]?.on("end", () => {
      if (partial) {
        this.log(type, partial);
      }
    });
  }

  private log(type: ServerLog["type"], message: string): void {
    this.logs.push({ timestamp: new Date().toISOString(), type, message });
  }

  private receive(message: PreloadMessage): void {
    const { cassette } = this.options;
    if (!cassette) {
      return;
    }
    switch (message?.type) {
      case "sdksmith:recording:ready":
        this.isRecording = true;
        return;
      case "sdksmith:recording:unsupported":
        if (cassette.covers(message.request)) {
          // Without the query, which may hold secrets.
          this.unrecorded.add(`${message.request.method.toUpperCase()} ${message.request.url.split("?")[0]}`);
        }
        return;
      case "sdksmith:recording:request": {
        const { requestId, request } = message;
        const reply: RunnerMessage = { type: "sdksmith:recording:decision", requestId, ...cassette.decide(request) };
        // The server may have exited in the meantime.
        this.child?.send?.(reply, () => undefined);
        return;
      }
      case "sdksmith:recording:response":
        cassette.record(message.request, message.response);
        return;
      default:
        // Not ours: the server may use the channel itself.
        return;
    }
  }

  /** Why the server is not ready, or undefined when it is. */
  private async healthProblem(): Promise<string | undefined> {
    let response: Response;
    try {
      response = await fetch(this.options.baseUrl, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(healthCheckTimeout),
      });
    } catch (error) {
      const { cause, message } = error as Error & { cause?: { code?: string } };
      return cause?.code ?? message;
    }
    // 501 comes from a server that is up but does not know HEAD.
    return response.status < 500 || response.status === 501 ? undefined : `it answered ${response.status}`;
  }

  private async untilReady(): Promise<void> {
    const { startupTimeout = 30_000, healthCheckInterval = 250, signal } = this.options;
    const startedAt = Date.now();
    let problem: string | undefined;
    while (Date.now() - startedAt < startupTimeout) {
      signal?.throwIfAborted();
      const child = this.child!;
      if (!isAlive(child)) {
        const reason = child.signalCode ? `signal ${child.signalCode}` : `code ${child.exitCode}`;
        throw this.startupError(`The server exited with ${reason} before it was ready.`);
      }
      problem = await this.healthProblem();
      if (problem === undefined) {
        return;
      }
      await sleep(healthCheckInterval, undefined, { signal });
    }
    throw this.startupError(`The server was not ready within ${startupTimeout}ms (${problem}).`);
  }

  // Without its preload the server's calls go out unseen: a recording would be empty, and a replay would reach the
  // real services.
  private async untilRecording(): Promise<void> {
    const deadline = Date.now() + recordingReadyTimeout;
    while (!this.isRecording) {
      if (Date.now() > deadline) {
        throw this.startupError(
          `The server started by "${this.options.startCmd}" did not load the recording preload, so its outbound calls ` +
            'would be neither recorded nor replayed. Start it with Node or Bun directly, such as "node server.js" or ' +
            '"bun run start"; "npm run", process managers and containers hide the server.',
        );
      }
      await sleep(25);
    }
  }

  private startupError(message: string): Error {
    const recent = this.logs.slice(-20).map((entry) => `  ${entry.message}`);
    return new Error(recent.length > 0 ? `${message} Its last output:\n${recent.join("\n")}` : message);
  }
}

function isAlive(child: ChildProcess): boolean {
  return child.pid !== undefined && child.exitCode === null && child.signalCode === null;
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    return;
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The whole group has exited.
  }
}

function killListener(port: string): void {
  const isWindows = process.platform === "win32";
  const { stdout } = isWindows
    ? spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8" })
    : spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  const pids = (stdout ?? "")
    .split("\n")
    .filter((line) => !isWindows || (line.includes(`:${port} `) && line.includes("LISTENING")))
    .map((line) => Number(line.trim().split(/\s+/).at(-1)))
    .filter((pid) => !Number.isNaN(pid) && pid > 0 && pid !== process.pid);
  if (pids.length === 0) {
    throw new Error(`Could not find the process that listens on port ${port}.`);
  }
  for (const pid of new Set(pids)) {
    process.kill(pid, "SIGKILL");
  }
}

async function runBuild(command: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const [file, ...args] = splitCommand(command);
  const child = spawn(file!, args, { stdio: ["ignore", "pipe", "pipe"], env, signal });
  const output: string[] = [];
  child.stdout.setEncoding("utf8").on("data", (text: string) => output.push(text));
  child.stderr.setEncoding("utf8").on("data", (text: string) => output.push(text));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject).on("close", resolve);
  });
  if (code !== 0) {
    throw new Error(`"${command}" exited with code ${code}:\n${output.join("").trim()}`);
  }
}

/** Splits a command at spaces outside quotes. */
function splitCommand(command: string): string[] {
  const words = command.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (!words) {
    throw new Error("The command is empty.");
  }
  return words.map((word) => word.replace(/"([^"]*)"|'([^']*)'/g, "$1$2"));
}

/** Preloads sit beside this module, compiled or not. */
function preloadUrl(name: string): URL {
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  return new URL(`${name}.${extension}`, import.meta.url);
}

/** Node ignores BUN_OPTIONS and Bun ignores NODE_OPTIONS, so a preload goes into both. */
function preloadVariables(preloads: URL[]): Record<string, string> {
  if (preloads.length === 0) {
    return {};
  }
  const append = (current: string | undefined, flags: string[]): string =>
    [current, ...flags].filter(Boolean).join(" ");
  const quote = (text: string): string => (/\s/.test(text) ? `"${text}"` : text);
  return Object.fromEntries([
    [
      "NODE_OPTIONS",
      append(
        process.env.NODE_OPTIONS,
        preloads.map((url) => `--import ${url.href}`),
      ),
    ],
    // One token: with "--preload <path>", `bun run <script>` mistakes the path for its script.
    [
      "BUN_OPTIONS",
      append(
        process.env.BUN_OPTIONS,
        preloads.map((url) => quote(`--preload=${fileURLToPath(url)}`)),
      ),
    ],
  ]);
}
