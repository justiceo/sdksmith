export type TimeUnit = "s" | "ms";

export interface TimeSpec {
  base: "now" | "today";
  /** Milliseconds from the run. */
  offset: number;
  /** The unit of a number since 1970; text when absent. */
  unit?: TimeUnit;
}

/** What a string in a data file is made of. */
export type Part =
  | { kind: "text"; text: string }
  | { kind: "id"; name: string; label: string }
  | { kind: "time"; time: TimeSpec }
  | { kind: "any" };

const second = 1000;
const day = 86_400 * second;
const units: Record<string, number> = { s: second, m: 60 * second, h: 3600 * second, d: day };
const times = "<(any|now|today)(?:([+-]\\d+)([smhd]))?(?: (ms|s))?>";

/**
 * How data files spell values that differ between runs: `orders#1`, `<now+1h>` and `<any>`, alone or inside text. A
 * backslash before the `#` or the `<` makes it plain text.
 */
export class Notation {
  private readonly pattern: RegExp;

  /** `names` are the tables that IDs may be named after. */
  constructor(names: Iterable<string>) {
    const tables = [...new Set(names)]
      .sort((left, right) => right.length - left.length)
      .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const id = `(?<![\\w.])((?:${tables.join("|") || "(?!)"})(?:\\.[\\w-]+)?)(\\\\*)#(\\d+)(?!\\w)`;
    this.pattern = new RegExp(`${id}|(\\\\*)${times}`, "g");
  }

  parse(text: string): Part[] {
    const parts: Part[] = [];
    let plain = "";
    let end = 0;
    const flush = (): void => {
      if (plain) {
        parts.push({ kind: "text", text: plain });
        plain = "";
      }
    };
    for (const match of text.matchAll(this.pattern)) {
      const [whole, name, idSlashes, number, slashes, base, amount, unit, format] = match;
      plain += text.slice(end, match.index);
      end = match.index + whole.length;
      if (idSlashes || slashes) {
        plain += name === undefined ? whole.slice(1) : `${name}${idSlashes!.slice(1)}#${number}`;
        continue;
      }
      flush();
      if (name !== undefined) {
        parts.push({ kind: "id", name, label: `${name}#${number}` });
      } else if (base === "any") {
        parts.push({ kind: "any" });
      } else {
        const offset = amount === undefined ? 0 : Number(amount) * units[unit!]!;
        parts.push({ kind: "time", time: { base: base as TimeSpec["base"], offset, unit: format as TimeUnit } });
      }
    }
    plain += text.slice(end);
    flush();
    return parts;
  }

  /** Spells text that is not to be read as a placeholder. */
  escape(text: string): string {
    return text.replace(this.pattern, (whole, name: string | undefined, slashes: string, number: string) =>
      name === undefined ? `\\${whole}` : `${name}${slashes}\\#${number}`,
    );
  }
}

/** The period in which `<now>` falls. */
export interface TimeSpan {
  start: number;
  end: number;
}

/** Databases round times, and their clocks may be a little off. */
const tolerance = 2 * second;

function isWithin(time: number, offset: number, { start, end }: TimeSpan): boolean {
  return time >= start + offset - tolerance && time <= end + offset + tolerance;
}

// Offsets that code plausibly uses, the roundest first, each up to a limit. Without limits, any date would be some
// number of minutes from now.
const steps: [unit: string, step: number, limit: number][] = [
  ["d", 1, 400],
  ["h", 1, 72],
  ["m", 30, 120],
  ["m", 15, 120],
  ["m", 5, 120],
  ["m", 1, 120],
  ["s", 30, 600],
];

/** Spells a time relative to the run, or returns undefined when it has no plain relation to it. */
export function relativeTime(time: number, span: TimeSpan, unit?: TimeUnit): string | undefined {
  const suffix = unit ? ` ${unit}` : "";
  if (isWithin(time, 0, span)) {
    return `<now${suffix}>`;
  }
  for (const [name, step, limit] of steps) {
    const size = step * units[name]!;
    const count = Math.round((time - (span.start + span.end) / 2) / size);
    if (count !== 0 && Math.abs(count * step) <= limit && isWithin(time, count * size, span)) {
      return `<now${count > 0 ? "+" : "-"}${Math.abs(count * step)}${name}${suffix}>`;
    }
  }
  return undefined;
}

export const isoTime = /\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?: ?(?:Z|[+-]\d\d(?::?\d\d)?)(?![\w:]))?/g;

/** The moments that text may mean: without a zone, it may be UTC or local. */
export function timesOf(text: string): number[] {
  const normal = text
    .replace(" ", "T")
    .replace(" ", "")
    .replace(/([+-]\d\d)$/, (zone, _hours, index: number) => (index > 10 ? `${zone}:00` : zone));
  const candidates = /(?:Z|[+-]\d\d:?\d\d)$/.test(normal.slice(10)) ? [normal] : [`${normal}Z`, normal];
  return candidates.map((candidate) => Date.parse(candidate)).filter((time) => !Number.isNaN(time));
}

/** The unit of a number that may count from 1970, by its size: 2001 to 2286. */
export function epochUnit(value: number): TimeUnit | undefined {
  if (value >= 1e9 && value < 1e10) {
    return "s";
  }
  return value >= 1e12 && value < 1e13 ? "ms" : undefined;
}

function dates(time: number): string[] {
  const local = new Date(time - new Date(time).getTimezoneOffset() * 60 * second);
  return [new Date(time).toISOString().slice(0, 10), local.toISOString().slice(0, 10)];
}

/** Whether a stored value is the time a placeholder stands for. */
export function isTime(value: string, { base, offset, unit }: TimeSpec, span: TimeSpan): boolean {
  if (base === "today") {
    return dates(span.start + offset).includes(value) || dates(span.end + offset).includes(value);
  }
  if (unit) {
    const number = value.trim() === "" ? Number.NaN : Number(value);
    return epochUnit(number) === unit && isWithin(unit === "s" ? number * second : number, offset, span);
  }
  const [match] = value.match(isoTime) ?? [];
  return match === value && timesOf(value).some((time) => isWithin(time, offset, span));
}
