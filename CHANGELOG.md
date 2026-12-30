# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.1] - 2026-12-30

### Fixed

- **`<Field />` flex layout**: Set `flex: 1`, `minHeight: 0`, `display: "flex"`, and `flexDirection: "column"` on the inner control wrapper so full-height controls (such as embedded rich-text editors) fill `<Field />` cleanly.
- **Schema clearing in `useForm`**: Reset `currentSchema.current` to `undefined` when the `schema` prop is removed.
- **Nested path matching in `useForm`**: Match watched fields and field subscribers bidirectionally (`name === w || name.startsWith(w + ".") || w.startsWith(name + ".")`) so parent and child updates stay in sync.

## [0.4.0] - 2026-12-12

### Added

- **Async `preload` defaults**: `useForm({ preload: { fn, deps, enabled, onSuccess, onError } })` loads initial values from an async source and merges them over `defaultValues` once they resolve. Progress and controls are exposed as `form.preload` (`isLoading`, `isError`, `error`, `reload()`), `form.busy` now includes preloading, and `onReady` fires after the first preload settles.
- **Path-scoped `normalize` maps**: normalizers are matched by exact path first, then by wildcard (`"items.*.price"`), run on every value write (`setValue`, `setValues`, `reset`), and may return a different type than the field value (e.g. `Number`) with the result reflected in the inferred `values`/`onSubmit`/`onReady` types.
- **Array-aware computed fields**: computed keys can target array items (`"items.*.total"`, `"items.0.total"`), `fn` receives the item index as its second argument, return values may be objects or arrays, async `fn`s discard stale results via run tokens, and registrations are created/reconciled automatically as items are pushed or removed. Cycles — including transitive ones — are rejected.
- **`createDefaultValues(schema, overrides?)`** export: derives defaults from a Zod object (honouring `.default()`/`.prefault()` and unwrapping `optional`/`nullable`/`nonoptional`/`readonly`/`catch`/`pipe`/`lazy` with cycle protection) then deep-merges overrides. Ships with the `DeepPartial<T>` type.
- **Raw-input typing (`TInput`)**: `useForm`, `<Form>`, `useField`, `FieldHelpers`, `HandlerContext`, `SetValues`, `useFormContext`, `useFormById`, and `FormSpy` accept a separate raw-input type, so fields using `transform` or `z.coerce` type their entered and committed values independently.
- **`FormSpy` overhaul**: multi-path `watch` with const-tuple inference, a keyed selection object (`{ [path]: value }`), the live `form` instance passed to `render`, and a `createFormSpy<Values>()` factory for pre-typed spies.
- **Chainable array helpers**: `count`, `isEmpty`, `set`, `updateAt`, `toggle`, `duplicate`, `at`, `find`, and `has`; `remove` now accepts multiple indices, and `replaceAll` is deprecated in favour of `set`.
- **Wildcard path types**: `Path<T>` accepts `items.*` (including nested wildcards) and unwraps nullable/optional values so their sub-paths stay typed instead of collapsing to `never`.

### Changed

- **BREAKING — `savedFormFirst` is now `draftFirst`, defaulting to `false`**: explicit `defaultValues` win over a stored draft unless `draftFirst: true` is set. The previous default was draft-first.
- **BREAKING — draft payloads contain only dirty values**: drafts persisted via `persistKey` now store the diff against the initial values (arrays are stored whole when any element is dirty) and never include computed fields, so restoring no longer resurrects untouched defaults or stale derived values.
- **BREAKING — `<Form>` type parameters**: `Form<TSchema, DefaultValues, TComputed, TAsyncValidation, TSteps>` is now `Form<Values, RawInput>`, so existing explicit type arguments no longer compile. `FormContextValue` was removed since `useFormContext()` already returns `FormInstance`.
- **BREAKING — `useFormContext()`** no longer accepts the `{ schema }` prop or runs its `setSchema` effect. Call `form.setSchema()` directly instead.
- **`useForm` generic defaults**: `DefaultValues` defaults to `unknown` rather than `Record<string, any>`, keeping `defaultValues` inference precise instead of widening the whole form to `any`.
- **Computed values survive overwrites**: `setValues(…, { overwrite: true })` preserves computed fields (and reconciles array-indexed ones) instead of resetting them to empty placeholders. Derived values are no longer marked dirty or persisted to drafts, so editing a dependency never flags computed keys as user edits.
- **`compute()` hardening**: registrations now reject transitive dependency cycles (`a → b → a`) instead of only direct self-references, re-subscribe when the dependency list changes, let an indexed call inherit its matching `items.*.field` template, and resolve the freshest config `fn` at run time so inline closures stay current.

### Fixed

- **Falsy values in subscriptions**: path notifications now forward the stored value with `?? ""` instead of `|| ""`, so `0` and `false` no longer reach subscribers (and computed dependencies) as an empty string.
- **`useField().handleChange`** reports the committed form value and dirty state after normalizers/computed updates instead of the raw event value.
- **Stale nested computed keys**: object/array computed values that change shape no longer leave orphaned keys behind in form values or drafts.
- **Array item removal** drops the removed rows' wildcard computed registrations and ghost values.
- **`<Form>` className** no longer renders a trailing space when no `className` is supplied.

## [0.3.4] - 2026-10-02

### Added

- **`<Description />` Component**: Standalone and field-integrated helper text component exported from `@explita/formly`. Automatically binds to field context or accepts custom `children`, supporting custom element tags via `as` (defaults to `<p>`).
- **`description` prop on `<Field />`**: Declaratively attach helper text to any input, automatically rendered via `<Description />` with proper `data-slot="description"` attributes.

### Changed

- **Softer Design System Palette**: Updated `.form-label` to use a softer `#334155` (slate-700) in light mode and `#cbd5e1` (slate-300) in dark mode, eliminating overly sharp high-contrast black text while maintaining WCAG accessibility.
- **Form Description Typography & Styling**: Added native CSS styles for `.form-description` with muted slate colors, balanced font sizing (`0.7125rem`), and disabled state opacity.
- **Field Layout Structure**: Wrapped the rendered input, `<Description />`, and `<FieldError />` inside an inner container for cleaner vertical rhythm and layout control.

### Fixed

- **Cascading Dropdowns Re-Execution Loop**: Resolved infinite and redundant cascade loading cycles by adding shallow equality diffing on watched dependency values (`lastWatchedValuesRef`) and removing the unstable `formMetadata` reference from the subscription effect dependency array.
- **Async Validation Error Cleanup**: Properly cleared resolved field errors (`delete errors[name]`) during async validation runs when the field passes validation.
- **Injected CSS Syntax**: Fixed non-standard JS-style `//` comments in the injected stylesheet to standard CSS comments to prevent CSS parser anomalies.

## [0.3.3] - 2026-09-01

### Added

- **`autoClearError` option**: Added `autoClearError` configuration option to `useForm` (defaults to `true`). When enabled, existing field errors are cleared and `isValidated` is reset to `false` at the start of each submit attempt before running `validateAndSubmit()`.
- **`entries()` and `raw()` methods on `FormMeta`**: Expose the full metadata state dictionary as a `Record<string, unknown>`.

### Changed

- **Reactive Form Metadata**: Converted `meta` storage in `useForm` to pure React state (`useState`), ensuring components and cascading fields that read `meta` re-render reactively and consistently when metadata is set, deleted, or cleared.
- **`FormMeta.keys()` and `FormMeta.values()` return types**: Now return standard arrays (`string[]` and `T[]`) instead of `MapIterator` for simpler iteration and serializability.

## [0.3.2] - 2026-08-04

### Fixed

- **Draft restore race clobbering freshly-set values**: `useFormInitialization` re-applied
  `setValues(merged, { overwrite: true })` from a stale draft whenever the "defaults unchanged"
  check failed. That check used `shallowEqual`, which compares with `===` — always `false` for
  empty arrays (`[] !== []`). Defaults containing empty arrays (e.g. `tags: []`, `tips: []`) kept
  the reset branch armed, so a re-render could wipe a value set programmatically right before
  submit (e.g. an uploaded image URL) with stale draft data. The effect now:
  - Deep-compares defaults and computed configs via `areFlatValuesEqual` per key, so the reset
    branch only runs when defaults genuinely change.
  - Re-initializes from the **new defaults only** (never the previously saved draft) when defaults
    do change, preventing stale-draft clobbering of in-flight edits.
- **Array values lost during draft merge**: `mergeValues` flattened both sides and merged
  key-by-key, but `flattenFormValues` encodes an empty array as `path: []` and a non-empty array
  as `path.0`, `path.1`, … (no `path` key). Merging those two encodings produced a result with
  both forms, and `nestFormValues` let the empty `path: []` marker clobber the saved entries —
  so tags added to a draft (e.g. `selected.tags: []` as defaults) were wiped on refresh.
  `mergeValues` now deep-merges and treats arrays as **atomic** (the winning side's array is used
  wholesale), which also stops shorter draft arrays from leaking fallback tail elements. Empty
  arrays remain set values, so `savedFormFirst` semantics are preserved in both directions.
- **Unstable field callback identities causing stale re-emission**: `useField` returned a fresh
  arrow function for every callback on each render. Consumers passing these as props (e.g.
  `onValueChange` to an editor) received a new reference on every form re-render, re-firing their
  effects — after `form.reset()` this re-emitted the previous editor content and re-wrote it back
  to the persisted draft. The callbacks (`setValue`, `handleChange`, `handleBlur`, `reset`,
  `validate`, `focus`) are now memoized with `useCallback`. They depend only on `name`: `useForm`
  recreates the `form` object each render, but all of its methods are already stable
  `useCallback` references, so closures over `name` remain correct and identities stay stable
  across re-renders.

## [0.3.1] - 2026-06-26

### Added

- **`submit()` Method**: Added a proper `submit()` method to `FormInstance`. Previously it was `undefined` when no `onSubmit` option was provided, causing a runtime error on invocation. Now it is always a callable function — validates the form and, if an `onSubmit` handler is configured, proceeds to call it. Also added JSDoc and API reference documentation.

## [0.3.0] - 2026-06-16

### Added

- **Form Submission Raw Data**: The `onSubmit`/`handleSubmit` validation callback now passes native browser `raw: FormData` as the 3rd parameter, facilitating file uploads and custom FormData processing.
- **Form Busy State**: Added a new public `busy` property to `FormInstance` that indicates whether the form is currently submitting or validating (`isSubmitting || isValidating`).
- **Batch Array Removal**: Extended the form array helper `remove()` to accept either a single index `number` or an array of indices `number[]` to delete multiple elements in a single batch update with correct index shifting.
- **Reset Options**: Added configuration options support to the `reset(opts?: { ignoreDefaults?: boolean })` helper, allowing developers to reset form values while ignoring default values if specified.

### Changed

- **Async Validation Signature (Breaking)**:
  - Renamed the async validation callback configuration property from `validate` to `fn`.
  - Changed the callback parameters to `fn: (value, formValues) => Promise<string | undefined | null>` (passing the full form values instead of only the previous field value), enabling async validations that depend on other form fields.

### Fixed

- **Type Safety**:
  - Corrected `ArrayItem` typescript helper to resolve index types properly for readonly arrays.
- **DevTools Production Optimization**: Configured DevTools floating inspector to automatically render as `null` in production environments, except when the explicit environment variable `NEXT_PUBLIC_IS_EXAMPLES === "true"` is set.

## [0.2.1] - 2026-05-21

### Added

- **DevTools Boundary Control**: Added the `devToolsBoundary` option to `<Form>` component to easily restrict the DevTools floating panel inside the viewport or its parent container.
- **Form Schema Exposure**: Exposed the current `schema` getter on both the `FormInstance` object and the returned object of the `useFormById` hook.
- **Type Enhancements**: Added `isTouched` to the public TypeScript type definition of the form instance.

### Fixed

- **DevTools Path Typo**: Corrected internal folder name typo from `devtoos` to `devtools` and refactored all internal imports/exports accordingly.
- **Label Nesting Prevention**: Improved the `<Label>` component to automatically detect nested label elements and dynamically render as a `span` or use a customizable tag with the `as` prop, avoiding invalid nested `<label>` structures.
- **Form Registry Safekeeping**: Safely unsubscribe and clear references from the global `FormRegistry` during component unmounting, matching only active instance IDs to prevent accidental cleanup of subsequent form renders.
- **Drafts LocalStorage Safety**: Wrapped localStorage operations with try-catch blocks to prevent runtime crashes in iframe contexts or restricted browser settings.

## [0.2.0] - 2026-05-19

### Added

- **Interactive DevTools Inspector**: Added a zero-setup, floating interactive DevTools inspector that automatically mounts inside development environments. Includes:
  - Live nested value tree viewer and copy helper.
  - Live patch diffing payload representation (`getChanges()`).
  - Active validation errors, flat dirty path lists, touched trackers, metadata map, and dropdown loading states.
  - Interactive Action Panel to manually trigger validations, resets, step routing, or state overrides.
  - Footer toolbar with direct links to the Live Demos & Playground ([formly.explita.ng](https://formly.explita.ng)), npm package page, and GitHub repository.
- **Cascading Dropdowns (`cascade`)**: Declarative selector relationships that automatically fetch and options-bind choices upon dependency updates with full TypeScript autocompletion.
- **Accidental Navigation Prevention (`preventUnload`)**: Option to automatically block page reloads, tab closures, and accidental browser route changes when the form has unsaved/dirty state.
- **Input Normalization & Auto-Formatters (`normalize`)**: Real-time value sanitization and formatting directly on user keystrokes (e.g. UPPERCASING, phone digit formatting, spacing, etc.).
- **Precise Delta Tracking (`getChanges`)**: Helper to extract and submit only modified fields compared to the initial payload, keeping API requests lightweight.
- **Wizard & Multi-Step Forms (`steps`)**: Multi-step configuration with native step-by-step layout tracking, step-level schema/custom validation, and navigation utilities (`nextStep`, `prevStep`, `currentStep`, etc.).
- **Auto-Keyed Dynamic Arrays**: Automatically generated parallel persistent unique keys (`keys` array) to avoid rendering bugs and enable smooth animation list transitions.
- **Live Playground**: Configured and deployed the examples website to [formly.explita.ng](https://formly.explita.ng) and linked it in the documentation.
- **Optional Zod Support**: Marked `zod` as an optional peer dependency, allowing developer setups to run without schema validations if desired.

### Fixed

- **React 19 StrictMode warnings**: Resolved "Cannot update component while rendering" errors in FormRegistry by deferring state updates with `setTimeout`
- **Computed field double-renders**: Fixed redundant initial render cycles during dependency subscription setup

### Changed

- **Zod to optional peer dependency** - Reduces bundle size for non-Zod users
- **FormRegistry state updates** - Deferred to macro-task queue for React 19 compat

## [0.1.4] - 2026-03-25

### Added

- **Accessibility & Testing**: Added `data-error` attribute to `FieldError` component to improve semantic structure and facilitate testing.

### Fixed

- Improved computed fields initialization to ensure dependency tracking is established correctly during the first render.
- Refined draft restoration logic when `persistKey` is provided.

## [0.1.3] - 2026-02-11

### Fixed

- **Internal Improvements**: Refined form state initialization and update logic for better stability.
- **Type Safety**: Improved type-safety for nested paths and form value access.
- **Maintenance**: Updated internal dependencies and cleaned up unused code.

## [0.1.2] - 2026-01-16

### Added

- **Field Arrays**: Full support for dynamic lists with a comprehensive API (`push`, `insert`, `remove`, `swap`, `move`, `moveUp`, `moveDown`, etc.).
- **Form persistence (Drafts)**: Built-in support for saving and restoring form progress locally using `persistKey`.
- **Computed Fields**: Support for fields that derive their value from other fields, including wildcard support for arrays (`array.*.field`).
- **Form Registry**: Ability to access and control any form instance globally by its unique ID.
- **Improved Performance**: Switched to a flat-state internal representation with precise pub/sub notifications to minimize re-renders.
- **Deep Path Utilities**: Enhanced handling of nested objects and arrays in form state.

### Changed

- Refactored internal state Management for better scalability and performance.
- Simplified `useForm` initialization logic.

## [0.1.1] - 2026-01-11

### Fixed

- Initial maintenance and stabilization improvements.

## [0.1.0] - 2026-01-11

### Added

- Initial release of `@explita/formly`.
- **Core Hooks**:
  - `useForm`: Core hook for form state management, validation, and submission.
  - `useField`: Hook for managing individual field state and interactions.
  - `useFormContext`: Hook for accessing form state within the `Form` provider.
  - `useFormById`: Utility hook to access a form instance globally by its ID.
- **Components**:
  - `Form`: Provider component for the form context.
  - `Field`: Declarative component for field management.
  - `FieldError`: Component for displaying field validation messages.
  - `FormSpy`: Component to monitor form state changes without triggering global re-renders.
  - `Label`: Accessible label component integrated with form field state.
- **Validation**:
  - First-class support for `zod` schema validation.
- **Features**:
  - Support for complex, nested data structures.
  - Optimized performance through precise subscription-based updates.
  - Fully type-safe API for form values, errors, and handlers.
