import type { StorageRow } from "../types.js";
import {
  type Database,
  exactNumber,
  type InsertRow,
  importDriver,
  type SchemaFile,
  type Table,
  temporaryName,
  withDatabase,
} from "./database.js";

interface Column {
  name: string;
  type: string;
  numbered: boolean;
}

interface Constraint {
  type: "p" | "f";
  columns: string[];
  target?: string;
}

interface TableInfo {
  schema: string;
  name: string;
  columns: Column[] | null;
  constraints: Constraint[] | null;
}

// Partitions are read through their parent. Tables of extensions are not the application's.
const describeTables = `
SELECT n.nspname AS schema, c.relname AS name,
  (SELECT json_agg(json_build_object('name', a.attname, 'type', t.typname,
      'numbered', a.attidentity <> '' OR coalesce(pg_get_expr(d.adbin, d.adrelid) LIKE 'nextval(%', false)) ORDER BY a.attnum)
    FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '') AS columns,
  (SELECT json_agg(json_build_object('type', k.contype, 'target',
      (SELECT CASE tn.nspname WHEN 'public' THEN '' ELSE tn.nspname || '.' END || tc.relname
        FROM pg_class tc JOIN pg_namespace tn ON tn.oid = tc.relnamespace WHERE tc.oid = k.confrelid),
      'columns', (SELECT json_agg(a.attname ORDER BY u.position) FROM unnest(k.conkey) WITH ORDINALITY u(number, position)
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = u.number)))
    FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype IN ('p', 'f')) AS constraints
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
  AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'
  AND NOT EXISTS (SELECT 1 FROM pg_depend e WHERE e.classid = 'pg_class'::regclass AND e.objid = c.oid AND e.deptype = 'e')
ORDER BY n.nspname, c.relname`;

const foreignKeys = `
SELECT conrelid::regclass::text AS "table", quote_ident(conname) AS name
FROM pg_constraint WHERE contype = 'f' AND NOT condeferrable AND conparentid = 0`;

export async function openPostgres(url: string, storage: string): Promise<Database> {
  const { default: pg } = await importDriver("pg", "postgres", () => import("pg"));
  const name = temporaryName(storage);
  const [, database] = /^[a-z]+:\/\/[^/?]*\/([^?]+)/i.exec(url) ?? [];
  // CREATE DATABASE needs a connection to another one, and "postgres" is always there.
  const serverUrl = database ? url : withDatabase(url, "postgres");
  const ownUrl = withDatabase(url, name);

  const connected = async <T>(
    connectionString: string,
    action: (client: import("pg").Client) => Promise<T>,
  ): Promise<T> => {
    const client = new pg.Client({ connectionString });
    await client.connect();
    // Without a listener, a connection that breaks while idle would end the process.
    client.on("error", () => undefined);
    try {
      return await action(client);
    } finally {
      await client.end();
    }
  };
  const describe = async (client: import("pg").Client): Promise<TableInfo[]> =>
    (await client.query<TableInfo>(describeTables)).rows;

  await connected(serverUrl, (client) => client.query(`CREATE DATABASE ${name}`));
  return {
    url: ownUrl,
    // biome-ignore lint/style/useNamingConvention: environment variables are upper case
    variables: { DATABASE_URL: ownUrl },
    applySchema: (files: SchemaFile[]) =>
      connected(ownUrl, async (client) => {
        for (const { path, text } of files) {
          try {
            // pg_dump writes these two commands for psql.
            await client.query(text.replace(/^\\(?:un)?restrict .*$/gm, ""));
          } catch (error) {
            throw new Error(`${path}: ${(error as Error).message}`, { cause: error });
          }
        }
      }),
    load: (insertAll) =>
      connected(ownUrl, async (client) => {
        const tables = await describe(client);
        const infoOf = (table: Table): TableInfo => tables.find((info) => labelOf(info) === table.name)!;
        const { rows: constraints } = await client.query<{ table: string; name: string }>(foreignKeys);
        const alterAll = async (change: string): Promise<void> => {
          for (const { table, name: constraint } of constraints) {
            await client.query(`ALTER TABLE ${table} ALTER CONSTRAINT ${constraint} ${change}`);
          }
        };
        await client.query("BEGIN");
        // Rows may then come in any order, and refer to each other in a circle.
        await alterAll("DEFERRABLE INITIALLY DEFERRED");
        await insertAll(async (table, row) => {
          const columns = Object.keys(row).map(quote).join(", ");
          const target = quoted(infoOf(table));
          await client.query(
            columns
              ? `INSERT INTO ${target} (${columns}) OVERRIDING SYSTEM VALUE
                SELECT ${columns} FROM jsonb_populate_record(NULL::${target}, $1::jsonb)`
              : `INSERT INTO ${target} DEFAULT VALUES`,
            columns ? [JSON.stringify(row)] : [],
          );
        });
        await client.query("SET CONSTRAINTS ALL IMMEDIATE");
        await alterAll("NOT DEFERRABLE");
        await client.query("COMMIT");
        for (const info of tables) {
          for (const { name: column } of (info.columns ?? []).filter(({ numbered }) => numbered)) {
            // The sequence did not see the numbers that were given.
            await client.query(
              `SELECT setval(sequence, last) FROM (SELECT pg_get_serial_sequence($1, $2)::regclass AS sequence,
                (SELECT max(${quote(column)}) FROM ${quoted(info)}) AS last) s WHERE sequence IS NOT NULL AND last > 0`,
              [quoted(info), column],
            );
          }
        }
      }),
    read: () =>
      connected(ownUrl, async (client) => {
        await client.query("SET timezone = 'UTC'");
        const tables: Table[] = [];
        for (const info of await describe(client)) {
          tables.push(await readTable(client, info));
        }
        return tables;
      }),
    remove: async () => {
      await connected(serverUrl, (client) => client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`));
    },
  };
}

async function readTable(client: import("pg").Client, info: TableInfo): Promise<Table> {
  const columns = info.columns ?? [];
  const constraints = info.constraints ?? [];
  const isExact = ({ type }: Column): boolean => type === "int8" || type === "numeric";
  const selected = columns.map((column) =>
    isExact(column) ? `${quote(column.name)}::text` : `to_jsonb(${quote(column.name)}) AS ${quote(column.name)}`,
  );
  const { rows } = await client.query<StorageRow>(`SELECT ${selected.join(", ")} FROM ${quoted(info)}`);
  const exact = new Set(columns.filter(isExact).map(({ name }) => name));
  return {
    name: labelOf(info),
    key: constraints.find(({ type }) => type === "p")?.columns ?? [],
    integers: columns.filter(({ type }) => /^int\d$/.test(type)).map(({ name }) => name),
    numbered: columns.filter(({ numbered }) => numbered).map(({ name }) => name),
    references: Object.fromEntries(
      constraints.flatMap(({ target, columns: from }) => (target ? from.map((column) => [column, target]) : [])),
    ),
    rows: rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).flatMap(([column, value]) =>
          value === null ? [] : [[column, exact.has(column) ? exactNumber(String(value)) : value]],
        ),
      ),
    ),
  };
}

function labelOf({ schema, name }: TableInfo): string {
  return schema === "public" ? name : `${schema}.${name}`;
}

function quoted({ schema, name }: TableInfo): string {
  return `${quote(schema)}.${quote(name)}`;
}

function quote(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}
