// @vitest-environment jsdom
import "../test-support/dom-setup.js";
import { it, expect, beforeEach, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import { apply } from "./lib/actions.js";
import { buildEmpty } from "./data/empty.js";

/** A new company starts with nothing in it. Every screen must still open. */
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("boxy-pilot-1", JSON.stringify(buildEmpty({ name: "First Admin", externalId: "dir-1" })));
});
afterEach(() => cleanup());

const ROUTES = [
  "desk", "supply", "calendar", "items", "bom", "changes", "quality", "compliance", "factory", "erp", "scenario",
  "reports", "files", "companies", "controls", "import", "new-item", "new-eco", "new-ecr", "assist", "learn", "guide",
  "access", "connect", "audit", "exposure", "alternates", "ltb", "prices", "bulk", "portal", "due", "exchange", "trail",
  "plants", "mbom", "deviations", "cad", "trace", "fields", "workflows", "partsdata", "materials", "agent",
];
it.each(ROUTES)("an empty workspace opens #%s", (route) => opens(route));

it.each(ROUTES)("a workspace with one bare part opens #%s", async (route) => {
  const s = buildEmpty({ name: "First Admin", externalId: "dir-1" });
  const made = apply(s, "createItem", { category: "Passive", description: "First part", cost: 1, uom: "ea", leadTimeWeeks: 4, attrs: {} });
  expect(made.error).toBeUndefined();
  localStorage.setItem("boxy-pilot-1", JSON.stringify(made.state));
  await opens(route);
});

async function opens(route) {
  window.location.hash = route;
  render(<StoreProvider><App /></StoreProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(document.querySelector("main h1")?.textContent?.length).toBeGreaterThan(2);
}
