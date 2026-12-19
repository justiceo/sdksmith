// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Refs",
    version: "1.0.0",
  },
  openapi: "3.0.3",
} as const;

export const NodeSchema: z.ZodTypeAny = /* @__PURE__ */ (() => (z.object({
  child: z.lazy(() => NodeSchema).optional(),
  value: z.string(),
})))();
export type Node = z.infer<typeof NodeSchema>;

export const PetSchema = /* @__PURE__ */ (() => (z.object({
  external: z.unknown().optional(),
  invalid: z.unknown().optional(),
  owner: z.lazy(() => UserSchema),
})))();
export type Pet = z.infer<typeof PetSchema>;

export const UserSchema = /* @__PURE__ */ (() => (z.object({
  id: z.string(),
})))();
export type User = z.infer<typeof UserSchema>;
