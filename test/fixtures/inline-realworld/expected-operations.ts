// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const createOrderOperation = /* @__PURE__ */ (() => ({
  operationId: "createOrder",
  method: "post",
  path: "/orders",
  request: {
    body: z.object({
      customer: z.object({
      email: z.email(),
      metadata: z.record(z.string(), z.string()).optional(),
    }),
      items: z.array(z.object({
      quantity: z.int().gte(1),
      sku: z.string(),
    })).min(1),
    }),
  },
  responses: {
    "201": {
      description: "Created",
      content: {
        "application/json": z.object({
          id: z.string(),
          status: z.enum(["accepted", "queued"]),
        }),
      },
    },
  },
} as const))();
export type CreateOrderRequest = typeof createOrderOperation.request;
export type CreateOrderResponses = typeof createOrderOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type CreateOrderInput = NonNullable<z.output<typeof createOrderOperation.request.body>>;
