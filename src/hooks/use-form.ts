"use client";

import type { z } from "zod";
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  InputValue,
  HandlerContext,
  FormInstance,
  FormOptions,
  Subscriber,
  ComputedField,
  CascadeField,
  FieldRegistrationOptions,
  ConditionalConfig,
  InferComputed,
  Prettify,
  SchemaType,
  InferNormalized,
  ResolveFormDefault,
} from "../types/utils.js";
import {
  debounce,
  deleteDraft,
  validateForm,
  writeDraft,
  writeDraftImmediate,
} from "../utils/index.js";
import {
  flattenFormValues,
  mapErrors,
  multiPathError,
  nestFormValues,
  shallowEqual,
  areFlatValuesEqual,
  extractDirtyValues,
  mergeInitialValues,
  deepMergeDefaults,
  isPlainObject,
} from "../lib/utils.js";
import { getDeepValue, getValueByPath } from "../lib/deep-path.js";
import {
  extraxtArrayPrefixies,
  formArrayHelper,
  handlerArrayHelpers,
  parseComputedArrayKey,
} from "../lib/array-helpers.js";
import {
  createDefaultValues,
  isZodError,
  isZodSchema,
  mapZodErrors,
} from "../lib/zod-helpers.js";
import { Path, PathValue } from "../types/path.js";
import { groupHelpers } from "../lib/group-helpers.js";
import { Field } from "../components/field.js";
import { FormSpy } from "../components/form-spy.js";
import { createFormBus } from "../lib/pub-sub.js";
import { registry } from "../lib/form-registry.js";
import { useFormInitialization } from "./use-form-initialization.js";

/**
 * Internal computed-field registration. `fn` is the user-provided function and
 * `index` is only used by wildcard/array computed fields.
 */
type ComputedEntry<T> = ComputedField<T> & {
  index?: number;
  arrayPath?: string;
  fieldName?: string;
  configKey?: string;
  fromConfig?: boolean;
  configFn?: ComputedFn;
};

function sameStringDeps(a: string[], b: string[]) {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((dep) => set.has(dep));
}

type ComputedFn = (values: any, index: number) => any;

/**
 * Parses an indexed computed field name such as `"items.0.total"`.
 */
function parseIndexedComputedName(
  name: string,
): { arrayPath: string; index: number; fieldName: string } | null {
  const match = /^(.*)\.(\d+)\.(.+)$/.exec(name);
  if (!match) return null;
  return {
    arrayPath: match[1],
    index: Number(match[2]),
    fieldName: match[3],
  };
}

/**
 * Resolves the freshest `fn` for a registered computed field. Inline configs
 * recreate closures on every render; subscribing callbacks must always use the
 * latest one even when the dependency set did not change. Manual per-field
 * registrations (`form.compute(...)`) win over the config template.
 */
function resolveComputedFn(
  config: Record<string, any> | undefined,
  name: string,
  entry: {
    fn: ComputedFn;
    configFn?: ComputedFn;
    arrayPath?: string;
    fieldName?: string;
  },
) {
  // A manual `form.compute` override replaced the config-provided fn.
  const configFnAllowed = !entry.configFn || entry.fn === entry.configFn;

  const fromTemplate = (template: any) =>
    typeof template?.fn === "function" ? template.fn : null;

  if (entry.arrayPath && entry.fieldName) {
    const template =
      config?.[`${entry.arrayPath}.*.${entry.fieldName}`] ||
      config?.[`${entry.arrayPath}*${entry.fieldName}`];
    const latest = fromTemplate(template);
    return latest && configFnAllowed ? latest : entry.fn;
  }

  const latest = fromTemplate(config?.[name]);
  return latest && configFnAllowed ? latest : entry.fn;
}

/**
 * A highly performant, custom React hook designed to orchestrate state, validation,
 * array helpers, draft persistence, and event subscriptions for forms of any complexity.
 *
 * Provides type-safe validation using Zod schemas, dynamic computed properties,
 * debounced async field validations, cascading dropdown option loading,
 * nested object manipulation, and optimal re-rendering.
 *
 * @template TSchema - An optional Zod Object schema representing the form structure.
 * @template TDefault - The shape of the default values. If `TSchema` is provided, defaults to `z.infer<TSchema>`.
 * @template TComputed - The shape of computed/derived properties mapped to their dependency paths.
 * @template TAsyncValidation - Record of async validation configurations (e.g., uniqueness checks).
 * @template TCascade - Record of cascading dropdown option configurations.
 *
 * @param {FormOptions<TSchema, TDefault, TComputed, TAsyncValidation, TCascade>} [options] - Configuration options for the form instance.
 *
 * @returns {FormInstance} A unified controller object containing form states (values, errors, flags) and manipulation helpers.
 *
 * @example
 * ```tsx
 * const userSchema = z.object({
 *   username: z.string().min(3),
 *   branchId: z.string(),
 *   referrerId: z.string(),
 * });
 *
 * const form = useForm({
 *   schema: userSchema,
 *   defaultValues: { username: "", branchId: "", referrerId: "" },
 *   validateOn: "change-submit",
 *   asyncValidate: {
 *     username: {
 *       debounce: 1000,
 *       fn: async (value) => {
 *         const isUnique = await api.checkUsername(value);
 *         return isUnique ? null : "Username is already taken";
 *       },
 *     },
 *   },
 *   cascade: {
 *     referrerId: {
 *       watch: ["branchId"],
 *       fn: async ([branchId]) => {
 *         if (!branchId) return [];
 *         return await api.getReferrers(branchId);
 *       },
 *     },
 *   },
 * });
 *
 * return (
 *   <form onSubmit={form.handleSubmit(data => console.log(data))}>
 *     <input value={form.values.username} onChange={e => form.setValue("username", e.target.value)} />
 *     {form.validatingFields.username && <span>Checking availability...</span>}
 *     {form.errors.username && <span>{form.errors.username}</span>}
 *
 *     <select value={form.values.branchId} onChange={e => form.setValue("branchId", e.target.value)}>
 *       <option value="1">Branch 1</option>
 *       <option value="2">Branch 2</option>
 *     </select>
 *
 *     <select value={form.values.referrerId} onChange={e => form.setValue("referrerId", e.target.value)}>
 *       {form.cascade.referrerId?.map(ref => (
 *         <option key={ref.id} value={ref.id}>{ref.name}</option>
 *       ))}
 *     </select>
 *
 *     <button type="submit">Submit</button>
 *   </form>
 * );
 * ```
 */
export function useForm<
  TSchema extends z.ZodObject<any> | undefined = undefined,
  TDefault = TSchema extends z.ZodObject<any> ? z.infer<TSchema> : unknown,
  TComputed extends Record<string, any> = {},
  TAsyncValidation extends Record<string, any> = {},
  TCascade extends Record<string, any> = {},
  TSteps extends
    | Array<
        Array<Path<SchemaType<TSchema, ResolveFormDefault<TDefault, TPreload>>>>
      >
    | undefined = undefined,
  TNormalize extends Record<string, any> = {},
  TPreload = unknown,
>(
  options?: FormOptions<
    TSchema,
    TDefault,
    TComputed,
    TAsyncValidation,
    any,
    TSteps,
    TNormalize,
    TPreload
  > & {
    cascade?: {
      [K in keyof TCascade]: CascadeField<
        SchemaType<TSchema, ResolveFormDefault<TDefault, TPreload>>,
        TCascade[K]
      >;
    };
    // steps?: Array<Array<Path<SchemaType<TSchema, TDefault>>>>;
  },
): FormInstance<
  InferNormalized<
    TSchema extends z.ZodObject<any>
      ? Prettify<z.infer<TSchema> & InferComputed<TComputed>>
      : Prettify<
          ResolveFormDefault<TDefault, TPreload> & InferComputed<TComputed>
        >,
    TNormalize
  >,
  TAsyncValidation,
  TCascade,
  //@ts-expect-error steps is not infered correctly
  TSteps,
  TSchema extends z.ZodObject<any>
    ? Prettify<z.infer<TSchema> & InferComputed<TComputed>>
    : Prettify<
        ResolveFormDefault<TDefault, TPreload> & InferComputed<TComputed>
      >
> {
  const {
    schema,
    validateOn = "change-submit",
    defaultValues = {} as TDefault,
    preload,
    errors = {},
    mode = "controlled",
    errorParser,
    check,
    computed,
    onSubmit,
    onReady,
    autoFocusOnError = true,
    autoClearError = true,
    draftFirst = false,
    preventUnload = false,
  } = options || {};

  const persistKey = options?.persistKey;
  const formIdRef = useRef<string>(
    options?.id ||
      persistKey ||
      `form_${Math.random().toString(36).substring(2, 9)}`,
  );

  const cascadeRef = useRef(options?.cascade);
  cascadeRef.current = options?.cascade;
  const computedRef = useRef(computed);
  computedRef.current = computed;
  const arrayKeysRef = useRef<Record<string, string[]>>({});

  const channelBus = useMemo(() => createFormBus(), []);

  // validation state
  const [isValidated, setIsValidated] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const [, forceRender] = useState(0);
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // async preload state
  const preloadRef = useRef(preload);
  preloadRef.current = preload;
  const preloadVersionRef = useRef(0);
  const hasPreload = Boolean(preload && preload.enabled !== false);
  const preloadEnabled = hasPreload;
  const preloadDeps = preload?.deps ?? [];

  const [preloadedState, setPreloadedState] = useState<{
    generation: number;
    data: Record<string, any> | null;
  }>({ generation: 0, data: null });
  const [isPreloading, setIsPreloading] = useState<boolean>(preloadEnabled);
  const [preloadError, setPreloadError] = useState<unknown>(null);

  const effectiveDefaults = useMemo(() => {
    const base = isPlainObject(defaultValues)
      ? (defaultValues as Record<string, any>)
      : {};
    if (!preloadedState.data) return base;
    return deepMergeDefaults(base, preloadedState.data);
  }, [defaultValues, preloadedState.data]);

  const runPreload = useCallback(async () => {
    const currentPreload = preloadRef.current;
    if (!currentPreload || currentPreload.enabled === false) {
      if (isMountedRef.current) {
        setIsPreloading(false);
      }
      return;
    }

    const version = ++preloadVersionRef.current;
    setIsPreloading(true);
    setPreloadError(null);

    try {
      const data = await currentPreload.fn();
      if (!isMountedRef.current || version !== preloadVersionRef.current) {
        return;
      }

      if (data && typeof data === "object") {
        setPreloadedState({
          generation: version,
          data: structuredClone(data) as Record<string, any>,
        });
        currentPreload.onSuccess?.(data as any);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== preloadVersionRef.current) {
        return;
      }
      setPreloadError(err);
      currentPreload.onError?.(err);
    } finally {
      if (isMountedRef.current && version === preloadVersionRef.current) {
        setIsPreloading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!preloadEnabled) {
      setIsPreloading(false);
      return;
    }

    void runPreload();

    return () => {
      preloadVersionRef.current++;
    };
  }, [preloadEnabled, runPreload, ...preloadDeps]);

  // validation state for debounced async operations
  const [validatingFields, setValidatingFields] = useState<
    Record<string, boolean>
  >({});
  const isValidating = Object.values(validatingFields).some(Boolean);

  const [loadingCascades, setLoadingCascades] = useState<
    Record<string, boolean>
  >({});
  const asyncTimersRef = useRef<Record<string, any>>({});
  const asyncVersionsRef = useRef<Record<string, number>>({});

  let runAsyncValidation: (name: string, value: any) => void = () => {};
  let runAllAsyncValidations: () => Promise<{
    success: boolean;
    errors: Record<string, string>;
  }> = async () => ({ success: true, errors: {} });

  // Draft listeners
  const draftListeners = useRef<{
    save?: (values: any) => void;
    restore?: (values: any) => void;
  }>({});

  // values
  const formValues = useRef({} as Record<string, any>);
  const initialValuesRef = useRef<any>(null);
  if (initialValuesRef.current === null) {
    initialValuesRef.current = structuredClone(effectiveDefaults);
  }
  const computing = useRef<Set<string>>(new Set());
  const computedFieldsRef = useRef<Record<string, ComputedEntry<TDefault>>>({});
  const computedUnsubscribesRef = useRef<Record<string, (() => void)[]>>({});
  const computedGraphRef = useRef<Record<string, string[]>>({});
  const computedRunTokensRef = useRef<Record<string, number>>({});

  // watched fields state (triggers re-renders)
  const watchedFieldsRef = useRef<Set<string>>(new Set());

  // errors
  const formErrors = useRef<Partial<Record<string, string>>>({});

  // subscribers
  const globalSubscribers = useRef<Set<(values: any) => void>>(new Set());
  const fieldSubscribersRef = useRef<Record<string, Set<(value: any) => void>>>(
    {},
  );
  const fieldRegistryRef = useRef<
    Record<string, FieldRegistrationOptions<any, any>>
  >({});
  const fieldsTransformsRef = useRef<Map<string, ((val: any) => any)[]>>(
    new Map(),
  );
  const fieldsValidationsRef = useRef<Map<string, (val: any) => any>>(
    new Map(),
  );

  const fieldErrorSubscribersRef = useRef<
    Record<string, Set<(err: string | undefined) => void>>
  >({});

  // store field refs
  const fieldRefs = useRef<Record<string, string>>({});
  const registerUnsubsRef = useRef<Record<string, (() => void)[]>>({});

  const pendingFields = new Set<string>();
  let notifyScheduled = false;

  const dirtyFieldsRef = useRef<Record<string, boolean>>({});
  const touchedFieldsRef = useRef<Record<string, boolean>>({});

  const isDirty = useCallback((name?: string) => {
    if (!name) return Object.values(dirtyFieldsRef.current).some(Boolean);
    return !!dirtyFieldsRef.current[name];
  }, []);

  const isTouched = useCallback((name?: string) => {
    if (!name) return Object.values(touchedFieldsRef.current).some(Boolean);
    return !!touchedFieldsRef.current[name];
  }, []);

  const markTouched = useCallback((name: string) => {
    touchedFieldsRef.current[name] = true;
  }, []);

  const markDirty = useCallback((name: string) => {
    dirtyFieldsRef.current[name] = true;
  }, []);

  const currentSchema = useRef<z.ZodObject<any> | undefined>(
    schema && isZodSchema(schema) ? schema : undefined,
  );

  //conditionals
  const conditionalRulesRef = useRef<
    Array<{ fields: string[]; config: ConditionalConfig<TDefault> }>
  >([]);
  const hiddenFieldsRef = useRef<Record<string, boolean>>({});
  const requiredFieldsRef = useRef<Record<string, boolean>>({});
  // optional: track unregister for each field
  const unregisteredRef = useRef<Record<string, boolean>>({});
  const visibilitySubscribersRef = useRef<Record<string, Set<() => void>>>({});

  const previousErrorsRef = useRef<Record<string, string | undefined>>({});

  // placeholders
  const generatePlaceholders = useMemo(() => {
    if (mode === "controlled")
      return flattenFormValues({
        ...createDefaultValues(currentSchema.current),
        // ...defaultValues,
      });

    return {};
  }, [mode, currentSchema, defaultValues]);

  //validate on values change
  useEffect(() => {
    const handler = debounce(() => {
      formValidation().then(({ isValidated }) => {
        setIsValidated(isValidated);
      });
    }, 200);

    handler();

    return () => handler.cancel();
  }, [formValues, currentSchema, mode]);

  //set schema on schema change
  useEffect(() => {
    if (schema) {
      if (!isZodSchema(schema)) {
        throw new Error("Schema is not a zod schema.");
      } else {
        resetErrors();
        currentSchema.current = schema;
      }
    } else {
      currentSchema.current = undefined;
    }
  }, [schema]);

  //set errors on errors change
  useEffect(() => {
    const flattenedErrors = flattenFormValues(errors);
    const errorsUnchanged = shallowEqual(
      previousErrorsRef.current,
      flattenedErrors,
    );

    if (errorsUnchanged) return;

    previousErrorsRef.current = flattenedErrors;

    setErrors(errors);
  }, [errors]);

  // -----------------------------
  // Draft hooks
  // -----------------------------
  const onDraftSave = useCallback((callback: (values: TDefault) => void) => {
    draftListeners.current.save = callback;
  }, []);

  const onDraftRestore = useCallback((callback: (values: TDefault) => void) => {
    draftListeners.current.restore = callback;
  }, []);

  const writeDraftDebounced = useCallback(
    (channel?: "immediate" | "debounced") => {
      if (!persistKey) return;

      draftListeners.current.save?.(formValues.current);

      // Computed fields are derived: never persist them in drafts, otherwise a
      // stale derived value can be restored before it is recomputed. Strip
      // their flat keys *before* diffing so nested computed paths
      // (e.g. `"totals.grand"`) cannot leak in through a parent object.
      const persistableValues = { ...formValues.current };
      for (const key of Object.keys(persistableValues)) {
        if (computedFieldsRef.current[key]) delete persistableValues[key];
      }

      const dirtyPayload = extractDirtyValues(
        persistableValues,
        initialValuesRef.current || effectiveDefaults || {},
        dirtyFieldsRef.current,
      );

      // If no dirty fields, remove any stale draft from storage
      if (Object.keys(dirtyPayload).length === 0) {
        deleteDraft(persistKey);
        return;
      }

      if (channel === "immediate") {
        writeDraftImmediate(persistKey, dirtyPayload);
        return;
      }

      writeDraft(persistKey, dirtyPayload);
    },
    [persistKey, effectiveDefaults],
  );

  const setSchema = useCallback((newSchema?: z.ZodObject<any>) => {
    currentSchema.current = newSchema;
  }, []);

  const triggerRerender = useCallback(() => {
    if (isMountedRef.current) {
      forceRender((prev) => prev + 1);
    }
  }, []);

  const normalizeRef = useRef(options?.normalize);
  normalizeRef.current = options?.normalize;

  function applyNormalizer(name: string, value: any, previousValue: any) {
    const activeNormalize = normalizeRef.current as Record<
      string,
      ((value: any, prev: any) => any) | undefined
    >;
    if (!activeNormalize) return value;

    const wildcardName = name.replace(/\.\d+($|\.)/g, ".*$1");
    const normalizer = activeNormalize[name] || activeNormalize[wildcardName];
    return normalizer ? normalizer(value, previousValue) : value;
  }

  const setValue = useCallback(
    (name: string, value: any, opts: { silent?: boolean } = {}) => {
      if (mode === "uncontrolled") return;

      const previousValue = formValues.current[name];

      // Apply declarative normalizer if present
      value = applyNormalizer(name, value, previousValue);

      value = applyTransformations(name as string, value);

      // If value hasn't changed (e.g., invalid characters stripped by normalizer), exit early!
      if (previousValue === value) {
        // 🔔 Notify subscribers
        notifySubscribers(name as any);
        return;
      }

      // Always update ref for consistency
      const isComputed = !!computedFieldsRef.current[name];

      // Never leave stale nested remnants of a previous object/array computed
      // value behind when the derived value changes shape (`{...}` → number).
      if (isComputed) {
        const prefix = `${name}.`;
        for (const key of Object.keys(formValues.current)) {
          if (key.startsWith(prefix)) delete formValues.current[key];
        }
      }

      formValues.current[name] = value;

      if (isComputed) {
        // Derived values are never "dirty" user edits and must not leak into
        // drafts/changes bookkeeping.
        delete dirtyFieldsRef.current[name];
      } else {
        const initialValue = getValueByPath(
          initialValuesRef.current || effectiveDefaults,
          name,
        );
        if (areFlatValuesEqual(value, initialValue)) {
          delete dirtyFieldsRef.current[name];
        } else {
          markDirty(name);
        }
      }

      if (!opts.silent) {
        channelBus.channel("value:*").emit(getValues());
        channelBus.channel(`value:${name}` as any).emit(value);

        if (
          !isComputed &&
          (validateOn === "change-submit" || validateOn === "change")
        ) {
          validateField(name, value);
          // Trigger debounced async validation with previous value reference
          runAsyncValidation(name, value);
        }

        const validator = fieldsValidationsRef.current.get(name);

        if (validator) {
          const error = validator(value);
          setFieldError(name, error);
        }

        // 🔔 Notify subscribers
        notifySubscribers(name as any);

        // Update state if field is watched or we are in controlled mode (triggers re-render)
        const isWatched = Array.from(watchedFieldsRef.current).some(
          (w) =>
            name === w || name.startsWith(`${w}.`) || w.startsWith(`${name}.`),
        );
        if (isWatched) {
          // || mode === "controlled"
          if (!isComputed) writeDraftDebounced("immediate");
          triggerRerender();
        } else {
          if (!isComputed) writeDraftDebounced();
          evaluateConditionals();
        }
      }
    },
    [mode, writeDraftDebounced, runAsyncValidation],
  );

  // Keep the latest setValue reachable from stable callbacks (the computed
  // registry outlives individual renders).
  const setValueRef = useRef(setValue);
  setValueRef.current = setValue;
  // Assigned once the computed helpers below are created.
  const reconcileComputedArraysRef = useRef<() => void>(() => {});

  const setValues = useCallback(
    (
      values: any,
      setOpts?: {
        overwrite?: boolean;
      },
      skipWriteDraft = false,
    ) => {
      // Flatten incoming values for consistent key access
      const flattened = flattenFormValues(values);

      if (normalizeRef.current) {
        for (const key of Object.keys(flattened)) {
          flattened[key] = applyNormalizer(
            key,
            flattened[key],
            formValues.current[key],
          );
        }
      }

      // Computed values are intentionally preserved during overwrites rather
      // than reset to empty placeholders (which briefly exposed `{}` for
      // object/array computed fields). `reconcileComputedArrays` below drops
      // values whose array index no longer exists, and dependency
      // notifications/`initialize` refresh them right after this write.
      const preservedComputed: Record<string, any> = {};
      if (setOpts?.overwrite) {
        for (const key of Object.keys(computedFieldsRef.current)) {
          if (key in formValues.current) {
            preservedComputed[key] = formValues.current[key];
          }
        }
      }

      const keysToNotify = setOpts?.overwrite
        ? new Set([
            ...Object.keys(formValues.current),
            ...Object.keys(flattened),
            ...Object.keys(preservedComputed),
          ])
        : new Set(Object.keys(flattened));

      formValues.current = {
        ...(setOpts?.overwrite ? {} : formValues.current),
        ...preservedComputed,
        ...flattened,
      };

      // Drop registrations (and their stale values) for array indices that no
      // longer exist after this write.
      reconcileComputedArraysRef.current();

      channelBus.channel("value:*").emit(getValues());

      // 🔔 Notify all affected subscribers
      keysToNotify.forEach((key) => {
        if (!(key in formValues.current)) return;
        channelBus.channel(`value:${key}` as any).emit(getValue(key));
        notifySubscribers(key as any);
      });

      if (!skipWriteDraft) {
        Object.keys(flattened).forEach((key) => {
          if (computedFieldsRef.current[key]) return;
          dirtyFieldsRef.current[key] = true;
        });
        // Trigger rerender when structure changes
        triggerRerender();

        writeDraftDebounced();
      }
    },
    [writeDraftDebounced, triggerRerender],
  );

  const getValue = useCallback(
    (name: string) => getValueByPath(getValues(), name),
    [],
  );

  const getValues = useCallback(
    () => nestFormValues(formValues.current) as TDefault,
    [],
  );

  const setFieldError = useCallback(
    (name: string, error: string | undefined) => {
      const prevError = formErrors.current[name];

      // Prevent triggering the same error again
      if (prevError === error) return;

      formErrors.current[name] = errorParser ? errorParser(error ?? "") : error;

      // notify only the affected field
      fieldErrorSubscribersRef.current[name]?.forEach((fn) => fn(error));
    },
    [],
  );

  const setErrors = useCallback(
    (errors?: Record<string, string | undefined> | z.ZodError["issues"]) => {
      if (!errors || Object.keys(errors).length === 0)
        return Object.keys(fieldErrorSubscribersRef.current).forEach((key) => {
          setFieldError(key, undefined);
        });

      const mapped = isZodError(errors)
        ? mapZodErrors(errors)
        : flattenFormValues(errors);

      Object.keys(formErrors.current).forEach((key) => {
        setFieldError(key, undefined);
      });

      Object.keys(mapped).forEach((key) => {
        setFieldError(key, mapped[key]);
      });
    },
    [setFieldError],
  );

  const getError = useCallback(
    (name: keyof TDefault) =>
      getValueByPath(formErrors.current, name as string),
    [],
  );

  const getErrors = useCallback(() => formErrors.current, []);

  function resetErrors() {
    if (!formErrors.current || Object.keys(formErrors.current).length === 0)
      return;
    setErrors(
      Object.keys(formErrors.current).reduce(
        (acc, key) => {
          acc[key] = undefined;
          return acc;
        },
        {} as Record<string, undefined>,
      ),
    );
  }

  //validate single field
  const validateField = useCallback(
    debounce(async (name: string, inputValue?: InputValue) => {
      if (!name || !currentSchema.current || mode === "uncontrolled") return;

      const valToValidate =
        inputValue !== undefined ? inputValue : formValues.current[name];

      const result = await validateForm(currentSchema.current, {
        [name]: valToValidate,
      });

      if (!result.success) {
        const fieldError = result.errors[name as string] ?? undefined;

        setFieldError(name, fieldError);
      } else {
        setFieldError(name, undefined);
      }
    }, 150),
    [currentSchema, mode, setFieldError],
  );

  async function formValidation() {
    if (!currentSchema.current || mode === "uncontrolled")
      return { isValidated: false, formValues: formValues.current };

    const result = await validateForm(
      currentSchema.current,
      formValues.current as Record<string, unknown>,
    );

    if (result.success) {
      formValues.current = {
        ...formValues.current,
        ...flattenFormValues(result.data),
      };
    }

    return {
      isValidated: result.success,
      formValues: result.data,
      formErrors: !result.success ? result.errors : undefined,
    };
  }

  const validatePartial = useCallback(async (values: Partial<TDefault>) => {
    if (!currentSchema.current || mode === "uncontrolled") return;

    const flat = flattenFormValues(values);
    const fields = {} as Partial<TDefault>;

    for (const [key, val] of Object.entries(flat)) {
      //@ts-ignore
      fields[key] = val;
    }

    const result = await validateForm(currentSchema.current, fields);

    if (!result.success) {
      const errors = {};
      for (const [key, _] of Object.entries(flat)) {
        //@ts-ignore
        errors[key] = result.errors[key];
      }
      setErrors({ ...formErrors.current, ...errors });
    }
  }, []);

  //run validation before submit
  async function validateAndSubmit() {
    // resetErrors();

    // 1️⃣ Schema validation
    if (
      currentSchema.current &&
      (validateOn === "change-submit" || validateOn === "submit")
    ) {
      const validate = await formValidation();

      if (!validate.isValidated) {
        setIsValidated(false);
        setErrors(validate.formErrors);
        focusFirst(validate.formErrors);

        return;
      }

      resetErrors();
    }

    // 2️⃣ Custom check
    if (check) {
      //@ts-ignore
      const checkResult = await check(getValues(), {
        multiPathError,
        focus,
        // setErrors,
        // mapErrors: (errors, path) => setErrors(mapErrors(errors, path)),
      });

      if (checkResult && Object.keys(checkResult).length > 0) {
        setIsValidated(false);
        setErrors(checkResult);

        focusFirst(checkResult);

        return;
      }

      resetErrors();
    }

    // 3️⃣ Async validations
    if (options?.asyncValidate) {
      const asyncResult = await runAllAsyncValidations();
      if (!asyncResult.success) {
        setIsValidated(false);
        setErrors({ ...formErrors.current, ...asyncResult.errors });
        focusFirst(asyncResult.errors);
        return;
      }
    }

    // resetErrors();

    return getValues();
  }

  const focus = useCallback((name: string) => {
    if (typeof document === "undefined") return;
    const ref = fieldRefs.current[name];
    if (!ref) return;

    let element = document.querySelector(
      `[data-input-ref="${ref}"]`,
    ) as HTMLElement;
    if (element) {
      const isInput = ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName);
      if (!isInput) {
        const nested = element.querySelector(
          "input, textarea, select",
        ) as HTMLElement;
        if (nested) {
          element = nested;
        }
      }
      if (typeof element.focus === "function") {
        element.focus();
      }
    }
  }, []);

  function focusFirst(obj: Partial<Record<string, string>> | undefined) {
    if (!obj || !autoFocusOnError) return;
    const first = Object.keys(obj)[0];
    focus(first);
  }

  // --- Public notify() ---
  function notifySubscribers<P extends Path<TDefault>>(path: P) {
    pendingFields.add(path);

    scheduleNotify();
  }

  function scheduleNotify() {
    if (notifyScheduled) return;
    notifyScheduled = true;

    setTimeout(() => {
      notifyScheduled = false;

      // Capture and clear pending fields
      const fields = Array.from(pendingFields);
      pendingFields.clear();

      // 1️⃣ Notify all relevant field subscribers
      for (const [subPath, subscribers] of Object.entries(
        fieldSubscribersRef.current,
      )) {
        const shouldNotify = fields.some(
          (path) =>
            path === subPath ||
            path.startsWith(`${subPath}.`) ||
            subPath.startsWith(`${path}.`),
        );
        if (shouldNotify) {
          const value = getValue(subPath as Path<TDefault>) ?? "";
          for (const cb of subscribers) {
            cb(value);
          }
        }
      }

      // 2️⃣ Notify global subscribers once
      if (globalSubscribers.current.size > 0) {
        for (const cb of globalSubscribers.current) {
          cb(getValues());
        }
      }
    });
  }

  const subscribe = useCallback(
    (
      nameOrCallback: string | string[] | Subscriber<any>,
      callback?: Subscriber<any>,
      opts?: { internalRef?: string; immediate?: boolean },
    ) => {
      // --- GLOBAL SUBSCRIPTION ---
      if (typeof nameOrCallback === "function") {
        globalSubscribers.current.add(nameOrCallback);
        return () => {
          globalSubscribers.current.delete(nameOrCallback);
        };
      }

      // --- FIELD SUBSCRIPTION ---
      const fields = Array.isArray(nameOrCallback)
        ? nameOrCallback
        : [nameOrCallback];

      const cb = callback!;
      for (const field of fields) {
        // Associate ref (for cleanup when unmounting a field)
        if (opts?.internalRef) {
          fieldRefs.current[field] = opts.internalRef;
        }

        // Create new set if it doesn’t exist
        let subscribers = fieldSubscribersRef.current[field];
        if (!subscribers) {
          subscribers = new Set();
          fieldSubscribersRef.current[field] = subscribers;
        }

        if (opts?.immediate !== false) cb(getValue(field));
        subscribers.add(cb);
      }

      // --- UNSUBSCRIBE CLEANUP ---
      return () => {
        for (const field of fields) {
          const subscribers = fieldSubscribersRef.current[field];
          if (!subscribers) continue;

          subscribers.delete(cb);

          // If no subscribers remain, clean up
          if (subscribers.size === 0) {
            delete fieldSubscribersRef.current[field];

            // Optional: clean up fieldRef if linked
            if (
              opts?.internalRef &&
              fieldRefs.current[field] === opts.internalRef
            ) {
              delete fieldRefs.current[field];
            }
          }
        }
      };
    },
    [],
  );

  // -----------------------------
  // Computed fields
  // -----------------------------

  /**
   * Returns true when adding edges from `name` to `deps` would create a
   * circular dependency (including transitive cycles).
   */
  const wouldCreateComputedCycle = useCallback(
    (name: string, deps: string[]): boolean => {
      const graph = computedGraphRef.current;
      const stack = [...deps];
      const seen = new Set<string>();

      while (stack.length > 0) {
        const dep = stack.pop()!;
        if (dep === name) return true;
        if (seen.has(dep)) continue;
        seen.add(dep);

        const next = graph[dep];
        if (next) stack.push(...next);
      }

      return false;
    },
    [],
  );

  const removeComputed = useCallback((name: string) => {
    const unsubs = computedUnsubscribesRef.current[name];
    if (unsubs) {
      unsubs.forEach((unsub) => unsub());
      delete computedUnsubscribesRef.current[name];
    }

    delete computedFieldsRef.current[name];
    delete computedGraphRef.current[name];
    delete computedRunTokensRef.current[name];
    delete formValues.current[name];
    const prefix = `${name}.`;
    for (const key of Object.keys(formValues.current)) {
      if (key.startsWith(prefix)) delete formValues.current[key];
    }
    delete dirtyFieldsRef.current[name];
    delete touchedFieldsRef.current[name];
    delete formErrors.current[name];
    computing.current.delete(name);
  }, []);

  const safeCompute = useCallback(
    (name: string, opts?: { silent?: boolean }): boolean => {
      const entry = computedFieldsRef.current[name];
      if (!entry) return false;
      if (computing.current.has(name)) return false; // avoid synchronous recursion

      computing.current.add(name);
      const token = (computedRunTokensRef.current[name] || 0) + 1;
      computedRunTokensRef.current[name] = token;

      try {
        const fn = resolveComputedFn(computedRef.current, name, entry);
        const result = fn(getValues(), entry.index as number);

        if (result instanceof Promise) {
          result
            .then((value) => {
              // Discard stale async computations.
              if (computedRunTokensRef.current[name] !== token) return;

              const currentValue = getValue(name as Path<TDefault>);
              if (areFlatValuesEqual(value, currentValue)) return;

              // Async results arrive after render/init, so always publish them
              // as normal updates (the init-time `silent` flag must not mute
              // subscribers).
              setValueRef.current(name, value);
              triggerRerender();
            })
            .catch((err) => {
              console.error(`Computed field "${name}" failed:`, err);
            });
          return false;
        }

        const currentValue = getValue(name as Path<TDefault>);
        if (areFlatValuesEqual(result, currentValue)) return false;

        setValueRef.current(name, result, opts);
        return true;
      } finally {
        computing.current.delete(name);
      }
    },
    [getValue, getValues, triggerRerender],
  );

  const compute = useCallback(
    (
      name: string,
      depsOrFn: any[] | ((values: any, index: number) => any),
      maybeFn?: (values: any, index: number) => any,
      index?: number,
      opts?: { silent?: boolean },
    ): boolean => {
      const deps: any[] = Array.isArray(depsOrFn) ? depsOrFn : [];
      const fn = Array.isArray(depsOrFn) ? maybeFn! : depsOrFn;

      if (typeof fn !== "function") {
        throw new Error("Invalid compute function");
      }

      const stringDeps = deps.filter(
        (dep): dep is string => typeof dep === "string",
      );

      if (stringDeps.includes(name)) {
        throw new Error(`Computed field "${name}" cannot depend on itself.`);
      }

      if (wouldCreateComputedCycle(name, stringDeps)) {
        throw new Error(
          `Computed field "${name}" has a circular dependency (${[
            ...stringDeps,
            name,
          ].join(" -> ")}).`,
        );
      }

      const previous = computedFieldsRef.current[name];
      const config = computedRef.current;
      const indexed = parseIndexedComputedName(name);
      const templateKey = indexed
        ? config?.[`${indexed.arrayPath}.*.${indexed.fieldName}`]
          ? `${indexed.arrayPath}.*.${indexed.fieldName}`
          : config?.[`${indexed.arrayPath}*${indexed.fieldName}`]
            ? `${indexed.arrayPath}*${indexed.fieldName}`
            : null
        : null;
      const template = templateKey ? config![templateKey] : null;
      // Array helpers register each index with the config's own `fn`, while a
      // manual per-index `form.compute` passes a different function.
      const configDriven = !!template && template.fn === fn;

      const previousStringDeps = previous
        ? (previous.deps || []).filter(
            (dep): dep is string => typeof dep === "string",
          )
        : null;
      const depsChanged =
        !previous || !sameStringDeps(previousStringDeps!, stringDeps);

      computedGraphRef.current[name] = stringDeps;

      if (depsChanged) {
        const existing = computedUnsubscribesRef.current[name];
        if (existing) existing.forEach((unsub) => unsub());
        computedUnsubscribesRef.current[name] = [];

        if (stringDeps.length > 0) {
          for (const dep of stringDeps) {
            const unsub = subscribe(dep, () => void safeCompute(name), {
              immediate: false,
            });
            computedUnsubscribesRef.current[name].push(unsub);
          }
        } else if (deps.length === 0) {
          // No dependencies at all: recompute whenever any value changes.
          const unsub = subscribe(() => void safeCompute(name), undefined, {
            immediate: false,
          });
          computedUnsubscribesRef.current[name].push(unsub);
        }
      }

      computedFieldsRef.current[name] = {
        ...(previous || {}),
        ...(indexed && templateKey
          ? {
              arrayPath: indexed.arrayPath,
              fieldName: indexed.fieldName,
              configKey: templateKey,
              fromConfig: configDriven,
            }
          : {}),
        ...(configDriven ? { configFn: fn as ComputedFn } : {}),
        deps,
        fn,
        index,
      } as ComputedEntry<TDefault>;

      return safeCompute(name, opts);
    },
    [subscribe, safeCompute, wouldCreateComputedCycle],
  );

  /**
   * Unregisters computed fields that belong to array indices which no longer
   * exist (e.g. `items.2.total` after an item is removed).
   */
  const removeStaleArrayComputed = useCallback(
    (arrayPath: string, fieldName: string, length: number): boolean => {
      const prefix = `${arrayPath}.`;
      const suffix = `.${fieldName}`;
      let removed = false;

      for (const key of Object.keys(computedFieldsRef.current)) {
        if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue;

        const indexPart = key.slice(prefix.length, key.length - suffix.length);
        if (!/^\d+$/.test(indexPart)) continue;

        if (Number(indexPart) >= length) {
          removeComputed(key);
          removed = true;
        }
      }

      return removed;
    },
    [removeComputed],
  );

  const getArrayDataLength = useCallback(
    (arrayPath: string, values: Record<string, any>) => {
      const prefix = `${arrayPath}.`;
      const indices = new Set<number>();

      for (const key of Object.keys(values)) {
        if (!key.startsWith(prefix)) continue;
        // Ignore computed leaves: a preserved `items.2.total` must not keep a
        // removed item alive during reconciliation.
        if (computedFieldsRef.current[key]) continue;

        const indexPart = key.slice(prefix.length).split(".")[0];
        if (!/^\d+$/.test(indexPart)) continue;
        indices.add(Number(indexPart));
      }

      return indices.size;
    },
    [],
  );

  const reconcileComputedArrays = useCallback(() => {
    const config = computedRef.current;
    if (!config) return;

    for (const key in config) {
      const parsed = parseComputedArrayKey(key);
      if (!parsed) continue;

      const length = getArrayDataLength(parsed.arrayPath, formValues.current);
      removeStaleArrayComputed(parsed.arrayPath, parsed.fieldName, length);
    }
  }, [getArrayDataLength, removeStaleArrayComputed]);

  reconcileComputedArraysRef.current = reconcileComputedArrays;

  /**
   * (Re)registers every configured computed field against the current values.
   * Reads the latest config through `computedRef` so a new `fn` closure is
   * picked up without forcing a full re-registration on every render.
   */
  const registerComputed = useCallback(
    (
      currentValues: Record<string, any>,
      opts?: { silent?: boolean },
    ): boolean => {
      const config = computedRef.current;
      if (!config) return false;

      let changed = false;

      for (const key in config) {
        const { deps, fn } = config[key];
        const parsed = parseComputedArrayKey(key);

        if (parsed) {
          const { arrayPath, fieldName } = parsed;
          const length = getArrayDataLength(arrayPath, currentValues);

          if (removeStaleArrayComputed(arrayPath, fieldName, length)) {
            changed = true;
          }

          for (let i = 0; i < length; i++) {
            const computedName = `${arrayPath}.${i}.${fieldName}`;
            const fieldDeps = extraxtArrayPrefixies(arrayPath, i, deps);
            const didChange = compute(
              computedName,
              fieldDeps,
              fn as (values: any, index: number) => any,
              i,
              opts,
            );

            const entry = computedFieldsRef.current[computedName];
            if (entry) {
              entry.arrayPath = arrayPath;
              entry.fieldName = fieldName;
              entry.configKey = key;
              entry.fromConfig = true;
              entry.configFn = fn as ComputedFn;
            }

            changed = didChange || changed;
          }
        } else {
          const didChange = compute(
            key,
            deps || [],
            fn as (values: any, index: number) => any,
            undefined,
            opts,
          );

          const entry = computedFieldsRef.current[key];
          if (entry) {
            entry.configKey = key;
            entry.fromConfig = true;
            entry.configFn = fn as ComputedFn;
          }

          changed = didChange || changed;
        }
      }

      // Drop fields that were previously registered from the `computed` option
      // but are no longer part of it.
      const activeConfigKeys = new Set(Object.keys(config));
      for (const name of Object.keys(computedFieldsRef.current)) {
        const entry = computedFieldsRef.current[name];
        if (
          entry.fromConfig &&
          (!entry.configKey || !activeConfigKeys.has(entry.configKey))
        ) {
          removeComputed(name);
          changed = true;
        }
      }

      return changed;
    },
    [compute, getArrayDataLength, removeComputed, removeStaleArrayComputed],
  );

  const transform = useCallback(
    <P extends string>(path: P, fn: (val: any) => any) => {
      if (!fieldsTransformsRef.current.has(path)) {
        fieldsTransformsRef.current.set(path, []);
      }
      fieldsTransformsRef.current.get(path)!.push(fn);

      //@ts-ignore
      setValue(path, fn(getValue(path)));
    },
    [],
  );

  function applyTransformations(path: string, value: any) {
    const fns = fieldsTransformsRef.current.get(path);

    if (fns) {
      for (const transformFn of fns) {
        value = transformFn(value);
      }
    }

    return value;
  }

  function evaluateConditionals() {
    const values = getValues() as TDefault;

    // reset ephemeral metadata (we re-evaluate everything)
    hiddenFieldsRef.current = { ...(hiddenFieldsRef.current || {}) };
    requiredFieldsRef.current = { ...(requiredFieldsRef.current || {}) };
    unregisteredRef.current = { ...(unregisteredRef.current || {}) };

    for (const rule of conditionalRulesRef.current) {
      const { fields, config } = rule;
      let result: boolean;

      try {
        result = Boolean(config.when(values));
      } catch (err) {
        // if the condition throws, treat as false and continue
        result = false;
        // optionally log or surface dev warning
        // console.warn("conditional when() threw for rule", rule, err);
      }

      const effects = result ? (config.then ?? {}) : (config.else ?? {});

      for (const field of fields) {
        // apply visibility
        if (effects.visible !== undefined) {
          hiddenFieldsRef.current[field] = !effects.visible;
        }

        // apply unregister or clear behavior when hidden
        const isHidden = hiddenFieldsRef.current[field] === true;
        if (isHidden) {
          if (effects.clear) {
            // clear the value silently (avoid firing user-level subscriptions twice)
            setValue(field, undefined, { silent: true });
          }

          if (effects.unregister) {
            unregisteredRef.current[field] = true;
            // form.unregister(field);
          }

          // remove errors for hidden field
          delete formErrors.current[field];
        } else {
          // field visible → ensure unregister flag false
          unregisteredRef.current[field] = false;
        }
      }
    }

    notifyConditionalChange();
  }

  const conditional = useCallback(
    (fields: string | string[], cfg: ConditionalConfig<TDefault>) => {
      const normalized = Array.isArray(fields) ? fields : [fields];

      conditionalRulesRef.current.push({
        fields: normalized,
        config: cfg,
      });

      // evaluate immediately so state is correct before UI renders
      evaluateConditionals();

      // return an unregister handle for this rule.
      const ruleIndex = conditionalRulesRef.current.length - 1;
      return () => {
        conditionalRulesRef.current.splice(ruleIndex, 1);
        evaluateConditionals();
      };
    },
    [],
  );

  function subscribeVisibility(name: string, cb: () => void) {
    if (!visibilitySubscribersRef.current[name]) {
      visibilitySubscribersRef.current[name] = new Set();
    }
    visibilitySubscribersRef.current[name].add(cb);
    return () => {
      visibilitySubscribersRef.current[name].delete(cb);
      if (visibilitySubscribersRef.current[name].size === 0) {
        delete visibilitySubscribersRef.current[name];
      }
    };
  }

  function notifyConditionalChange() {
    const map = visibilitySubscribersRef.current;
    for (const key in map) {
      const set = map[key];
      set.forEach((cb) => cb());
    }
  }

  const watch = useCallback((fields?: string | string[]) => {
    // If no fields provided, watch all fields
    const fieldsToWatch = !fields
      ? Object.keys(formValues.current) // Watch all fields
      : Array.isArray(fields)
        ? fields
        : [fields];

    if (!fields) watchedFieldsRef.current.clear();

    // Track fields for reactivity
    fieldsToWatch.forEach((field) => {
      if (field) {
        // Ensure field is not empty
        watchedFieldsRef.current.add(field);
      }
    });

    // Return current values
    if (!fields) return getValues();
    const result = fieldsToWatch.map((field) => getValue(field));

    if (!Array.isArray(fields) && result.length === 1) return result[0];

    if (Array.isArray(fields)) {
      // Return both array and object types
      return Object.assign(
        result,
        Object.fromEntries(
          fields.map((field, index) => [field, result[index]]),
        ),
      );
    }

    return result;
  }, []);

  const subscribeFieldError = useCallback(
    (name: string, callback: (error: string | undefined) => void) => {
      if (!fieldErrorSubscribersRef.current[name]) {
        fieldErrorSubscribersRef.current[name] = new Set();
      }

      const set = fieldErrorSubscribersRef.current[name];
      set.add(callback);

      // immediately emit current error
      callback(formErrors.current[name]);

      return () => {
        set.delete(callback);
        if (set.size === 0) {
          delete fieldErrorSubscribersRef.current[name];
        }
      };
    },
    [],
  );

  const unsubscribeField = useCallback(
    (name: string, callback: (value: any) => void) => {
      const set = fieldSubscribersRef.current[name as string];

      if (set && callback) set.delete(callback);

      delete fieldErrorSubscribersRef.current[name];
      delete fieldRefs.current[name as string];
      delete dirtyFieldsRef.current[name as string];
      delete touchedFieldsRef.current[name as string];
      fieldsTransformsRef.current.delete(name as string);
      delete formErrors.current[name];
      fieldsValidationsRef.current.delete(name);
    },
    [],
  );

  const unsubscribeFieldPrefix = useCallback(
    (prefix: keyof TDefault) => {
      for (const key of Object.keys(fieldSubscribersRef.current)) {
        if (key.startsWith(prefix as string)) {
          fieldSubscribersRef.current[key].forEach((cb) => {
            unsubscribeField(key, cb);
          });
        }
      }
    },
    [unsubscribeField],
  );

  //initialize form
  // Intentionally depends only on defaultValues.
  // Draft restoration & computed logic are internally guarded.
  const { initialize } = useFormInitialization({
    //@ts-ignore
    defaultValues: effectiveDefaults,
    persistKey,
    draftFirst,
    generatePlaceholders,
    computed,
    draftListeners,
    onReady,
    setValues,
    createHandlerContext,
    registerComputed,
    initialValuesRef,
    dirtyFieldsRef,
    hasPreload,
    preloadGeneration: preloadedState.generation,
    isPreloading,
    getCurrentFlatValues: () => formValues.current,
    triggerRerender,
  });

  const reset = useCallback(
    (opts?: { ignoreDefaults?: boolean }) => {
      Object.keys(fieldErrorSubscribersRef.current).forEach((name) =>
        fieldErrorSubscribersRef.current[name]?.forEach((fn) => fn(undefined)),
      );

      dirtyFieldsRef.current = {};
      touchedFieldsRef.current = {};

      const resetValues = mergeInitialValues({
        saved: {},
        defaults: opts?.ignoreDefaults ? {} : effectiveDefaults,
        draftFirst: false,
        generatePlaceholders,
      });

      setValues(resetValues, { overwrite: true }, true);

      setErrors({});
      formErrors.current = {};

      if (persistKey) deleteDraft(persistKey);

      // 🔔 Clear form metadata context
      // metaRef.current.clear();

      // 🔔 Reset wizard step state back to step 1
      setCurrentStep(0);

      // 🔔 Re-calculate all computed fields after reset using the initialize helper
      initialize(resetValues, { silent: false });

      triggerRerender();
    },
    [
      effectiveDefaults,
      persistKey,
      getValues,
      getValue,
      generatePlaceholders,
      triggerRerender,
      setValues,
      initialize,
    ],
  );

  const resetField = useCallback(
    (name: string) => {
      const combined = {
        ...generatePlaceholders,
        ...flattenFormValues(effectiveDefaults),
      };
      const defaultValue = combined[name];

      formValues.current[name] = defaultValue;
      delete dirtyFieldsRef.current[name];
      delete touchedFieldsRef.current[name];
      setFieldError(name, undefined);

      channelBus.channel("value:*").emit(getValues());
      //@ts-ignore
      channelBus.channel(`value:${name}`).emit(defaultValue);
      //@ts-ignore
      notifySubscribers(name);
      writeDraftDebounced();
    },
    [
      generatePlaceholders,
      effectiveDefaults,
      setFieldError,
      getValues,
      writeDraftDebounced,
    ],
  );

  // -----------------------------
  // Async Validation Assignments
  // -----------------------------
  runAsyncValidation = useCallback(
    (name: string, value: any) => {
      const config = (options?.asyncValidate as any)?.[name];
      if (!config) return;

      // Clear previous timer for this field
      if (asyncTimersRef.current[name]) {
        clearTimeout(asyncTimersRef.current[name]);
      }

      // Set current version of this request
      const currentVersion = (asyncVersionsRef.current[name] || 0) + 1;
      asyncVersionsRef.current[name] = currentVersion;

      const debounceTime = config.debounce ?? 500;

      asyncTimersRef.current[name] = setTimeout(async () => {
        setValidatingFields((prev) => ({ ...prev, [name]: true }));
        try {
          const error = await config.fn(value, getValues());

          // If this is still the latest request version, commit it!
          if (asyncVersionsRef.current[name] === currentVersion) {
            setFieldError(name, error || undefined);
          }
        } catch (err) {
          if (asyncVersionsRef.current[name] === currentVersion) {
            setFieldError(name, "Validation failed");
          }
        } finally {
          if (asyncVersionsRef.current[name] === currentVersion) {
            setValidatingFields((prev) => {
              const next = { ...prev };
              delete next[name];
              return next;
            });
          }
          setTimeout(() => focus(name), 10);
        }
      }, debounceTime);
    },
    [options, setFieldError, focus],
  );

  runAllAsyncValidations = useCallback(async () => {
    const asyncConfigs = options?.asyncValidate;
    if (!asyncConfigs) return { success: true, errors: {} };

    const errors: Record<string, string> = {};
    const promises = Object.entries(asyncConfigs).map(
      async ([name, config]: [string, any]) => {
        if (!config) return;
        const value = getValue(name);

        setValidatingFields((prev) => ({ ...prev, [name]: true }));
        try {
          const error = await config.fn(value, getValues());
          if (error) {
            errors[name] = error;
          } else {
            delete errors[name];
          }
        } catch (err) {
          errors[name] = "Validation failed";
        } finally {
          setValidatingFields((prev) => {
            const next = { ...prev };
            delete next[name];
            return next;
          });
        }
      },
    );

    await Promise.all(promises);
    return {
      success: Object.keys(errors).length === 0,
      errors,
    };
  }, [options, getValue, focus]);

  // -----------------------------
  // Patch Diffing (getChanges)
  // -----------------------------
  const getChanges = useCallback(() => {
    const flatDefaults = flattenFormValues(
      initialValuesRef.current || effectiveDefaults,
    );
    const flatCurrent = flattenFormValues(formValues.current);
    const changes: Record<string, any> = {};
    for (const key in flatCurrent) {
      if (!areFlatValuesEqual(flatCurrent[key], flatDefaults[key])) {
        changes[key] = flatCurrent[key];
      }
    }

    return nestFormValues(changes);
  }, [effectiveDefaults]);

  // Pure React state — no metaRef at all
  const [meta, setMeta] = useState<Record<string, unknown>>({});

  const formMetadata = useMemo(
    () => ({
      get<T = unknown>(key: string): T | undefined {
        return meta[key] as T | undefined;
      },
      set(key: string, value: unknown, opts?: { silent?: boolean }) {
        if (opts?.silent) {
          // In pure state, silent updates aren't possible without mutating
          // but you can just do a normal update
        }
        setMeta((prev) => ({ ...prev, [key]: value }));
      },
      delete(key: string) {
        setMeta((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      },
      has(key: string): boolean {
        return key in meta;
      },
      keys(): string[] {
        return Object.keys(meta);
      },
      values<T = unknown>(): T[] {
        return Object.values(meta) as T[];
      },
      clear() {
        setMeta({});
      },
      entries(): Record<string, unknown> {
        return meta;
      },
      raw(): Record<string, unknown> {
        return meta;
      },
    }),
    [meta],
  );

  function createHandlerContext(data: Record<string, any>) {
    return {
      setValues,
      setErrors,
      mapErrors: (errors: Record<string, any>, path: string) =>
        setErrors(mapErrors(errors, path)),
      reset,
      focus,
      array: (path: string) => handlerArrayHelpers(path, data),
      meta: formMetadata,
      getChanges,
    };
  }

  const handleSubmit = useCallback(
    (
      onValid: (
        data: any,
        ctx: HandlerContext<any>,
        raw: FormData,
      ) => void | Promise<void>,
    ) => {
      return async (event?: React.FormEvent) => {
        if (event) event.preventDefault();

        try {
          if (autoClearError) {
            setErrors({});
            setIsValidated(false);
          }
          const validatedData = await validateAndSubmit();
          if (!validatedData) return;

          setIsSubmitting(true);

          const data = structuredClone(validatedData);
          const raw =
            event?.currentTarget instanceof HTMLFormElement
              ? event.currentTarget
              : new FormData();

          //@ts-ignore
          await onValid(validatedData, createHandlerContext(data), raw);
        } finally {
          setIsSubmitting(false);
        }
      };
    },
    [],
  );

  const field = useCallback(<P extends Path<TDefault>>(path: P) => {
    return {
      get: () => getValue(path),
      set: (value: PathValue<TDefault, P>) => setValue(path, value),
      transform(fn: (val: any) => any) {
        transform(path, fn);
      },
      validate: () => {
        //@ts-ignore
        validateField(path, getValue(path));
        //@ts-ignore
        if (getError(path)) {
          focus(path);
        }
      },
      get error() {
        //@ts-ignore
        return getError(path);
      },
      get hasError() {
        //@ts-ignore
        return !!getError(path);
      },
      get isTouched() {
        return isTouched(path);
      },
      get isDirty() {
        return isDirty(path);
      },
      focus: () => focus(path),
      //@ts-ignore
      reset: () => resetField(path),
    };
  }, []);

  const array = useCallback((path: string) => {
    return formArrayHelper({
      path,
      get formValues() {
        return formValues.current;
      },
      setValues,
      computed,
      compute,
      getCurrentArrayValue: () => getDeepValue(formValues.current, path),
      getKeys: () => arrayKeysRef.current[path] || [],
      setKeys: (newKeys: string[]) => {
        arrayKeysRef.current[path] = newKeys;
      },
    });
  }, []);

  const group = useCallback(
    <P extends Path<TDefault>>(path: P) => {
      return groupHelpers({
        path,
        //@ts-ignore
        formValues: formValues.current,
        //@ts-ignore
        defaultValues: effectiveDefaults,
        setValues,
        getCurrentValue: () => getDeepValue(formValues.current, path),
        validateField,
        validatePartial,
      });
    },
    [effectiveDefaults],
  );

  const debug = useCallback(() => {
    const cascadeState = {} as any;
    const cascades = cascadeRef.current;
    if (cascades) {
      Object.keys(cascades).forEach((key) => {
        cascadeState[key] = {
          data: meta[`${key}.options`] ?? [],
          isLoading: !!loadingCascades[key],
        };
      });
    }

    return {
      values: { ...getValues() },
      errors: { ...getErrors() },
      dirty: { ...nestFormValues(dirtyFieldsRef.current) },
      touched: { ...nestFormValues(touchedFieldsRef.current) },
      computed: { ...computedFieldsRef.current },
      meta: { ...meta },
      cascade: cascadeState,
      subscriptions: {
        fields: { ...fieldSubscribersRef.current },
        errors: { ...fieldErrorSubscribersRef.current },
      },
      state: {
        isSubmitting,
        isValidated,
      },
    };
  }, [loadingCascades]);

  // -----------------------------
  // Cascading Option Binding Subscription
  // -----------------------------
  const lastWatchedValuesRef = useRef<Record<string, any[]>>({});
  useEffect(() => {
    const cascades = cascadeRef.current;
    if (!cascades) return;

    const unsubs: (() => void)[] = [];

    Object.entries(cascades).forEach(([fieldName, _config]) => {
      const triggerCascade = async () => {
        const latestConfig = (cascadeRef.current as any)?.[fieldName];
        if (!latestConfig) return;
        const currentValues = getValues();
        const watchedValues: string[] = Array.isArray(latestConfig.watch)
          ? latestConfig.watch.map((p: string) => getValue(p))
          : [];
        // 1. Skip if watched values haven't changed
        const prev = lastWatchedValuesRef.current[fieldName];
        const hasChanged =
          !prev || watchedValues.some((val, i) => val !== prev[i]);
        if (!hasChanged) return;
        // 2. Save current watched values
        lastWatchedValuesRef.current[fieldName] = watchedValues;
        setLoadingCascades((prev) => ({ ...prev, [fieldName]: true }));
        try {
          const resolved = await latestConfig.fn(currentValues, watchedValues);
          formMetadata.set(`${fieldName}.options`, resolved);
          latestConfig.onLoad?.(resolved);
        } catch (err) {
          console.error(
            `Cascading options failed for field ${fieldName}:`,
            err,
          );
        } finally {
          setLoadingCascades((prev) => {
            const next = { ...prev };
            delete next[fieldName];
            return next;
          });
        }
      };

      const initialConfig = cascades[fieldName];
      if (initialConfig) {
        // Subscribe to each watched field
        if (Array.isArray(initialConfig.watch)) {
          initialConfig.watch.forEach((watchField: string) => {
            const unsub = subscribe(watchField, () => {
              void triggerCascade();
            });
            unsubs.push(unsub);
          });
        } else {
          // Run initial load on mount if no dependencies
          void triggerCascade();
        }
      }
    });

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [getValues, getValue, subscribe]);

  const [currentStep, setCurrentStep] = useState<number>(0);
  const totalSteps = options?.steps?.length ?? 0;

  const nextStep = useCallback(async () => {
    if (!options?.steps) return true;
    const stepFields = options.steps[currentStep];
    if (!stepFields) return true;

    const stepErrors: Record<string, string> = {};
    let hasStepError = false;

    // 1. Zod schema validation
    if (currentSchema.current) {
      const validate = await formValidation();
      if (!validate.isValidated && validate.formErrors) {
        stepFields.forEach((field) => {
          const err = validate.formErrors?.[field as string];
          if (err) {
            stepErrors[field as string] = err;
            hasStepError = true;
          } else {
            delete formErrors.current[field as string];
          }
        });
      } else {
        stepFields.forEach((field) => {
          delete formErrors.current[field as string];
        });
      }
    }

    // 2. Custom check function
    if (check) {
      const checkResult = await check(getValues() as any, {
        multiPathError,
        focus,
      });
      if (checkResult) {
        const checkErrors = checkResult as Record<string, string>;
        stepFields.forEach((field) => {
          const err = checkErrors[field as string];
          if (err) {
            stepErrors[field as string] = err;
            hasStepError = true;
          }
        });
      }
    }

    // 3. Debounced async validation checks
    if (options?.asyncValidate) {
      const asyncConfigs = options.asyncValidate;
      const promises = stepFields.map(async (field) => {
        const config = (asyncConfigs as any)[field];
        if (!config) return;

        const val = getValue(field);

        setValidatingFields((prev) => ({ ...prev, [field]: true }));
        try {
          const err = await config.fn(val, getValues());
          if (err) {
            stepErrors[field] = err;
            hasStepError = true;
          }
        } catch {
          stepErrors[field] = "Validation failed";
          hasStepError = true;
        } finally {
          setValidatingFields((prev) => {
            const next = { ...prev };
            delete next[field];
            return next;
          });
        }
      });

      await Promise.all(promises);
    }

    if (hasStepError) {
      setErrors({ ...formErrors.current, ...stepErrors });
      focusFirst(stepErrors);
      return false;
    }

    // Clear step fields errors if valid
    const cleanErrors = { ...formErrors.current };
    stepFields.forEach((field) => {
      delete cleanErrors[field as string];
    });
    setErrors(cleanErrors);

    if (currentStep < totalSteps - 1) {
      setCurrentStep((prev) => prev + 1);
      return true;
    }

    return true;
  }, [
    currentStep,
    options?.steps,
    check,
    options?.asyncValidate,
    getValues,
    formValidation,
    focusFirst,
    setErrors,
  ]);

  const prevStep = useCallback(() => {
    if (currentStep > 0) {
      setCurrentStep((prev) => prev - 1);
      return true;
    }
    return false;
  }, [currentStep]);

  const setStep = useCallback(
    (step: number) => {
      if (!options?.steps) return;
      if (step >= 0 && step < options.steps.length) {
        setCurrentStep(step);
      }
    },
    [options?.steps],
  );

  const register = useCallback(
    <P extends Path<TDefault>>(
      name: P,
      options?: FieldRegistrationOptions<TDefault, P>,
      internal?: boolean,
    ) => {
      // 1️⃣ Setup field metadata immediately during render (no hooks)
      if (options) {
        fieldRegistryRef.current[name] = options;

        if (options.transform) {
          const arr = Array.isArray(options.transform)
            ? options.transform
            : [options.transform];
          fieldsTransformsRef.current.set(name, arr);
        }

        if (options.validate) {
          fieldsValidationsRef.current.set(name, options.validate);
        }

        // handle defaultValue only when field is initially undefined
        const currentValue = getValue(name);
        if (options.defaultValue !== undefined && currentValue === undefined) {
          setValue(name, options.defaultValue, { silent: true });
        }
      }

      // 2️⃣ Event Handlers
      const onChange = (e: any) => {
        const val = e?.target?.value ?? e;
        setValue(name, val);
        touchedFieldsRef.current[name] = true;
        dirtyFieldsRef.current[name] = true;

        if (["change", "change-submit"].includes(validateOn)) {
          validateField(name);
        }
      };

      const onBlur = () => {
        touchedFieldsRef.current[name] = true;
        if (validateOn === "blur") {
          validateField(name);
          runAsyncValidation(name, getValue(name));
        }
      };

      const refId = name + "-reg-" + Math.random().toString(36).substring(2, 9);

      const valueProps =
        mode === "uncontrolled"
          ? { defaultValue: getValue(name) ?? "" }
          : { value: getValue(name) ?? "" };

      return {
        name: name as string,
        ...valueProps,
        onChange,
        onBlur,
        "data-input-ref": refId,
        "data-input-error": !!formErrors.current[name],
        "aria-invalid": !!formErrors.current[name],
        ref: (element: any) => {
          if (element) {
            // Save element reference id for focus()
            fieldRefs.current[name] = refId;

            if (internal) return;

            // Subscribe to element value changes
            const unsubValue = subscribe(
              name,
              (val) => {
                if (element && element.value !== val) {
                  element.value = val ?? "";
                }
              },
              { internalRef: refId },
            );

            // Subscribe to element validation error changes
            const unsubError = subscribeFieldError(name, (err) => {
              if (element) {
                if (err) {
                  element.setAttribute("data-input-error", "true");
                  element.setAttribute("aria-invalid", "true");
                } else {
                  element.removeAttribute("data-input-error");
                  element.removeAttribute("aria-invalid");
                }
              }
            });

            // Save subscriptions for cleanup
            registerUnsubsRef.current[refId] = [unsubValue, unsubError];
          } else {
            // Clean up subscriptions on unmount
            const unsubs = registerUnsubsRef.current[refId];
            if (unsubs) {
              unsubs.forEach((unsub) => unsub());
              delete registerUnsubsRef.current[refId];
            }
            if (fieldRefs.current[name] === refId) {
              delete fieldRefs.current[name];
            }
          }
        },
      };
    },
    [
      mode,
      validateOn,
      getValue,
      setValue,
      subscribe,
      subscribeFieldError,
      validateField,
      runAsyncValidation,
    ],
  );

  const boundFormRef = useRef<any>(null);
  const Spy = useMemo(
    () =>
      function BoundFormSpy(props: any) {
        return createElement(FormSpy, {
          ...props,
          use: props.use ?? boundFormRef.current,
        });
      },
    [],
  );

  const values = {
    register,
    validate: async () => {
      const result = await formValidation();

      focusFirst(result.formErrors);
      setErrors(result.formErrors);
      setIsValidated(result.isValidated);
    },
    validateOn,
    validatePartial,
    setSchema,
    setValue,
    getValue,
    getValues,
    setValues,
    setErrors,
    getError,
    getErrors,
    reset,
    resetField,
    handleSubmit,
    onSubmit: onSubmit ? handleSubmit(onSubmit) : undefined,
    submit: () => {
      if (onSubmit) {
        handleSubmit(onSubmit)();
      } else {
        void validateAndSubmit();
      }
    },
    subscribe,
    unsubscribeField,
    subscribeFieldError,
    errorParser,
    field,
    array,
    group,
    steps: {
      next: nextStep,
      prev: () => {
        prevStep();
      },
      get current() {
        return currentStep;
      },
      get isFirst() {
        return currentStep === 0;
      },
      get isLast() {
        return currentStep === totalSteps - 1;
      },
      get total() {
        return totalSteps;
      },
      set: setStep,
    },
    get values() {
      return getValues();
    },
    get errors() {
      return getErrors();
    },
    submitting: isSubmitting,
    validated: isValidated,
    isValidating,
    validatingFields,
    busy: isSubmitting || isValidating || isPreloading,
    preload: {
      isLoading: isPreloading,
      isError: preloadError !== null,
      error: preloadError,
      reload: runPreload,
    },
    getChanges,
    isDirty,
    markDirty,
    isTouched,
    markTouched,
    focus,
    compute,
    transform,
    conditional,
    onDraftSave,
    onDraftRestore,
    debug,
    watch,
    Field,
    Spy,
    channel: channelBus.channel,
    meta: formMetadata,
    get cascade() {
      const res = {} as any;
      const cascades = cascadeRef.current;
      if (cascades) {
        Object.keys(cascades).forEach((key) => {
          res[key] = {
            data: meta[`${key}.options`] ?? [],
            isLoading: !!loadingCascades[key],
          };
        });
      }
      return res;
    },
    id: formIdRef.current,
    get schema() {
      return currentSchema.current;
    },
  };

  if (formIdRef.current) {
    //@ts-ignore
    registry.add(formIdRef.current, values);
  }

  const lastValuesRef = useRef(values);
  lastValuesRef.current = values;
  boundFormRef.current = values;

  useEffect(() => {
    return () => {
      if (formIdRef.current) {
        try {
          if (
            registry.has(formIdRef.current) &&
            (registry.get(formIdRef.current) as any) === lastValuesRef.current
          ) {
            registry.delete(formIdRef.current);
          }
        } catch {
          // Ignore if already deleted/not found
        }
      }
    };
  }, []);

  // Prevent accidental page refreshes or closures if form is dirty
  useEffect(() => {
    if (!preventUnload) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty()) {
        e.preventDefault();
        e.returnValue = "";
        return "";
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [preventUnload, isDirty]);

  //@ts-ignore
  return values;
}
