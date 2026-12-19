// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { EventSchema } from "./schema";

export const ingestEventOperation = /* @__PURE__ */ (() => ({
  operationId: "ingestEvent",
  method: "post",
  path: "/events",
  request: {
    body: EventSchema.optional(),
  },
  responses: {
    "202": {
      description: "Accepted",
    },
  },
} as const))();
export type IngestEventRequest = typeof ingestEventOperation.request;
export type IngestEventResponses = typeof ingestEventOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type IngestEventInput = Partial<NonNullable<z.output<typeof ingestEventOperation.request.body>>>;
