// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { ItemBodyRequestBody, ItemIdParameter, ItemResponseResponse, TraceIdParameter } from "./schema";

export const createItemOperation = {
  operationId: "createItem",
  method: "post",
  path: "/items",
  security: [
    {
      OAuthAuth: ["items:write"],
    },
  ],
  request: {
    body: ItemBodyRequestBody,
  },
  responses: {
    "201": ItemResponseResponse,
  },
} as const;
export type CreateItemRequest = typeof createItemOperation.request;
export type CreateItemResponses = typeof createItemOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type CreateItemInput = NonNullable<z.output<typeof createItemOperation.request.body>>;

export const readItemOperation = /* @__PURE__ */ (() => ({
  operationId: "readItem",
  method: "get",
  path: "/items/{itemId}",
  security: [
    {
      ApiKeyAuth: [],
    },
  ],
  request: {
    params: z.object({
      itemId: ItemIdParameter,
    }),
    headers: z.object({
      "x-trace-id": TraceIdParameter,
    }),
  },
  responses: {
    "200": ItemResponseResponse,
  },
} as const))();
export type ReadItemRequest = typeof readItemOperation.request;
export type ReadItemResponses = typeof readItemOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ReadItemInput = z.output<typeof readItemOperation.request.params>;
