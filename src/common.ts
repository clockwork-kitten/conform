import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import { getNodeValue, parseTree, type Node, type ParseError } from "jsonc-parser";

export class ResolutionError extends Error {
  readonly classification = "fail";
  constructor(
    readonly reason: string,
    readonly completionState: "unsupported" | "compatibility-failure" = "compatibility-failure",
  ) {
    super(`${completionState}: ${reason}`);
  }
}

export function requireMatch(value: unknown, reason: string): asserts value {
  if (!value) throw new ResolutionError(reason);
}

export function offline<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof ResolutionError) throw error;
    throw new ResolutionError("missing or invalid local evidence");
  }
}

function uniqueKeys(node: Node) {
  if (node.type === "object") {
    const keys = node.children?.map(property => property.children?.[0].value) ?? [];
    requireMatch(new Set(keys).size === keys.length && !keys.includes("__proto__"),
      "ambiguous JSON input");
  }
  node.children?.forEach(uniqueKeys);
}

export function json(path: string, comments = false, strictKeys = false) {
  requireMatch(lstatSync(path).isFile(), "expected regular file");
  const text = readFileSync(path, "utf8");
  if (!comments && !strictKeys) return JSON.parse(text);
  const errors: ParseError[] = [];
  const tree = parseTree(text, errors, { allowTrailingComma: comments, disallowComments: !comments });
  requireMatch(tree && !errors.length, "invalid JSON input");
  uniqueKeys(tree);
  // Ajv's uniqueItems comparison expects ordinary objects, not null prototypes.
  return comments ? structuredClone(getNodeValue(tree)) : JSON.parse(text);
}

export function canonical(value: unknown): string {
  const result = canonicalize(value);
  requireMatch(result !== undefined, "invalid JSON input");
  return result;
}

export function hash(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

// Independent of tar metadata, install location, executable modes and enumeration order.
export function treeHash(root: string, packageRoot = true): string {
  const entries = readdirSync(root).sort().filter(name => packageRoot ? name !== "node_modules" : true);
  return hash(entries.map(name => {
    requireMatch(name !== "node_modules", "nested dependency directory");
    const path = join(root, name);
    const stat = lstatSync(path);
    requireMatch(stat.isDirectory() || stat.isFile(), "redirected package content");
    return [name, stat.isDirectory() ? treeHash(path, false) :
      createHash("sha256").update(readFileSync(path)).digest("hex")];
  }));
}

const require = createRequire(import.meta.url);
const canonicalize: typeof import("canonicalize").default = require("canonicalize");
function schemas() {
  const ajv = new Ajv2020({ strict: false });
  formats.default(ajv);
  for (const name of ["rule", "profile", "suppression", "policy", "fingerprint",
    "exception", "repository-policy", "baseline", "bundle", "lock"]) {
    ajv.addSchema(require(`@clockwork-kitten/crux/schemas/${name}`), name);
  }
  return ajv;
}

let validator: Ajv2020 | undefined;
export function validate<T>(schema: string, value: unknown): asserts value is T {
  validator ??= schemas();
  requireMatch(validator.validate(schema, value), `invalid ${schema}`);
}
