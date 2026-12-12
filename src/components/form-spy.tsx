import React, {
  JSX,
  ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { FormContext } from "../providers/form.js";
import { areFlatValuesEqual } from "../lib/utils.js";
import { FormInstance } from "../types/utils.js";
import { Path, PathValue } from "../types/path.js";

/**
 * Subscribes to multiple watched field paths (accepting either a tuple type argument like
 * `["a", "b"]` or inferred array literal) and passes `{ [path]: value }` to `render`.
 */
export function FormSpy<
  DefaultValues extends Record<string, any> = Record<string, any>,
  const W extends readonly Path<DefaultValues>[] =
    readonly Path<DefaultValues>[],
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>({
  use,
  watch,
  render,
}: {
  use?: FormInstance<DefaultValues, TAsyncValidation, TCascade, TSteps, TInput>;
  watch: W;
  render: (
    selected: { [K in W[number]]: PathValue<DefaultValues, K> },
    form: FormInstance<
      DefaultValues,
      TAsyncValidation,
      TCascade,
      TSteps,
      TInput
    >,
  ) => ReactNode;
}): JSX.Element;

/**
 * Subscribes to multiple watched field paths and passes an object keyed by each path
 * (`{ [path]: value }`) to `render`. Re-renders only its `render` subtree on changes.
 */
export function FormSpy<
  DefaultValues extends Record<string, any> = Record<string, any>,
  P extends Path<DefaultValues> = Path<DefaultValues>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>({
  use,
  watch,
  render,
}: {
  use?: FormInstance<DefaultValues, TAsyncValidation, TCascade, TSteps, TInput>;
  watch: readonly P[];
  render: (
    selected: { [K in P]: PathValue<DefaultValues, K> },
    form: FormInstance<
      DefaultValues,
      TAsyncValidation,
      TCascade,
      TSteps,
      TInput
    >,
  ) => ReactNode;
}): JSX.Element;

/**
 * Subscribes to form value changes (either the whole form or a watched field path)
 * and re-renders only its `render` subtree when the selected value changes.
 *
 * Uses the optional `use` prop or falls back to the nearest `<Form>` context.
 *
 * @template DefaultValues - Shape of the form values object.
 * @template P - Watched field path within `DefaultValues`.
 * @throws {Error} When neither `use` nor an enclosing `<Form>` provider is present.
 */
export function FormSpy<
  DefaultValues extends Record<string, any> = Record<string, any>,
  P extends Path<DefaultValues> = Path<DefaultValues>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>({
  use,
  watch,
  render,
}: {
  use?: FormInstance<DefaultValues, TAsyncValidation, TCascade, TSteps, TInput>;
  render: (
    selected: PathValue<DefaultValues, P>,
    form: FormInstance<
      DefaultValues,
      TAsyncValidation,
      TCascade,
      TSteps,
      TInput
    >,
  ) => ReactNode;
  watch: P;
}): JSX.Element;

/**
 * Subscribes to full form values and re-renders only its `render` subtree on changes.
 */
export function FormSpy<
  DefaultValues extends Record<string, any> = Record<string, any>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>({
  use,
  render,
}: {
  use?: FormInstance<DefaultValues, TAsyncValidation, TCascade, TSteps, TInput>;
  render: (
    selected: DefaultValues,
    form: FormInstance<
      DefaultValues,
      TAsyncValidation,
      TCascade,
      TSteps,
      TInput
    >,
  ) => ReactNode;
}): JSX.Element;

export function FormSpy<
  DefaultValues extends Record<string, any> = Record<string, any>,
  P extends Path<DefaultValues> = Path<DefaultValues>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>({
  use,
  watch,
  render,
}: {
  use?: FormInstance<DefaultValues, TAsyncValidation, TCascade, TSteps, TInput>;
  watch?: P | readonly P[];
  render: (selected: any, form: any) => ReactNode;
}) {
  const ctxForm = useContext(FormContext);
  const form = (use ?? ctxForm) as FormInstance<
    DefaultValues,
    TAsyncValidation,
    TCascade,
    TSteps,
    TInput
  > | null;

  const watchKey = Array.isArray(watch) ? watch.join("\0") : watch;

  const readSelection = (values?: DefaultValues) => {
    if (!form) return undefined;
    if (Array.isArray(watch)) {
      return Object.fromEntries(
        watch.map((path) => [path, form.field(path).get()]),
      );
    }
    return watch ? form.field(watch as P).get() : (values ?? form.values);
  };

  const [selected, setSelected] = useState(() => readSelection());
  const prevRef = useRef(selected);

  useEffect(() => {
    if (!form) return;

    const initial = readSelection();
    if (!areFlatValuesEqual(prevRef.current, initial)) {
      prevRef.current = initial;
      setSelected(initial);
    }

    const unsubscribe = form.subscribe((values) => {
      const next = readSelection(values);
      if (!areFlatValuesEqual(prevRef.current, next)) {
        prevRef.current = next;
        setSelected(next);
      }
    });

    return unsubscribe;
  }, [form, watchKey]);

  if (!form) {
    throw new Error(
      "FormSpy must receive a `use` prop or be used within a <Form> component",
    );
  }

  return <>{render(selected, form)}</>;
}

/**
 * Creates a pre-typed {@link FormSpy} component bound to a form values type (and optional
 * async validation, cascade, and steps generics), so `watch` path inference works in
 * child components using `<Form>` context without repeating generics.
 *
 * @example
 * ```tsx
 * const Spy = createFormSpy<StudentResultCreate>();
 * <Spy watch="results" render={(results, form) => ...} />
 * ```
 */
export function createFormSpy<
  DefaultValues extends Record<string, any>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<DefaultValues>>> | undefined = undefined,
  TInput = DefaultValues,
>() {
  return FormSpy as {
    <const W extends readonly Path<DefaultValues>[]>(props: {
      use?: FormInstance<
        DefaultValues,
        TAsyncValidation,
        TCascade,
        TSteps,
        TInput
      >;
      watch: W;
      render: (
        selected: { [K in W[number]]: PathValue<DefaultValues, K> },
        form: FormInstance<
          DefaultValues,
          TAsyncValidation,
          TCascade,
          TSteps,
          TInput
        >,
      ) => ReactNode;
    }): JSX.Element;
    <P extends Path<DefaultValues>>(props: {
      use?: FormInstance<
        DefaultValues,
        TAsyncValidation,
        TCascade,
        TSteps,
        TInput
      >;
      watch: readonly P[];
      render: (
        selected: { [K in P]: PathValue<DefaultValues, K> },
        form: FormInstance<
          DefaultValues,
          TAsyncValidation,
          TCascade,
          TSteps,
          TInput
        >,
      ) => ReactNode;
    }): JSX.Element;
    <P extends Path<DefaultValues>>(props: {
      use?: FormInstance<
        DefaultValues,
        TAsyncValidation,
        TCascade,
        TSteps,
        TInput
      >;
      watch: P;
      render: (
        selected: PathValue<DefaultValues, P>,
        form: FormInstance<
          DefaultValues,
          TAsyncValidation,
          TCascade,
          TSteps,
          TInput
        >,
      ) => ReactNode;
    }): JSX.Element;
    (props: {
      use?: FormInstance<
        DefaultValues,
        TAsyncValidation,
        TCascade,
        TSteps,
        TInput
      >;
      render: (
        selected: DefaultValues,
        form: FormInstance<
          DefaultValues,
          TAsyncValidation,
          TCascade,
          TSteps,
          TInput
        >,
      ) => ReactNode;
    }): JSX.Element;
  };
}

/**
 * Renders a formatted JSON debug view of either the entire form values or watched field path(s).
 * Uses the optional `use` prop or falls back to the nearest `<Form>` context.
 */
export function FormSpyDebug<
  DefaultValues extends Record<string, any> = Record<string, any>,
  TInput = DefaultValues,
>({
  use,
  watch,
}: {
  use?: FormInstance<DefaultValues, any, any, any, TInput>;
  watch?: Path<DefaultValues> | readonly Path<DefaultValues>[];
}) {
  const renderValue = (v: unknown) => {
    const display = v === undefined ? "undefined" : JSON.stringify(v, null, 2);
    return (
      <pre
        style={{
          whiteSpace: "pre-wrap", // allow wrapping
          wordBreak: "break-word", // break long words
          overflowWrap: "break-word", // extra safety
          background: "#f5f5f5",
          padding: "10px",
          borderRadius: "4px",
          width: "100%",
        }}
      >
        {display}
      </pre>
    );
  };

  if (Array.isArray(watch)) {
    return <FormSpy use={use} watch={watch} render={renderValue} />;
  }

  if (watch !== undefined) {
    return (
      <FormSpy
        use={use}
        watch={watch as Path<DefaultValues>}
        render={renderValue}
      />
    );
  }

  return <FormSpy use={use} render={renderValue} />;
}
