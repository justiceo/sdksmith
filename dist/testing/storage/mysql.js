import { binaryOf, binaryText, exactNumber, importDriver, temporaryName, withDatabase, } from "./database.js";
const describeColumns = `
SELECT c.TABLE_NAME AS \`table\`, c.COLUMN_NAME AS name, c.DATA_TYPE AS type, c.EXTRA AS extra, c.COLUMN_KEY = 'PRI' AS isKey
FROM information_schema.COLUMNS c JOIN information_schema.TABLES t USING (TABLE_SCHEMA, TABLE_NAME)
WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE' ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`;
const describeReferences = `
SELECT TABLE_NAME AS \`table\`, COLUMN_NAME AS \`column\`, REFERENCED_TABLE_NAME AS target, REFERENCED_COLUMN_NAME AS targetColumn
FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`;
export async function openMysql(url, storage) {
    const mysql = await importDriver("mysql2", "mysql", () => import("mysql2/promise"));
    const name = temporaryName(storage);
    const ownUrl = withDatabase(url, name);
    const connected = async (uri, action) => {
        const connection = await mysql.createConnection({
            uri,
            multipleStatements: true,
            dateStrings: true,
            supportBigNumbers: true,
        });
        try {
            await connection.query("SET time_zone = '+00:00'");
            return await action(connection);
        }
        finally {
            await connection.end();
        }
    };
    const timeColumns = new Set();
    await connected(url, (connection) => connection.query(`CREATE DATABASE ${name}`));
    return {
        url: ownUrl,
        // biome-ignore lint/style/useNamingConvention: environment variables are upper case
        variables: { DATABASE_URL: ownUrl },
        applySchema: (files) => connected(ownUrl, async (connection) => {
            for (const { path, text } of files) {
                try {
                    await connection.query(text);
                }
                catch (error) {
                    throw new Error(`${path}: ${error.message}`, { cause: error });
                }
            }
        }),
        // It takes neither the T nor the Z of ISO 8601.
        timeText: (time, table, column) => timeColumns.has(`${table.name}.${column}`)
            ? time.toISOString().slice(0, 23).replace("T", " ")
            : time.toISOString(),
        load: (insertAll) => connected(ownUrl, async (connection) => {
            await connection.query("SET FOREIGN_KEY_CHECKS = 0");
            await connection.beginTransaction();
            await insertAll(async (table, row) => {
                const columns = Object.keys(row);
                const values = columns.map(() => "?").join(", ");
                await connection.query(`INSERT INTO ${quote(table.name)} (${columns.map(quote).join(", ")}) VALUES (${values})`, Object.values(row).map(toValue));
            });
            await connection.commit();
            const [references] = await connection.query(describeReferences);
            for (const reference of references) {
                await checkReference(connection, reference);
            }
        }),
        read: () => connected(ownUrl, async (connection) => {
            const [columns] = await connection.query(describeColumns);
            const [references] = await connection.query(describeReferences);
            for (const { table, name: column } of columns.filter(({ type }) => /^(?:datetime|timestamp|date)$/.test(type))) {
                timeColumns.add(`${table}.${column}`);
            }
            const tables = [];
            for (const table of new Set(columns.map((column) => column.table))) {
                const own = columns.filter((column) => column.table === table && !/generated/i.test(column.extra.replace(/default_generated/i, "")));
                const [rows] = await connection.query(`SELECT ${own.map((column) => quote(column.name)).join(", ")} FROM ${quote(table)}`);
                const named = (matches) => own.filter(matches).map((column) => column.name);
                const decimals = new Set(named(({ type }) => type === "decimal" || type === "bigint"));
                tables.push({
                    name: table,
                    key: named(({ isKey }) => Boolean(isKey)),
                    integers: named(({ type }) => /int$/.test(type)),
                    numbered: named(({ extra }) => /auto_increment/i.test(extra)),
                    references: Object.fromEntries(references.filter((item) => item.table === table).map(({ column, target }) => [column, target])),
                    rows: rows.map((row) => Object.fromEntries(Object.entries(row).flatMap(([column, value]) => value === null ? [] : [[column, fromValue(value, decimals.has(column))]]))),
                });
            }
            return tables;
        }),
        remove: async () => {
            await connected(url, (connection) => connection.query(`DROP DATABASE IF EXISTS ${name}`));
        },
    };
}
async function checkReference(connection, reference) {
    const [table, column, target, targetColumn] = [
        reference.table,
        reference.column,
        reference.target,
        reference.targetColumn,
    ].map(quote);
    const [rows] = await connection.query(`SELECT a.${column} AS value FROM ${table} a LEFT JOIN ${target} b ON a.${column} = b.${targetColumn}
      WHERE a.${column} IS NOT NULL AND b.${targetColumn} IS NULL LIMIT 1`);
    if (rows[0]) {
        throw new Error(`${reference.table}.${reference.column} is ${rows[0].value}, but no row of ${reference.target} has that ${reference.targetColumn}.`);
    }
}
function quote(name) {
    return `\`${name.replaceAll("`", "``")}\``;
}
function toValue(value) {
    if (typeof value === "string") {
        return binaryOf(value) ?? value;
    }
    return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
}
function fromValue(value, isExact) {
    if (value instanceof Uint8Array) {
        return binaryText(value);
    }
    return isExact ? exactNumber(String(value)) : value;
}
