export function celHelperCode(keyword: string): string[] {
  return [
    String.raw`
import { parse as __sdksmithParseCel } from "@marcbachmann/cel-js";
type CelNumericNode = { integer?: boolean; fields?: Record<string,number>; items?: number; prefix?: number[]; extra?: number; branches?: number[]; patterns?: [string,number][]; dependencies?: [string,number][]; conditional?: [number,number,number] };
type CelRule = { rule: string; message?: string; messageExpression?: string; path: (string | number)[] };
${keyword} __sdksmithCel = (rules: CelRule[], types: CelNumericNode[], predicates: (() => z.ZodType)[]) => {
  const tests = rules.map(rule => ({
    ...rule, test: __sdksmithParseCel(rule.rule),
    describe: rule.messageExpression ? __sdksmithParseCel(rule.messageExpression) : undefined,
  }));
  const patterns = types.map(node => node.patterns?.map(([source, child]) => [new RegExp(source), child] as const));
  function convert(value: unknown, indices: Set<number>): unknown {
    const nodes: number[] = [];
    for (const index of indices) {
      const node = types[index];
      if (!node) continue;
      nodes.push(index);
      for (const child of node.branches ?? []) indices.add(child);
      if (node.conditional) {
        const [condition, yes, no] = node.conditional;
        indices.add(predicates[condition]!().safeParse(value).success ? yes : no);
      }
      if (value && typeof value === "object") {
        for (const [trigger, child] of node.dependencies ?? []) if (Object.hasOwn(value,trigger)) indices.add(child);
      }
    }
    if (!nodes.length || value == null) return value;
    if (typeof value === "number" && Number.isInteger(value) && nodes.some(index => types[index]!.integer)) return BigInt(value);
    if (Array.isArray(value)) return value.map((item, i) => convert(item, new Set(nodes.map(index => types[index]!.prefix?.[i] ?? types[index]!.items ?? -1))));
    if (typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      const children = new Set<number>();
      for (const index of nodes) {
        const node = types[index]!;
        let matched = false;
        if (node.fields && Object.hasOwn(node.fields,key)) {
          children.add(node.fields[key]!);
          matched = true;
        }
        for (const [pattern, child] of patterns[index] ?? []) if (pattern.test(key)) {
          children.add(child);
          matched = true;
        }
        if (!matched && node.extra !== undefined) children.add(node.extra);
      }
      return [key, convert(item, children)];
    }));
  }
  return (value: unknown, ctx: z.core.$RefinementCtx) => {
    const self = types.length ? convert(value, new Set([0])) : value;
    for (const rule of tests) {
      let message = rule.message ?? "Failed rule: " + rule.rule;
      try {
        if (rule.test({ self }) === true) continue;
      } catch {
        // Evaluation errors fail closed, just like a false result.
      }
      if (rule.describe) {
        try {
          const text = rule.describe({ self });
          if (typeof text === "string" && text.trim()) message = text;
        } catch {
          // Keep the static fallback when the diagnostic expression also fails.
        }
      }
      ctx.addIssue({code:"custom", message, path:rule.path});
    }
  };
};`,
  ];
}
