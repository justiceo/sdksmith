// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Nullable Profile API",
    version: "1.0.0",
  },
  openapi: "3.0.3",
} as const;

export const ProfileSchema = /* @__PURE__ */ (() => (z.object({
  avatarUrl: z.url().nullable().optional(),
  displayName: z.string(),
  id: z.string(),
})))();
export type Profile = z.infer<typeof ProfileSchema>;

export const ProfilePatchSchema = /* @__PURE__ */ (() => (z.object({
  contact: z.union([z.email(), z.int()]).nullable().optional(),
  displayName: z.string().nullable().optional(),
  handle: z.union([z.string(), z.int()]).nullable().optional(),
  manager: ProfileSchema.nullable().optional(),
  stopSequences: z.union([z.string(), z.array(z.string())]).nullable().default(null),
  tags: z.array(z.string()).nullable().optional(),
  visibility: z.enum(["public", "private"]).nullable().optional(),
})))();
export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;
