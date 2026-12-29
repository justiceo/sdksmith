// A server whose behaviour comes from its arguments: "slow" listens late, "broken" answers 500, "crash" never listens.
import http from "node:http";

const mode = process.argv[2];
if (mode === "crash") {
  console.error("fixture crash: missing DATABASE_URL");
  process.exit(1);
}
const server = http.createServer((request, response) => {
  if (mode === "broken") {
    response.statusCode = 500;
  }
  const requestId = request.headers["x-request-id"];
  if (requestId) {
    console.log(`[${requestId}] ${request.method} ${request.url} token=tok-${request.url.slice(1)}`);
  }
  response.end("ok");
});
setTimeout(() => server.listen(Number(process.env.PORT), "127.0.0.1"), mode === "slow" ? 600 : 0);
