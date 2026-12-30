import React, { createContext, CSSProperties, JSX, use } from "react";
import { FieldError, Label } from "./index.js";
import { useField } from "../hooks/use-field.js";
import type { FieldContextType, FieldProps } from "../types/utils.js";
import type { Path } from "../types/path.js";
import { Description } from "./description.js";

const FieldContext = createContext<FieldContextType | null>(null);

const innerStyle: CSSProperties = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
};

export function useFieldContext(): FieldContextType {
  const fieldContext = use(FieldContext);

  if (!fieldContext) {
    return {
      name: "",
      label: "",
      id: "",
      message: "",
      required: false,
      hasError: false,
    };
  }

  return fieldContext;
}

export function Field<T extends Record<string, any>, P extends Path<T>>({
  name,
  id,
  label,
  description,
  as,
  required,
  hideError = false,
  className,
  children,
  render,
  ...rest
}: FieldProps<T, P>): JSX.Element {
  //@ts-ignore
  const field = useField<T, P>(name, { ...rest });

  // Pick whichever function/render prop is provided
  const renderFn = children || render;
  if (!renderFn) return <></>;

  const bind = {
    ...field.bind(),
    id: id ?? field.refId,
  };

  const value = field.value;
  const error = field.error;
  const hasFieldError = error && error?.length > 0 ? true : false;
  const hasError = !hideError && hasFieldError;
  const setValue = field.setValue;

  const isBoolean = as === "checkbox";

  const fieldContextValue = {
    name: name?.toString(),
    label,
    id: bind.id,
    message: error,
    required,
    hasError,
    description,
  };

  const meta = {
    internalRef: field.refId,
    name,
    value,
    error,
    hasError: hasFieldError ?? false,
    onChange: field.setValue,
  };

  if (isBoolean) {
    return (
      <FieldContext value={fieldContextValue}>
        <div style={innerStyle}>
          {renderFn(
            {
              ...bind,
              //@ts-ignore
              checked: !!value,
              onCheckedChange: (val: boolean) => {
                setValue(val as any);
              },
            },
            meta,
          )}
          <Description />
        </div>
      </FieldContext>
    );
  }

  if (as === "select" || as === "date") {
    return (
      <FieldContext value={fieldContextValue}>
        <div
          data-slot="field"
          style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
          className={className}
        >
          <Label />
          <div style={innerStyle}>
            {renderFn(
              {
                ...bind,
                //@ts-ignore
                onValueChange: (val: string) => {
                  setValue(val as any);
                },
                "data-input-error": hasError,
              },
              meta,
            )}
            <Description />
            <FieldError />
          </div>
        </div>
      </FieldContext>
    );
  }

  return (
    <FieldContext value={fieldContextValue}>
      <div
        data-slot="field"
        style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}
        className={className}
      >
        <Label />
        <div style={innerStyle}>
          {renderFn(
            {
              ...bind,
              "data-input-error": hasError,
            },
            meta,
          )}
          <Description />
          <FieldError />
        </div>
      </div>
    </FieldContext>
  );
}
