import { Path } from "../types/path.js";

/**
 * Combines multiple class names into a single string.
 * This function takes an array of class names and returns a single string
 * with all the class names combined, separated by spaces.
 * It filters out any falsey values (null, undefined, etc.) before joining.
 *
 * @param {string[]} classes - An array of class names to combine.
 * @returns {string} A single string with all the class names combined.
 */
export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function multiPathError<T>(
  paths: Path<T>[],
  message: string,
): Partial<Record<Path<T>, string>> {
  return paths.reduce(
    (acc, path) => {
      acc[path] = message;
      return acc;
    },
    {} as Partial<Record<Path<T>, string>>,
  );
}

export function mapErrors(
  obj: Record<string, any>,
  path = "",
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const key in obj) {
    const value = obj[key];
    const currentPath = path ? `${path}.${key}` : key;

    if (Array.isArray(value)) {
      value.forEach((item: any, i: number) => {
        // graceful fallback for _index or broken items
        const index =
          item && typeof item === "object" && "_index" in item
            ? item._index
            : i;

        if (item && typeof item === "object" && !Array.isArray(item)) {
          const keys = Object.keys(item);
          const hasOtherKeys = keys.some(
            (k) => k !== "_index" && k !== "error",
          );

          if (hasOtherKeys) {
            // nested object or keyed structure
            for (const subKey in item) {
              if (subKey === "_index") continue;
              result[`${currentPath}.${index}.${subKey}`] = String(
                item[subKey],
              );
            }
          } else if ("error" in item) {
            // simple indexed error: { _index, error }
            result[`${currentPath}.${index}`] = String(item.error);
          } else {
            // empty or malformed object
            result[`${currentPath}.${index}`] = "Invalid value";
          }
        } else if (item != null && item !== "") {
          // primitive value (string, number, etc.)
          result[`${currentPath}.${index}`] = String(item);
        } else {
          // null, undefined, or empty
          result[`${currentPath}.${index}`] = "Invalid value";
        }
      });
    } else if (value && typeof value === "object") {
      // nested object
      Object.assign(result, mapErrors(value, currentPath));
    } else {
      // primitive (string, number, etc.)
      result[currentPath] = String(value);
    }
  }

  return result;
}

export function flattenFormValues<T extends any>(obj: T, prefix = "") {
  const result: Record<string, any> = {};

  for (const key in obj) {
    const value = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;

    if (Array.isArray(value)) {
      if (value.length === 0) {
        // always include the array itself
        result[path] = [];
      } else {
        value.forEach((item, index) => {
          if (typeof item === "object" && item !== null) {
            Object.assign(result, flattenFormValues(item, `${path}.${index}`));
          } else {
            result[`${path}.${index}`] = item;
          }
        });
      }
    } else if (
      typeof value === "object" &&
      !(value instanceof Date) &&
      value !== null
    ) {
      Object.assign(result, flattenFormValues(value, path));
    } else {
      result[path] = value;
    }
  }

  return result;
}

export function nestFormValues<T extends any>(flat: T): T {
  const result: any = {};

  for (const key in flat) {
    const parts = key.split("."); // split by dot
    let current = result;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];

      // If part is numeric (array index)
      const arrayIndex = Number(part);
      const isLast = i === parts.length - 1;

      if (!isNaN(arrayIndex) && Number.isInteger(arrayIndex)) {
        // ensure current is an array
        if (!Array.isArray(current)) current = [];
        if (current[arrayIndex] === undefined) current[arrayIndex] = {};
        if (isLast) {
          current[arrayIndex] = flat[key];
        } else {
          current = current[arrayIndex];
        }
      } else {
        // normal object key
        if (isLast) {
          current[part] = flat[key];
        } else {
          if (
            current[part] === undefined ||
            typeof current[part] !== "object"
          ) {
            // check if next part is numeric to pre-create array
            const nextPart = parts[i + 1];
            current[part] = !isNaN(Number(nextPart)) ? [] : {};
          }
          current = current[part];
        }
      }
    }
  }

  return result;
}

/**
 * Merges two value trees. The first argument (`primary`) wins unless its value
 * is "empty" (undefined / null / ""), in which case the second argument
 * (`secondary`) is used as a fallback.
 *
 * Arrays are treated as atomic — the primary side's array is used wholesale.
 * This is important for draft restore: `flattenFormValues` encodes an empty
 * array as `path: []` and a non-empty array as `path.0`, `path.1`, … (no
 * `path` key). Merging those two encodings element-wise could otherwise produce
 * a result containing both forms, letting the empty `path: []` marker clobber
 * the saved entries (e.g. tags added to a draft wiped by the default's empty
 * `tags: []`), or leaking fallback tail elements into a shorter primary array.
 */
function isValueEmpty(val: any, baselineVal?: any): boolean {
  if (val === undefined || val === null || val === "") {
    return true;
  }
  if (baselineVal !== undefined && areFlatValuesEqual(val, baselineVal)) {
    return true;
  }
  return false;
}

/**
 * Deep-merges two value trees (`primary` over `secondary`).
 * When `primary` has an empty/untouched value (or matches `baseline`), `secondary`
 * is used as a fallback.
 *
 * Arrays are treated as atomic — the primary side's array is used wholesale.
 * This is important for draft restore: `flattenFormValues` encodes an empty
 * array as `path: []` and a non-empty array as `path.0`, `path.1`, … (no
 * `path` key). Merging those two encodings element-wise could otherwise produce
 * a result containing both forms, letting the empty `path: []` marker clobber
 * the saved entries (e.g. tags added to a draft wiped by the default's empty
 * `tags: []`), or leaking fallback tail elements into a shorter primary array.
 */
export function mergeValues<T extends any>(
  primary: T,
  secondary: T,
  baseline?: any,
): T {
  const isPrimaryEmpty = isValueEmpty(primary, baseline);
  const isSecondaryEmpty = isValueEmpty(secondary, baseline);

  // If primary is empty/untouched and secondary has a real non-empty value, secondary wins.
  if (isPrimaryEmpty && !isSecondaryEmpty) {
    return (secondary ?? primary) as T;
  }
  // If primary is empty/untouched and secondary is also empty/untouched, fallback.
  if (isPrimaryEmpty) {
    return (secondary ?? primary) as T;
  }

  // Deep-merge plain objects (arrays and Dates are atomic).
  if (
    typeof primary === "object" &&
    !Array.isArray(primary) &&
    !(primary instanceof Date)
  ) {
    const secondaryObj =
      typeof secondary === "object" &&
      !Array.isArray(secondary) &&
      !(secondary instanceof Date) &&
      secondary !== null
        ? (secondary as Record<string, any>)
        : {};
    const baselineObj =
      typeof baseline === "object" &&
      !Array.isArray(baseline) &&
      !(baseline instanceof Date) &&
      baseline !== null
        ? (baseline as Record<string, any>)
        : {};

    const result: Record<string, any> = {};
    const keys = new Set([
      ...Object.keys(primary as Record<string, any>),
      ...Object.keys(secondaryObj),
      ...Object.keys(baselineObj),
    ]);
    for (const key of keys) {
      result[key] = mergeValues(
        (primary as Record<string, any>)[key],
        secondaryObj[key],
        baselineObj[key],
      );
    }
    return result as T;
  }

  // Scalar (non-empty), array, or Date → primary wins wholesale.
  return primary;
}

export function determineDirtyFields<T extends any>(
  defaultValues: T,
  saved: T,
): T {
  const flattenDefaultValues = flattenFormValues(defaultValues);
  const flattenSaved = flattenFormValues(saved);

  const result: Record<string, any> = {};

  // Get all unique keys from both objects
  const allKeys = new Set([
    ...Object.keys(flattenDefaultValues),
    ...Object.keys(flattenSaved),
  ]);

  for (const key of allKeys) {
    const savedValue = flattenSaved[key];
    const defaultValue = flattenDefaultValues[key];

    if (areFlatValuesEqual(savedValue, defaultValue)) continue;

    result[key] = true;
  }

  return result as T;
}

/**
 * Extracts ONLY the user-modified (dirty) values from formValues compared to initialValues.
 *
 * Arrays with any modified/added/removed elements are included wholly to preserve atomic array integrity.
 * Untouched defaults and unmodified scalar fields are excluded.
 */
export function extractDirtyValues(
  formValues: Record<string, any>,
  initialValues: Record<string, any>,
  dirtyFields?: Record<string, boolean>,
): Record<string, any> {
  const flatInitial = flattenFormValues(initialValues || {});
  const dirtyFlat: Record<string, any> = {};

  // Find all array prefixes where at least one element/field is dirty
  const dirtyArrayPrefixes = new Set<string>();

  const allKeys = new Set([
    ...Object.keys(formValues || {}),
    ...Object.keys(flatInitial),
  ]);

  for (const key of allKeys) {
    const currentVal = formValues?.[key];
    const initialVal = flatInitial[key];

    const isFieldDirty =
      dirtyFields?.[key] || !areFlatValuesEqual(currentVal, initialVal);

    if (isFieldDirty) {
      // Check if key belongs to an array (e.g., "items.0.price" -> prefix "items")
      const arrayMatch = key.match(/^(.+?)\.\d+(\..+)?$/);
      if (arrayMatch) {
        dirtyArrayPrefixes.add(arrayMatch[1]);
      } else if (currentVal !== undefined) {
        dirtyFlat[key] = currentVal;
      }
    }
  }

  // For any dirty array prefix, include all current elements belonging to that array
  if (dirtyArrayPrefixes.size > 0) {
    for (const key of Object.keys(formValues || {})) {
      for (const prefix of dirtyArrayPrefixes) {
        if (key === prefix || key.startsWith(`${prefix}.`)) {
          dirtyFlat[key] = formValues[key];
        }
      }
    }
  }

  return nestFormValues(dirtyFlat);
}

export function areFlatValuesEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (Number.isNaN(a) && Number.isNaN(b)) return true;

  if (a instanceof Date && b instanceof Date) {
    return a.getTime() === b.getTime();
  }

  if (a instanceof RegExp && b instanceof RegExp) {
    return a.source === b.source && a.flags === b.flags;
  }

  if (typeof File !== "undefined" && a instanceof File && b instanceof File) {
    return (
      a.name === b.name &&
      a.size === b.size &&
      a.type === b.type &&
      a.lastModified === b.lastModified
    );
  }

  if (typeof Blob !== "undefined" && a instanceof Blob && b instanceof Blob) {
    return false;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!areFlatValuesEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (
    typeof a === "object" &&
    a !== null &&
    typeof b === "object" &&
    b !== null
  ) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        areFlatValuesEqual(a[k], b[k]),
    );
  }

  return false;
}

export function shallowEqual(a: Record<string, any>, b: Record<string, any>) {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);

  return aKeys.length === bKeys.length && aKeys.every((k) => a[k] === b[k]);
}

/**
 * Determines which fields in saved draft are actually dirty (user-modified).
 *
 * If savedDirty is provided from the draft payload, it is used directly.
 * Otherwise, compares flattened saved values against defaults and baseline placeholders
 * to ensure untouched primitive defaults (like 0, false, empty strings) are not treated
 * as intentional user modifications.
 */
export function getDraftDirtyFields({
  saved,
  defaults,
  placeholders,
}: {
  saved: Record<string, any>;
  defaults: Record<string, any>;
  placeholders?: Record<string, any>;
}): Record<string, boolean> {
  const flatSaved = flattenFormValues(saved);
  const flatDefaults = flattenFormValues(defaults);
  const flatPlaceholders = placeholders ? flattenFormValues(placeholders) : {};

  const dirty: Record<string, boolean> = {};

  for (const key of Object.keys(flatSaved)) {
    const savedVal = flatSaved[key];
    const defaultVal = flatDefaults[key];
    const placeholderVal = flatPlaceholders[key];

    // If saved value equals current defaults, not dirty
    if (areFlatValuesEqual(savedVal, defaultVal)) {
      continue;
    }

    // If saved value equals untouched placeholder (e.g. 0, false, ""),
    // and default has a real value, it's an untouched default from the draft creation,
    // not an intentional user edit.
    if (
      placeholderVal !== undefined &&
      areFlatValuesEqual(savedVal, placeholderVal)
    ) {
      continue;
    }

    dirty[key] = true;
  }

  return dirty;
}

export function mergeInitialValues({
  saved,
  defaults,
  draftFirst = false,
  generatePlaceholders,
}: {
  saved: Record<string, any>;
  defaults: Record<string, any>;
  generatePlaceholders: Record<string, any>;
  draftFirst?: boolean;
}) {
  const nestedPlaceholders = nestFormValues(generatePlaceholders || {});

  // Determine which fields in saved draft are actually modified/dirty
  const dirtyMap = getDraftDirtyFields({
    saved,
    defaults,
    placeholders: nestedPlaceholders,
  });

  // Extract ONLY dirty fields from saved draft (and full arrays for any dirty array prefix)
  const flatSaved = flattenFormValues(saved);
  const filteredFlatSaved: Record<string, any> = {};

  const dirtyKeys = Object.keys(dirtyMap).filter((k) => dirtyMap[k]);
  if (dirtyKeys.length > 0) {
    const dirtyArrayPrefixes = new Set<string>();
    for (const dk of dirtyKeys) {
      const match = dk.match(/^(.+?)\.\d+(?:\..+)?$/);
      if (match) dirtyArrayPrefixes.add(match[1]);
    }

    for (const key of Object.keys(flatSaved)) {
      if (
        dirtyMap[key] ||
        dirtyKeys.some(
          (dk) => key.startsWith(`${dk}.`) || dk.startsWith(`${key}.`),
        ) ||
        Array.from(dirtyArrayPrefixes).some(
          (prefix) => key === prefix || key.startsWith(`${prefix}.`),
        )
      ) {
        filteredFlatSaved[key] = flatSaved[key];
      }
    }
  }

  const filteredSaved = nestFormValues(filteredFlatSaved);

  const primary = draftFirst ? filteredSaved : defaults;
  const secondary = draftFirst ? defaults : filteredSaved;

  // `mergeValues` deep-merges nested structures (arrays are atomic), so every
  // input must be nested. `generatePlaceholders` arrives flattened
  // (`flattenFormValues` output), so re-nest it first. The result is flattened
  // back out to preserve the previous flat return contract.
  return flattenFormValues(
    mergeValues(
      mergeValues(primary || {}, secondary || {}, nestedPlaceholders),
      nestedPlaceholders,
    ),
  );
}

export function isPlainObject(value: unknown): value is Record<string, any> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep-merges `overrides` onto `base` for nested plain objects while treating
 * arrays, Dates, Files, Blobs, and primitives (including `""`, `0`, `false`, `null`)
 * as atomic values where any defined override (`!== undefined`) replaces `base`.
 */
export function deepMergeDefaults(
  base: Record<string, any>,
  overrides?: Record<string, any>,
): Record<string, any> {
  if (!overrides || !isPlainObject(overrides)) {
    return isPlainObject(base) ? { ...base } : {};
  }

  const result: Record<string, any> = isPlainObject(base) ? { ...base } : {};

  for (const key of Object.keys(overrides)) {
    const overrideVal = overrides[key];
    if (overrideVal === undefined) continue;

    const baseVal = result[key];
    if (isPlainObject(baseVal) && isPlainObject(overrideVal)) {
      result[key] = deepMergeDefaults(baseVal, overrideVal);
    } else {
      result[key] = overrideVal;
    }
  }

  return result;
}
