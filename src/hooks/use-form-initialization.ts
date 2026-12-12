import {
  mergeInitialValues,
  flattenFormValues,
  areFlatValuesEqual,
  nestFormValues,
  getDraftDirtyFields,
} from "../lib/utils.js";
import { useEffect, useRef, useCallback } from "react";
import { readDraft } from "../utils/index.js";
import { UseFormInitializationProps } from "../types/utils.js";

/**
 * Deep-compares two flattened value records.
 *
 * `shallowEqual` compares with `===`, which is always `false` for empty arrays
 * (`[] === []`). Defaults that contain empty arrays (e.g. `tags: []`) therefore
 * made the "defaults unchanged" check fail on every render, arming the reset
 * branch and letting a stale draft clobber freshly-set values. This helper
 * compares each key with `areFlatValuesEqual`, which handles arrays/objects
 * deeply.
 */
function areFlatRecordsEqual(
  a: Record<string, any>,
  b: Record<string, any>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => areFlatValuesEqual(a[k], b[k]));
}

/**
 * Compares computed configs by key and dependency values only.
 *
 * Functions are intentionally ignored: inline `computed` objects create fresh
 * `fn` references on every render, which must not be treated as a change (it
 * would rebuild every subscription and recompute every field on each render).
 * External (non-string) deps are compared by value, so they still trigger a
 * recalculation when they change.
 */
function areComputedConfigsEqual(
  a?: Record<string, any>,
  b?: Record<string, any>,
): boolean {
  const prev = a || {};
  const next = b || {};

  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return false;

  for (const key of prevKeys) {
    if (!(key in next)) return false;

    const prevDeps = prev[key]?.deps || [];
    const nextDeps = next[key]?.deps || [];
    if (prevDeps.length !== nextDeps.length) return false;

    for (let i = 0; i < prevDeps.length; i++) {
      if (!areFlatValuesEqual(prevDeps[i], nextDeps[i])) return false;
    }
  }

  return true;
}

function countArrayIndices(flat: Record<string, unknown>, prefix: string) {
  const indices = new Set<string>();
  const start = `${prefix}.`;
  for (const key of Object.keys(flat)) {
    if (!key.startsWith(start)) continue;
    const rest = key.slice(start.length);
    const dot = rest.indexOf(".");
    const idx = dot === -1 ? rest : rest.slice(0, dot);
    if (/^\d+$/.test(idx)) indices.add(idx);
  }
  return indices.size;
}

function preserveDirtyValues(
  baseFlat: Record<string, any>,
  existingFlat: Record<string, any>,
  dirtyMap: Record<string, boolean>,
  prevFlatDefaults: Record<string, any>,
  nextFlatDefaults: Record<string, any>,
  forcePreserveAll: boolean,
): { values: Record<string, any>; dirty: Record<string, boolean> } {
  const result: Record<string, any> = { ...baseFlat };
  const nextDirty: Record<string, boolean> = {};
  const preservedArrayPrefixes = new Set<string>();

  const hasDefaultChanged = (key: string) =>
    !areFlatValuesEqual(prevFlatDefaults[key], nextFlatDefaults[key]);

  for (const key of Object.keys(dirtyMap)) {
    if (!dirtyMap[key]) continue;

    const arrayMatch = key.match(/^(.+?)\.\d+(?:\..+)?$/);
    if (arrayMatch) {
      const prefix = arrayMatch[1];
      const existingLen = countArrayIndices(existingFlat, prefix);
      const prevLen = countArrayIndices(prevFlatDefaults, prefix);
      const structuralChange =
        existingLen !== prevLen || Boolean(dirtyMap[prefix]);

      if (structuralChange) {
        const prefixChanged =
          hasDefaultChanged(prefix) ||
          Object.keys(prevFlatDefaults).some(
            (k) => k.startsWith(`${prefix}.`) && hasDefaultChanged(k),
          ) ||
          Object.keys(nextFlatDefaults).some(
            (k) => k.startsWith(`${prefix}.`) && hasDefaultChanged(k),
          );

        if (!prefixChanged || forcePreserveAll) {
          preservedArrayPrefixes.add(prefix);
          nextDirty[key] = true;
        }
        continue;
      }
    }

    if ((!hasDefaultChanged(key) || forcePreserveAll) && key in existingFlat) {
      if (Array.isArray(existingFlat[key])) {
        preservedArrayPrefixes.add(key);
      } else {
        result[key] = existingFlat[key];
      }
      nextDirty[key] = true;
    }
  }

  for (const prefix of preservedArrayPrefixes) {
    for (const k of Object.keys(result)) {
      if (k === prefix || k.startsWith(`${prefix}.`)) {
        delete result[k];
      }
    }
    for (const k of Object.keys(existingFlat)) {
      if (k === prefix || k.startsWith(`${prefix}.`)) {
        result[k] = existingFlat[k];
      }
    }
  }

  return { values: result, dirty: nextDirty };
}

export function useFormInitialization({
  defaultValues,
  persistKey,
  draftFirst,
  generatePlaceholders,
  computed,
  draftListeners,
  registerComputed,
  onReady,
  setValues,
  createHandlerContext,
  initialValuesRef,
  dirtyFieldsRef,
  hasPreload = false,
  preloadGeneration = 0,
  isPreloading = false,
  getCurrentFlatValues,
  triggerRerender,
}: UseFormInitializationProps) {
  const previousDefaultValuesRef = useRef<Record<string, any>>({});
  const previousPreloadGenerationRef = useRef<number>(preloadGeneration);
  const previousPersistKeyRef = useRef<string | undefined>(persistKey);
  const previousComputedRef = useRef<Record<string, any> | undefined>(computed);
  const hasInitializedRef = useRef(false);
  const hasFiredReadyRef = useRef(false);
  const hasRestoredDraftRef = useRef(false);
  const hasPreloadHydratedRef = useRef(false);
  const initialMergedRef = useRef<Record<string, any> | null>(null);

  const saved = persistKey
    ? (readDraft(persistKey) as Record<string, any>) || {}
    : {};

  const merged = mergeInitialValues({
    saved,
    defaults: defaultValues as Record<string, any>,
    draftFirst,
    generatePlaceholders,
  });

  const initialize = useCallback(
    (currentValues: Record<string, any>, opts?: { silent?: boolean }) =>
      registerComputed(currentValues, opts),
    [registerComputed],
  );

  const fireOnReady = (fallbackFlat: Record<string, any>) => {
    hasFiredReadyRef.current = true;
    const currentFlat = getCurrentFlatValues?.() ?? fallbackFlat;
    const nestedValues = nestFormValues(currentFlat);
    onReady?.(nestedValues, createHandlerContext(nestedValues));
  };

  // Handle first-pass synchronous initialization
  if (!hasInitializedRef.current) {
    const flattenedDefaults = flattenFormValues(defaultValues);
    previousDefaultValuesRef.current = flattenedDefaults;
    previousComputedRef.current = computed || {};
    if (initialValuesRef) {
      initialValuesRef.current = structuredClone(defaultValues);
    }

    // Restore persisted dirty fields if any
    if (dirtyFieldsRef && persistKey && Object.keys(saved).length > 0) {
      const activeDirty = getDraftDirtyFields({
        saved,
        defaults: defaultValues as Record<string, any>,
        placeholders: nestFormValues(generatePlaceholders || {}),
      });
      dirtyFieldsRef.current = { ...activeDirty };
    }

    // Commit values as source of truth
    initialMergedRef.current = merged;
    setValues({ ...merged }, { overwrite: true }, true);

    // Initial compute loop (sync). Keep this render-phase work side-effect free:
    // all writes are silent and user callbacks are deferred to effects below.
    initialize(merged, { silent: true });

    hasInitializedRef.current = true;
  }

  // User-facing initialization side effects must never run during render.
  useEffect(() => {
    if (!hasInitializedRef.current || hasRestoredDraftRef.current) return;
    hasRestoredDraftRef.current = true;

    const initialValues = initialMergedRef.current || merged;
    draftListeners.current.restore?.(initialValues);

    if (!hasPreload && !hasFiredReadyRef.current) {
      fireOnReady(initialValues);
    }
    // Intentionally only runs once per mounted form instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const flattenedDefaults = flattenFormValues(defaultValues);
    const defaultsUnchanged = areFlatRecordsEqual(
      previousDefaultValuesRef.current,
      flattenedDefaults,
    );

    // Intentionally ignores `fn` identity: inline configs recreate functions
    // every render. Only key/dep changes should trigger re-registration.
    const computedDepsChanged = !areComputedConfigsEqual(
      previousComputedRef.current,
      computed,
    );
    previousComputedRef.current = computed;

    const preloadUpdated =
      preloadGeneration !== previousPreloadGenerationRef.current;

    const persistKeyChanged = persistKey !== previousPersistKeyRef.current;

    if (
      hasPreload &&
      !isPreloading &&
      !hasFiredReadyRef.current &&
      !preloadUpdated &&
      !persistKeyChanged &&
      defaultsUnchanged
    ) {
      fireOnReady(merged);
    }

    if (
      defaultsUnchanged &&
      !computedDepsChanged &&
      !preloadUpdated &&
      !persistKeyChanged
    ) {
      return;
    }

    // Values that computed fields should re-derive from.
    let initValues = getCurrentFlatValues?.() ?? merged;
    let pendingReadyFallback: Record<string, any> | null = null;

    if (!defaultsUnchanged || preloadUpdated || persistKeyChanged) {
      const prevFlatDefaults = previousDefaultValuesRef.current;
      previousDefaultValuesRef.current = flattenedDefaults;
      previousPreloadGenerationRef.current = preloadGeneration;
      previousPersistKeyRef.current = persistKey;
      if (initialValuesRef) {
        initialValuesRef.current = structuredClone(defaultValues);
      }

      if (persistKeyChanged && !preloadUpdated) {
        hasPreloadHydratedRef.current = false;

        const nextSaved = persistKey
          ? (readDraft(persistKey) as Record<string, any>) || {}
          : {};
        const draftDirty =
          persistKey && Object.keys(nextSaved).length > 0
            ? getDraftDirtyFields({
                saved: nextSaved,
                defaults: defaultValues as Record<string, any>,
                placeholders: nestFormValues(generatePlaceholders || {}),
              })
            : {};

        if (dirtyFieldsRef) {
          dirtyFieldsRef.current = { ...draftDirty };
        }

        const nextValues = mergeInitialValues({
          saved: nextSaved,
          defaults: defaultValues as Record<string, any>,
          draftFirst,
          generatePlaceholders,
        });

        if (Object.keys(nextSaved).length > 0) {
          draftListeners.current.restore?.(nextValues);
        }

        initValues = nextValues;
        setValues({ ...nextValues }, { overwrite: true }, true);
        triggerRerender?.();
      } else if (preloadUpdated) {
        if (persistKeyChanged) {
          hasPreloadHydratedRef.current = false;
        }
        const isFirstHydration = !hasPreloadHydratedRef.current;
        hasPreloadHydratedRef.current = true;

        const nextSaved =
          isFirstHydration && persistKey
            ? (readDraft(persistKey) as Record<string, any>) || {}
            : {};
        const draftDirty =
          isFirstHydration && persistKey && Object.keys(nextSaved).length > 0
            ? getDraftDirtyFields({
                saved: nextSaved,
                defaults: defaultValues as Record<string, any>,
                placeholders: nestFormValues(generatePlaceholders || {}),
              })
            : {};

        const nextValues = mergeInitialValues({
          saved: nextSaved,
          defaults: defaultValues as Record<string, any>,
          draftFirst: isFirstHydration ? draftFirst : false,
          generatePlaceholders,
        });

        const preserved = dirtyFieldsRef?.current
          ? preserveDirtyValues(
              nextValues,
              getCurrentFlatValues?.() ?? {},
              dirtyFieldsRef.current,
              flattenedDefaults,
              flattenedDefaults,
              true,
            )
          : { values: nextValues, dirty: {} };

        const hydratedValues = preserved.values;
        if (dirtyFieldsRef) {
          dirtyFieldsRef.current = { ...draftDirty, ...preserved.dirty };
        }

        if (isFirstHydration && Object.keys(nextSaved).length > 0) {
          draftListeners.current.restore?.(hydratedValues);
        }

        initValues = hydratedValues;
        setValues({ ...hydratedValues }, { overwrite: true }, true);
        triggerRerender?.();

        if (isFirstHydration && !hasFiredReadyRef.current) {
          pendingReadyFallback = hydratedValues;
        }
      } else {
        // Re-initialize untouched/changed default fields from NEW defaults, while
        // preserving already-dirty fields (e.g. restored draft fields or in-flight
        // user edits) when unrelated defaults (such as async branchId) arrive.
        const resetValues = mergeInitialValues({
          saved: {},
          defaults: defaultValues as Record<string, any>,
          draftFirst: false,
          generatePlaceholders,
        });

        const preserved = dirtyFieldsRef?.current
          ? preserveDirtyValues(
              resetValues,
              getCurrentFlatValues?.() ?? {},
              dirtyFieldsRef.current,
              prevFlatDefaults,
              flattenedDefaults,
              Boolean(persistKey),
            )
          : { values: resetValues, dirty: {} };

        if (dirtyFieldsRef) {
          dirtyFieldsRef.current = preserved.dirty;
        }

        initValues = preserved.values;
        // Commit values as source of truth
        setValues({ ...preserved.values }, { overwrite: true }, true);
        triggerRerender?.();
      }
    }

    // Run computed fields updates
    const computedChanged = initialize(initValues, { silent: true });

    if (computedChanged) {
      // Derived values are commonly read through `form.values`, so make sure
      // the component re-renders when they changed outside of a `watch`.
      triggerRerender?.();
    }

    if (pendingReadyFallback && !hasFiredReadyRef.current) {
      fireOnReady(pendingReadyFallback);
    }
  }, [defaultValues, computed, preloadGeneration, isPreloading, persistKey]);

  return { initialize };
}
