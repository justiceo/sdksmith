import type { Connection, RowDataPacket } from "mysql2/promise";
import type { StorageRow } from "../types.js";
import {
  binaryOf,
  binaryText,
  type Database,
  exactNumber,
  importDriver,
  type SchemaFile,
  type Table,
  temporaryName,
  withDatabase,
} from "./database.js";

interface Column {
  table: string;
  name: string;
  type: string;
  extra: string;
  isKey: number;
}

interface Reference {
  table: string;
  column: string;
  target: string;
  targetColumn: string;
}

const describeColumns = `
SELECT c.TABLE_NAME AS \`table\`, c.COLUMN_NAME AS name, c.DATA_TYPE AS type, c.EXTRA AS extra, c.COLUMN_KEY = 'PRI' AS isKey
FROM information_schema.COLUMNS c JOIN information_schema.TABLES t USING (TABLE_SCHEMA, TABLE_NAME)
WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE' ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`;

const describeReferences = `
SELECT TABLE_NAME AS \`table\`, COLUMN_NAME AS \`column\`, REFERENCED_TABLE_NAME AS target, REFERENCED_COLUMN_NAME AS targetColumn
FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`;

export async function openMysql(url: string, storage: string): Promise<Database> {
  const mysql = await importDriver("mysql2", "mysql", () => import("mysql2/promise"));
  const name = temporaryName(storage);
  const ownUrl = withDatabase(url, name);

  const connected = async <T>(uri: string, action: (connection: Connection) => Promise<T>): Promise<T> => {
    const connection = await mysql.createConnection({
      uri,
      multipleStatements: true,
      dateStrings: true,
      supportBigNumbers: true,
    });
    try {
      await connection.query("SET time_zone = '+00:00'");
      return await action(connection);
    } finally {
      await connection.end();
    }
  };
  const timeColumns = new Set<string>();

  await connected(url, (connection) => connection.query(`CREATE DATABASE ${name}`));
  return {
    url: ownUrl,
    // biome-ignore lint/style/useNamingConvention: environment variables are upper case
    variables: { DATABASE_URL: ownUrl },
    applySchema: (files: SchemaFile[]) =>
      connected(ownUrl, async (connection) => {
        for (const { path, text } of files) {
          try {
            await connection.query(text);
          } catch (error) {
            throw new Error(`${path}: ${(error as Error).message}`, { cause: error });
          }
        }
      }),
    // It takes neither the T nor the Z of ISO 8601.
    timeText: (time, table, column) =>
      timeColumns.has(`${table.name}.${column}`)
        ? time.toISOString().slice(0, 23).replace("T", " ")
        : time.toISOString(),
    load: (insertAll) =>
      connected(ownUrl, async (connection) => {
        await connection.query("SET FOREIGN_KEY_CHECKS = 0");
        await connection.beginTransaction();
        await insertAll(async (table, row) => {
          const columns = Object.keys(row);
          const values = columns.map(() => "?").join(", ");
          await connection.query(
            `INSERT INTO ${quote(table.name)} (${columns.map(quote).join(", ")}) VALUES (${values})`,
            Object.values(row).map(toValue),
          );
        });
        await connection.commit();
        const [references] = await connection.query<(Reference & RowDataPacket)[]>(describeReferences);
        for (const reference of references) {
          await checkReference(connection, reference);
        }
      }),
    read: () =>
      connected(ownUrl, async (connection) => {
        const [columns] = await connection.query<(Column & RowDataPacket)[]>(describeColumns);
        const [references] = await connection.query<(Reference & RowDataPacket)[]>(describeReferences);
        for (const { table, name: column } of columns.filter(({ type }) =>
          /^(?:datetime|timestamp|date)$/.test(type),
        )) {
          timeColumns.add(`${table}.${column}`);
        }
        const tables: Table[] = [];
        for (const table of new Set(columns.map((column) => column.table))) {
          const own = columns.filter(
            (column) => column.table === table && !/generated/i.test(column.extra.replace(/default_generated/i, "")),
          );
          const [rows] = await connection.query<RowDataPacket[]>(
            `SELECT ${own.map((column) => quote(column.name)).join(", ")} FROM ${quote(table)}`,
          );
          const named = (matches: (column: Column) => boolean): string[] =>
            own.filter(matches).map((column) => column.name);
          const decimals = new Set(named(({ type }) => type === "decimal" || type === "bigint"));
          tables.push({
            name: table,
            key: named(({ isKey }) => Boolean(isKey)),
            integers: named(({ type }) => /int$/.test(type)),
            numbered: named(({ extra }) => /auto_increment/i.test(extra)),
            references: Object.fromEntries(
              references.filter((item) => item.table === table).map(({ column, target }) => [column, target]),
            ),
            rows: rows.map((row) =>
              Object.fromEntries(
                Object.entries(row).flatMap(([column, value]) =>
                  value === null ? [] : [[column, fromValue(value, decimals.has(column))]],
                ),
              ),
            ),
          });
        }
        return tables;
      }),
    remove: async () => {
      await connected(url, (connection) => connection.query(`DROP DATABASE IF EXISTS ${name}`));
    },
  };
}

async function checkReference(connection: Connection, reference: Reference): Promise<void> {
  const [table, column, target, targetColumn] = [
    reference.table,
    reference.column,
    reference.target,
    reference.targetColumn,
  ].map(quote);
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT a.${column} AS value FROM ${table} a LEFT JOIN ${target} b ON a.${column} = b.${targetColumn}
      WHERE a.${column} IS NOT NULL AND b.${targetColumn} IS NULL LIMIT 1`,
  );
  if (rows[0]) {
    throw new Error(
      `${reference.table}.${reference.column} is ${rows[0].value}, but no row of ${reference.target} has that ${reference.targetColumn}.`,
    );
  }
}

function quote(name: string): string {
  return `\`${name.replaceAll("`", "``")}\``;
}

function toValue(value: unknown): unknown {
  if (typeof value === "string") {
    return binaryOf(value) ?? value;
  }
  return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
}

function fromValue(value: unknown, isExact: boolean): unknown {
  if (value instanceof Uint8Array) {
    return binaryText(value);
  }
  return isExact ? exactNumber(String(value)) : value;
}
