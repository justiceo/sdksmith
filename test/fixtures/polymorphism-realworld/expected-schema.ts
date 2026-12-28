// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const __sdksmithDiscriminator = <const S extends readonly z.ZodType[]>(key: string, branches: S, entries: [string, number][], fallback?: number): z.ZodType<z.output<S[number]>, z.input<S[number]>> => {
  const table = new Map(entries);
  return z.transform((value: z.input<S[number]>, ctx) => {
    const tag = value && typeof value === "object" && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    const index = (tag === undefined ? undefined : table.get(String(tag))) ?? fallback;
    if (index === undefined) {
      ctx.addIssue({ code: "custom", path: [key], message: "Missing or unknown discriminator." });
      return z.NEVER;
    }
    const parsed = branches[index]!.safeParse(value);
    if (parsed.success) return parsed.data as z.output<S[number]>;
    for (const issue of parsed.error.issues) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
    return z.NEVER;
  });
};

export const openApiMetadata = {
  info: {
    title: "Polymorphic Events API",
    version: "1.0.0",
  },
  openapi: "3.1.0",
} as const;

export const EventSchema = /* @__PURE__ */ (() => (__sdksmithDiscriminator("type", [z.lazy(() => UserCreatedEventSchema), z.lazy(() => UserDeletedEventSchema)], [["user.created",0],["UserCreatedEvent",0],["user.deleted",1],["UserDeletedEvent",1]], undefined)))();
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
