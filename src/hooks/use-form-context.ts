import { useContext } from "react";
import { FormContext } from "../providers/form.js";
import type { FormInstance } from "../types/utils.js";
import type { Path } from "../types/path.js";

/**
 * Accesses the nearest parent {@link Form} context's {@link FormInstance}.
 *
 * Must be called inside a component wrapped by `<Form>` (which provides `FormContext`).
 * Accepts generic type arguments matching your form values, async validators, cascades,
 * and step configuration for typed field and handler access in nested components.
 *
 * @template DefaultValues - Shape of the form values object.
 * @template TAsyncValidation - Map of registered async validation keys.
 * @template TCascade - Map of registered cascading field keys.
 * @template TSteps - Tuple/array of field-path groups when using multi-step forms.
 * @returns The active {@link FormInstance} from `FormContext`.
 * @throws {Error} When called outside of a `<Form>` provider (`FormContext`).
 *
 * @example
 * ```tsx
 * type UserValues = { name: string; email: string };
 *
 * function SubmitButton() {
 *   const form = useFormContext<UserValues>();
 *   return <button disabled={form.submitting}>Save {form.getValue("name")}</button>;
 * }
 * ```
 */
export function useFormContext<
  DefaultValues extends Record<string, any> = Record<string, any>,
  TAsyncValidation extends Record<string, any> = any,
  TCascade extends Record<string, any> = any,
  TSteps extends Array<Array<Path<any>>> | undefined = undefined,
  TInput = DefaultValues,
>(): FormInstance<
  DefaultValues,
  TAsyncValidation,
  TCascade,
  //@ts-ignore
  TSteps,
  TInput
> {
  const form = useContext(FormContext);

  if (!form) {
    throw new Error("useFormContext must be used within a FormProvider");
  }

  return form;
}
