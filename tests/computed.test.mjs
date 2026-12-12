import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { useForm } from "../dist/index.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

function renderForm(options) {
  let form;

  function App() {
    form = useForm(options);
    return React.createElement("div", null, "form");
  }

  renderToString(React.createElement(App));
  return form;
}

function arrayForm() {
  return renderForm({
    defaultValues: {
      a: 2,
      b: 3,
      items: [
        { price: 10, qty: 2 },
        { price: 5, qty: 4 },
      ],
    },
    computed: {
      sum: { deps: ["a", "b"], fn: (v) => v.a + v.b },
      totals: {
        deps: ["items"],
        fn: (v) => ({
          count: v.items.length,
          grand: v.items.reduce((s, i) => s + i.price * i.qty, 0),
        }),
      },
      "items.*.total": {
        deps: ["items.0.price", "items.0.qty"],
        fn: (v, i) => v.items[i].price * v.items[i].qty,
      },
    },
  });
}

test("first pass computes scalar, object, and wildcard values", () => {
  const form = arrayForm();

  assert.deepEqual(form.values, {
    a: 2,
    b: 3,
    items: [
      { price: 10, qty: 2, total: 20 },
      { price: 5, qty: 4, total: 20 },
    ],
    sum: 5,
    totals: { count: 2, grand: 40 },
  });
  assert.deepEqual(
    Object.keys(form.debug().computed).sort(),
    ["items.0.total", "items.1.total", "sum", "totals"],
  );
});

test("field edits cascade through computed fields", async () => {
  const form = arrayForm();

  form.setValue("items.0.price", 20);
  await tick();

  assert.equal(form.values.items[0].total, 40);
  assert.deepEqual(form.values.totals, { count: 2, grand: 60 });

  form.setValue("a", 10);
  await tick();

  assert.equal(form.values.sum, 13);
  assert.deepEqual(form.values.totals, { count: 2, grand: 60 });
});

test("array push computes the new item and refreshes object totals", async () => {
  const form = arrayForm();
  const items = form.array("items");

  items.push({ price: 7, qty: 3 });
  await tick();

  assert.equal(form.values.items.length, 3);
  assert.deepEqual(form.values.items[2], { price: 7, qty: 3, total: 21 });
  assert.deepEqual(form.values.totals, { count: 3, grand: 61 });
  assert.ok(form.debug().computed["items.2.total"]);
});

test("array remove drops stale wildcard registrations and ghost values", async () => {
  const form = arrayForm();
  const items = form.array("items");

  items.push({ price: 7, qty: 3 });
  await tick();
  items.remove(1);
  await tick();

  assert.equal(form.values.items.length, 2);
  assert.deepEqual(form.values.items, [
    { price: 10, qty: 2, total: 20 },
    { price: 7, qty: 3, total: 21 },
  ]);
  assert.deepEqual(form.values.totals, { count: 2, grand: 41 });
  assert.equal(form.debug().computed["items.2.total"], undefined);
  assert.ok(form.debug().computed["items.1.total"]);

  form.setValue("items.0.price", 99);
  await tick();

  assert.equal(form.values.items[0].total, 198);
  assert.deepEqual(form.values.totals, { count: 2, grand: 219 });
});

test("dynamic compute registers and reacts to its string deps", async () => {
  const form = arrayForm();

  form.compute("doubleSum", ["sum", 2], (v) => v.sum * 2);
  assert.equal(form.values.doubleSum, 10);

  form.setValue("a", 10);
  await tick();

  assert.equal(form.values.sum, 13);
  assert.equal(form.values.doubleSum, 26);
});

test("cyclic dependencies are rejected, including transitive ones", () => {
  const form = renderForm({ defaultValues: { value: 1 } });

  form.compute("x", ["y"], () => 1);
  form.compute("y", ["z"], () => 2);

  assert.throws(
    () => form.compute("z", ["x"], () => 3),
    /circular dependency/i,
  );
  assert.throws(
    () => form.compute("self", ["self"], () => 1),
    /cannot depend on itself|circular dependency/i,
  );
});

test("async computed results are published and stale results discarded", async () => {
  const calls = [];

  const form = renderForm({
    defaultValues: { a: 1 },
    computed: {
      asyncValue: {
        deps: ["a"],
        fn: (values) =>
          new Promise((resolve) => {
            calls.push({ a: values.a, resolve });
          }),
      },
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].a, 1);
  assert.equal(form.values.asyncValue, undefined);

  form.setValue("a", 2);
  await tick();

  assert.equal(calls.length, 2);
  assert.equal(calls[1].a, 2);

  calls[1].resolve(20);
  await tick();
  assert.equal(form.values.asyncValue, 20);

  // The first run is stale: resolving it must not overwrite the newer value.
  calls[0].resolve(10);
  await tick();
  assert.equal(form.values.asyncValue, 20);

  const immediate = renderForm({
    defaultValues: { a: 1 },
    computed: {
      resolved: {
        deps: ["a"],
        fn: () => Promise.resolve(7),
      },
    },
  });
  await tick();
  assert.equal(immediate.values.resolved, 7);
});

test("unsubscribing a field keeps its computed registration alive", async () => {
  const form = renderForm({
    defaultValues: { a: 1 },
    computed: {
      plusOne: { deps: ["a"], fn: (v) => v.a + 1 },
    },
  });

  assert.ok(form.debug().computed.plusOne);

  form.unsubscribeField("plusOne", () => {});
  assert.ok(form.debug().computed.plusOne);

  form.setValue("a", 5);
  await tick();
  assert.equal(form.values.plusOne, 6);
});
