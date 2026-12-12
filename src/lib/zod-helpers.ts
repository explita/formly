import type { z } from "zod";
import { deepMergeDefaults, isPlainObject } from "./utils.js";

type Primitive = string | number | boolean | bigint | symbol | null | undefined;
type AtomicObject = Date | File | Blob | RegExp;

/**
 * Recursively makes all nested plain-object properties optional while leaving
 * primitives, arrays' inner elements mapped deeply, and atomic objects
 * (`Date`, `File`, `Blob`, `RegExp`) intact.
 *
 * @template T - The source type to make deeply partial.
 */
export type DeepPartial<T> = T extends Primitive | AtomicObject
  ? T
  : T extends Array<infer U>
    ? Array<DeepPartial<U>>
    : T extends Record<string, any>
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;

export function isZodSchema(schema: unknown): schema is z.ZodObject {
  return typeof schema === "object" && schema !== null && "def" in schema;
}

/**
 * Generates initial/default form values from a Zod object schema and optionally
 * deep-merges custom overrides on top.
 *
 * Evaluates `.default()` / `.prefault()` definitions, unwraps `optional`, `nullable`,
 * `nonoptional`, `readonly`, `catch`, `pipe`, and `lazy` wrappers (with cycle
 * protection), and falls back to `false` for booleans, single-item templates for
 * arrays, and `""` for scalar fields. Nested plain objects in `overrides` are
 * merged deeply, while arrays, `Date`, `File`, `Blob`, and defined primitives
 * (`""`, `0`, `false`, `null`) replace the generated value atomically.
 *
 * @template T - A Zod object schema type.
 * @param schema - The Zod object schema to derive defaults from.
 * @param overrides - Optional partial values to merge over the schema defaults.
 * @returns An initialized object matching `z.infer<T>`.
 *
 * @example
 * ```ts
 * const defaults = createDefaultValues(userSchema, {
 *   role: "admin",
 *   profile: { bio: "Hello" },
 * });
 * ```
 */
export function createDefaultValues<T extends z.ZodObject<any>>(
  schema?: T,
  overrides?: DeepPartial<z.infer<T>> | Record<string, any>,
): z.infer<T> {
  const result = schema ? buildDefaultObject(schema, new WeakSet()) : {};

  if (!overrides || !isPlainObject(overrides)) {
    return result as z.infer<T>;
  }

  return deepMergeDefaults(result, overrides) as z.infer<T>;
}

function buildDefaultObject(
  schema: z.ZodObject<any>,
  seen: WeakSet<object>,
): Record<string, any> {
  if (seen.has(schema)) return {};
  seen.add(schema);

  try {
    const result: Record<string, any> = {};
    const shape = schema.shape;

    for (const key in shape) {
      result[key] = getDefaultValue(shape[key], seen);
    }

    return result;
  } finally {
    seen.delete(schema);
  }
}

function getDefaultValue(field: z.ZodTypeAny, seen: WeakSet<object>): any {
  if (!field || typeof field !== "object") return "";
  const def = field.def as any;
  if (!def) return "";

  switch (def.type) {
    case "object":
      return buildDefaultObject(field as z.ZodObject<any>, seen);

    case "array":
      // safe recursion into array element type
      return [getDefaultValue(def.element, seen)];

    case "boolean":
      return false;

    case "default":
    case "prefault":
      return typeof def.defaultValue === "function"
        ? def.defaultValue()
        : def.defaultValue;

    case "string":
    case "number":
    case "bigint":
    case "date":
      return "";

    case "lazy": {
      if (seen.has(field)) return {};
      seen.add(field);
      try {
        const inner =
          typeof def.getter === "function" ? def.getter() : undefined;
        return inner ? getDefaultValue(inner, seen) : "";
      } finally {
        seen.delete(field);
      }
    }

    case "pipe":
      return def.in ? getDefaultValue(def.in, seen) : "";

    case "optional":
    case "nullable":
    case "nonoptional":
    case "readonly":
    case "catch":
      // unwrap and recurse
      return getDefaultValue(def.innerType, seen);

    default:
      return "";
  }
}

export function mapZodErrors(
  error?: z.ZodError["issues"],
): Record<string, string> {
  if (!error) return {};

  const result: Record<string, string> = {};

  for (const issue of error) {
    const path = issue.path
      .map((p) => (typeof p === "number" ? p : p.toString()))
      .join(".");
    result[path || "_root"] = issue.message;
  }

  return result;
}

export function isZodError(issues: any): issues is z.ZodError["issues"] {
  return (
    issues &&
    typeof issues === "object" &&
    Array.isArray(issues) &&
    issues.every((i: any) => "path" in i && "message" in i)
  );
}
