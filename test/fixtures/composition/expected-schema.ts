// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const __sdksmithStableJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => __sdksmithStableJson(item)).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${__sdksmithStableJson(object[key])}`).join(",")}}`;
};

export const __sdksmithUniqueItems = (items: unknown[], ctx: z.core.$RefinementCtx): void => {
  const seen = new Set<string>();
  for (const item of items) {
    const key = __sdksmithStableJson(item);
    if (seen.has(key)) {
      ctx.addIssue({ code: "custom", message: "Expected array items to be unique." });
      return;
    }
    seen.add(key);
  }
};

export const openApiMetadata = {
  info: {
    title: "Composition",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ColorSchema = /* @__PURE__ */ (() => (z.enum(["red", "green", "blue"])))();
export type Color = z.infer<typeof ColorSchema>;

export const DictionarySchema = /* @__PURE__ */ (() => (z.record(z.string(), z.int())))();
export type Dictionary = z.infer<typeof DictionarySchema>;

export const IdOrNameSchema = /* @__PURE__ */ (() => (z.union([z.string(), z.int()])))();
export type IdOrName = z.infer<typeof IdOrNameSchema>;

export const MixedSchema = /* @__PURE__ */ (() => (z.union([z.literal(1), z.literal("two"), z.literal(true)])))();
export type Mixed = z.infer<typeof MixedSchema>;

export const RoleSchema = /* @__PURE__ */ (() => (z.literal("admin")))();
export type Role = z.infer<typeof RoleSchema>;

export const TagsSchema = /* @__PURE__ */ (() => (z.array(z.string()).min(1).superRefine((items, ctx) => __sdksmithUniqueItems(items, ctx))))();
export type Tags = z.infer<typeof TagsSchema>;

export const TimestampedSchema = /* @__PURE__ */ (() => (z.object({
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().optional(),
})))();
export type Timestamped = z.infer<typeof TimestampedSchema>;
