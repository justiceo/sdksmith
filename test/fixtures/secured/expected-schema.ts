// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Secured",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ErrorSchema = /* @__PURE__ */ (() => (z.object({
  message: z.string(),
})))();
export type Error = z.infer<typeof ErrorSchema>;

export const ItemSchema = /* @__PURE__ */ (() => (z.object({
  id: z.string(),
  name: z.string(),
})))();
export type Item = z.infer<typeof ItemSchema>;

export const ItemCreateSchema = /* @__PURE__ */ (() => (z.object({
  name: z.string().describe("Shown to customers."),
  quantity: z.int().gte(1).optional(),
})))();
export type ItemCreate = z.infer<typeof ItemCreateSchema>;

export const ErrorResponse = {
  description: "Error",
  content: {
    "application/json": ErrorSchema,
  },
};

export const bearerSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ authorization: z.string().regex(new RegExp("^Bearer .+$")) }) })))();

export const sessionSecurity = /* @__PURE__ */ (() => (z.object({ cookies: z.object({ sid: z.string() }) })))();

export const signatureSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ "x-signature": z.string() }) })))();
