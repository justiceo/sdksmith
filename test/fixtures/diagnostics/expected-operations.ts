// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const missingPathParamOperation = /* @__PURE__ */ (() => ({
  operationId: "missingPathParam",
  method: "get",
  path: "/missing/{userId}",
  request: {
    params: z.object({
      unused: z.string(),
    }),
    serialization: [
      {
        "in": "path",
        name: "unused",
        style: "label",
      },
    ],
  },
  responses: {
    "200": {
      description: "linked",
    },
  },
} as const))();
export type MissingPathParamRequest = typeof missingPathParamOperation.request;
export type MissingPathParamResponses = typeof missingPathParamOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type MissingPathParamInput = z.output<typeof missingPathParamOperation.request.params>;

export const noResponsesOperation = {
  operationId: "noResponses",
  method: "get",
  path: "/no-responses",
  request: {},
  responses: {},
} as const;
export type NoResponsesRequest = typeof noResponsesOperation.request;
export type NoResponsesResponses = typeof noResponsesOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type NoResponsesInput = Record<string, never>;

export const uploadOperation = /* @__PURE__ */ (() => ({
  operationId: "upload",
  method: "post",
  path: "/upload",
  security: [
    {
      MissingAuth: [],
    },
    {
      OAuthAuth: ["unknown"],
    },
  ],
  request: {
    query: z.object({
      filter: z.string().optional(),
    }),
    serialization: [
      {
        "in": "query",
        name: "filter",
        style: "deepObject",
      },
    ],
  },
  responses: {},
} as const))();
export type UploadRequest = typeof uploadOperation.request;
export type UploadResponses = typeof uploadOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UploadInput = z.output<typeof uploadOperation.request.query>;
