// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Versions",
    version: "1.0.0",
  },
  openapi: "3.0.3",
} as const;

export const BadExclusiveSchema = /* @__PURE__ */ (() => (z.number().gt(1)))();
export type BadExclusive = z.infer<typeof BadExclusiveSchema>;

export const IncompatibleTypeArraySchema = /* @__PURE__ */ (() => (z.string().nullable()))();
export type IncompatibleTypeArray = z.infer<typeof IncompatibleTypeArraySchema>;

export const LegacyExclusiveSchema = /* @__PURE__ */ (() => (z.int().gt(1).lt(10)))();
export type LegacyExclusive = z.infer<typeof LegacyExclusiveSchema>;

export const LegacyNullableSchema = /* @__PURE__ */ (() => (z.string().nullable()))();
export type LegacyNullable = z.infer<typeof LegacyNullableSchema>;
