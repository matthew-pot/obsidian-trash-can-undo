// @vitest-environment jsdom
import { expect, it } from "vitest";
import { classifyFocus } from "../src/undo-key";

it("classifyFocus tells editor, inputs, modals and the rest apart", () => {
  const el = (tag: string, id: string, parent: HTMLElement = document.body, attrs: Record<string, string> = {}) => {
    const e = document.createElement(tag);
    e.id = id;
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    parent.appendChild(e);
    return e;
  };
  const cm = el("div", "cmwrap");
  cm.className = "cm-editor";
  el("div", "cm", cm, { contenteditable: "true" });
  el("input", "in");
  el("div", "nav", document.body, { tabindex: "0" });
  const $ = (id: string) => document.getElementById(id);
  expect(classifyFocus($("cm"), false)).toBe("editor");
  expect(classifyFocus($("in"), false)).toBe("input");
  expect(classifyFocus($("nav"), false)).toBe("other");
  expect(classifyFocus(null, false)).toBe("other");
  expect(classifyFocus($("nav"), true)).toBe("modal");
});
