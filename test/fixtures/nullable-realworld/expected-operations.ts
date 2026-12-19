// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";
import { ProfilePatchSchema, ProfileSchema } from "./schema";

export const updateProfileOperation = /* @__PURE__ */ (() => ({
  operationId: "updateProfile",
  method: "patch",
  path: "/profiles/{id}",
  request: {
    params: z.object({
      id: z.string(),
    }),
    body: ProfilePatchSchema.optional(),
  },
  responses: {
    "200": {
      description: "Profile",
      content: {
        "application/json": ProfileSchema,
      },
    },
  },
} as const))();
export type UpdateProfileRequest = typeof updateProfileOperation.request;
export type UpdateProfileResponses = typeof updateProfileOperation.responses;
/** Path parameters, query and body merged, as parsed. */
export type UpdateProfileInput = z.output<typeof updateProfileOperation.request.params> & Partial<NonNullable<z.output<typeof updateProfileOperation.request.body>>>;
