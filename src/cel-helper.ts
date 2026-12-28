export function celHelperCode(keyword: string): string[] {
  return [
    String.raw`
import { parse as __sdksmithParseCel } from "@marcbachmann/cel-js";
type CelNumericNode = { integer?: boolean; fields?: Record<string,number>; items?: number; prefix?: number[]; extra?: number; branches?: number[] };
type CelRule = { rule: string; message?: string; messageExpression?: string; path: (string | number)[] };
${keyword} __sdksmithCel = (rules: CelRule[], types: CelNumericNode[]) => {
  const tests = rules.map(rule => ({
    ...rule, test: __sdksmithParseCel(rule.rule),
    describe: rule.messageExpression ? __sdksmithParseCel(rule.messageExpression) : undefined,
  }));
  function convert(value: unknown, indices: Set<number>): unknown {
    for (const index of indices) for (const child of types[index]?.branches ?? []) indices.add(child);
    const nodes = [...indices].map(index => types[index]).filter((node): node is CelNumericNode => !!node);
    if (!nodes.length || value == null) return value;
    if (typeof value === "number" && Number.isInteger(value) && nodes.some(node => node.integer)) return BigInt(value);
    if (Array.isArray(value)) return value.map((item, i) => convert(item, new Set(nodes.map(node => node.prefix?.[i] ?? node.items ?? -1))));
    if (typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      const children = nodes.map(node => node.fields && Object.hasOwn(node.fields,key) ? node.fields[key]! : node.extra ?? -1);
      return [key, convert(item, new Set(children))];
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
