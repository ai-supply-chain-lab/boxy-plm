// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent, act } from "@testing-library/react";
import axe from "axe-core";
import { StoreProvider } from "../lib/store.jsx";
import App from "../App.jsx";
import { buildSeed } from "../data/seed.js";
import { assessSites, plantPlan } from "../lib/plantplan.js";
import { money } from "../lib/rules.js";
import { finding, practiceState, withTrial } from "./Cutover.jsx";

const seed = () => { const s = buildSeed(); s.currentUserId = "u3"; return s; };
const open = (hash) => {
  window.location.hash = hash;
  return render(<StoreProvider><App /></StoreProvider>);
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const h1 = () => document.querySelector("main h1").textContent;
const rowNamed = (re) => [...document.querySelectorAll(".bx-row")].find((r) => re.test(r.querySelector(".id").textContent));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem("boxy-pilot-1", JSON.stringify(seed())); });
afterEach(() => cleanup());

describe("Plant cutover practice change", () => {
  it("works out the VRM swap from the real stock: South switches five weeks after North", () => {
    const p = practiceState(seed());
    const a = assessSites(p.s, p.id);
    const by = Object.fromEntries(a.plants.map((x) => [x.plant, x]));
    expect(by.NORTH.cutover).toEqual({ date: "2027-06-01", basis: "ECO date" });
    expect(by.SOUTH.cutover).toEqual({ date: "2027-07-05", basis: "Plant date" });
    // One company order: 400 new at $6.80 is $2,720, and the old part's order drops from 1,600 to 1,300.
    // North uses 240 of the 400 new units and 240 of the 300 no longer bought; South has the rest.
    expect(by.NORTH.totals).toMatchObject({ exposure: 0, newBuys: 1632, avoided: 1488 });
    expect(by.SOUTH.totals).toMatchObject({ exposure: 620, newBuys: 1088, avoided: 372 });
    expect(finding(p.s, a.plants)).toBe("South plant switches 5 weeks after North plant");
    // the saved workspace is untouched
    expect(seed().changes.some((c) => c.title === "Swap the VRM controller on the H4 card")).toBe(false);
  });

  it("opens on the practice change, labelled, with each plant's own money", async () => {
    open("cutover");
    await settle();
    expect(h1()).toBe("South plant switches 5 weeks after North plant.");
    expect(document.querySelector("main").textContent).toContain("Practice data");
    const table = document.querySelector(".cx-money").textContent;
    for (const v of [620, 1632, 1088, 1488]) expect(table).toContain(money(v));
    expect(document.querySelectorAll(".cx-timeline .lane").length).toBe(2);
    expect([...document.querySelectorAll(".cx-chips")].at(-1).textContent).toContain("320-00310");
    expect(document.querySelector("main").textContent).toContain("North plant needs it by Mar 29");
    // nothing reached the saved workspace
    const stored = JSON.parse(localStorage.getItem("boxy-pilot-1"));
    expect(stored.changes.length).toBe(seed().changes.length);
  });

  it("tries a later South date without saving it, then goes back", async () => {
    open("cutover");
    await settle();
    const before = document.querySelector(".cx-money").textContent;
    const south = [...document.querySelectorAll(".cx-try label")].find((l) => /South/.test(l.textContent)).querySelector("input");
    fireEvent.change(south, { target: { value: "2027-08-30" } });
    await settle();
    expect(h1()).toBe("South plant switches 13 weeks after North plant.");
    expect(document.querySelector(".cx-try").textContent).toContain("What-if, not saved");
    expect(document.querySelector(".cx-try").textContent).not.toContain("Save these dates");
    expect(document.querySelector(".cx-money").textContent).not.toBe(before);
    fireEvent.click([...document.querySelectorAll(".cx-try button")].find((b) => /saved dates/.test(b.textContent)));
    expect(h1()).toBe("South plant switches 5 weeks after North plant.");
  });
});

describe("Plant cutover on a saved change", () => {
  it("reads a saved ECO from live data", async () => {
    open("cutover/ECO-0006");
    await settle();
    fireEvent.click(rowNamed(/ECO-0006/));
    const s = seed();
    const a = assessSites(s, "ECO-0006");
    expect(h1()).toBe(finding(s, a.plants) + ".");
    expect(document.querySelector(".bx-row[aria-current=true] .id").textContent).toBe("ECO-0006");
  });

  it("inspects the plant you pick and lists its own shortages", async () => {
    open("cutover");
    await settle();
    for (const name of ["North plant", "South plant"]) {
      fireEvent.click(rowNamed(new RegExp("^" + name + "$")));
      const id = seed().plants.find((p) => p.name === name).id;
      const n = plantPlan(practiceState(seed()).s, id).short.length;
      expect(document.querySelector(".cx-insp-title").textContent).toContain(name);
      expect(document.querySelectorAll(".cx-short tbody tr").length).toBe(Math.min(n, 6));
    }
  });

  it("keeps trial dates apart from the saved change", () => {
    const s = seed();
    const t = withTrial(s, "ECO-0006", { SOUTH: "2027-02-01" });
    expect(t.changes.find((c) => c.id === "ECO-0006").sites).toEqual([{ plant: "SOUTH", date: "2027-02-01", fromLot: "" }]);
    expect(s.changes.find((c) => c.id === "ECO-0006").sites).toBeUndefined();
  });

  it("has no accessibility violations", async () => {
    open("cutover");
    await settle();
    const r = await axe.run(document.querySelector("main"), { rules: { "color-contrast": { enabled: false } } });
    expect(r.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target).join(", "))).toEqual([]);
  });

  it("says what to do when there is only one plant", async () => {
    const s = seed(); s.plants = [s.plants[0]];
    localStorage.setItem("boxy-pilot-1", JSON.stringify(s));
    open("cutover");
    await settle();
    expect(document.querySelector("main").textContent).toContain("Add a second plant");
  });
});
