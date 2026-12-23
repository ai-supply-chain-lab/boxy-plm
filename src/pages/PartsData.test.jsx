// @vitest-environment jsdom
import "../../test-support/dom-setup.js";
import { it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, within, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { StoreProvider } from "../lib/store.jsx";
import App from "../App.jsx";
import { buildSeed } from "../data/seed.js";
import { apply } from "../lib/actions.js";
import { sampleReply, SAMPLE_SOURCE } from "../data/partsSample.js";
import { NOTICE_HEADER } from "../lib/partsFeed.js";

const KEY = "boxy-pilot-1";
const start = (user = "u3", loaded = false) => {
  let s = buildSeed();
  if (loaded) s = apply(s, "operation", { kind: "partsFeed", fields: { feed: sampleReply(s), source: SAMPLE_SOURCE } }).state;
  localStorage.setItem(KEY, JSON.stringify({ ...s, currentUserId: user }));
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const open = async (hash) => {
  window.location.hash = hash;
  render(<StoreProvider><App /></StoreProvider>);
  await settle();
};
const main = () => document.querySelector("main");
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => cleanup());

it("a pasted supplier notice becomes a draft ECR that shows quantity and cost", async () => {
  start();
  await open("partsdata");
  const row = ["EOL", "77", "MMS-CM-1M", "Mosaic Microsystems", day(-1), day(120), day(300), "", "Line closing"].join(",");
  fireEvent.change(screen.getByLabelText(/Or paste the rows/), { target: { value: NOTICE_HEADER + "\n" + row } });
  expect(main().textContent).toContain("1 supplier notices, 0 part facts");
  await userEvent.click(screen.getByRole("button", { name: "Apply 1" }));
  await userEvent.click(await within(main()).findByRole("link", { name: "ECR-0013" }));
  await settle();
  const box = screen.getByRole("region", { name: "Supplier notice" });
  const line = JSON.parse(localStorage.getItem(KEY)).changes[0].notice.lines[0];
  expect(line.buy).toBeGreaterThan(0);
  expect(box.textContent).toContain(line.buy.toLocaleString("en-US") + " units");
  expect(box.textContent).toContain("$" + line.cash.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  expect(box.textContent).toContain(day(120));
});

it("asks which part is meant when the maker's name differs", async () => {
  start();
  await open("partsdata");
  fireEvent.change(screen.getByLabelText(/Or paste the rows/), { target: { value: NOTICE_HEADER + "\nEOL,78,MMS-CM-1M,Bought Out Semi,,"+day(120)+",,,\n" } });
  await userEvent.click(screen.getByRole("button", { name: "Apply 1" }));
  await userEvent.click(await screen.findByRole("button", { name: /It is our 380-00950/ }));
  expect(await within(main()).findByRole("link", { name: "ECR-0013" })).toBeTruthy();
});

it("closes a notice only with a reason", async () => {
  start("u3", true);
  await open("partsdata");
  await userEvent.click(screen.getAllByRole("button", { name: "No change needed" })[0]);
  const box = await screen.findByRole("dialog");
  await userEvent.type(within(box).getByRole("textbox"), "Same form and fit");
  await userEvent.click(within(box).getByRole("button", { name: "Close notice" }));
  await settle();
  expect(main().textContent).toContain("Same form and fit");
});

it("hides cost from Quality, and import from a Viewer", async () => {
  start("u4", true);
  await open("change-ECR-0013");
  expect(screen.getByRole("region", { name: "Supplier notice" }).textContent).toContain("Hidden");
  cleanup();
  start("u6", true);
  await open("partsdata");
  expect(main().textContent).not.toContain("Import a notice");
});

it("shows the facts on the item's sourcing tab", async () => {
  start("u3", true);
  await open("item-410-00012");
  const tab = screen.queryByRole("tab", { name: /Sourcing/ });
  if (tab) await userEvent.click(tab);
  await settle();
  expect(within(main()).getAllByLabelText("Parts data")[0].textContent).toMatch(/Tariff code/);
});

it.each([["partsdata", false], ["partsdata", true], ["materials", false], ["materials", true], ["change-ECR-0013", true]])("#%s (sample data: %s) opens and has no accessibility violations", async (route, loaded) => {
  start("u3", loaded);
  await open(route);
  expect(main().querySelector("h1").textContent.length).toBeGreaterThan(2);
  const r = await axe.run(main(), { rules: { "color-contrast": { enabled: false } } });
  expect(r.violations.map((v) => v.id + ": " + v.nodes[0].html)).toEqual([]);
});
