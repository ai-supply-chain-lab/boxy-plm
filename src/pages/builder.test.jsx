// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { StoreProvider } from "../lib/store.jsx";
import App from "../App.jsx";
import { buildSeed } from "../data/seed.js";

const KEY = "boxy-pilot-1";
const saved = () => JSON.parse(localStorage.getItem(KEY));
const open = (hash, user = "u5", change = () => {}) => {
  const s = buildSeed();
  s.currentUserId = user;
  change(s);
  localStorage.setItem(KEY, JSON.stringify(s));
  window.location.hash = hash;
  return render(<StoreProvider><App /></StoreProvider>);
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const clean = async () => {
  const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(r.violations.map((v) => v.id + ": " + v.nodes[0].html)).toEqual([]);
};
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => cleanup());

it("builds a workflow from an example, switches it on and shows it in the tester", async () => {
  const user = userEvent.setup();
  open("workflows");
  await settle();
  await user.click(screen.getByRole("button", { name: /Example: Engineering first/ }));
  await clean();
  await user.click(screen.getByRole("button", { name: "Remove Quality" }));
  expect(screen.getByText(/Add Quality\. Every ECO needs/)).toBeTruthy();
  await user.selectOptions(screen.getByLabelText("Add a signature to stage 2"), "Quality");
  await user.click(screen.getByRole("button", { name: "Save workflow" }));
  expect(saved().workflows[0].on).toBe(false);
  await user.click(screen.getByRole("button", { name: "Switch on Engineering first" }));
  expect(saved().workflows[0].on).toBe(true);
  const pick = screen.getByLabelText("Change to test");
  const eco = [...pick.options].find((o) => o.value.startsWith("ECO"));
  await user.selectOptions(pick, eco.value);
  expect(screen.getByText(/It is the first that fits/)).toBeTruthy();
  await clean();
});

it("adds a field that then appears on the part page and the new part form", async () => {
  const user = userEvent.setup();
  open("fields");
  await settle();
  await user.click(screen.getByRole("button", { name: "Example: Country of origin" }));
  await clean();
  await user.click(screen.getByRole("button", { name: "Save field" }));
  expect(saved().fieldDefs[0].name).toBe("Country of origin");
  await clean();
  cleanup();
  window.location.hash = "new-item";
  render(<StoreProvider><App /></StoreProvider>);
  await settle();
  expect(screen.getByLabelText("Country of origin")).toBeTruthy();
  cleanup();
  window.location.hash = "item-300-00090";
  render(<StoreProvider><App /></StoreProvider>);
  await settle();
  expect(document.querySelector("main").textContent).toMatch(/Country of origin/);
});

it("lets everyone read both pages but only an Admin edit", async () => {
  for (const page of ["workflows", "fields"]) {
    open(page, "u3");
    await settle();
    expect(document.querySelector("main h1").textContent.length).toBeGreaterThan(5);
    expect(screen.queryByRole("button", { name: /^New (workflow|field)$/ })).toBeNull();
    cleanup();
  }
});

it("shows the required field and the chosen path on the change itself", async () => {
  open("change-ECR-0011", "u1", (s) => {
    s.fieldDefs = [{ id: "FLD-1", name: "Customer notice needed", on: "change", type: "yesno", required: true, help: "", categories: [], changeType: "All", options: [], min: null, max: null, active: true }];
    s.workflows = [{ id: "WF-1", name: "Request intake", type: "ECR", days: 5, version: 1, on: true, when: { priority: "All", reason: "All", minCost: 0, category: "All", field: "", value: "" }, stages: [{ name: "Intake", steps: [{ role: "Engineering", assignee: null }] }] }];
  });
  await settle();
  const user = userEvent.setup();
  expect(screen.getByLabelText("Approval path").textContent).toMatch(/Intake/);
  await user.selectOptions(screen.getByLabelText("Customer notice needed"), "Yes");
  expect(saved().changes.find((c) => c.id === "ECR-0011").custom).toEqual({ "Customer notice needed": "Yes" });
});
