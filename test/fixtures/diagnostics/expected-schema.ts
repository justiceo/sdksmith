// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Diagnostics",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const EmptyObjectSchema = /* @__PURE__ */ (() => (z.record(z.string(), z.unknown())))();
export type EmptyObject = z.infer<typeof EmptyObjectSchema>;

export const OAuthAuthSecurity = /* @__PURE__ */ (() => (z.object({ headers: z.object({ authorization: z.string().regex(new RegExp("^Bearer .+$")) }) })))();
