import test from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./helpers/dom.mjs";

setupDom();

const { React, mount, h } = await import("./helpers/dom-react.mjs");
const { useForm } = await import("../dist/index.js");

const tick = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

test("preload hydrates values and fires onReady after the loader settles", async () => {
  let form;
  let readyCalls = 0;
  let successPayload;

  function App() {
    form = useForm({
      defaultValues: { name: "", role: "member" },
      preload: {
        fn: async () => {
          await tick(20);
          return { name: "Ada", role: "admin" };
        },
        onSuccess: (data) => {
          successPayload = data;
        },
      },
      onReady: () => {
        readyCalls++;
      },
    });
    form.watch("name");
    return h("div", null, form.values.name);
  }

  const mounted = await mount(h(App));

  assert.equal(form.preload.isLoading, true);
  assert.equal(readyCalls, 0);

  await mounted.run(async () => {
    await tick();
  });

  assert.equal(form.preload.isLoading, false);
  assert.equal(form.values.name, "Ada");
  assert.equal(form.values.role, "admin");
  assert.deepEqual(successPayload, { name: "Ada", role: "admin" });
  assert.equal(readyCalls, 1);
  assert.equal(mounted.container.textContent, "Ada");

  await mounted.unmount();
});

test("preload re-runs when its deps change", async () => {
  let form;

  function App({ workspace }) {
    form = useForm({
      defaultValues: { name: "", workspace: "" },
      preload: {
        fn: async () => {
          await tick(10);
          return {
            name: workspace === "team" ? "Team Workspace" : "Personal Workspace",
            workspace,
          };
        },
        deps: [workspace],
      },
    });
    form.watch("name");
    return h("div", null, form.values.name);
  }

  const mounted = await mount(h(App, { workspace: "personal" }));

  await mounted.run(async () => {
    await tick();
  });
  assert.equal(form.values.name, "Personal Workspace");

  await mounted.render(h(App, { workspace: "team" }));
  await mounted.run(async () => {
    await tick();
  });

  assert.equal(form.values.name, "Team Workspace");
  assert.equal(form.values.workspace, "team");

  await mounted.unmount();
});

test("failed preload exposes isError and reload() recovers", async () => {
  let form;
  let shouldFail = true;
  let errorCalls = 0;

  function App() {
    form = useForm({
      defaultValues: { name: "" },
      preload: {
        fn: async () => {
          await tick(10);
          if (shouldFail) throw new Error("profile service unavailable");
          return { name: "Ada" };
        },
        onError: () => {
          errorCalls++;
        },
      },
    });
    form.watch("name");
    return h("div", null, form.values.name);
  }

  const mounted = await mount(h(App));
  await mounted.run(async () => {
    await tick();
  });

  assert.equal(form.preload.isError, true);
  assert.equal(
    form.preload.error instanceof Error ? form.preload.error.message : null,
    "profile service unavailable",
  );
  assert.equal(errorCalls, 1);

  shouldFail = false;
  await mounted.run(() => form.preload.reload());

  assert.equal(form.preload.isError, false);
  assert.equal(form.preload.error, null);
  assert.equal(form.values.name, "Ada");

  await mounted.unmount();
});

test("re-runs hydrate untouched fields without clobbering edits", async () => {
  let form;

  function App({ workspace }) {
    form = useForm({
      defaultValues: { name: "", workspace: "" },
      preload: {
        fn: async () => ({ name: `server-${workspace}`, workspace }),
        deps: [workspace],
      },
    });
    form.watch("name");
    return h("div", null, form.values.name);
  }

  const mounted = await mount(h(App, { workspace: "personal" }));
  await mounted.run(async () => {
    await tick();
  });
  assert.equal(form.values.name, "server-personal");

  await mounted.run(() => form.setValue("name", "edited by user"));

  await mounted.render(h(App, { workspace: "team" }));
  await mounted.run(async () => {
    await tick();
  });

  assert.equal(form.values.name, "edited by user");
  assert.equal(form.values.workspace, "team");

  await mounted.run(() => form.preload.reload());
  assert.equal(form.values.name, "edited by user");

  await mounted.unmount();
});
