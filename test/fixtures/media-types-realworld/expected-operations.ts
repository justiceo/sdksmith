// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { ImportResultSchema, JsonImportSchema } from "./schema";

export const importDocumentOperation = /* @__PURE__ */ (() => ({
  operationId: "importDocument",
  method: "post",
  path: "/imports",
  request: {
    body: JsonImportSchema.optional(),
  },
  responses: {
    "200": {
      description: "Imported",
      content: {
        "application/json": ImportResultSchema,
      },
    },
  },
} as const))();
export type ImportDocumentRequest = typeof importDocumentOperation.request;
export type ImportDocumentResponses = typeof importDocumentOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ImportDocumentInput = Partial<NonNullable<z.output<typeof importDocumentOperation.request.body>>>;
