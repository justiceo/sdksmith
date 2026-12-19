// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const __sdksmithStableJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => __sdksmithStableJson(item)).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${__sdksmithStableJson(object[key])}`).join(",")}}`;
};

export const openApiMetadata = {
  info: {
    title: "Defaults",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ConstValueSchema = /* @__PURE__ */ (() => (z.literal("ready")))();
export type ConstValue = z.infer<typeof ConstValueSchema>;

export const EnumBadDefaultSchema = /* @__PURE__ */ (() => (z.enum(["small", "medium", "large"])))();
export type EnumBadDefault = z.infer<typeof EnumBadDefaultSchema>;

export const EnumDefaultSchema = /* @__PURE__ */ (() => (z.enum(["small", "medium", "large"]).default("medium")))();
export type EnumDefault = z.infer<typeof EnumDefaultSchema>;

export const IntegerBadDefaultSchema = /* @__PURE__ */ (() => (z.int()))();
export type IntegerBadDefault = z.infer<typeof IntegerBadDefaultSchema>;

export const NullableDefaultSchema = /* @__PURE__ */ (() => (z.string().nullable().default(null)))();
export type NullableDefault = z.infer<typeof NullableDefaultSchema>;

export const ObjectLiteralEnumSchema = /* @__PURE__ */ (() => (z.custom((value) => __sdksmithStableJson(value) === "{\"kind\":\"fixed\"}")))();
export type ObjectLiteralEnum = z.infer<typeof ObjectLiteralEnumSchema>;

export const StringWithDefaultSchema = /* @__PURE__ */ (() => (z.string().default("active")))();
export type StringWithDefault = z.infer<typeof StringWithDefaultSchema>;
