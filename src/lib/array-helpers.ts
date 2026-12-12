import {
  ArrayHelperProps,
  ArrayHelpers,
  HandlerArrayHelpers,
} from "../types/array.js";
import { getDeepValue, setDeepValue, setValueByPath } from "./deep-path.js";
import { nestFormValues } from "./utils.js";
import { Path } from "../types/path.js";
import { Compute, ComputedField, SetValues } from "../types/utils.js";

export function formArrayHelper<T = any>(
  props: ArrayHelperProps<T>,
): ArrayHelpers<T> {
  const {
    path,
    setValues,
    compute,
    computed,
    getCurrentArrayValue,
    getKeys,
    setKeys,
  } = props;

  function get() {
    return getCurrentArrayValue() || [];
  }

  // Auto-initialize keys if not matching the current list length
  const currentLength = get().length;
  let initialKeys = [...getKeys()];
  if (initialKeys.length !== currentLength) {
    while (initialKeys.length < currentLength) {
      initialKeys.push(generateArrayKey());
    }
    if (initialKeys.length > currentLength) {
      initialKeys.length = currentLength;
    }
    setKeys(initialKeys);
  }

  let working = [...get()];

  function writeArray(arr: T[]) {
    const currentFormValues = props.formValues || {};
    const newFlat: Record<string, any> = {};

    Object.keys(currentFormValues).forEach((key) => {
      if (key !== path && !key.startsWith(`${path}.`)) {
        newFlat[key] = (currentFormValues as Record<string, any>)[key];
      }
    });

    // Flatten each item back into dot-notation keys
    arr.forEach((v, i) => {
      flattenValue(v, `${path}.${i}`, newFlat);
    });

    // Convert flat keys → nested object (same pattern as removeArrayItem)
    const nested = nestFormValues(newFlat) as T;
    if (!Array.isArray(getDeepValue(nested, path))) {
      setDeepValue(nested, path, []);
    }

    setValues(nested, { overwrite: true });

    // Make sure every index of the (possibly resized) array has its computed
    // fields registered. `compute` is tolerant of existing registrations, so
    // this is safe on every write.
    generateComputedKeys(path, 0, arr, compute, computed);
  }

  function isPlainObject(value: unknown): value is Record<string, any> {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  }

  function flattenValue(value: any, prefix: string, target: any) {
    if (isPlainObject(value)) {
      const keys = Object.keys(value);
      if (keys.length === 0) {
        target[prefix] = value;
        return;
      }
      for (const key of keys) {
        flattenValue(value[key], `${prefix}.${key}`, target);
      }
    } else {
      target[prefix] = value;
    }
  }

  function applyArraySet(next: T[] | ((prev: T[]) => T[])) {
    const nextArray =
      typeof next === "function"
        ? (next as (prev: T[]) => T[])(structuredClone(get()))
        : next;
    writeArray(nextArray);
    working = [...nextArray];
    setKeys(nextArray.map(() => generateArrayKey()));
    return api;
  }

  function remove(index: number | number[]) {
    const currentKeys = [...getKeys()];
    if (Array.isArray(index)) {
      const sorted = [...index].sort((a, b) => b - a);
      sorted.forEach((i) => {
        if (i >= 0 && i < currentKeys.length) {
          currentKeys.splice(i, 1);
        }
      });
    } else if (index >= 0 && index < currentKeys.length) {
      currentKeys.splice(index, 1);
    }
    setKeys(currentKeys);
    removeArrayItem(props.formValues, setValues, path, index);
    working = [...get()];
    return api;
  }

  function clear() {
    setKeys([]);
    clearArray(props.formValues, setValues, path);
    working = [];
    return api;
  }

  const api: ArrayHelpers<T> = {
    get: () => structuredClone(get()),
    get value() {
      return structuredClone(get());
    },
    get length() {
      return get().length;
    },
    get isEmpty() {
      return get().length === 0;
    },
    get keys() {
      return getKeys();
    },

    count(fn) {
      const arr = get();
      if (!fn) return arr.length;
      let total = 0;
      for (let i = 0; i < arr.length; i++) {
        if (fn(arr[i], i)) total++;
      }
      return total;
    },

    filter(fn) {
      const currentKeys = [...getKeys()];
      const keptIndexes: number[] = [];
      const filtered = get().filter((item, index) => {
        const keep = fn(item, index);
        if (keep) {
          keptIndexes.push(index);
        }
        return keep;
      });
      working = filtered;
      writeArray(filtered);

      const newKeys = keptIndexes.map((idx) => currentKeys[idx]);
      setKeys(newKeys);
      return api;
    },
    map(fn) {
      const mapped = get().map(fn);
      working = mapped;
      writeArray(mapped);
      return api;
    },

    set: applyArraySet,
    replaceAll: applyArraySet,
    push(items) {
      const newValues = Array.isArray(items) ? items : [items];
      const oldValues = get();

      const combined = [...oldValues, ...newValues];
      working = combined;
      writeArray(combined);

      const currentKeys = [...getKeys()];
      newValues.forEach(() => {
        currentKeys.push(generateArrayKey());
      });
      setKeys(currentKeys);

      return api;
    },
    insert: (index, item) => {
      working = [...get()];
      working.splice(index, 0, item);
      writeArray(working);

      const currentKeys = [...getKeys()];
      currentKeys.splice(index, 0, generateArrayKey());
      setKeys(currentKeys);
      return api;
    },
    prepend: (item) => {
      working = [...get()];
      working.unshift(item);
      writeArray(working);

      const currentKeys = [...getKeys()];
      currentKeys.unshift(generateArrayKey());
      setKeys(currentKeys);
      return api;
    },

    updateAt: (index, itemOrUpdater) => {
      const oldValues = get();
      if (index < 0 || index >= oldValues.length) return api;
      const nextItem =
        typeof itemOrUpdater === "function"
          ? (itemOrUpdater as (prev: T) => T)(structuredClone(oldValues[index]))
          : itemOrUpdater;
      working = [...oldValues];
      working[index] = nextItem;
      writeArray(working);

      return api;
    },

    swap: (a, b) => {
      working = [...get()];
      [working[a], working[b]] = [working[b], working[a]];
      writeArray(working);

      const currentKeys = [...getKeys()];
      [currentKeys[a], currentKeys[b]] = [currentKeys[b], currentKeys[a]];
      setKeys(currentKeys);
      return api;
    },
    move: (from, to) => {
      working = [...get()];
      const [item] = working.splice(from, 1);
      working.splice(to, 0, item);
      writeArray(working);

      const currentKeys = [...getKeys()];
      const [key] = currentKeys.splice(from, 1);
      currentKeys.splice(to, 0, key);
      setKeys(currentKeys);
      return api;
    },

    moveUp(index) {
      if (index <= 0) return api;
      return api.move(index, index - 1);
    },
    moveDown(index) {
      const arr = get();
      if (index >= arr.length - 1) return api;
      return api.move(index, index + 1);
    },

    compact() {
      const currentKeys = [...getKeys()];
      const keptIndexes: number[] = [];
      const filtered = get().filter((item, index) => {
        const keep = !!item;
        if (keep) {
          keptIndexes.push(index);
        }
        return keep;
      });
      working = filtered;
      writeArray(filtered);

      const newKeys = keptIndexes.map((idx) => currentKeys[idx]);
      setKeys(newKeys);
      return api;
    },

    replaceWhere(fn, newItem) {
      const arr = get().map((item) => (fn(item) ? newItem : item));
      working = arr;
      writeArray(arr);
      return api;
    },
    merge(fn) {
      const oldValues = get();
      const newValues = fn(oldValues);
      working = newValues;
      writeArray(newValues);

      const currentKeys = [...getKeys()];
      while (currentKeys.length < newValues.length) {
        currentKeys.push(generateArrayKey());
      }
      if (currentKeys.length > newValues.length) {
        currentKeys.length = newValues.length;
      }
      setKeys(currentKeys);

      return api;
    },
    sort(fn) {
      const arr = get();
      const currentKeys = [...getKeys()];

      const indexed = arr.map((item, idx) => ({ item, key: currentKeys[idx] }));
      indexed.sort((a, b) => fn(a.item, b.item));

      const sortedItems = indexed.map((x) => x.item);
      const sortedKeys = indexed.map((x) => x.key);

      working = sortedItems;
      writeArray(sortedItems);
      setKeys(sortedKeys);
      return api;
    },

    remove,
    removeIf(fn) {
      const currentKeys = [...getKeys()];
      const keptIndexes: number[] = [];
      const filtered = get().filter((item, index) => {
        const keep = !fn(item, index);
        if (keep) {
          keptIndexes.push(index);
        }
        return keep;
      });
      working = filtered;
      writeArray(filtered);

      const newKeys = keptIndexes.map((idx) => currentKeys[idx]);
      setKeys(newKeys);
      return api;
    },
    clear,
    toggle(item, match) {
      const arr = get();
      const idx = arr.findIndex((existing) =>
        match
          ? match(existing, item)
          : existing === item ||
            (Number.isNaN(existing) && Number.isNaN(item)),
      );
      if (idx !== -1) {
        return api.remove(idx);
      }
      return api.push(item);
    },
    duplicate(index, atIndex) {
      const arr = get();
      if (index < 0 || index >= arr.length) return api;
      const targetIndex =
        atIndex === undefined
          ? index + 1
          : Math.max(0, Math.min(arr.length, atIndex));
      return api.insert(targetIndex, structuredClone(arr[index]));
    },

    toObject() {
      return get().reduce<Record<number, T>>((acc, item, idx) => {
        acc[idx] = item;
        return acc;
      }, {});
    },

    some: (fn) => get().some(fn),
    every: (fn) => get().every(fn),
    at(index) {
      const arr = get();
      const normalized = Math.trunc(index);
      const target = normalized < 0 ? arr.length + normalized : normalized;
      return target >= 0 && target < arr.length ? arr[target] : undefined;
    },
    find: (fn) => get().find(fn),
    has: (itemOrFn) =>
      typeof itemOrFn === "function"
        ? get().some(itemOrFn as (item: T, index: number) => boolean)
        : get().includes(itemOrFn),
    findIndex: (fn) => get().findIndex(fn),
    isFirst: (index) => index === 0,
    isLast: (index) => index === get().length - 1,
    first: () => get()[0],
    last: () => get()[get().length - 1],
  };

  return api;
}

/**
 * Parses a wildcard computed key such as `"items.*.total"` (or the legacy
 * `"items*total"`) into its array path and computed field name.
 */
export function parseComputedArrayKey(
  key: string,
): { arrayPath: string; fieldName: string } | null {
  const starIndex = key.indexOf("*");
  if (starIndex === -1) return null;

  const arrayPath = key.slice(0, starIndex).replace(/\.$/, "").trim();
  const fieldName = key.slice(starIndex + 1).replace(/^\./, "").trim();

  if (!arrayPath || !fieldName) return null;
  return { arrayPath, fieldName };
}

function generateComputedKeys<T>(
  path: string,
  startIndex: number,
  newValues: T[],
  compute: Compute<T>,
  computed?: Record<string, ComputedField<T>>,
) {
  if (!computed) return;

  for (const key in computed) {
    const parsed = parseComputedArrayKey(key);
    if (!parsed || parsed.arrayPath !== path) continue;

    const template = computed[key];

    // compute for each new item
    newValues.forEach((_, i) => {
      const index = startIndex + i;
      const computedKey = `${path}.${index}.${parsed.fieldName}`;
      const fieldDeps = extraxtArrayPrefixies(path, index, template.deps);

      compute(computedKey, fieldDeps, template.fn, index);
    });
  }
}

export function handlerArrayHelpers<T>(
  path: Path<T>,
  data: T,
): HandlerArrayHelpers<T> {
  const api = {
    get: () => getDeepValue(data, path) ?? [],
    get value() {
      return getDeepValue(data, path) ?? [];
    },
    snapshot: () => structuredClone(data),
    filter: (fn: (item: T, index: number) => boolean) => {
      const arr = getDeepValue(data, path) ?? [];
      const filtered = arr.filter(fn);
      setValueByPath(data, path, filtered);
      return api;
    },
    removeIf: (fn: (item: T, index: number) => boolean) => {
      const arr = getDeepValue(data, path) ?? [];
      const filtered = arr.filter((item: T, index: number) => !fn(item, index));
      setValueByPath(data, path, filtered);
      return api;
    },
    map: (fn: (item: T, index: number) => T) => {
      const arr = getDeepValue(data, path) ?? [];
      const mapped = arr.map(fn);
      setValueByPath(data, path, mapped);
      return api;
    },
  };

  return api;
}

function removeArrayItem<T>(
  formValues: T,
  setValues: SetValues<T>,
  path: string,
  index: number | number[],
) {
  const prefix = `${path}.`;
  const flat = { ...formValues };
  const keys = Object.keys(flat || {}).filter((k) => k.startsWith(prefix));

  // Sort descending to avoid index shift issues
  keys.sort((a, b) => {
    const ai = parseInt(a.slice(prefix.length).split(".")[0], 10);
    const bi = parseInt(b.slice(prefix.length).split(".")[0], 10);
    return bi - ai;
  });

  const updated: Partial<T> = {};

  for (const key in flat) {
    if (!key.startsWith(prefix)) {
      updated[key as keyof T] = flat[key as keyof T];
    }
  }

  const indicesToRemove = new Set(Array.isArray(index) ? index : [index]);

  for (const key of keys) {
    const rest = key.slice(prefix.length);
    const [arrayIndexStr] = rest.split(".");
    const currentIndex = parseInt(arrayIndexStr, 10);

    if (Number.isNaN(currentIndex)) continue;

    if (indicesToRemove.has(currentIndex)) continue;

    let shift = 0;
    for (const idx of indicesToRemove) {
      if (currentIndex > idx) {
        shift++;
      }
    }

    const newIndex = currentIndex - shift;
    const newKey = key.replace(
      new RegExp(`^${prefix}${currentIndex}`),
      `${prefix}${newIndex}`,
    );
    updated[newKey as keyof T] = flat[key as keyof T];
  }

  const nested = nestFormValues(updated);

  // Ensure array still exists
  if (!Array.isArray(getDeepValue(nested, path))) {
    setDeepValue(nested, path, []);
  }

  setValues(nested, { overwrite: true });
}

function clearArray<T>(formValues: T, setValues: SetValues<T>, path: string) {
  const updated = nestFormValues(formValues);
  setDeepValue(updated, path, []);

  setValues({ ...updated }, { overwrite: true });
}

export function getArrayKeys(path: string, values: any) {
  const indexes = new Set<number>();
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const indexPattern = new RegExp(`^${escaped}\\.(\\d+)(?:\\.|$)`);

  for (const key of Object.keys(values)) {
    if (key.startsWith(path + ".")) {
      const match = key.match(indexPattern);
      if (match) indexes.add(Number(match[1]));
    }
  }

  return Array.from(indexes).sort((a, b) => a - b);
}

export function extraxtArrayPrefixies(
  path: string,
  index: number,
  deps?: any[],
) {
  return (
    deps?.map((dep: any) => {
      // External (non-string) dependencies are passed through untouched.
      if (typeof dep !== "string") return dep;

      // If dep starts with the same array path, replace its first numeric index
      const arrayPrefix = path + ".";
      if (dep.startsWith(arrayPrefix)) {
        // extract the remaining path after the first dot
        const rest = dep
          .slice(arrayPrefix.length)
          .replace(/^\d+/, index.toString());
        return `${path}.${rest}`;
      }
      return dep; // global deps stay as-is
    }) || []
  );
}

function generateArrayKey(length = 9) {
  return `key-${Math.random().toString(36).substring(2, length)}`;
}
