import { asRecord } from "../../emit.js";
import type { StorageRow } from "../types.js";
import type { Table } from "./database.js";
import { epochUnit, isoTime, isTime, type Notation, relativeTime, type TimeSpan, timesOf } from "./notation.js";

/** A generated ID found in stored data. */
export interface Id {
  /** The table it is named after, or `table.column`. */
  name: string;
  raw: string;
}

export interface NamedTable {
  storage: string;
  /** Its name in labels: that of the table, after its storage's when several have one. */
  label: string;
  table: Table;
}

/** Stands for an ID in text, by its index. A private-use character, so that no data has it. */
export const mark = "\uE0FF";
const markPattern = new RegExp(`${mark}(\\d+)${mark}`, "g");

export function markOf(index: number): string {
  return `${mark}${index}${mark}`;
}

export function replaceMarks(text: string, replace: (index: number) => string): string {
  return text.replace(markPattern, (_whole, index: string) => replace(Number(index)));
}

/** Applies a function to every string in a value, keys included. */
export function mapText(value: unknown, change: (text: string) => unknown): unknown {
  if (typeof value === "string") {
    return change(value);
  }
  if (Array.isArray(value) || value instanceof Set) {
    return Array.from(value, (item) => mapText(item, change));
  }
  const object = asRecord(value);
  return object
    ? Object.fromEntries(Object.entries(object).map(([key, item]) => [String(change(key)), mapText(item, change)]))
    : value;
}

const isPlaceholder = new RegExp(`^(?:${mark}\\d+${mark}|<[^>]*>)$`);

/** The text in what MongoDB writes as `{ $oid }` or `{ $date }`; any other value as it is. */
export function unwrapped(value: unknown): unknown {
  const object = asRecord(value);
  const inner = object?.$oid ?? object?.$date;
  return object && typeof inner === "string" && Object.keys(object).length === 1 ? inner : value;
}

// UUID, ULID, and hexadecimal text as long as an ObjectId or a hash of 128 bits or more.
const generatedId =
  /(?<![\da-z])(?:[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}|[0-7][\dA-HJKMNP-TV-Z]{25}|(?=[a-f]*\d)[\da-f]{24}(?:[\da-f]{8,104})?)(?![\da-z])/gi;

/** Whether a key looks random, as nanoid, cuid and prefixed IDs do: it keeps changing between letters and digits. */
function isRandomKey(text: string): boolean {
  if (!/^[\w-]{10,}$/.test(text)) {
    return false;
  }
  const kinds = [...text.replace(/[_-]/g, "")].map((letter) => (/\d/.test(letter) ? 0 : /[a-z]/.test(letter) ? 1 : 2));
  return kinds.filter((kind, index) => index > 0 && kind !== kinds[index - 1]).length >= 4;
}

/** `user_id`, `userIds` and `Users` all become `user`. */
function singular(word: string): string {
  const base = word.replace(/(?<=.)(?:_ids?|Ids?|IDs?)$/, "").replace(/[^a-z\d]/gi, "");
  return base
    .toLowerCase()
    .replace(/ies$/, "y")
    .replace(/(?<=ss|x|ch|sh)es$/, "")
    .replace(/(?<!s)s$/, "");
}

interface Place {
  table: NamedTable;
  /** The top-level column. */
  column: string;
  /** The innermost field, which may be the column. */
  field: string;
  /** For the data under a key such as `order:17`: the table that the key names. */
  owner?: string;
}

/** Finds the generated IDs and times in stored data, and marks them. */
export class Labeller {
  readonly ids: Id[] = [];
  private readonly indexes = new Map<string, number>();
  private readonly priorities: number[] = [];
  private readonly notation: Notation;
  private readonly span: TimeSpan;
  private readonly texts: ReadonlyMap<string, (string | Id)[]>;
  private readonly isLiteral: (id: Id) => boolean;
  private readonly bySingular = new Map<string, string>();
  private readonly keyPattern?: RegExp;

  /**
   * `texts` says where the IDs are in text that the starting data has. `isLiteral` says which IDs that data spells
   * out: they are the same in every run.
   */
  constructor(
    tables: NamedTable[],
    notation: Notation,
    span: TimeSpan,
    texts: ReadonlyMap<string, (string | Id)[]>,
    isLiteral: (id: Id) => boolean,
  ) {
    this.texts = texts;
    this.notation = notation;
    this.span = span;
    this.isLiteral = isLiteral;
    for (const { label, table } of tables) {
      this.bySingular.set(singular(table.name.split(".").at(-1)!), label);
    }
    for (const table of tables) {
      for (const row of table.table.rows) {
        this.findIds(table, row);
      }
    }
    for (const piece of [...texts.values()].flat()) {
      if (typeof piece !== "string") {
        this.add(piece.name, piece.raw, 0);
      }
    }
    const randomKeys = this.ids.filter(({ raw }) => !/^\d+$/.test(raw) && raw.replace(generatedId, "") !== "");
    if (randomKeys.length > 0) {
      // They are word characters and hyphens only.
      this.keyPattern = new RegExp(
        `(?<![A-Za-z\\d])(?:${randomKeys.map(({ raw }) => raw).join("|")})(?![A-Za-z\\d])`,
        "g",
      );
    }
  }

  indexOf(name: string, raw: string): number | undefined {
    return this.indexes.get(idKey(name, raw));
  }

  /** The row with a mark for each ID, times relative to the run, and other text escaped. */
  label(table: NamedTable, row: StorageRow): StorageRow {
    const { key } = table.table;
    const ownKey = key.length === 1 ? row[key[0]!] : undefined;
    const [, word = ""] = (typeof ownKey === "string" && /([a-z]\w*)[:/]\d+(?!\w)/i.exec(ownKey)) || [];
    const owner = this.bySingular.get(singular(word));
    return Object.fromEntries(
      Object.entries(row).map(([column, value]) => [
        column,
        this.labelValue(value, { table, column, field: column, owner }),
      ]),
    );
  }

  private findIds({ label, table }: NamedTable, row: StorageRow): void {
    for (const [column, value] of Object.entries(row)) {
      const isKey = table.key.length === 1 && table.key[0] === column && table.references[column] === undefined;
      const keyValue = isKey ? unwrapped(value) : undefined;
      if (typeof keyValue === "number" && table.numbered.includes(column)) {
        this.add(label, String(keyValue), 0);
      } else if (typeof keyValue === "string" && (isRandomKey(keyValue) || keyValue.replace(generatedId, "") === "")) {
        this.add(label, keyValue, 0);
      }
      mapText(value, (text) => {
        for (const [id] of text.matchAll(generatedId)) {
          this.add(id === text ? `${label}.${column}` : label, id, id === text ? 1 : 2);
        }
        return text;
      });
    }
  }

  /** The same ID may be found in several places. Its name comes from the best one, whatever its value is. */
  private add(name: string, raw: string, priority: number): void {
    const key = idKey(name, raw);
    const index = this.indexes.get(key);
    if (index !== undefined) {
      if (priority < this.priorities[index]!) {
        this.ids[index]!.name = name;
        this.priorities[index] = priority;
      }
      return;
    }
    if (!this.isLiteral({ name, raw })) {
      this.indexes.set(key, this.ids.push({ name, raw }) - 1);
      this.priorities.push(priority);
    }
  }

  private labelValue(value: unknown, place: Place): unknown {
    if (typeof value === "string") {
      return this.labelText(value);
    }
    if (typeof value === "number") {
      return this.labelNumber(value, place);
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.labelValue(item, place));
    }
    if (value instanceof Set) {
      const sortText = (item: unknown): string => replaceMarks(String(item), (index) => this.ids[index]!.name);
      return Array.from(value, (item) => this.labelValue(item, place)).sort((left, right) =>
        sortText(left).localeCompare(sortText(right), "en", { numeric: true }),
      );
    }
    const object = asRecord(value);
    const inner = unwrapped(value);
    if (inner !== value) {
      const labelled = this.labelText(String(inner));
      return isPlaceholder.test(labelled) ? labelled : value;
    }
    return object
      ? Object.fromEntries(
          Object.entries(object).map(([key, item]) => [
            this.labelText(key),
            this.labelValue(item, { ...place, field: key }),
          ]),
        )
      : value;
  }

  private labelNumber(value: number, { table: { label, table }, column, field, owner }: Place): unknown {
    const isColumn = column === field;
    const target =
      (isColumn && table.references[column]) ||
      (isColumn && table.key.includes(column) && label) ||
      (field === "id" && owner) ||
      (/.(?:_id|Id|ID)s?$/.test(field) && this.bySingular.get(singular(field)));
    const index = target ? this.indexOf(target, String(value)) : undefined;
    if (index !== undefined) {
      return markOf(index);
    }
    const unit = epochUnit(value);
    return (unit && relativeTime(unit === "s" ? value * 1000 : value, this.span, unit)) ?? value;
  }

  private labelText(text: string): string {
    const source = this.texts.get(text);
    if (source) {
      return source
        .map((piece) => (typeof piece === "string" ? this.notation.escape(piece) : this.markFor(piece.name, piece.raw)))
        .join("");
    }
    const unit = /^\d+$/.test(text) ? epochUnit(Number(text)) : undefined;
    const time = unit && relativeTime(Number(text) * (unit === "s" ? 1000 : 1), this.span, unit);
    if (time) {
      return time;
    }
    if (/^\d{4}-\d\d-\d\d$/.test(text) && isTime(text, { base: "today", offset: 0 }, this.span)) {
      return "<today>";
    }
    let labelled = this.notation.escape(text).replace(generatedId, (raw) => this.markFor("", raw));
    if (this.keyPattern) {
      labelled = labelled.replace(this.keyPattern, (raw) => this.markFor("", raw));
    }
    return labelled
      .replace(/([a-z]\w*)([:/])(\d+)(?!\w)/gi, (whole, word: string, separator: string, raw: string) => {
        const target = this.bySingular.get(singular(word));
        const marked = target && this.markFor(target, raw);
        return marked ? `${word}${separator}${marked}` : whole;
      })
      .replace(isoTime, (raw) => {
        for (const time of timesOf(raw)) {
          const relative = relativeTime(time, this.span);
          if (relative) {
            return relative;
          }
        }
        return raw;
      });
  }

  private markFor(name: string, raw: string): string {
    const index = this.indexOf(name, raw);
    return index === undefined ? raw : markOf(index);
  }
}

/** Numbers are only unique within a table; other IDs are the same wherever they are. */
export function idKey(name: string, raw: string): string {
  return /^\d+$/.test(raw) ? `${name}#${raw}` : raw;
}
