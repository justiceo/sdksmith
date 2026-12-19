// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { ErrorResponse, ItemCreateSchema, ItemSchema } from "./schema";

export const feedGetOperation = /* @__PURE__ */ (() => ({
  operationId: "feedGet",
  method: "get",
  path: "/feed",
  security: [
    {},
    {
      session: [],
    },
  ],
  request: {},
  responses: {
    "200": {
      description: "The feed",
      content: {
        "application/json": z.object({
          personal: z.boolean(),
        }),
      },
    },
  },
} as const))();
export type FeedGetRequest = typeof feedGetOperation.request;
export type FeedGetResponses = typeof feedGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type FeedGetInput = Record<string, never>;

export const healthOperation = /* @__PURE__ */ (() => ({
  operationId: "health",
  method: "get",
  path: "/health",
  request: {},
  responses: {
    "200": {
      description: "OK",
      content: {
        "application/json": z.object({
          ok: z.boolean(),
        }),
      },
    },
  },
} as const))();
export type HealthRequest = typeof healthOperation.request;
export type HealthResponses = typeof healthOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type HealthInput = Record<string, never>;

export const paymentHookOperation = /* @__PURE__ */ (() => ({
  operationId: "paymentHook",
  method: "post",
  path: "/hooks/payments",
  security: [
    {
      signature: [],
    },
  ],
  request: {
    body: z.object({
      event: z.string(),
    }),
  },
  responses: {
    "204": {
      description: "Received",
    },
  },
} as const))();
export type PaymentHookRequest = typeof paymentHookOperation.request;
export type PaymentHookResponses = typeof paymentHookOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type PaymentHookInput = NonNullable<z.output<typeof paymentHookOperation.request.body>>;

export const itemCreateOperation = {
  operationId: "itemCreate",
  method: "post",
  path: "/items",
  security: [
    {
      bearer: ["items.write"],
    },
    {
      bearer: ["items.admin"],
    },
  ],
  request: {
    body: ItemCreateSchema,
  },
  responses: {
    "201": {
      description: "Created",
      content: {
        "application/json": ItemSchema,
      },
    },
  },
} as const;
export type ItemCreateRequest = typeof itemCreateOperation.request;
export type ItemCreateResponses = typeof itemCreateOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ItemCreateInput = NonNullable<z.output<typeof itemCreateOperation.request.body>>;

export const itemGetOperation = /* @__PURE__ */ (() => ({
  operationId: "itemGet",
  method: "get",
  path: "/items/{itemId}",
  security: [
    {
      bearer: ["items.read"],
    },
    {
      session: [],
    },
  ],
  request: {
    params: z.object({
      itemId: z.string().regex(new RegExp("^it_[a-z0-9]+$")),
    }),
  },
  responses: {
    "200": {
      description: "The item",
      content: {
        "application/json": ItemSchema,
      },
    },
    "default": ErrorResponse,
  },
} as const))();
export type ItemGetRequest = typeof itemGetOperation.request;
export type ItemGetResponses = typeof itemGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ItemGetInput = z.output<typeof itemGetOperation.request.params>;

export const oauthTokenOperation = /* @__PURE__ */ (() => ({
  operationId: "oauthToken",
  method: "post",
  path: "/oauth/token",
  request: {},
  responses: {
    "200": {
      description: "Token",
      content: {
        "application/json": z.object({
          access_token: z.string(),
        }),
      },
    },
  },
} as const))();
export type OauthTokenRequest = typeof oauthTokenOperation.request;
export type OauthTokenResponses = typeof oauthTokenOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type OauthTokenInput = Record<string, never>;

export const thingGetOperation = /* @__PURE__ */ (() => ({
  operationId: "thingGet",
  method: "get",
  path: "/things/{id}",
  request: {
    params: z.object({
      id: z.string(),
    }),
    query: z.object({
      id: z.string().optional(),
    }),
  },
  responses: {
    "204": {
      description: "Seen",
    },
  },
} as const))();
export type ThingGetRequest = typeof thingGetOperation.request;
export type ThingGetResponses = typeof thingGetOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type ThingGetInput = { [K in keyof z.output<typeof thingGetOperation.request.params> as K extends "id" ? "path_id" : K]: z.output<typeof thingGetOperation.request.params>[K] } & { [K in keyof z.output<typeof thingGetOperation.request.query> as K extends "id" ? "query_id" : K]: z.output<typeof thingGetOperation.request.query>[K] };
