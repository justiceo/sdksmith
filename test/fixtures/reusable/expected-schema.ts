// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Reusable",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ItemSchema = /* @__PURE__ */ (() => (z.object({
  id: z.string(),
  name: z.string(),
})))();
export type Item = z.infer<typeof ItemSchema>;

export const TraceHeaderHeader = /* @__PURE__ */ (() => (z.string().optional()))();

export const ItemIdParameter = /* @__PURE__ */ (() => (z.string()))();

export const TraceIdParameter = /* @__PURE__ */ (() => (z.string().optional()))();

export const ItemBodyRequestBody = ItemSchema;

export const ItemResponseResponse = /* @__PURE__ */ (() => ({
  description: "Item response",
  headers: z.object({
    "x-trace-id": TraceHeaderHeader,
  }),
  content: {
    "application/json": ItemSchema,
  },
}))();

export const ApiKeyAuthSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ "x-api-key": z.string() }) })))();

export const OAuthAuthSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ authorization: z.string().regex(new RegExp("^Bearer .+$")) }) })))();
