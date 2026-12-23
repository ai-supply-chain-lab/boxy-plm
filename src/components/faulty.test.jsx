// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { it, expect, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import axe from "axe-core";
import { StoreProvider } from "../lib/store.jsx";
import App from "../App.jsx";
import { buildSeed } from "../data/seed.js";
import { apply } from "../lib/actions.js";
import { bomOf } from "../lib/rules.js";

const PART = "320-00310";
let id;
beforeEach(() => {
  localStorage.clear();
  let s = buildSeed();
  const go = (who, name, payload) => {
    const r = apply({ ...s, currentUserId: who }, name, payload);
    expect(r.error).toBeUndefined();
    s = r.state;
    return r.result;
  };
  go("u3", "setStock", { itemId: PART, patch: { service: 40 } });
  id = go("u1", "createChange", { type: "ECO", title: "Remove the faulty controller", reason: "Quality", priority: "High", description: "", disposition: "Scrap existing stock", effectiveDate: "2027-01-04", affectedItemIds: ["200-00022"] });
  const pend = s.revisions.find((r) => r.ecoId === id);
  go("u1", "updateBomLine", { lineId: bomOf(s, pend.id).find((l) => l.childItemId === PART).id, patch: { childItemId: "320-00315" } });
  localStorage.setItem("boxy-pilot-1", JSON.stringify({ ...s, currentUserId: "u1" }));
});
afterEach(() => cleanup());

it("asks on the change page, holds the submit until answered, and warns about other uses", async () => {
  window.location.hash = "change-" + id;
  render(<StoreProvider><App /></StoreProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const box = () => document.querySelector("#eco-faulty");
  const page = () => document.querySelector("main").textContent;
  expect(box().textContent).toMatch(/Is this part faulty\?/);
  expect(page()).toMatch(/Say whether 320-00310 is faulty/);
  fireEvent.change(box().querySelector("select"), { target: { value: "yes" } });
  expect(page()).not.toMatch(/Say whether/);
  expect(box().textContent).toMatch(/200-00021, 200-00030, 200-00031 still use 320-00310/);
  expect(JSON.parse(localStorage.getItem("boxy-pilot-1")).changes.find((c) => c.id === id).faulty).toEqual({ [PART]: true });
  expect((await axe.run(box())).violations.map((v) => v.id)).toEqual([]);
  fireEvent.change(box().querySelector("select"), { target: { value: "no" } });
  expect(box().textContent).not.toMatch(/still use/);
});
