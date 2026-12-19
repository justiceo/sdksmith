// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const __sdksmithOneOf = (value: unknown, ctx: z.core.$RefinementCtx, schemas: z.ZodType[]): void => {
  let matches = 0;
  for (const schema of schemas) {
    if (schema.safeParse(value).success) matches += 1;
  }
  if (matches !== 1) ctx.addIssue({ code: "custom", message: "Expected exactly one schema to match." });
};

export const openApiMetadata = {
  info: {
    title: "Polymorphic Events API",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const EventSchema = /* @__PURE__ */ (() => (z.unknown().superRefine((value, ctx) => __sdksmithOneOf(value, ctx, [z.lazy(() => UserCreatedEventSchema), z.lazy(() => UserDeletedEventSchema)])).pipe(z.union([z.lazy(() => UserCreatedEventSchema), z.lazy(() => UserDeletedEventSchema)]))))();
export type Event = z.infer<typeof EventSchema>;

export const SearchResultSchema = /* @__PURE__ */ (() => (z.union([z.lazy(() => UserCreatedEventSchema), z.object({
  cursor: z.string(),
})])))();
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const UserSchema = /* @__PURE__ */ (() => (z.object({
  email: z.email().optional(),
  id: z.string(),
})))();
export type User = z.infer<typeof UserSchema>;

export const UserCreatedEventSchema = /* @__PURE__ */ (() => (z.object({
  type: z.literal("user.created"),
  user: UserSchema,
})))();
export type UserCreatedEvent = z.infer<typeof UserCreatedEventSchema>;

export const UserDeletedEventSchema = /* @__PURE__ */ (() => (z.object({
  id: z.string(),
  type: z.literal("user.deleted"),
})))();
export type UserDeletedEvent = z.infer<typeof UserDeletedEventSchema>;
