// @vitest-environment jsdom
import "../test-support/dom-setup.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, within, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import { buildSeed } from "./data/seed.js";
import { buildManufacturing } from "./data/manufacturing.js";

/**
 * Whole-screen tests: the real app, a real store, real clicks. They run with `npm test`,
 * so a change that breaks a screen, a main flow or accessibility fails before it ships.
 */
const START = (user = "u1") => {
  const s = buildSeed();
  s.currentUserId = user;
  localStorage.setItem("boxy-pilot-1", JSON.stringify(s));
};
const open = (hash) => {
  window.location.hash = hash;
  return render(
    <StoreProvider>
      <App />
    </StoreProvider>,
  );
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  START();
});
afterEach(() => cleanup());

const ROUTES = [
  "desk", "supply", "calendar", "items", "bom", "changes", "change-ECO-0006", "change-ECR-0012",
  "item-300-00090", "quality", "compliance", "factory", "erp", "scenario", "reports", "files",
  "companies", "controls", "import", "new-item", "new-eco", "assist", "learn", "guide",
];

describe("every main screen", () => {
  it.each(ROUTES)("opens #%s with a heading and no crash", async (route) => {
    open(route);
    await settle();
    expect(document.querySelector("main h1")?.textContent?.length).toBeGreaterThan(2);
    expect(document.querySelector("main")?.textContent).not.toMatch(/not found/i);
  });
});

describe("accessibility (axe, everything except colour contrast, which needs a real browser)", () => {
  const AXE_ROUTES = ["desk", "supply", "items", "bom", "changes", "change-ECO-0006", "item-300-00090", "quality", "import", "new-eco", "compliance", "portal"];
  it.each(AXE_ROUTES)("has no violations on #%s", async (route) => {
    open(route);
    await settle();
    const r = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(r.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(", "))).toEqual([]);
  });
});

describe("the compliance gate on screen", () => {
  it("shows the gaps on an ECO before release, and links to Compliance", async () => {
    cleanup();
    localStorage.clear();
    const d = buildManufacturing();
    d.currentUserId = "u5";
    localStorage.setItem("boxy-pilot-1", JSON.stringify(d));
    open("change-ECO-0123");
    await settle();
    const gate = screen.getByRole("region", { name: "Compliance gate" });
    expect(gate.textContent).toMatch(/Release will be refused/);
    expect(gate.textContent).toMatch(/14 supplier declarations/);
    expect(within(gate).getByRole("link", { name: "Compliance" }).getAttribute("href")).toBe("#compliance");
    expect(screen.getByRole("link", { name: /Compliance gaps \(14\)/ })).toBeTruthy();
    // the next step must not claim all is well while gaps would refuse the release
    const next = screen.getByRole("region", { name: "Your next step" });
    expect(next.textContent).not.toMatch(/Everything checks out/);
    expect(next.textContent).toMatch(/14 compliance gaps/);
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.html.slice(0, 110)).join(" | "))).toEqual([]);
  });

  it("stays out of the way on the starter workspace", async () => {
    open("change-ECO-0006");
    await settle();
    expect(screen.queryByRole("region", { name: "Compliance gate" })).toBeNull();
  });
});

describe("the accessibility check itself", () => {
  it("really catches a problem (so a clean result means something)", async () => {
    document.body.innerHTML = '<main><h1>x</h1><img src="a.png"></main>';
    const r = await axe.run(document.body, { rules: { region: { enabled: false } } });
    document.body.innerHTML = "";
    expect(r.violations.map((v) => v.id)).toContain("image-alt");
  });
});

describe("main flows", () => {
  it("moves between related tabs without rebuilding the tab row", async () => {
    open("supply");
    await settle();
    const strip = document.querySelector(".family");
    expect(strip).toBeTruthy();
    await act(async () => { window.location.hash = "calendar"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await settle();
    expect(document.querySelector(".family")).toBe(strip);
    expect(document.querySelector("main h1").textContent).toBe("Order calendar");
    expect(strip.querySelector('[aria-current="page"]').textContent).toBe("Order calendar");
  });

  it("sorts the part library by a column header", async () => {
    open("items");
    await settle();
    const header = screen.getByRole("button", { name: /Own cost/ });
    const first = () => document.querySelector(".dt tbody tr td")?.textContent;
    const before = first();
    await userEvent.click(header);
    await userEvent.click(header);
    expect(first()).not.toBe(undefined);
    expect(document.querySelector('th[aria-sort="ascending"], th[aria-sort="descending"]')).toBeTruthy();
    expect(before).toBeTruthy();
  });

  it("creates a change request and lands on it", async () => {
    open("new-ecr");
    await settle();
    await userEvent.type(screen.getByPlaceholderText(/Oscillator 360-00801/), "Replace the fan connector");
    await userEvent.click(screen.getByRole("button", { name: /Create ECR as Draft/ }));
    await settle();
    expect(window.location.hash).toMatch(/^#change-ECR-/);
    expect(document.querySelector("main").textContent).toMatch(/Replace the fan connector/);
  });

  it("warns before leaving a half-written change and keeps the draft", async () => {
    open("new-eco");
    await settle();
    await userEvent.type(screen.getByPlaceholderText(/Replace EOL oscillator/), "Half written");
    await act(async () => { window.location.hash = "items"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    await settle();
    expect(window.location.hash).toBe("#new-eco");
    expect(await screen.findByText(/Leave without saving/)).toBeTruthy();
    expect(screen.getByPlaceholderText(/Replace EOL oscillator/).value).toBe("Half written");
  });

  it("imports parts from a CSV as an Admin and shows them in the library", async () => {
    cleanup();
    localStorage.clear();
    START("u5");
    open("import");
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Use an example" }));
    await settle();
    const status = screen.getByRole("status");
    expect(status.textContent).toMatch(/2 will be added/);
    expect(status.textContent).toMatch(/1 need fixing/);
    // the unknown category row blocks the import until it is fixed
    expect(screen.getByRole("button", { name: /Import 2 parts/ }).disabled).toBe(true);
    await userEvent.selectOptions(screen.getByLabelText("Fallback category"), "Passive");
    const go = screen.getByRole("button", { name: /Import 3 parts/ });
    expect(go.disabled).toBe(false);
    await userEvent.click(go);
    await settle();
    expect(document.body.textContent).toMatch(/3 parts added/);
    const saved = JSON.parse(localStorage.getItem("boxy-pilot-1"));
    expect(saved.items.some((i) => i.id === "900-00003")).toBe(true);
  });

  it("will not let an Engineer import", async () => {
    open("import");
    await settle();
    await userEvent.click(screen.getByRole("button", { name: "Use an example" }));
    await settle();
    await userEvent.selectOptions(screen.getByLabelText("Fallback category"), "Passive");
    expect(screen.getByRole("button", { name: /Import 3 parts/ }).disabled).toBe(true);
  });

  it("changes a build quantity and undoes it", async () => {
    cleanup();
    localStorage.clear();
    START("u3");
    open("supply");
    await settle();
    const box = screen.getByLabelText("Still to build of 100-00010");
    await userEvent.clear(box);
    await userEvent.type(box, "75{Enter}");
    await settle();
    expect(JSON.parse(localStorage.getItem("boxy-pilot-1")).buildPlan[0].qty).toBe(75);
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await settle();
    expect(JSON.parse(localStorage.getItem("boxy-pilot-1")).buildPlan[0].qty).toBe(60);
  });
});
