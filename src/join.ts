import { asRecord } from "./emit.js";
import { jsonEqual, pointerTo } from "./json.js";

/** One file of a split document: the name it is reported under, and its parsed contents. */
export interface JoinPart {
  file: string;
  document: unknown;
}

export interface JoinConflict {
  /** JSON pointer in the joined document. */
  path: string;
  message: string;
  /** The files that disagree, or the one file a problem is in. Empty when something is missing from all of them. */
  files: string[];
}

export interface JoinedDocument {
  document: Record<string, unknown>;
  /**
   * JSON pointer to the file that defined it, for every root key, tag, path, path-item key (an operation, say) and
   * component. Kept beside the document so that the document stays plain OpenAPI.
   */
  sources: Map<string, string>;
}

/** Every reason a set of files does not make one document, so that all of them can be fixed in one pass. */
export class JoinError extends Error {
  readonly conflicts: JoinConflict[];

  constructor(conflicts: JoinConflict[]) {
    const lines = conflicts.map(
      (conflict) => `  ${[...conflict.files, conflict.path].join(": ")}: ${conflict.message}`,
    );
    super(`The OpenAPI files do not join into one document:\n${lines.join("\n")}`);
    this.name = "JoinError";
    this.conflicts = conflicts;
  }
}

// The joined document's keys come out in this order whatever file each was in, so the bundle reads like a document
// written by hand; anything else (extensions) follows in the order first seen.
const rootKeyOrder = [
  "openapi",
  "$self",
  "info",
  "jsonSchemaDialect",
  "servers",
  "security",
  "tags",
  "externalDocs",
  "paths",
  "webhooks",
  "components",
];

interface JoinState {
  conflicts: JoinConflict[];
  sources: Map<string, string>;
}

/**
 * Joins the files of a document split by area into one document. Paths and components are merged; anything defined
 * twice must be defined the same way, and an operation may be defined once only.
 */
export function joinOpenApiDocuments(parts: JoinPart[]): JoinedDocument {
  const state: JoinState = { conflicts: [], sources: new Map() };
  const root: Record<string, unknown> = {};
  const tags: Record<string, unknown>[] = [];

  for (const part of parts) {
    // An empty file (a placeholder, or comments only) parses to null and adds nothing.
    if (part.document === null || part.document === undefined) {
      continue;
    }
    const document = asRecord(part.document);
    if (!document) {
      state.conflicts.push({ path: "#", message: "is not an OpenAPI object.", files: [part.file] });
      continue;
    }
    // Merging such a key would write to the prototype every object shares.
    const components = asRecord(document.components) ?? {};
    const merged = [document, document.paths, document.webhooks, components, ...Object.values(components)];
    if (merged.some((value) => Object.hasOwn(asRecord(value) ?? {}, "__proto__"))) {
      state.conflicts.push({ path: "#", message: "has a key named __proto__.", files: [part.file] });
      continue;
    }
    for (const [key, value] of Object.entries(document)) {
      const path = pointerTo("#", key);
      if (key === "tags") {
        joinTags(tags, value, part.file, state);
      } else if (key === "paths" || key === "webhooks") {
        joinPathItems(root, key, value, part.file, state);
      } else if (key === "components") {
        joinComponents(root, value, part.file, state);
      } else {
        joinValue(root, key, value, path, part.file, state);
      }
    }
  }

  if (parts.length === 0) {
    state.conflicts.push({ path: "#", message: "there are no files to join.", files: [] });
  } else {
    for (const key of ["openapi", "info"]) {
      if (root[key] === undefined) {
        state.conflicts.push({ path: pointerTo("#", key), message: "is not in any file.", files: [] });
      }
    }
  }
  if (state.conflicts.length > 0) {
    throw new JoinError(state.conflicts);
  }

  if (tags.length > 0) {
    root.tags = tags;
  }
  const ordered: Record<string, unknown> = {};
  for (const key of [...rootKeyOrder, ...Object.keys(root)]) {
    if (root[key] !== undefined && !Object.hasOwn(ordered, key)) {
      ordered[key] = root[key];
    }
  }
  return { document: ordered, sources: state.sources };
}

function childObject(parent: Record<string, unknown>, key: string): Record<string, unknown> {
  const known = asRecord(parent[key]);
  if (known) {
    return known;
  }
  const created: Record<string, unknown> = {};
  parent[key] = created;
  return created;
}

// A value that belongs to the document as a whole: stated once, or the same way each time.
function joinValue(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
  path: string,
  file: string,
  state: JoinState,
): void {
  if (!Object.hasOwn(target, key)) {
    target[key] = value;
    state.sources.set(path, file);
    return;
  }
  if (!jsonEqual(target[key], value)) {
    state.conflicts.push({
      path,
      message: "is defined differently in each file.",
      files: [state.sources.get(path) ?? "?", file],
    });
  }
}

function joinTags(tags: Record<string, unknown>[], value: unknown, file: string, state: JoinState): void {
  if (!Array.isArray(value)) {
    state.conflicts.push({ path: "#/tags", message: "must be a list.", files: [file] });
    return;
  }
  for (const item of value) {
    const tag = asRecord(item);
    if (!tag || typeof tag.name !== "string") {
      state.conflicts.push({ path: "#/tags", message: "has a tag without a name.", files: [file] });
      continue;
    }
    const index = tags.findIndex((known) => known.name === tag.name);
    if (index < 0) {
      state.sources.set(pointerTo("#/tags", tags.length), file);
      tags.push(tag);
    } else if (!jsonEqual(tags[index], tag)) {
      const path = pointerTo("#/tags", index);
      state.conflicts.push({
        path,
        message: `defines the tag "${tag.name}" differently in each file.`,
        files: [state.sources.get(path) ?? "?", file],
      });
    }
  }
}

// Two files may each add operations to one path, but an operation (or the path's shared parameters, summary or
// servers) has one definition: two would leave it unclear which a reader should trust.
function joinPathItems(
  root: Record<string, unknown>,
  key: "paths" | "webhooks",
  value: unknown,
  file: string,
  state: JoinState,
): void {
  const base = pointerTo("#", key);
  const items = asRecord(value);
  if (!items) {
    state.conflicts.push({ path: base, message: "must be an object.", files: [file] });
    return;
  }
  const target = childObject(root, key);
  for (const [name, item] of Object.entries(items)) {
    const path = pointerTo(base, name);
    const pathItem = asRecord(item);
    const known = asRecord(target[name]);
    if (!pathItem || (Object.hasOwn(target, name) && !known)) {
      joinValue(target, name, item, path, file, state);
      continue;
    }
    if (!known) {
      target[name] = {};
      state.sources.set(path, file);
    }
    const merged = target[name] as Record<string, unknown>;
    for (const [member, memberValue] of Object.entries(pathItem)) {
      const memberPath = pointerTo(path, member);
      if (Object.hasOwn(merged, member)) {
        state.conflicts.push({
          path: memberPath,
          message: "is defined in both files.",
          files: [state.sources.get(memberPath) ?? "?", file],
        });
        continue;
      }
      merged[member] = memberValue;
      state.sources.set(memberPath, file);
    }
  }
}

function joinComponents(root: Record<string, unknown>, value: unknown, file: string, state: JoinState): void {
  const sections = asRecord(value);
  if (!sections) {
    state.conflicts.push({ path: "#/components", message: "must be an object.", files: [file] });
    return;
  }
  const target = childObject(root, "components");
  for (const [section, members] of Object.entries(sections)) {
    const sectionPath = pointerTo("#/components", section);
    const named = asRecord(members);
    const known = asRecord(target[section]);
    // An extension under components (x-...) is one value, not a map of names.
    if (!named || section.startsWith("x-") || (Object.hasOwn(target, section) && !known)) {
      joinValue(target, section, members, sectionPath, file, state);
      continue;
    }
    const merged = childObject(target, section);
    for (const [name, member] of Object.entries(named)) {
      joinValue(merged, name, member, pointerTo(sectionPath, name), file, state);
    }
  }
}
