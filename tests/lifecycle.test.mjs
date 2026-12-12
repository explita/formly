import test from "node:test";
import assert from "node:assert/strict";
import { setupDom } from "./helpers/dom.mjs";

setupDom();

const { React, mount, h } = await import("./helpers/dom-react.mjs");
const { useForm } = await import("../dist/index.js");

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test("StrictMode mount stays bounded and fires onReady once", async () => {
  let form;
  let fnCalls = 0;
  let readyCalls = 0;

  function App() {
    form = useForm({
      defaultValues: { a: 1, b: 2 },
      computed: {
        sum: {
          deps: ["a", "b"],
          fn: (values) => {
            fnCalls++;
            return values.a + values.b;
          },
        },
        boxed: {
          deps: ["sum"],
          fn: (values) => ({ value: values.sum }),
        },
      },
      onReady: () => {
        readyCalls++;
      },
    });
    form.watch("boxed");
    return h("div", null, String(form.values.sum));
  }

  const mounted = await mount(h(React.StrictMode, null, h(App)));

  assert.equal(mounted.container.textContent, "3");
  assert.equal(readyCalls, 1);
  assert.ok(fnCalls < 20, `computed ran ${fnCalls} times during mount`);
  assert.deepEqual(form.values.boxed, { value: 3 });

  await mounted.run(async () => {
    form.setValue("a", 5);
    await tick();
  });

  assert.equal(mounted.container.textContent, "7");
  assert.deepEqual(form.values.boxed, { value: 7 });
  assert.ok(fnCalls < 30, `computed ran ${fnCalls} times in total`);

  await mounted.unmount();
});

test("external (non-string) computed deps recompute on rerender", async () => {
  let form;

  function App({ rate }) {
    form = useForm({
      defaultValues: { price: 100 },
      computed: {
        total: {
          deps: ["price", rate],
          fn: (values) => values.price * (1 + rate),
        },
      },
    });
    form.watch("total");
    return h("div", null, String(form.values.total));
  }

  const mounted = await mount(h(App, { rate: 0.25 }));
  assert.equal(mounted.container.textContent, "125");

  await mounted.render(h(App, { rate: 0.5 }));
  assert.equal(mounted.container.textContent, "150");

  await mounted.unmount();
});

test("object computed values survive array overwrites", async () => {
  let form;

  function App() {
    form = useForm({
      defaultValues: { items: [{ price: 10, qty: 2 }] },
      computed: {
        totals: {
          deps: ["items"],
          fn: (values) => ({
            grand: values.items.reduce(
              (sum, item) => sum + item.price * item.qty,
              0,
            ),
          }),
        },
        "items.*.total": {
          deps: ["items.0.price", "items.0.qty"],
          fn: (values, index) =>
            values.items[index].price * values.items[index].qty,
        },
      },
    });
    form.watch("totals");
    return h("div", null, String(form.values.totals.grand));
  }

  const mounted = await mount(h(App));
  assert.equal(mounted.container.textContent, "20");

  await mounted.run(async () => {
    form.array("items").push({ price: 5, qty: 2 });
    await tick();
  });

  assert.equal(mounted.container.textContent, "30");
  assert.deepEqual(form.values.totals, { grand: 30 });

  await mounted.unmount();
});

test("draft saves omit computed fields", async () => {
  localStorage.clear();
  let form;

  function App() {
    form = useForm({
      persistKey: "draft-save-test",
      defaultValues: { a: 1, b: 2 },
      computed: {
        sum: { deps: ["a", "b"], fn: (values) => values.a + values.b },
        boxed: {
          deps: ["sum"],
          fn: (values) => ({ value: values.sum }),
        },
      },
    });
    form.watch("a");
    return null;
  }

  const mounted = await mount(h(App));

  await mounted.run(() => {
    form.setValue("a", 5);
  });

  const raw = localStorage.getItem("drafts");
  assert.ok(raw, "draft should have been written");

  const payload = JSON.parse(raw)["draft-save-test"];
  assert.equal(payload.a, 5);
  assert.equal("sum" in payload, false);
  assert.equal("boxed" in payload, false);

  await mounted.unmount();
  localStorage.clear();
});

test("draft restore recomputes values and mount callbacks run once", async () => {
  localStorage.clear();
  localStorage.setItem(
    "drafts",
    JSON.stringify({ "draft-restore-test": { a: 9 } }),
  );

  let form;
  let restoreCalls = 0;
  let readyCalls = 0;

  function App() {
    form = useForm({
      persistKey: "draft-restore-test",
      draftFirst: true,
      defaultValues: { a: 1, b: 2 },
      computed: {
        sum: { deps: ["a", "b"], fn: (values) => values.a + values.b },
      },
      onReady: () => {
        readyCalls++;
      },
    });
    form.onDraftRestore(() => {
      restoreCalls++;
    });
    form.watch("sum");
    return h("div", null, String(form.values.sum));
  }

  const mounted = await mount(h(React.StrictMode, null, h(App)));

  assert.equal(form.values.a, 9);
  assert.equal(form.values.sum, 11);
  assert.equal(mounted.container.textContent, "11");
  assert.equal(restoreCalls, 1);
  assert.equal(readyCalls, 1);

  await mounted.unmount();
  localStorage.clear();
});
