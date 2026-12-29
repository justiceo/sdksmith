// biome-ignore-all lint/style/useNamingConvention: DynamoDB and the environment have their own names
import { randomBytes } from "node:crypto";
import { parse } from "yaml";
import { asRecord } from "../../emit.js";
import type { StorageRow } from "../types.js";
import { type Database, exactNumber, type SchemaFile, type Table, temporaryName } from "./database.js";

interface TableDescription {
  KeySchema: { AttributeName: string; KeyType: "HASH" | "RANGE" }[];
  AttributeDefinitions: { AttributeName: string; AttributeType: "S" | "N" | "B" }[];
}

/**
 * DynamoDB Local keeps separate data for each access key, so a new key is a new database. It does not check
 * signatures, which AWS does: this can only ever reach a local one.
 */
export async function openDynamodb(url: string): Promise<Database> {
  const accessKey = `sdksmith${randomBytes(8).toString("hex")}`;
  const region = process.env.AWS_REGION || "us-east-1";
  const call = async (action: string, input: object, key = accessKey): Promise<Record<string, unknown>> => {
    const credential = `${key}/20260101/${region}/dynamodb/aws4_request`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-amz-json-1.0",
        "x-amz-target": `DynamoDB_20120810.${action}`,
        authorization: `AWS4-HMAC-SHA256 Credential=${credential}, SignedHeaders=host, Signature=0`,
      },
      body: JSON.stringify(input),
    }).catch((error: Error) => {
      throw new Error(
        `Cannot reach DynamoDB at ${url}: ${(error.cause as Error | undefined)?.message ?? error.message}`,
        {
          cause: error,
        },
      );
    });
    const text = await response.text();
    if (!response.ok) {
      const { message, Message } = (text.startsWith("{") ? JSON.parse(text) : {}) as Record<string, string>;
      throw new Error(`${action}: ${message ?? Message ?? `DynamoDB answered ${response.status}`}`);
    }
    return JSON.parse(text);
  };
  const pages = async (action: string, input: object, next: [output: string, input: string]) => {
    const results: Record<string, unknown>[] = [];
    let start: unknown;
    do {
      const page = await call(action, { ...input, ...(start !== undefined && { [next[1]]: start }) });
      results.push(page);
      start = page[next[0]];
    } while (start !== undefined);
    return results;
  };
  const tableNames = async (): Promise<string[]> =>
    (await pages("ListTables", {}, ["LastEvaluatedTableName", "ExclusiveStartTableName"])).flatMap(
      (page) => page.TableNames as string[],
    );

  // With -sharedDb all keys see the same tables, and removing "ours" would remove everyone's.
  const probe = {
    TableName: temporaryName("probe"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    BillingMode: "PAY_PER_REQUEST",
  };
  const otherKey = `${accessKey}other`;
  await call("CreateTable", probe, otherKey);
  const isShared = (await tableNames()).length > 0;
  await call("DeleteTable", { TableName: probe.TableName }, otherKey);
  if (isShared) {
    throw new Error(`DynamoDB at ${url} shares its tables with everyone. Start it without -sharedDb.`);
  }
  return {
    url,
    variables: {
      AWS_ENDPOINT_URL_DYNAMODB: url,
      AWS_ACCESS_KEY_ID: accessKey,
      AWS_SECRET_ACCESS_KEY: "sdksmith",
      AWS_REGION: region,
      // Either would be used in place of the key.
      AWS_SESSION_TOKEN: "",
      AWS_PROFILE: "",
    },
    applySchema: async (files: SchemaFile[]) => {
      for (const { path, text } of files) {
        for (const table of [parse(text)].flat()) {
          if (!asRecord(table)?.TableName) {
            throw new Error(`${path} must have the input of CreateTable, or a list of them.`);
          }
          const billing = table.ProvisionedThroughput || table.BillingMode ? {} : { BillingMode: "PAY_PER_REQUEST" };
          await call("CreateTable", { ...billing, ...table }).catch((error: Error) => {
            throw new Error(`${path}: ${error.message}`, { cause: error });
          });
        }
      }
    },
    load: (insertAll) =>
      insertAll(async (table, row) => {
        const { M: item } = toAttribute(row) as { M: object };
        await call("PutItem", { TableName: table.name, Item: item });
      }),
    read: async () =>
      Promise.all(
        (await tableNames()).map(async (name): Promise<Table> => {
          const { Table: description } = await call("DescribeTable", { TableName: name });
          const { KeySchema: keys, AttributeDefinitions: attributes } = description as TableDescription;
          const scan = await pages("Scan", { TableName: name, ConsistentRead: true }, [
            "LastEvaluatedKey",
            "ExclusiveStartKey",
          ]);
          const key = [...keys]
            .sort((left, right) => left.KeyType.localeCompare(right.KeyType))
            .map(({ AttributeName }) => AttributeName);
          return {
            name,
            key,
            integers: attributes.filter((item) => item.AttributeType === "N").map(({ AttributeName }) => AttributeName),
            numbered: [],
            references: {},
            rows: scan.flatMap((page) =>
              (page.Items as object[]).map((item) => inOrder(fromAttribute({ M: item }) as StorageRow, key)),
            ),
          };
        }),
      ),
    remove: async () => {
      for (const name of await tableNames()) {
        await call("DeleteTable", { TableName: name });
      }
    },
  };
}

/** DynamoDB returns attributes in any order. */
function inOrder(row: StorageRow, key: string[]): StorageRow {
  const others = Object.keys(row).filter((name) => !key.includes(name));
  return Object.fromEntries([...key, ...others.sort()].map((name) => [name, row[name]]));
}

/** What JSON cannot express, sets and long numbers, is spelled as DynamoDB does: `{ SS: [a, b] }`. */
const ownTypes = new Set(["SS", "NS", "BS", "B", "N"]);

function toAttribute(value: unknown): object {
  switch (typeof value) {
    case "string":
      return { S: value };
    case "number":
      return { N: String(value) };
    case "boolean":
      return { BOOL: value };
    default:
  }
  if (Array.isArray(value)) {
    return { L: value.map(toAttribute) };
  }
  const object = asRecord(value);
  if (!object) {
    return { NULL: true };
  }
  const [type = "", ...others] = Object.keys(object);
  if (others.length === 0 && ownTypes.has(type)) {
    const inner = object[type];
    return { [type]: Array.isArray(inner) ? inner.map(String) : String(inner) };
  }
  return { M: Object.fromEntries(Object.entries(object).map(([key, item]) => [key, toAttribute(item)])) };
}

function fromAttribute(attribute: object): unknown {
  const [[type, value]] = Object.entries(attribute) as [[string, unknown]];
  switch (type) {
    case "N": {
      const number = exactNumber(value as string);
      return typeof number === "number" ? number : { N: number };
    }
    case "NULL":
      return null;
    case "L":
      return (value as object[]).map(fromAttribute);
    case "M":
      return Object.fromEntries(Object.entries(value as object).map(([key, item]) => [key, fromAttribute(item)]));
    case "SS":
    case "NS":
    case "BS":
      return { [type]: new Set(value as string[]) };
    case "B":
      return { B: value };
    default:
      return value;
  }
}
