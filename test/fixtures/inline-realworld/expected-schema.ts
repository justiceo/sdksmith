// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Inline Checkout API",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const ErrorSchema = /* @__PURE__ */ (() => (z.object({
  message: z.string(),
})))();
export type Error = z.infer<typeof ErrorSchema>;
