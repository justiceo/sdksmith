// A server that does to its databases what each request says, so that a test decides what "the application" does.
import http from "node:http";

const { env } = process;

async function sql(statements) {
  const url = env.DATABASE_URL;
  if (url.startsWith("file:")) {
    const file = url.slice("file:".length);
    const { Database } = await import("bun:sqlite");
    const database = new Database(file);
    for (const statement of statements) {
      database.run(statement);
    }
    database.close();
  } else if (url.startsWith("postgres")) {
    const { default: pg } = await import("pg");
    const client = new pg.Client(url);
    await client.connect();
    for (const statement of statements) {
      await client.query(statement);
    }
    await client.end();
  } else {
    const mysql = await import("mysql2/promise");
    const connection = await mysql.createConnection(url);
    for (const statement of statements) {
      await connection.query(statement);
    }
    await connection.end();
  }
}

async function redis(commands) {
  const { RedisClient } = await import("bun");
  const client = new RedisClient(env.REDIS_URL);
  for (const [name, ...words] of commands) {
    await client.send(name, words);
  }
  client.close();
}

async function mongodb(inserts) {
  const { MongoClient, BSON } = await import("mongodb");
  const client = await new MongoClient(env.MONGODB_URI).connect();
  for (const { collection, document } of inserts) {
    await client.db().collection(collection).insertOne(BSON.EJSON.deserialize(document));
  }
  await client.close();
}

async function dynamodb(calls) {
  for (const { action, input } of calls) {
    const response = await fetch(env.AWS_ENDPOINT_URL_DYNAMODB, {
      method: "POST",
      headers: {
        "content-type": "application/x-amz-json-1.0",
        "x-amz-target": `DynamoDB_20120810.${action}`,
        authorization: `AWS4-HMAC-SHA256 Credential=${env.AWS_ACCESS_KEY_ID}/20260101/${env.AWS_REGION}/dynamodb/aws4_request, SignedHeaders=host, Signature=0`,
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
  }
}

const handlers = { sql, redis, mongodb, dynamodb };

/** Values an application makes up: `$uuid:a` is the same one throughout a request. */
function resolve(text) {
  const ids = new Map();
  return text
    .replace(/\$uuid:(\w+)/g, (_match, name) => ids.set(name, ids.get(name) ?? crypto.randomUUID()).get(name))
    .replace(/\$iso([+-]\d+)?/g, (_match, offset) => new Date(Date.now() + Number(offset ?? 0) * 1000).toISOString())
    .replace(/\$random/g, () => `$2b$10$${Math.random().toString(36).slice(2)}`);
}

const server = http.createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
  }
  try {
    // Requests that arrive together finish in any order, as they do elsewhere.
    await new Promise((done) => setTimeout(done, Math.random() * 15));
    for (const [name, work] of Object.entries(text ? JSON.parse(resolve(text)) : {})) {
      await handlers[name](work);
    }
  } catch (error) {
    response.statusCode = 500;
    text = String(error);
  }
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ text }));
});
server.listen(Number(env.PORT), "127.0.0.1");
