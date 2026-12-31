export type TimeUnit = "s" | "ms";
export interface TimeSpec {
    base: "now" | "today";
    /** Milliseconds from the run. */
    offset: number;
    /** The unit of a number since 1970; text when absent. */
    unit?: TimeUnit;
}
/** What a string in a data file is made of. */
export type Part = {
    kind: "text";
    text: string;
} | {
    kind: "id";
    name: string;
    label: string;
} | {
    kind: "time";
    time: TimeSpec;
} | {
    kind: "any";
};
/**
 * How data files spell values that differ between runs: `orders#1`, `<now+1h>` and `<any>`, alone or inside text. A
 * backslash before the `#` or the `<` makes it plain text.
 */
export declare class Notation {
    private readonly pattern;
    /** `names` are the tables that IDs may be named after. */
    constructor(names: Iterable<string>);
    parse(text: string): Part[];
    /** Spells text that is not to be read as a placeholder. */
    escape(text: string): string;
}
/** The period in which `<now>` falls. */
export interface TimeSpan {
    start: number;
    end: number;
}
/** Spells a time relative to the run, or returns undefined when it has no plain relation to it. */
export declare function relativeTime(time: number, span: TimeSpan, unit?: TimeUnit): string | undefined;
export declare const isoTime: RegExp;
/** The moments that text may mean: without a zone, it may be UTC or local. */
export declare function timesOf(text: string): number[];
/** The unit of a number that may count from 1970, by its size: 2001 to 2286. */
export declare function epochUnit(value: number): TimeUnit | undefined;
/** Whether a stored value is the time a placeholder stands for. */
export declare function isTime(value: string, { base, offset, unit }: TimeSpec, span: TimeSpan): boolean;
