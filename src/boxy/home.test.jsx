// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent, act } from "@testing-library/react";
import axe from "axe-core";
import { StoreProvider } from "../lib/store.jsx";
import App from "../App.jsx";
import { buildSeed } from "../data/seed.js";
import { route, shortDate } from "./Home.jsx";

const START = (user = "u3") => {
  const s = buildSeed();
  s.currentUserId = user;
  localStorage.setItem("boxy-pilot-1", JSON.stringify(s));
};
const open = () => {
  window.location.hash = "desk";
  return render(<StoreProvider><App /></StoreProvider>);
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); START(); });
afterEach(() => cleanup());

describe("Boxy Home", () => {
  it("leads with the worst item and draws it from live data", async () => {
    open();
    await settle();
    expect(document.querySelector("main h1").textContent).toBe("Home.");
    const first = document.querySelector(".bx-row");
    expect(first.getAttribute("aria-current")).toBe("true");
    // the canvas draws the selected item with a projection table
    const canvas = document.getElementById("bx-canvas-title");
    expect(canvas.textContent).toContain(first.querySelector(".id").textContent);
    console.log("HOME ROWS", [...document.querySelectorAll(".bx-row")].map((r) => r.textContent).join(" | "));
    console.log("CANVAS", document.querySelector(".bx-bench > section:nth-child(2)").textContent.slice(0, 400));
    console.log("INSPECTOR", document.querySelector(".bx-insp").textContent.slice(0, 400));
  });

  it("puts the Supply Chain sign-off on ECO-0006 in front of Marco", async () => {
    open();
    await settle();
    const row = [...document.querySelectorAll(".bx-row")].find((r) => r.textContent.includes("ECO-0006"));
    expect(row.textContent).toMatch(/Waiting on you/);
    fireEvent.click(row);
    const insp = screen.getByRole("complementary", { name: "Inspector" });
    expect(insp.textContent).toMatch(/Sign-off 1 of 3/);
    expect(within(insp).getByText("Yours")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Review sign-off" }).getAttribute("href")).toBe("#change-ECO-0006");
  });

  it("moves with J and K", async () => {
    open();
    await settle();
    const rows = () => [...document.querySelectorAll(".bx-row")];
    rows()[0].focus();
    fireEvent.keyDown(rows()[0], { key: "j" });
    expect(rows()[1].getAttribute("aria-current")).toBe("true");
    fireEvent.keyDown(rows()[1], { key: "k" });
    expect(rows()[0].getAttribute("aria-current")).toBe("true");
  });

  it("keeps the full planner board one tab away", async () => {
    open();
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: /Planner board/ }));
    await settle();
    expect(document.querySelector(".bx-board main, .bx-board h1, .bx-board")).toBeTruthy();
    expect(document.querySelector(".bx-board").textContent.length).toBeGreaterThan(50);
  });

  it("has no axe violations", async () => {
    open();
    await settle();
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(", "))).toEqual([]);
  });
});

describe("route", () => {
  it("marks the first unfinished stop as now", () => {
    const c = { id: "X", type: "ECO", status: "In Review", createdAt: "2026-12-01T00:00:00Z", effectiveDate: "2027-02-01",
      approvals: [{ role: "Engineering", decision: "Approved", at: "2026-12-03T00:00:00Z" }, { role: "Quality", decision: null }] };
    const r = route(c);
    expect(r.map((x) => x.done)).toEqual([true, true, false, false, false]);
    expect(r[2].now).toBe(true);
    expect(r[2].note).toBe("1 of 2 signed");
    expect(shortDate("2027-02-01")).toBe("Feb 1");
  });
});
