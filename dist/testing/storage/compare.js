import { createHash } from "node:crypto";
import { asRecord, stableJson } from "../../emit.js";
import { flowText } from "./data-file.js";
import { idKey, mapText, mark, markOf, replaceMarks, unwrapped } from "./labels.js";
import { isTime } from "./notation.js";
export const hidden = "<any>";
/** Which ID each label of the data files stands for: at most one, and each ID has at most one label. */
export class Bindings {
    ids = new Map();
    labels = new Map();
    labelOf(key) {
        return this.labels.get(key);
    }
    keyOf(label) {
        return this.ids.get(label);
    }
    bind(label, key) {
        this.ids.set(label, key);
        this.labels.set(key, label);
    }
}
class Matcher {
    notation;
    span;
    bindings;
    constructor(notation, span, bindings) {
        this.notation = notation;
        this.span = span;
        this.bindings = bindings;
    }
    matchRow(expected, actual) {
        return all(columnsOf(expected, actual).map((column) => this.match(expected.cells[column], actual.raw[column])));
    }
    /** Compares with the stored value itself, so that the result does not depend on how it was labelled. */
    match(expected, actual) {
        if (typeof expected === "string") {
            return this.matchText(expected, unwrapped(actual), actual);
        }
        if (actual instanceof Set) {
            return Array.isArray(expected) && expected.length === actual.size
                ? this.matchAny(expected, [...actual])
                : undefined;
        }
        if (Array.isArray(expected)) {
            return Array.isArray(actual) && expected.length === actual.length
                ? all(expected.map((item, index) => this.match(item, actual[index])))
                : undefined;
        }
        const fields = asRecord(expected);
        if (!fields) {
            return (expected ?? null) === (actual ?? null) ? [] : undefined;
        }
        const others = asRecord(actual);
        if (!others || Object.keys(fields).length !== Object.keys(others).length) {
            return undefined;
        }
        return Object.keys(fields).every((key) => Object.hasOwn(others, key))
            ? all(Object.entries(fields).map(([key, item]) => this.match(item, others[key])))
            : this.matchAny(Object.entries(fields), Object.entries(others));
    }
    /** Matches lists whose order has no meaning. */
    matchAny(expected, actual) {
        const left = [...actual];
        const matches = [];
        // Those without open labels first: they leave fewer choices for the others.
        const open = (item) => (all(left.map((other) => this.match(item, other) ?? [])) ?? []).length;
        for (const item of expected.map((value) => ({ value, open: open(value) })).sort((a, b) => a.open - b.open)) {
            const index = left.findIndex((other) => this.match(item.value, other));
            if (index < 0) {
                return undefined;
            }
            matches.push(this.match(item.value, left[index]));
            left.splice(index, 1);
        }
        return all(matches);
    }
    matchText(expected, actual, stored) {
        const parts = this.notation.parse(expected);
        const [first] = parts;
        if (parts.length === 1 && first.kind === "any") {
            return stored === null || stored === undefined ? undefined : [];
        }
        if (parts.length === 0 || (parts.length === 1 && first.kind === "text")) {
            return stored === (first?.kind === "text" ? first.text : "") ? [] : undefined;
        }
        if (typeof actual !== "string" && typeof actual !== "number") {
            return undefined;
        }
        const pattern = parts.map((part) => (part.kind === "text" ? escapePattern(part.text) : "(.+?)")).join("");
        const values = new RegExp(`^${pattern}$`, "s").exec(String(actual));
        const placeholders = parts.filter((part) => part.kind !== "text");
        return values ? all(placeholders.map((part, index) => this.matchPart(part, values[index + 1]))) : undefined;
    }
    matchPart(part, value) {
        if (part.kind === "time") {
            return isTime(value, part.time, this.span) ? [] : undefined;
        }
        if (part.kind !== "id") {
            return [];
        }
        const key = idKey(part.name, value);
        const bound = this.bindings.keyOf(part.label);
        if (bound !== undefined) {
            return bound === key ? [] : undefined;
        }
        return this.bindings.labelOf(key) === undefined ? [[part.label, key]] : undefined;
    }
}
function escapePattern(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** Joins matches; they contradict each other when one label would stand for two IDs, or one ID have two labels. */
function all(matches) {
    const joined = new Map();
    const labels = new Map();
    for (const match of matches) {
        if (!match) {
            return undefined;
        }
        for (const [label, key] of match) {
            if ((joined.get(label) ?? key) !== key || (labels.get(key) ?? label) !== label) {
                return undefined;
            }
            joined.set(label, key);
            labels.set(key, label);
        }
    }
    return [...joined];
}
/**
 * Compares rows of all storages at once. Rows have no order, and IDs differ in every run, so rows are first told apart
 * by everything but their IDs, then by the rows they refer to and that refer to them, and so on.
 */
export class Comparison {
    differences = [];
    bindings;
    expected;
    actual;
    matcher;
    pairs = new Map();
    constructor({ expected, actual, ids }, notation, span, bindings) {
        this.expected = expected;
        this.actual = actual;
        this.bindings = bindings;
        this.matcher = new Matcher(notation, span, bindings);
        this.pairAlike(notation, ids);
        this.pairSimilar();
        this.collectDifferences();
    }
    pairAlike(notation, ids) {
        // The labels of the files continue the numbering of the stored IDs.
        const labels = new Map();
        const indexOf = (label) => {
            const index = labels.get(label) ?? ids.length + labels.size;
            labels.set(label, index);
            return index;
        };
        const masked = maskedColumns(this.expected);
        const left = this.expected.map((row) => toNode(row, masked, (text) => markLabels(text, notation, indexOf)));
        const right = this.actual.map((row) => toNode(row, masked, (text) => text));
        const colors = new Map();
        const byKey = new Map(ids.map(({ name, raw }, index) => [idKey(name, raw), index]));
        const colorPair = (label, key) => {
            colors.set(indexOf(label), `=${label}`);
            const index = byKey.get(key);
            if (index !== undefined) {
                colors.set(index, `=${label}`);
            }
        };
        for (const key of byKey.keys()) {
            const label = this.bindings.labelOf(key);
            if (label !== undefined) {
                colorPair(label, key);
            }
        }
        const isShared = (label) => left.filter(({ ids: own }) => own.includes(indexOf(label))).length > 1;
        const taken = new Set();
        // Each round settles at least one group of rows that nothing tells apart. There are few of them in practice.
        for (let round = 0, hasTie = true; hasTie; round++) {
            const rowColors = refine([...left, ...right], colors);
            const free = right.map((_node, index) => index).filter((index) => !taken.has(index));
            const groups = groupBy(free, (index) => rowColors[left.length + index]);
            hasTie = false;
            for (const [index, row] of this.expected.entries()) {
                const candidates = groups.get(rowColors[index]) ?? [];
                if (this.pairs.has(row) || candidates.length === 0) {
                    continue;
                }
                const position = candidates.findIndex((candidate) => this.matcher.matchRow(row, this.actual[candidate]));
                if (position < 0) {
                    continue;
                }
                const candidate = candidates.splice(position, 1)[0];
                taken.add(candidate);
                const bound = this.pair(row, this.actual[candidate]);
                for (const [label, key] of bound) {
                    colorPair(label, key);
                }
                // Which of the equal rows this one is decides what the rows that refer to it look like.
                if (candidates.length > 0 && round < maxRounds && bound.some(([label]) => isShared(label))) {
                    hasTie = true;
                    break;
                }
            }
        }
    }
    pair(expected, actual) {
        this.pairs.set(expected, actual);
        const bound = [];
        for (const [column, value] of Object.entries(expected.cells)) {
            for (const [label, key] of this.matcher.match(value, actual.raw[column]) ?? []) {
                this.bindings.bind(label, key);
                bound.push([label, key]);
            }
        }
        return bound;
    }
    /** Pairs what is left by how much is equal, to show a changed row as one difference rather than two. */
    pairSimilar() {
        const taken = new Set(this.pairs.values());
        const left = groupBy(this.expected.filter((row) => !this.pairs.has(row)), ({ table }) => table);
        const right = groupBy(this.actual.filter((row) => !taken.has(row)), ({ table }) => table);
        const candidates = [];
        for (const [table, rows] of left) {
            const others = right.get(table) ?? [];
            if (rows.length * others.length > maxCandidates) {
                continue;
            }
            for (const expected of rows) {
                candidates.push(...others.map((actual) => ({ expected, actual, score: this.score(expected, actual) })));
            }
        }
        // Every pair binds IDs, which may tell the remaining ones apart, so scores are taken again when their turn comes.
        for (const { expected, actual } of candidates.sort((a, b) => b.score - a.score)) {
            if (!this.pairs.has(expected) && !taken.has(actual) && this.score(expected, actual) >= 0.49) {
                taken.add(actual);
                this.pair(expected, actual);
            }
        }
    }
    /** The share of columns that match, a little less for each ID that is not settled. An equal key is decisive. */
    score(expected, actual) {
        const matches = columnsOf(expected, actual).map((column) => ({
            column,
            match: this.matcher.match(expected.cells[column], actual.raw[column]),
        }));
        if (actual.key.length > 0 &&
            actual.key.every((key) => matches.some(({ column, match }) => column === key && match?.length === 0))) {
            return 2;
        }
        const open = matches.reduce((sum, { match }) => sum + (match?.length ?? 0), 0);
        // A new ID could be any, so it says nothing about whether the rows are the same one.
        const telling = matches.filter(({ match }) => match === undefined || match.length === 0);
        const equal = telling.filter(({ match }) => match).length;
        return telling.length === 0 ? 0.5 : equal / telling.length - open / 1000;
    }
    collectDifferences() {
        const taken = new Set(this.pairs.values());
        for (const expected of this.expected) {
            const actual = this.pairs.get(expected);
            if (!actual) {
                this.differences.push({ table: expected.table, expected, columns: [] });
                continue;
            }
            const columns = columnsOf(expected, actual)
                .filter((column) => !this.matcher.match(expected.cells[column], actual.raw[column]))
                .map((column) => ({ column, expected: expected.cells[column], actual: actual.cells[column] }));
            if (columns.length > 0) {
                this.differences.push({ table: expected.table, expected, actual, columns });
            }
        }
        for (const actual of this.actual) {
            if (!taken.has(actual)) {
                this.differences.push({ table: actual.table, actual, columns: [] });
            }
        }
    }
}
const maxRounds = 200;
const maxCandidates = 100_000;
function columnsOf(expected, actual) {
    return [...new Set([...Object.keys(expected.cells), ...Object.keys(actual.raw)])];
}
export function groupBy(items, keyOf) {
    const groups = new Map();
    for (const item of items) {
        const key = keyOf(item);
        const group = groups.get(key) ?? [];
        group.push(item);
        groups.set(key, group);
    }
    return groups;
}
/** The columns in which any expected row hides something. */
function maskedColumns(rows) {
    return new Set(rows.flatMap(({ table, cells }) => Object.entries(cells)
        .filter(([, value]) => JSON.stringify(value)?.includes(hidden))
        .map(([column]) => `${table} ${column}`)));
}
function markLabels(text, notation, indexOf) {
    const parts = notation.parse(text);
    return parts.some(({ kind }) => kind === "id")
        ? parts.map((part) => (part.kind === "id" ? markOf(indexOf(part.label)) : partText(part, notation))).join("")
        : text;
}
function partText(part, notation) {
    // Which time it is does not tell rows apart: that would depend on how long the run took.
    return part.kind === "text" ? notation.escape(part.text) : `<${part.kind}>`;
}
function toNode({ table, cells }, masked, change) {
    const plain = Object.entries(cells)
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([column, value]) => [column, masked.has(`${table} ${column}`) ? hidden : mapText(value, change)]);
    const text = `${table} ${stableJson(Object.fromEntries(plain))}`.replace(/<(?:now|today|time)[^>]*>/g, "<time>");
    const template = text.split(mark).map((piece, index) => (index % 2 === 0 ? piece : Number(piece)));
    return { template, ids: [...new Set(template.filter((piece) => typeof piece === "number"))] };
}
function hash(pieces) {
    return createHash("sha1").update(pieces.join("\n")).digest("base64");
}
/** Colors IDs by where they occur until that tells no more of them apart, and returns the colors of the rows. */
function refine(nodes, settled) {
    let colors = new Map(settled);
    const linked = nodes.filter(({ ids }) => ids.some((id) => !settled.has(id)));
    const paint = ({ template }, self) => hash(template.map((piece) => (typeof piece === "string" ? piece : piece === self ? "@" : (colors.get(piece) ?? "?"))));
    for (let count = -1;;) {
        const seen = new Map();
        for (const node of linked) {
            for (const id of node.ids) {
                if (!settled.has(id)) {
                    const places = seen.get(id) ?? [];
                    places.push(paint(node, id));
                    seen.set(id, places);
                }
            }
        }
        const next = new Map(settled);
        for (const [id, places] of seen) {
            next.set(id, hash([colors.get(id) ?? "?", ...places.sort()]));
        }
        colors = next;
        const distinct = new Set(colors.values()).size;
        if (distinct === count) {
            return nodes.map((node) => paint(node));
        }
        count = distinct;
    }
}
/**
 * Orders the rows of each table by what is the same in every run, and numbers their IDs in that order. Tables whose rows
 * refer to others wait for those to be numbered.
 */
export function writtenRows(tables, ids, bindings) {
    const known = (index) => bindings.labelOf(idKey(ids[index].name, ids[index].raw));
    const all = tables.flat();
    const settled = new Map(ids.flatMap((_id, index) => (known(index) === undefined ? [] : [[index, known(index)]])));
    const nodes = all.map((row) => toNode(row, new Set(), (text) => text));
    const colors = new Map(refine(nodes, settled).map((color, index) => [all[index], color]));
    const idsOf = new Map(nodes.map((node, index) => [all[index], node.ids]));
    const sorted = new Map();
    const openReferences = (rows) => rows.filter((row) => {
        const own = keyText(row);
        return idsOf.get(row).some((index) => known(index) === undefined && !own.includes(markOf(index)));
    }).length;
    while (sorted.size < tables.length) {
        const waiting = tables.filter((rows) => !sorted.has(rows)).map((rows) => ({ rows, open: openReferences(rows) }));
        const { rows } = waiting.reduce((best, item) => (item.open < best.open ? item : best));
        const ordered = rows
            .map((row) => ({
            row,
            isNew: replaceMarks(keyText(row), (index) => known(index) ?? newKey).includes(newKey),
            key: replaceMarks(keyText(row), (index) => known(index) ?? ""),
            content: replaceMarks(stableJson(row.cells) ?? "", (index) => known(index) ?? ""),
            color: colors.get(row),
        }))
            .sort((left, right) => Number(left.isNew) - Number(right.isNew) ||
            left.key.localeCompare(right.key, "en", { numeric: true }) ||
            left.content.localeCompare(right.content, "en", { numeric: true }) ||
            left.color.localeCompare(right.color, "en"))
            .map(({ row }) => row);
        sorted.set(rows, ordered);
        for (const row of ordered) {
            replaceMarks(keyText(row), (index) => labelFor(ids[index], bindings));
        }
    }
    return tables.map((rows) => sorted.get(rows).map((row) => labelledCells(row, ids, bindings)));
}
const newKey = "\uFFFF";
function keyText({ key, cells }) {
    return key.map((column) => flowText(cells[column] ?? null)).join(" ");
}
function labelFor({ name, raw }, bindings) {
    const key = idKey(name, raw);
    let label = bindings.labelOf(key);
    for (let number = 1; label === undefined; number++) {
        if (bindings.keyOf(`${name}#${number}`) === undefined) {
            label = `${name}#${number}`;
            bindings.bind(label, key);
        }
    }
    return label;
}
/** The cells as a data file has them. */
export function labelledCells({ cells }, ids, bindings) {
    return mapText(cells, (text) => replaceMarks(text, (index) => labelFor(ids[index], bindings)));
}
