import type { z, ZodObject } from "zod";
import { Path, PathValue } from "./path.js";
import { ArrayHelpers, ArrayItem, HandlerArrayHelpers } from "./array.js";
import { GroupHelpers } from "./group.js";
import { FieldHelpers } from "./field.js";
import { createFormBus } from "../lib/pub-sub.js";
import { ReactElement, ReactNode, JSX } from "react";

type MaybePromise<T> = T | Promise<T>;

export type FormShape<F> =
  F extends FormInstance<infer T, any> ? Prettify<T> : never;
export type Prettify<T> = {
  [K in keyof T]: T[K];
} & {};

export type ResolveFormDefault<TDefault, TPreload> = [unknown] extends [
  TDefault,
]
  ? [unknown] extends [TPreload]
    ? Record<string, any>
    : Exclude<NonNullable<TPreload>, void>
  : [unknown] extends [TPreload]
    ? TDefault
    : Prettify<
        Omit<Exclude<NonNullable<TPreload>, void>, keyof TDefault> & TDefault
      >;

export type PreloadConfig<T> = {
  /**
   * Async loader returning default/initial values.
   */
  fn: () => MaybePromise<T | null | undefined | void>;
  /**
   * Dependency array controlling when `fn` re-runs (defaults to mount-only `[]`).
   */
  deps?: readonly unknown[];
  /**
   * Whether preloading is enabled (defaults to `true`).
   */
  enabled?: boolean;
  /**
   * Called when `fn` resolves with an object payload.
   */
  onSuccess?: (data: Exclude<NonNullable<T>, void>) => void;
  /**
   * Called when `fn` throws or rejects.
   */
  onError?: (error: unknown) => void;
};

export type PreloadState = {
  /**
   * Indicates whether the initial or manual preload request is currently in flight.
   */
  isLoading: boolean;
  /**
   * Indicates whether the latest preload attempt failed.
   */
  isError: boolean;
  /**
   * Error thrown by the latest preload attempt, if any.
   */
  error: unknown;
  /**
   * Re-runs `preload.fn()` and hydrates untouched fields with the new defaults.
   */
  reload: () => Promise<void>;
};

export type FormOptions<
  TSchema extends z.ZodObject | undefined = undefined,
  DefaultValues = TSchema extends undefined
    ? unknown
    : Partial<z.infer<TSchema>>,
  TComputed extends Record<string, any> = {},
  TAsyncValidation extends Record<string, any> = {},
  TCascade extends Record<string, any> = {},
  TSteps extends
    | Array<
        Array<
          Path<SchemaType<TSchema, ResolveFormDefault<DefaultValues, TPreload>>>
        >
      >
    | undefined = undefined,
  TNormalize extends Record<string, any> = {},
  TPreload = unknown,
> = FormOptionsInternal<
  TSchema,
  DefaultValues,
  TComputed,
  TAsyncValidation,
  TCascade,
  TSteps,
  TNormalize,
  TPreload
>;

export type SchemaType<TSchema, TValues> =
  TSchema extends ZodObject<any> ? z.infer<TSchema> : TValues;

type DepthPrev = [never, 0, 1, 2, 3, 4, 5];

type NormalizeReturn<V> = V extends (...args: any[]) => infer R ? R : V;

type ChildNormKeys<TNormalize, Prefix extends string> = {
  [K in keyof TNormalize as K extends `${Prefix}${infer Rest}`
    ? Rest
    : never]: TNormalize[K];
};

type NormHeadSegment<S extends string> = S extends `${infer Head}.${string}`
  ? Head
  : S;

type HasNormWildcardNested<TNormalize, Key extends string> = Extract<
  keyof TNormalize,
  `${Key}.*.${string}` | `${Key}.${number}.${string}`
>;

type HasNormArrayKey<TNormalize, Key extends string> = Extract<
  keyof TNormalize,
  `${Key}.*` | `${Key}.*.${string}` | `${Key}.${number}` | `${Key}.${number}.${string}`
>;

type NormalizeToShape<TNormalize, D extends number = 5> = D extends 0
  ? any
  : Prettify<{
      [K in NormHeadSegment<Extract<keyof TNormalize, string>>]: [
        HasNormArrayKey<TNormalize, K>,
      ] extends [never]
        ? [Extract<keyof TNormalize, `${K}.${string}`>] extends [never]
          ? K extends keyof TNormalize
            ? NormalizeReturn<TNormalize[K]>
            : never
          : NormalizeToShape<ChildNormKeys<TNormalize, `${K}.`>, DepthPrev[D]>
        : [HasNormWildcardNested<TNormalize, K>] extends [never]
          ? `${K}.*` extends keyof TNormalize
            ? Array<NormalizeReturn<TNormalize[`${K}.*`]>>
            : Array<
                NormalizeReturn<
                  TNormalize[Extract<keyof TNormalize, `${K}.${number}`>]
                >
              >
          : Array<
              NormalizeToShape<
                ChildNormKeys<
                  TNormalize,
                  `${K}.*.` | `${K}.${number}.`
                >,
                DepthPrev[D]
              >
            >;
    }>;

type KnownKeys<T> = {
  [K in keyof T as string extends K
    ? never
    : number extends K
      ? never
      : K]: T[K];
};

type ResolveArrayItem<
  Item,
  TNormalize,
  ArrPath extends string,
  D extends number,
> = `${ArrPath}.*` extends keyof TNormalize
  ? NormalizeReturn<TNormalize[`${ArrPath}.*`]>
  : Extract<keyof TNormalize, `${ArrPath}.${number}`> extends infer NumKey
    ? [NumKey] extends [never]
      ? NonNullable<Item> extends Date | RegExp | Blob | File | ((...args: any[]) => any)
        ? Item
        : NonNullable<Item> extends object
          ?
              | InferNormalizedObject<
                  NonNullable<Item>,
                  TNormalize,
                  `${ArrPath}.*.` | `${ArrPath}.${number}.`,
                  DepthPrev[D]
                >
              | Extract<Item, undefined | null>
          : Item
      : NormalizeReturn<TNormalize[Extract<NumKey, keyof TNormalize>]>
    : Item;

type MatchedNormKey<
  K,
  TNormalize,
  Prefix extends string,
> = Extract<`${Prefix}${Extract<K, string>}`, keyof TNormalize>;

type DirectMatchedNormKeys<TValues, TNormalize, Prefix extends string> = {
  [K in keyof TValues as [MatchedNormKey<K, TNormalize, Prefix>] extends [never]
    ? never
    : K]-?: NormalizeReturn<
    TNormalize[Extract<MatchedNormKey<K, TNormalize, Prefix>, keyof TNormalize>]
  >;
};

type UnmatchedNormKeys<
  TValues,
  TNormalize,
  Prefix extends string,
  D extends number,
> = {
  [K in keyof TValues as [MatchedNormKey<K, TNormalize, Prefix>] extends [never]
    ? K
    : never]: NonNullable<TValues[K]> extends readonly (infer Item)[]
    ? TValues[K] extends readonly any[]
      ? Array<
          ResolveArrayItem<
            Item,
            TNormalize,
            `${Prefix}${Extract<K, string>}`,
            D
          >
        >
      :
          | Array<
              ResolveArrayItem<
                Item,
                TNormalize,
                `${Prefix}${Extract<K, string>}`,
                D
              >
            >
          | Extract<TValues[K], undefined | null>
    : NonNullable<TValues[K]> extends
          | Date
          | RegExp
          | Blob
          | File
          | ((...args: any[]) => any)
      ? TValues[K]
      : NonNullable<TValues[K]> extends object
        ?
            | InferNormalizedObject<
                NonNullable<TValues[K]>,
                TNormalize,
                `${Prefix}${Extract<K, string>}.`,
                DepthPrev[D]
              >
            | Extract<TValues[K], undefined | null>
        : TValues[K];
};

type InferNormalizedObject<
  TValues,
  TNormalize,
  Prefix extends string = "",
  D extends number = 5,
> = D extends 0
  ? TValues
  : Prettify<
      DirectMatchedNormKeys<TValues, TNormalize, Prefix> &
        UnmatchedNormKeys<TValues, TNormalize, Prefix, D>
    >;

export type InferNormalized<TValues, TNormalize> = string extends keyof TValues
  ? Prettify<
      InferNormalizedObject<KnownKeys<TValues>, TNormalize> &
        NormalizeToShape<
          Omit<TNormalize, Extract<keyof KnownKeys<TValues>, string>>
        > &
        Record<string, any>
    >
  : InferNormalizedObject<TValues, TNormalize>;
export type InferComputed<T> = T;
export type InputValue = string | undefined;

export type InputEvent = React.FormEvent<
  HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | HTMLButtonElement
>;
export type InputChangeEvent =
  | React.ChangeEvent<
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | HTMLButtonElement
    >
  | React.FormEvent<HTMLButtonElement>;

type InputMeta<T = any> = {
  name?: string;
  value: T;
  error?: string;
  hasError: boolean;
  onChange: (value: T) => void;
  internalRef: string;
};

export type FieldRegistration<T = any> = {
  name: string;
  id: string;
  value: string;
  onChange: (e: InputChangeEvent) => void;
  onBlur: () => void;
  "data-input-error": boolean;
  "data-input-ref": string;
};

export type FieldRegistrationOptions<T, P extends Path<T>> = {
  defaultValue?: PathValue<T, P>;
  transform?:
    | ((val: PathValue<T, P>) => unknown)
    | ((val: PathValue<T, P>) => unknown)[];
  validate?: (value: PathValue<T, P>) => string | undefined;
};

export type FieldProps<T, P extends Path<T> = Path<T>> = {
  id?: string;
  name: P;
  label?: string | ReactElement;
  description?: string | ReactElement;
  as?: "checkbox" | "select" | "date";
  required?: boolean;
  hideError?: boolean;
  className?: string;
  // **Render prop** alternative
  render?: (
    props: FieldRegistration<PathValue<T, P>>,
    meta: InputMeta<PathValue<T, P>>,
  ) => React.ReactNode;
  // **Children as function**
  children?: (
    props: FieldRegistration<PathValue<T, P>>,
    meta: InputMeta<PathValue<T, P>>,
  ) => React.ReactNode;
  transform?:
    | ((val: PathValue<T, P>) => unknown)
    | ((val: PathValue<T, P>) => unknown)[];
  validate?: (value: PathValue<T, P>) => string | undefined;
  defaultValue?: PathValue<T, P>;
};

export type FieldContextType = {
  name?: string;
  label?: string | ReactElement;
  description?: string | ReactElement;
  id?: string;
  message?: string;
  required?: boolean;
  hasError: boolean;
};

export type HandlerContext<T, TInput = T> = {
  setErrors: SetErrors<T>;
  mapErrors: MapErrors;
  setValues: SetValues<T, TInput>;
  reset: ResetFn;
  focus: (name: Path<T>) => void;
  array: <P extends Path<T>>(path: P) => HandlerArrayHelpers<ArrayItem<T, P>>;
  meta: FormMeta;
  getChanges: () => Partial<T>;
};

type ResetFn = (opts?: { ignoreDefaults?: boolean }) => void;

type ReadyContext<T> = {
  meta: FormMeta;
};

export type FormMeta = {
  get<T = unknown>(key: string): T | undefined;
  set: <T = unknown>(key: string, value: T) => void;
  delete: (key: string) => void;
  has: (key: string) => boolean;
  keys: () => string[];
  values: <T = unknown>() => T[];
  clear: () => void;
  entries: () => Record<string, unknown>;
  raw: () => Record<string, unknown>;
};

export type InferCascade<TCascade> = TCascade;

export type FormInstance<
  T,
  TAsyncValidation extends Record<string, any> = {},
  TCascade extends Record<string, any> = {},
  TSteps extends Array<Array<Path<T>>> | undefined = undefined,
  TInput = T,
> = {
  /**
   * The unique identifier of this form instance.
   */
  id: string;
  /**
   * Indicates whether the form is currently submitting.
   */
  submitting: boolean;
  /**
   * Indicates whether the form is validated.
   */
  validated: boolean;
  /**
   * Indicates whether any debounced async validation is currently running.
   */
  isValidating: boolean;
  /**
   * Mapping of which specific field paths are currently running async validations.
   */
  validatingFields: [keyof TAsyncValidation] extends [never]
    ? Record<string, boolean>
    : Record<keyof TAsyncValidation, boolean>;
  /**
   * Indicates whether the form is busy (submitting, validating, or preloading).
   */
  busy: boolean;
  /**
   * State and controls for async `preload` defaults.
   */
  preload: PreloadState;
  /**
   * Mapping of cascading options and loading states resolved for each field path.
   */
  cascade: {
    [K in keyof TCascade]: {
      data: TCascade[K];
      isLoading: boolean;
    };
  };
  /**
   * Retrieves a patch containing only form values that were modified compared to defaultValues.
   */
  getChanges: () => Partial<T>;
  /**
   * Retrieves the current values of the form.
   */
  values: T;
  /**
   * Retrieves the errors of the form.
   */
  errors: Partial<Record<Path<T>, string>>;

  /**
   * Retrieves the current values of the form.
   */
  getValues: () => T;
  /**
   * Validates the form using the current schema.
   * @returns void
   */
  validate: () => void;
  /**
   * Validates a partial set of form field values using the provided schema. If validation fails,
   * the error is parsed and set in the form errors. The function is debounced to prevent
   * excessive validation calls.
   *
   * @param values - An object containing key-value pairs to validate.
   */
  validatePartial: <V extends Path<T>>(values: Record<V, any>) => void;
  /**
   * Updates the value of a specific form field. If the form is in uncontrolled mode
   * or the field name is not provided, the function exits without making changes.
   * Accepts either normalized (`T`) or raw schema/default (`TInput`) values.
   *
   * @param name - The name of the form field to update.
   * @param value - The new value to set for the specified form field.
   */
  setValue: <P extends Path<T> | Path<TInput>>(
    name: P,
    value: PathValue<T, P> | PathValue<TInput, P>,
  ) => void;
  /**
   * Merges the provided values into the current form values. This function does not
   * update values in uncontrolled mode.
   * Accepts either normalized (`T`) or raw schema/default (`TInput`) values.
   *
   * @param values - An object containing key-value pairs to update the form with.
   */
  setValues: SetValues<T, TInput>;
  /**
   * Retrieves the value of a single form field.
   */
  getValue: <P extends Path<T>>(name: P) => PathValue<T, P>;
  /**
   * Updates the form errors with the provided errors. If the form is in uncontrolled mode
   * or the field name is not provided, the function exits without making changes.
   *
   * @param errors - The errors to set for the form.
   */
  setErrors: SetErrors<T>;
  /**
   * Retrieves the error of a single form field.
   */
  getError: <P extends Path<T>>(name: P) => string | undefined;
  /**
   * Retrieves the errors of the form.
   */
  getErrors: () => Partial<Record<Path<T>, string>>;
  /**
   * Clears the form values and errors, and if persistKey is provided, it will
   * also remove the persisted state from localStorage.
   */
  reset: ResetFn;
  /**
   * Resets the value of a specific form field to its default value.
   *
   * @param name - The name of the form field to reset.
   */
  // resetField: (name: Path<T>) => void;
  /**
   * A utility function to be used as a form's `onSubmit` handler.
   *
   * When called, it will validate the form using the current schema, if provided.
   * If the form is valid, it will call the `onValid` function with the validated form values.
   * If the form is invalid, it will set the `isValidated` state to `false` and update the `formErrors` state.
   *
   * If no schema is provided, it will simply call the `onValid` function with the current `formValues`.
   *
   * @param onValid - A function that will be called with the validated form values if the form is valid.
   * @returns A function that can be used as a form's `onSubmit` handler.
   */
  handleSubmit: (
    onValid: (
      data: T,
      ctx: HandlerContext<T, TInput>,
      raw: FormData,
    ) => MaybePromise<void>,
  ) => (event: React.FormEvent<HTMLFormElement>) => MaybePromise<void>;
  /**
   * Programmatically triggers form submission. Validates the form first if a schema is provided;
   * if valid, calls the `onSubmit` handler configured in the form options.
   *
   * Useful for submitting the form from external buttons or programmatic logic.
   */
  submit: () => void;
  /**
   * A utility function to register a form field.
   *
   * @param name - The name of the form field to register.
   * @returns An object containing the form field properties.
   */
  // register: <P extends Path<T>>(
  //   name: P,
  //   options?: FieldRegistrationOptions<T, P>,
  // ) => FieldRegistration<PathValue<T, P>>;
  /**
   * A utility function to access and modify a specific form field.
   *
   * @param name - The name of the form field to access.
   * @returns An object containing field helper functions.
   */
  field: <P extends Path<T> | Path<TInput>>(
    name: P,
  ) => FieldHelpers<PathValue<T, P>, PathValue<TInput, P>>;
  /**
   * A utility function to access and modify array fields in the form.
   *
   * @param path - The path to the array field in the form values.
   * @returns An object containing array helper functions.
   */
  array: <P extends Path<T>>(path: P) => ArrayHelpers<ArrayItem<T, P>>;
  /**
   * A utility function to access and modify group fields in the form.
   *
   * @param path - The path to the group field in the form values.
   * @returns An object containing group helper functions.
   */
  group: <P extends Path<T>>(path: P) => GroupHelpers<PathValue<T, P>>;
  // markTouched: (name: Path<T>) => void;
  isDirty: (name?: Path<T>) => boolean;
  isTouched: (name?: Path<T>) => boolean;
  focus: (name: Path<T>) => void;
  /**
   * A utility function to compute a value based on the form values.
   *
   * @param name - The name of the form field to compute.
   * @param depsOrFn - The dependencies of the form field or a function to compute the value.
   * @param maybeFn - A function to compute the value.
   */
  compute: Compute<T>;
  /**
   * Watches specified fields for changes and returns reactive values.
   *
   * @param field(s) - The name of the form field(s) to watch
   * @returns The value(s) of the watched field(s)
   */
  watch: WatchFn<T>;

  /**
   * Subscribes to changes in the form values.
   *
   * @param nameOrCallback - The name/names of the form field/fields to subscribe to or a callback function.
   * @param callback - A callback function that will be called with the value of the subscribed field.
   * @returns A function that can be called to unsubscribe from the changes.
   */
  subscribe: <P extends Path<T> | undefined = undefined>(
    nameOrCallback: P | P[] | Subscriber<T, P>,
    callback?: Subscriber<T, P>,
    // internalRef?: string
  ) => () => void;
  /**
   * Transforms the value of a specific form field using the provided function.
   *
   * @param name - The name of the form field to transform.
   * @param fn - The function to transform the value of the form field.
   */
  transform: <P extends Path<T>>(
    name: P,
    fn: (val: PathValue<T, P>) => unknown,
  ) => void;
  /**
   * A utility function to conditionally show or hide a form field.
   *
   * @param name - The name of the form field to conditionally show or hide.
   * @param deps - The dependencies of the form field.
   * @param fn - The function to conditionally show or hide the form field.
   */
  // conditional: <P extends Path<T>>(
  //   name: P,
  //   deps: Path<T>[],
  //   fn: (...depValues: any[]) => any
  // ) => void;
  debug: () => {
    values: T;
    errors: Record<Path<T>, string>;
    dirty: Record<Path<T>, boolean>;
    touched: Record<Path<T>, boolean>;
    computed: Record<Path<T>, any>;
    subscriptions: {
      fields: Record<Path<T>, Subscriber<T, Path<T>>>;
      errors: Record<Path<T>, Subscriber<T, Path<T>>>;
    };
    state: {
      isSubmitting: boolean;
      isValidated: boolean;
    };
  };
  Field: <P extends Path<T>>(props: FieldProps<T, P>) => JSX.Element;
  /**
   * Form-bound reactive subscription component that carries full form typing
   * (values, async validations, cascades, and steps) without prop-drilling generics.
   */
  Spy: {
    <P extends Path<T>>(props: {
      watch: readonly P[];
      render: (
        selected: { [K in P]: PathValue<T, K> },
        form: FormInstance<T, TAsyncValidation, TCascade, TSteps, TInput>,
      ) => ReactNode;
    }): JSX.Element;
    <P extends Path<T>>(props: {
      watch: P;
      render: (
        selected: PathValue<T, P>,
        form: FormInstance<T, TAsyncValidation, TCascade, TSteps, TInput>,
      ) => ReactNode;
    }): JSX.Element;
    (props: {
      render: (
        selected: T,
        form: FormInstance<T, TAsyncValidation, TCascade, TSteps, TInput>,
      ) => ReactNode;
    }): JSX.Element;
  };
  channel: ReturnType<typeof createFormBus<T>>["channel"];
  meta: FormMeta;

  /**
   * Formly Wizard Steps API. Intelligent multi-step state navigator.
   */
  steps: TSteps extends Array<Array<Path<T>>>
    ? {
        /**
         * Validates the fields in the current active step and advances to the next step if they are valid.
         * @returns A promise resolving to a boolean indicating whether the step was advanced successfully.
         */
        next: () => Promise<boolean>;
        /**
         * Navigates back to the previous step index safely.
         */
        prev: () => void;
        /**
         * The active step index (0-indexed).
         */
        current: number;
        /**
         * Indicates whether the current active step is the first step.
         */
        isFirst: boolean;
        /**
         * Indicates whether the current active step is the last step.
         */
        isLast: boolean;
        /**
         * The total number of wizard steps defined.
         */
        total: number;
        /**
         * Explicitly sets the active step index.
         * @param step - The 0-indexed step index to set.
         */
        set: (step: number) => void;
      }
    : undefined;
};

type WritableStruct<T, TInput, D extends number> =
  NonNullable<T> extends readonly (infer A)[]
    ? NonNullable<TInput> extends readonly (infer B)[]
      ?
          | Array<WritableLeaf<A, B, DepthPrev[D]>>
          | Extract<T | TInput, undefined | null>
      : T | TInput
    : NonNullable<T> extends
          | Date
          | RegExp
          | Blob
          | File
          | ((...args: any[]) => any)
      ? T | TInput
      : NonNullable<T> extends object
        ? NonNullable<TInput> extends object
          ?
              | MergeWritableValues<
                  NonNullable<T>,
                  NonNullable<TInput>,
                  DepthPrev[D]
                >
              | Extract<T | TInput, undefined | null>
          : T | TInput
        : T | TInput;

type WritableLeaf<T, TInput, D extends number = 5> = D extends 0
  ? T | TInput
  : [T] extends [TInput]
    ? [TInput] extends [T]
      ? T
      : WritableStruct<T, TInput, D>
    : WritableStruct<T, TInput, D>;

type MergeWritableValues<T, TInput, D extends number = 5> = string extends keyof TInput
  ? Partial<T> | Partial<TInput>
  : Prettify<{
      [K in keyof T | keyof TInput]?: K extends keyof T
        ? K extends keyof TInput
          ? WritableLeaf<T[K], TInput[K], D>
          : T[K]
        : K extends keyof TInput
          ? TInput[K]
          : never;
    }>;

export type SetValues<T, TInput = T> = (
  values: Partial<T> | Partial<TInput> | MergeWritableValues<T, TInput>,
  options?: { overwrite?: boolean },
) => void;

export type SetErrors<T> = (
  errors?: Partial<Record<Path<T>, string>> | z.ZodError["issues"],
) => void;

type NormalizeOption<TBase, TNormalize> = Partial<{
  [P in Path<TBase>]: (
    value: PathValue<TBase, P>,
    previousValue: PathValue<TBase, P> | undefined,
  ) => any;
}> & {
  [P in keyof TNormalize]: P extends Path<TBase>
    ? (
        value: PathValue<TBase, P>,
        previousValue: PathValue<TBase, P> | undefined,
      ) => TNormalize[P]
    : (value: any, previousValue: any) => TNormalize[P];
};

export type FormOptionsInternal<
  TSchema extends ZodObject<any> | undefined,
  TValues,
  TComputed extends Record<string, any> = {},
  TAsyncValidation extends Record<string, any> = {},
  TCascade extends Record<string, any> = {},
  TSteps extends
    | Array<
        Array<Path<SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>>>
      >
    | undefined = undefined,
  TNormalize extends Record<string, any> = {},
  TPreload = unknown,
> = {
  /**
   * The schema to use for validation.
   */
  schema?: TSchema;
  /**
   * The default values of the form.
   */
  defaultValues?: TValues;
  /**
   * Async loader configuration to hydrate default values on mount or when `deps` change.
   */
  preload?: PreloadConfig<
    TSchema extends ZodObject<any> ? Partial<z.infer<TSchema>> : TPreload
  >;
  /**
   * The errors of the form.
   */
  errors?: Partial<
    Record<
      Path<SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>>,
      string
    >
  >;
  /**
   * The error parser to use for parsing errors.
   */
  errorParser?: (message: string) => string;
  /**
   * The check function to use for checking the form.
   */
  check?: CheckFn<
    InferNormalized<
      Prettify<
        SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
          InferComputed<NoInfer<TComputed>>
      >,
      NoInfer<TNormalize>
    >
  >;
  /**
   * The computed fields of the form.
   */
  computed?: {
    [K in keyof TComputed]: {
      deps?: (
        | Path<SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>>
        | (string & {})
        | number
        | boolean
      )[];
      fn: (
        values: SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>,
        index: number,
      ) => MaybePromise<TComputed[K]>;
    };
  };
  /**
   * The submit handler of the form.
   */
  onSubmit?: (
    values: InferNormalized<
      Prettify<
        SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
          InferComputed<NoInfer<TComputed>>
      >,
      NoInfer<TNormalize>
    >,
    ctx: HandlerContext<
      InferNormalized<
        Prettify<
          SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
            InferComputed<NoInfer<TComputed>>
        >,
        NoInfer<TNormalize>
      >,
      Prettify<
        SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
          InferComputed<NoInfer<TComputed>>
      >
    >,
    raw: FormData,
  ) => void;
  /**
   * Called when the form is ready/mounted (or after initial `preload` completes).
   */
  onReady?: (
    values: InferNormalized<
      Prettify<
        SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
          InferComputed<NoInfer<TComputed>>
      >,
      NoInfer<TNormalize>
    >,
    ctx: ReadyContext<
      InferNormalized<
        Prettify<
          SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>> &
            InferComputed<NoInfer<TComputed>>
        >,
        NoInfer<TNormalize>
      >
    >,
  ) => void;
  /**
   * The mode of the form.
   *
   * @default "controlled"
   */
  mode?: "controlled" | "uncontrolled";
  /**
   * The validation trigger.
   *
   * @default "change-submit"
   */
  validateOn?: "change" | "blur" | "submit" | "change-submit";
  /**
   * Used to register the form so it can be accessed outside the hook.
   */
  id?: string;
  /**
   * The key used to persist the form state to localStorage.
   * If provided, the form state will be persisted to localStorage and restored on mount.
   */
  persistKey?: string;
  /**
   * Whether to focus the first field with an error on submit.
   */
  autoFocusOnError?: boolean;
  autoClearError?: boolean;
  /**
   * Whether to prioritize saved draft values over defaultValues on mount.
   * Defaults to `false`. When false, explicit defaultValues take precedence.
   */
  draftFirst?: boolean;
  /**
   * Whether to prevent page unload (reloads, tab close, navigation) if the form is dirty.
   */
  preventUnload?: boolean;
  /**
   * Declarative normalizers to intercept and format/sanitize input values as they are typed.
   */
  normalize?: NormalizeOption<
    SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>,
    TNormalize
  >;
  /**
   * Race-condition safe debounced async validation (e.g. unique username checks, remote coupon codes).
   */
  asyncValidate?: {
    [P in keyof TAsyncValidation]: P extends Path<
      SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>
    >
      ? {
          /**
           * The debounce time in milliseconds.
           * @default 500
           */
          debounce?: number;
          /**
           * The async validation function.
           */
          fn: (
            value: PathValue<
              SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>,
              P
            >,
            formValues: SchemaType<
              TSchema,
              ResolveFormDefault<TValues, TPreload>
            >,
          ) => Promise<string | undefined | null>;
        }
      : never;
  };
  /**
   * Cascading dropdown bindings to automatically load options list based on other fields changing.
   * Options are automatically stored in formMetadata under `${fieldName}.options` (e.g. `form.meta.get("city.options")`).
   */
  cascade?: {
    [K in keyof TCascade]: CascadeField<
      SchemaType<TSchema, ResolveFormDefault<TValues, TPreload>>,
      TCascade[K]
    >;
  };
  /**
   * Groupings of field paths representing steps in a wizard/multi-step form.
   */
  steps?: TSteps; // Array<Array<Path<SchemaType<TSchema, TValues>>>>;
};

type CheckFn<T> = (
  data: T,
  ctx: {
    multiPathError: (paths: Path<T>[], message: string) => void;
    focus: (name: Path<T>) => void;
  },
) => MaybePromise<Partial<Record<Path<T>, string>> | void>;

type MapErrors = <E extends Record<string, any>>(
  errObj: E,
  path?: string,
) => void;

export type Compute<T> = <P extends Path<T>>(
  name: string,
  depsOrFn:
    | (Path<T> | (string & {}) | any)[]
    | ((values: T, index: number) => MaybePromise<any>),
  maybeFn?: (values: T, index: number) => MaybePromise<any>,
  index?: number,
  opts?: { silent?: boolean },
) => void;

export type ComputedField<T, R = unknown> = {
  deps?: (Path<T> | (string & {}) | any)[];
  fn: (values: T, index: number) => MaybePromise<R>;
};

export type CascadeField<T, R = unknown> = {
  watch: (Path<T> | (string & {}))[];
  fn: (currentValues: T, watchedValues: any[]) => MaybePromise<R>;
  onLoad?: (options: NoInfer<R>) => void;
};

export type Computed<T> = ComputedField<T>;

export type Subscriber<T, P extends Path<T> | undefined = undefined> = (
  value: P extends undefined ? T : PathValue<T, P>,
) => void;

type WatchFn<T> = {
  (): T; // No args → returns full form
  <P extends Path<T>>(
    fields: P[],
  ): { [K in P]: PathValue<T, K> } & Array<PathValue<T, P[number]>>; // Array of fields or object
  <P extends Path<T>>(field: P): PathValue<T, P>; // Single field
};

type ConditionalEffects = {
  visible?: boolean; // visible or hidden (true -> visible)
  clear?: boolean; // clear value when hidden (default false)
  unregister?: boolean; // whether the field should be unregistered when hidden
};

export type ConditionalConfig<T> = {
  when: (values: T) => boolean; // condition
  then?: Partial<ConditionalEffects>; // effects when condition true
  else?: Partial<ConditionalEffects>; // effects when condition false
};

export type UseFormInitializationProps = {
  defaultValues: Record<string, any>;
  persistKey?: string;
  draftFirst?: boolean;
  generatePlaceholders: Record<string, any>;
  computed?: Record<
    string,
    {
      deps?: any[];
      fn: (values: any, index: number) => MaybePromise<any>;
    }
  >;

  /**
   * Registers (or refreshes) every configured computed field against the
   * provided flat values. Returns `true` when at least one synchronous computed
   * value changed.
   */
  registerComputed: (
    currentValues: Record<string, any>,
    opts?: { silent?: boolean },
  ) => boolean;

  draftListeners: React.RefObject<{
    restore?: (values: any) => void;
  }>;

  onReady?: (values: any, ctx: any) => void;

  setValues: (
    values: Record<string, any>,
    options?: { overwrite?: boolean },
    silent?: boolean,
  ) => void;

  initialValuesRef?: React.RefObject<any>;
  dirtyFieldsRef?: React.RefObject<Record<string, boolean>>;
  createHandlerContext: (values: Record<string, any>) => any;
  hasPreload?: boolean;
  preloadGeneration?: number;
  isPreloading?: boolean;
  getCurrentFlatValues?: () => Record<string, any>;
  triggerRerender?: () => void;
};
