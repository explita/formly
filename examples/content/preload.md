---
sidebar_position: 12
title: Async Preload
---

# Async Preloaded Defaults

Most forms start from server data. Instead of wiring your own `useEffect` + `setValues` dance, pass a `preload` config to `useForm` and let Formly hydrate the form when the loader resolves.

---

## Basic Usage

```tsx
import { Form, useForm } from "@explita/formly";
import { z } from "zod";

const profileSchema = z.object({
  displayName: z.string().min(2),
  email: z.string().email(),
});

export function ProfileForm() {
  const form = useForm({
    schema: profileSchema,
    defaultValues: { displayName: "", email: "" },
    preload: {
      fn: () => fetch("/api/profile").then((response) => response.json()),
      onSuccess: (data) => console.log("hydrated", data),
      onError: (error) => console.error("preload failed", error),
    },
  });

  return (
    <Form use={form}>
      <form.Field name="displayName" render={(props) => <input {...props} />} />
      <form.Field name="email" render={(props) => <input {...props} />} />
    </Form>
  );
}
```

Resolved values land in the same state a user would edit, so validation, computed fields, and drafts behave as usual. `onReady` fires **after** the first preload settles, which makes it a safe place to run code that needs the hydrated values.

---

## Options

| Option      | Type                                           | Default | Description                                              |
| :---------- | :--------------------------------------------- | :------ | :------------------------------------------------------- |
| `fn`        | `() => T \| null \| undefined \| Promise<...>` | —       | Loader returning the values to hydrate.                  |
| `deps`      | `readonly unknown[]`                           | `[]`    | Dependency array; the loader re-runs when an entry changes. |
| `enabled`   | `boolean`                                      | `true`  | Disables the loader entirely when `false`.               |
| `onSuccess` | `(data: T) => void`                            | —       | Called with the resolved payload (object results only).  |
| `onError`   | `(error: unknown) => void`                     | —       | Called when the loader throws or rejects.                |

---

## Loading, Errors, and Manual Reloads

The instance exposes loader state on `form.preload`:

```tsx
const { isLoading, isError, error, reload } = form.preload;

if (isError) {
  return (
    <div>
      <p>{error instanceof Error ? error.message : "Could not load"}</p>
      <button type="button" onClick={() => reload()}>Retry</button>
    </div>
  );
}

return <button type="submit" disabled={form.busy}>Save</button>;
```

`reload()` re-runs `fn` on demand, and `form.busy` is `true` while a preload is in flight — no separate loading flag needed for submit buttons.

---

## Re-running When Dependencies Change

Pass any reactive value to `deps`; changing it re-runs the loader. Only fields the user has not modified are hydrated, so in-flight edits survive a workspace switch:

```tsx
const [workspace, setWorkspace] = useState("personal");

const form = useForm({
  defaultValues: { displayName: "", email: "" },
  preload: {
    fn: () => fetchProfile(workspace),
    deps: [workspace],
  },
});
```

Responses from superseded generations are discarded, so a late reply for the previous workspace can never overwrite the current one.

---

## Preload with Drafts

Combined with `persistKey`, the first preload hydrates the defaults and the stored draft is then merged according to `draftFirst`. Later preloads (dependency changes or `reload()`) hydrate untouched fields only, so user edits are never replaced by a stale draft.
