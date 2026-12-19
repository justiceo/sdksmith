// AUTO-GENERATED FILE. DO NOT EDIT.

import * as z from "zod";

export const openApiMetadata = {
  info: {
    title: "Primitives",
    version: "1.0.0",
  },
  openapi: "3.0.3",
} as const;

export const ActiveSchema = /* @__PURE__ */ (() => (z.boolean()))();
export type Active = z.infer<typeof ActiveSchema>;

export const AgeSchema = /* @__PURE__ */ (() => (z.int().gte(0)))();
export type Age = z.infer<typeof AgeSchema>;

export const AnythingSchema = /* @__PURE__ */ (() => (z.null()))();
export type Anything = z.infer<typeof AnythingSchema>;

export const BinarySchema = /* @__PURE__ */ (() => (z.string()))();
export type Binary = z.infer<typeof BinarySchema>;

export const ByteSchema = /* @__PURE__ */ (() => (z.base64()))();
export type Byte = z.infer<typeof ByteSchema>;

export const DoubleSchema = /* @__PURE__ */ (() => (z.float64()))();
export type Double = z.infer<typeof DoubleSchema>;

export const DurationSchema = /* @__PURE__ */ (() => (z.iso.duration()))();
export type Duration = z.infer<typeof DurationSchema>;

export const EmailSchema = /* @__PURE__ */ (() => (z.email().max(255)))();
export type Email = z.infer<typeof EmailSchema>;

export const FloatSchema = /* @__PURE__ */ (() => (z.float32()))();
export type Float = z.infer<typeof FloatSchema>;

export const HostnameSchema = /* @__PURE__ */ (() => (z.hostname()))();
export type Hostname = z.infer<typeof HostnameSchema>;

export const IdnEmailSchema = /* @__PURE__ */ (() => (z.stringFormat("idn-email", /^[^\s@]+@[^\s@]+\.[^\s@]+$/u)))();
export type IdnEmail = z.infer<typeof IdnEmailSchema>;

export const IdnHostnameSchema = /* @__PURE__ */ (() => (z.stringFormat("idn-hostname", /^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?)*$/u)))();
export type IdnHostname = z.infer<typeof IdnHostnameSchema>;

export const Int32Schema = /* @__PURE__ */ (() => (z.int32()))();
export type Int32 = z.infer<typeof Int32Schema>;

export const Int64Schema = /* @__PURE__ */ (() => (z.int()))();
export type Int64 = z.infer<typeof Int64Schema>;

export const Ipv4Schema = /* @__PURE__ */ (() => (z.ipv4()))();
export type Ipv4 = z.infer<typeof Ipv4Schema>;

export const Ipv6Schema = /* @__PURE__ */ (() => (z.ipv6()))();
export type Ipv6 = z.infer<typeof Ipv6Schema>;

export const IriSchema = /* @__PURE__ */ (() => (z.stringFormat("iri", /^[A-Za-z][A-Za-z0-9+.-]*:\S*$/u)))();
export type Iri = z.infer<typeof IriSchema>;

export const IriReferenceSchema = /* @__PURE__ */ (() => (z.stringFormat("iri-reference", /^\S*$/u)))();
export type IriReference = z.infer<typeof IriReferenceSchema>;

export const JsonPointerSchema = /* @__PURE__ */ (() => (z.stringFormat("json-pointer", /^(?:\/(?:[^~/]|~0|~1)*)*$/)))();
export type JsonPointer = z.infer<typeof JsonPointerSchema>;

export const PasswordSchema = /* @__PURE__ */ (() => (z.string()))();
export type Password = z.infer<typeof PasswordSchema>;

export const RatingSchema = /* @__PURE__ */ (() => (z.number().gt(0).lte(5)))();
export type Rating = z.infer<typeof RatingSchema>;

export const RegexSchema = /* @__PURE__ */ (() => (z.string().refine((value) => { try { new RegExp(value); return true; } catch { return false; } }, "Invalid regular expression")))();
export type Regex = z.infer<typeof RegexSchema>;

export const RelativeJsonPointerSchema = /* @__PURE__ */ (() => (z.stringFormat("relative-json-pointer", /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/)))();
export type RelativeJsonPointer = z.infer<typeof RelativeJsonPointerSchema>;

export const SlugSchema = /* @__PURE__ */ (() => (z.string().min(3).regex(new RegExp("^[a-z0-9-]+$"))))();
export type Slug = z.infer<typeof SlugSchema>;

export const TimeSchema = /* @__PURE__ */ (() => (z.iso.time()))();
export type Time = z.infer<typeof TimeSchema>;

export const UnknownFormatSchema = /* @__PURE__ */ (() => (z.string()))();
export type UnknownFormat = z.infer<typeof UnknownFormatSchema>;

export const UriReferenceSchema = /* @__PURE__ */ (() => (z.stringFormat("uri-reference", /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s]*$|^[^\s:]*$|^\/[^\s]*$|^[^\s]*\?[^\s]*$|^[^\s]*#[^\s]*$/)))();
export type UriReference = z.infer<typeof UriReferenceSchema>;

export const UriTemplateSchema = /* @__PURE__ */ (() => (z.stringFormat("uri-template", /^(?:[^{}]|\{[^{}]*\})*$/)))();
export type UriTemplate = z.infer<typeof UriTemplateSchema>;
