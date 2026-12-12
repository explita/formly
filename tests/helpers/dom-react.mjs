import React, { act } from "react";
import { createRoot } from "react-dom/client";

export { React, act };

export function h(type, props, ...children) {
  return React.createElement(type, props, ...children);
}

/**
 * Mounts a React element inside `act()` and returns helpers that keep every
 * update wrapped in `act()` as well.
 */
export async function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(element);
  });

  return {
    container,

    async render(next) {
      await act(async () => {
        root.render(next);
      });
    },

    async run(fn) {
      let result;
      await act(async () => {
        result = await fn();
      });
      return result;
    },

    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}
