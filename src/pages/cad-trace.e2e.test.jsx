// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import App from "../App.jsx";
import { StoreProvider } from "../lib/store.jsx";
import { buildSeed } from "../data/seed.js";
import { findLot, findUnit } from "../lib/traceability.js";

// The CAD import and Traceability screens in the real app, with real clicks.
const start = (user, change = () => {}) => {
  const s = buildSeed();
  s.currentUserId = user;
  change(s);
  localStorage.setItem("boxy-pilot-1", JSON.stringify(s));
};
const saved = () => JSON.parse(localStorage.getItem("boxy-pilot-1"));
const open = async (hash) => {
  window.location.hash = hash;
  render(<StoreProvider><App /></StoreProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
};
const region = (name) => screen.getByRole("region", { name });
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); start("u1"); });
afterEach(() => cleanup());

const seed = buildSeed();
const badLot = findLot(seed, "310-00201", "SG6-2631-B").id, card = findUnit(seed, "200-00031", "EMB-26-0011").id;
const ROUTES = ["cad", "cad/200-00030", "trace", "trace/units", "trace/unit-" + card, "trace/lots", "trace/lot-" + badLot, "trace/build", "trace/scope-" + badLot, "trace/recalls", "trace/warranty", "trace/claim-" + card, "trace/import"];

describe("screens", () => {
  it.each(ROUTES)("#%s opens, and axe finds no accessibility problem", async (route) => {
    await open(route);
    expect(document.querySelector("main h1").textContent).toMatch(/CAD import|Traceability/);
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.html.slice(0, 110)).join(" | "))).toEqual([]);
  });
  it.each(["trace/unit-nope", "trace/lot-nope", "trace/RCL-9999"])("#%s says that the record is missing", async (route) => {
    await open(route);
    expect(document.querySelector("main").textContent).toMatch(/is not on record/);
  });
  it("opens on a workspace that has no such records yet", async () => {
    start("u1", (s) => ["traceRules", "traceLots", "builtUnits", "recalls", "warrantyClaims"].forEach((k) => delete s[k]));
    await open("trace");
    expect(document.querySelector("main").textContent).toMatch(/No lots or units are on record yet/);
  });
  it("warns that a list may be incomplete when products are hidden", async () => {
    start("u3", (s) => { s.access = { ...s.access, restricted: { "100-00011": ["u1"] } }; });
    await open("trace/recalls");
    expect(screen.getByRole("note").textContent).toMatch(/may be incomplete/);
  });
});

it("takes the KiCad example to a draft change order", async () => {
  const user = userEvent.setup();
  await open("cad");
  await user.click(screen.getByRole("button", { name: "Use an example" }));
  const save = () => screen.getByRole("button", { name: "Create the change order" });
  expect(save().disabled).toBe(true);
  const match = within(region("Step 3: match parts"));
  expect(match.getByText(/2 parts need your answer/)).toBeTruthy();
  await user.click(match.getAllByRole("button", { name: "Find it in Boxy" })[0]);
  await user.type(match.getByPlaceholderText(/part number or description/), "340-00503");
  await user.click(match.getByRole("button", { name: /340-00503/ }));
  await user.click(match.getByRole("button", { name: "Create a new part" }));
  await user.selectOptions(match.getByLabelText("Category"), "Power IC");
  expect(region("Step 4: check and save").textContent).toMatch(/3 added, 1 changed, 0 removed/);
  await user.click(save());
  await waitFor(() => expect(saved().cadImports).toHaveLength(1));
  const { changeId } = saved().cadImports[0];
  expect(saved().changes.find((c) => c.id === changeId)).toMatchObject({ type: "ECO", status: "Draft" });
  expect(document.querySelector("main .note[role=status] a").getAttribute("href")).toBe("#change-" + changeId);
});

it("explains Onshape in the standalone copy, and shows a planner why they cannot import", async () => {
  const user = userEvent.setup();
  await open("cad");
  await user.selectOptions(screen.getByLabelText("Where the BOM comes from"), "onshape");
  expect(region("Step 1: the design").textContent).toMatch(/needs the Boxy team server/);
  cleanup();
  start("u3");
  await open("cad");
  expect(screen.queryByRole("region", { name: "Step 1: the design" })).toBeNull();
  expect(document.querySelector("main").textContent).toMatch(/An Engineer or an Admin/);
});

it("goes from a warranty pattern to an open recall", async () => {
  start("u4");
  const user = userEvent.setup();
  await open("trace");
  expect(region("Your next step").textContent).toMatch(/2 of the 3 shipped units with lot SG6-2631-B/);
  await user.click(screen.getByRole("link", { name: "See every unit with this lot" }));
  const scope = within(await waitFor(() => region("Check a suspect part")));
  expect(scope.getByRole("status").textContent).toMatch(/6 confirmed and 1 possible/);
  await user.click(scope.getByText("Open a recall for these units"));
  await user.type(scope.getByLabelText("What is wrong"), "Memory errors under load");
  await user.type(scope.getByLabelText("What has to be done with each unit"), "Replace the memory");
  await user.click(scope.getByRole("button", { name: "Open the recall" }));
  await waitFor(() => region("Recall"));
  expect(region("Your next step").textContent).toMatch(/Tell the customers of 4 units/);
  await user.click(screen.getByRole("button", { name: "Tick all open units" }));
  await user.click(screen.getByRole("button", { name: "Record the notice" }));
  await waitFor(() => expect(region("Your next step").textContent).toMatch(/Settle 7 units/));
});

it("records a build", async () => {
  start("u3");
  const user = userEvent.setup();
  await open("trace/build");
  await user.selectOptions(screen.getByLabelText("Product"), "200-00031");
  await user.type(screen.getByLabelText(/Serial numbers of the new units/), "N-1\nN-2");
  await user.selectOptions(screen.getByLabelText("Lot of 300-00090"), screen.getByRole("option", { name: /EM-C-0412/ }));
  expect(region("Record a build").textContent).toMatch(/incomplete for 310-00201, 320-00310/);
  await user.click(screen.getByRole("button", { name: "Record 2 units" }));
  await waitFor(() => expect(saved().builtUnits).toHaveLength(20));
});
