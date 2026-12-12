"use client";

import React, { useRef, useState } from "react";
import { z } from "zod";
import { Form, useForm } from "@/dist";
import { Input } from "./input";
import { Label } from "./label";
import {
  Bell,
  Check,
  CloudDownload,
  Globe,
  Mail,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
  User,
} from "lucide-react";

const profileSchema = z.object({
  displayName: z.string().min(2, "Name must be at least 2 characters"),
  email: z.string().email("Enter a valid email address"),
  timezone: z.string().min(1, "Pick a timezone"),
  productUpdates: z.boolean(),
});

type Workspace = "personal" | "team";

const PROFILES: Record<Workspace, z.infer<typeof profileSchema>> = {
  personal: {
    displayName: "Ada Lovelace",
    email: "ada@analytical.engine",
    timezone: "Europe/London",
    productUpdates: true,
  },
  team: {
    displayName: "Analytical Engines Ltd.",
    email: "ops@analytical.engine",
    timezone: "America/New_York",
    productUpdates: false,
  },
};

const TIMEZONES = [
  "UTC",
  "Europe/London",
  "America/New_York",
  "Asia/Tokyo",
  "Australia/Sydney",
];

async function fetchProfile(workspace: Workspace, shouldFail: boolean) {
  await new Promise((resolve) => setTimeout(resolve, 900));
  if (shouldFail) {
    throw new Error(`The profile service rejected the "${workspace}" request.`);
  }
  return PROFILES[workspace];
}

export function PreloadExample() {
  const [workspace, setWorkspace] = useState<Workspace>("personal");
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const failNextRef = useRef(false);

  const form = useForm({
    schema: profileSchema,
    defaultValues: {
      displayName: "",
      email: "",
      timezone: "UTC",
      productUpdates: false,
    },
    preload: {
      fn: () => {
        const shouldFail = failNextRef.current;
        failNextRef.current = false;
        return fetchProfile(workspace, shouldFail);
      },
      // Re-runs the loader (and hydrates untouched fields) when the workspace changes.
      deps: [workspace],
      onSuccess: () => setSyncedAt(new Date().toLocaleTimeString()),
      onError: () => setSyncedAt(null),
    },
    onSubmit: (_values, ctx) => {
      ctx.meta.set("saved", true);
    },
    id: "form-preload",
  });

  function handleReset() {
    form.reset();
    form.meta.delete("saved");
  }

  function forceFailure() {
    failNextRef.current = true;
    void form.preload.reload();
  }

  return (
    <Form use={form}>
      <div className="relative overflow-hidden bg-white dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-md rounded-2xl p-6 shadow-xl dark:shadow-2xl transition-all duration-300 hover:border-teal-500/30 dark:hover:border-teal-500/30 flex flex-col justify-between h-125">
        <div className="absolute top-0 left-0 right-0 h-0.5 bg-linear-to-r from-teal-500 via-emerald-500 to-cyan-500" />

        <div>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-teal-50 dark:bg-teal-500/10 border border-teal-100 dark:border-teal-500/20 text-teal-600 dark:text-teal-400">
                <CloudDownload size={18} />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                  Workspace Profile
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Server-hydrated defaults via preload
                </p>
              </div>
            </div>
            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-100 dark:border-teal-500/20">
              preload
            </span>
          </div>
          <hr className="border-slate-200 dark:border-slate-800/60 mb-4" />
        </div>

        {form.meta.get("saved") ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center space-y-4 py-4 animate-in fade-in zoom-in-95 duration-300">
            <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/5">
              <Check size={26} className="animate-bounce" />
            </div>
            <div>
              <h4 className="text-base font-medium text-slate-900 dark:text-slate-100">
                Profile saved!
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Hydrated defaults were edited in place and persisted.
              </p>
            </div>
            <div className="w-full bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 text-left font-mono text-[11px] text-teal-600 dark:text-teal-300 space-y-1">
              <div>
                name:{" "}
                <span className="text-slate-800 dark:text-slate-200 font-semibold">
                  {form.values.displayName}
                </span>
              </div>
              <div>
                email:{" "}
                <span className="text-slate-800 dark:text-slate-200 font-semibold">
                  {form.values.email}
                </span>
              </div>
              <div>
                tz:{" "}
                <span className="text-slate-800 dark:text-slate-200 font-semibold">
                  {form.values.timezone}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700/80 border border-slate-200/80 dark:border-slate-700/50 rounded-lg px-4 py-2 transition-all duration-200"
            >
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        ) : (
          <div className="flex-1 flex flex-col justify-between space-y-3">
            <div className="space-y-3">
              {/* Preload state surface: isLoading / isError / reload() */}
              {form.preload.isLoading ? (
                <div className="flex items-center gap-2 text-[11px] text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-500/10 border border-teal-100 dark:border-teal-500/20 rounded-lg px-2.5 py-1.5">
                  <div className="w-3 h-3 border-2 border-teal-500/30 border-t-teal-500 rounded-full animate-spin" />
                  Fetching the {workspace} profile…
                </div>
              ) : form.preload.isError ? (
                <div className="flex items-start gap-2 text-[11px] text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border border-red-100 dark:border-red-500/20 rounded-lg px-2.5 py-1.5">
                  <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                  <span className="flex-1">
                    {form.preload.error instanceof Error
                      ? form.preload.error.message
                      : "Preload failed."}
                  </span>
                  <button
                    type="button"
                    onClick={() => void form.preload.reload()}
                    className="font-bold underline underline-offset-2 shrink-0"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {syncedAt ? `Synced at ${syncedAt}` : "Not synced yet"}
                  </span>
                  <button
                    type="button"
                    onClick={forceFailure}
                    className="text-[10px] font-semibold text-slate-400 hover:text-red-500 transition-colors"
                  >
                    Simulate failure
                  </button>
                </div>
              )}

              {/* Changing the workspace re-runs preload via its deps array */}
              <div className="flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/50">
                {(["personal", "team"] as Workspace[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setWorkspace(option)}
                    disabled={form.preload.isLoading && workspace === option}
                    className={`flex-1 text-[11px] font-semibold capitalize rounded-md py-1 transition-all duration-200 ${
                      workspace === option
                        ? "bg-white dark:bg-slate-900 text-teal-600 dark:text-teal-400 shadow-sm"
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    {option}
                  </button>
                ))}
              </div>

              <form.Field
                name="displayName"
                render={(props) => (
                  <>
                    <Label className="flex items-center gap-1.5">
                      <User size={11} className="text-slate-400" /> Display Name
                    </Label>
                    <Input
                      {...props}
                      placeholder="Loaded from the server"
                      className="text-xs py-1.5"
                      focusClassName="focus:border-teal-500 dark:focus:border-teal-400 focus:ring-teal-500/30"
                    />
                  </>
                )}
              />

              <form.Field
                name="email"
                render={(props) => (
                  <>
                    <Label className="flex items-center gap-1.5">
                      <Mail size={11} className="text-slate-400" /> Email
                    </Label>
                    <Input
                      {...props}
                      type="email"
                      placeholder="you@company.com"
                      className="text-xs py-1.5"
                      focusClassName="focus:border-teal-500 dark:focus:border-teal-400 focus:ring-teal-500/30"
                    />
                  </>
                )}
              />

              <form.Field
                name="timezone"
                render={(props, { value, onChange }) => (
                  <>
                    <Label className="flex items-center gap-1.5">
                      <Globe size={11} className="text-slate-400" /> Timezone
                    </Label>
                    <select
                      {...props}
                      value={value}
                      onChange={(event) => onChange(event.target.value)}
                      className="w-full text-xs bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-lg px-2 py-1.5 text-slate-900 dark:text-slate-100 outline-none focus:border-teal-500 dark:focus:border-teal-400 focus:ring-1 focus:ring-teal-500/30 transition-all duration-200"
                    >
                      {TIMEZONES.map((timezone) => (
                        <option key={timezone} value={timezone}>
                          {timezone}
                        </option>
                      ))}
                    </select>
                  </>
                )}
              />

              <form.Field
                name="productUpdates"
                render={(props, { value, onChange }) => (
                  <label className="flex items-center justify-between cursor-pointer py-0.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Bell size={11} className="text-slate-400" /> Product
                      updates
                    </span>
                    <input
                      {...props}
                      type="checkbox"
                      checked={!!value}
                      onChange={(event) => onChange(event.target.checked)}
                      className="sr-only"
                    />
                    <div
                      className={`w-9 h-5 rounded-full transition-colors duration-250 relative ${
                        value ? "bg-teal-500" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <div
                        className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-250 ${
                          value ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </div>
                  </label>
                )}
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void form.preload.reload()}
                disabled={form.preload.isLoading}
                className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700/80 disabled:opacity-50 border border-slate-200/80 dark:border-slate-700/50 rounded-lg px-3 py-2 transition-all duration-200"
              >
                <RefreshCw
                  size={12}
                  className={form.preload.isLoading ? "animate-spin" : ""}
                />
                Reload
              </button>
              <button
                type="submit"
                disabled={form.busy}
                className="flex-1 flex items-center justify-center gap-2 bg-linear-to-r from-teal-600 to-emerald-500 hover:from-teal-500 hover:to-emerald-400 disabled:from-teal-600/50 disabled:to-emerald-500/50 text-white font-semibold text-sm rounded-lg py-2 shadow-lg shadow-teal-500/10 active:scale-[0.98] transition-all duration-200"
              >
                {form.submitting ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <Check size={14} /> Save Profile
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </Form>
  );
}
