// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { CategorySchema } from "./schema";

export const getCategoryOperation = /* @__PURE__ */ (() => ({
  operationId: "getCategory",
  method: "get",
  path: "/categories/{id}",
  request: {
    params: z.object({
      id: z.string(),
    }),
  },
  responses: {
    "200": {
      description: "Category",
      content: {
        "application/json": CategorySchema,
      },
    },
  },
} as const))();
export type GetCategoryRequest = typeof getCategoryOperation.request;
export type GetCategoryResponses = typeof getCategoryOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type GetCategoryInput = z.output<typeof getCategoryOperation.request.params>;
