// @vitest-environment jsdom
import "../test-support/dom-setup.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import { buildSeed } from "./data/seed.js";
import { buildManufacturing } from "./data/manufacturing.js";
import { splitProblems } from "./lib/plants.js";
import { apply } from "./lib/actions.js";

const KEY = "boxy-pilot-1";
const start = (user, change = (s) => s) => {
  const s = change(buildSeed());
  localStorage.setItem(KEY, JSON.stringify({ ...s, currentUserId: user }));
};
const saved = () => JSON.parse(localStorage.getItem(KEY));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async (hash) => {
  window.location.hash = hash;
  render(<StoreProvider><App /></StoreProvider>);
  await settle();
};
const eco = (s) => {
  const r = apply({ ...s, currentUserId: "u1" }, "createEcoFromEcr", { ecrId: "ECR-0012" });
  if (r.error) throw Error(r.error);
  return r.state;
};
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => cleanup());

const PAGES = ["plants", "plants/SOUTH", "mbom", "mbom/MBOM-101", "deviations", "deviations/DEV-102", "deviations/WVR-103"];
describe("plant screens", () => {
  it.each(PAGES)("opens #%s with a finding and no accessibility violations", async (page) => {
    start("u3");
    await open(page);
    expect(document.querySelector("main h1").textContent.length).toBeGreaterThan(10);
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id + " " + v.nodes[0].html)).toEqual([]);
  });
  it("opens in a workspace saved before plants existed", async () => {
    start("u3", (s) => { for (const k of ["plants", "plantStock", "mboms", "deviations"]) delete s[k]; s.buildPlan.forEach((b) => { delete b.sites; delete b.lot; }); return s; });
    await open("plants");
    expect(screen.getByText(/Main plant is/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add plant" })).toBeTruthy();
  });
  it("lets a planner move stock to a plant, and a viewer only read", async () => {
    start("u3");
    await open("plants/SOUTH");
    fireEvent.change(screen.getByLabelText("Show parts"), { target: { value: "all" } });
    const box = screen.getByLabelText("On hand at South plant, 320-00310");
    fireEvent.change(box, { target: { value: "120" } });
    fireEvent.blur(box);
    await settle();
    expect(saved().plantStock.SOUTH["320-00310"].onHand).toBe(120);
    cleanup();
    start("u6");
    await open("plants/SOUTH");
    expect(document.querySelectorAll("main input:not([type=checkbox])").length).toBe(0);
  });
  it("shows each plant on a change order and saves its own date", async () => {
    start("u3", eco);
    await open("change-ECO-0007");
    const input = screen.getByLabelText("Start date at South plant");
    fireEvent.change(input, { target: { value: "2027-08-01" } });
    await settle();
    expect(saved().changes.find((c) => c.id === "ECO-0007").sites).toEqual([{ plant: "SOUTH", date: "2027-08-01", fromLot: null }]);
    expect(screen.getByText(/each plant switches on its own date/)).toBeTruthy();
    const r = await axe.run(document.querySelector("#eco-plants"), { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
  it("walks a deviation from request to approval", async () => {
    const user = userEvent.setup();
    start("u2");
    await open("deviations/DEV-102");
    await user.click(screen.getByRole("button", { name: "Approve for Engineering" }));
    expect(saved().deviations.find((d) => d.id === "DEV-102").approvals[0].decision).toBe("Approved");
    expect(screen.queryByRole("button", { name: /Approve for/ })).toBeNull();
  });
});
describe("demo data", () => {
  it("gives the plants no more than the company has, in both workspaces", () => {
    expect(splitProblems(buildSeed())).toEqual([]);
    expect(splitProblems(buildManufacturing())).toEqual([]);
  });
});
