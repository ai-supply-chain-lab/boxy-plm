// @vitest-environment jsdom
import "../test-support/dom-setup.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import { buildSeed } from "./data/seed.js";

const saved = () => JSON.parse(localStorage.getItem("boxy-pilot-1"));
const start = (hash, user = "u3") => {
  localStorage.setItem("boxy-pilot-1", JSON.stringify({ ...buildSeed(), currentUserId: user }));
  window.location.hash = hash;
  return render(<StoreProvider><App /></StoreProvider>);
};
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 40)); });
const clean = async () => {
  const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  return r.violations.map((v) => v.id + ": " + v.nodes[0].html.slice(0, 160));
};
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => cleanup());

describe("Draft with AI", () => {
  it("goes from a pasted notice to a draft ECR with clicks only", async () => {
    const me = userEvent.setup();
    start("agent");
    await settle();
    expect(document.querySelector("main").textContent).toMatch(/No AI is used here/);
    await me.click(screen.getByRole("button", { name: "Use a sample notice" }));
    await me.click(screen.getByRole("button", { name: "Draft the request" }));
    await settle();
    const review = screen.getByRole("region", { name: "Review AGT-0001" });
    expect(review.textContent).toContain("9,600");
    expect(review.textContent).toContain("$68,160");
    expect(review.textContent).toContain("2027-06-30");
    expect(await clean()).toEqual([]);
    const months = within(review).getByLabelText(/Months to cover/);
    await me.clear(months);
    await me.type(months, "6");
    expect(review.textContent).not.toContain("9,600");
    await me.click(within(review).getByRole("button", { name: "Create draft ECR" }));
    await settle();
    const c = saved().changes[0];
    expect(c).toMatchObject({ type: "ECR", status: "Draft", agentDraft: "AGT-0001" });
    expect(window.location.hash).toBe("#change-" + c.id);
    expect(document.querySelector("main").textContent).toMatch(/Started from a supplier notice/);
    expect(await clean()).toEqual([]);
  });

  it("can be discarded, and leaves no change behind", async () => {
    const me = userEvent.setup();
    start("agent");
    await settle();
    await me.click(screen.getByRole("button", { name: "Use a sample notice" }));
    await me.click(screen.getByRole("button", { name: "Draft the request" }));
    await settle();
    await me.click(screen.getByRole("button", { name: "Discard" }));
    await settle();
    expect(saved().agentDrafts[0].status).toBe("Discarded");
    expect(saved().changes).toHaveLength(buildSeed().changes.length);
  });

  it("explains itself to a role that cannot ask for a draft", async () => {
    start("agent", "u6");
    await settle();
    expect(screen.queryByRole("button", { name: "Draft the request" })).toBeNull();
    expect(document.querySelector("main").textContent).toMatch(/Your role can read drafts/);
  });
});

describe("API page", () => {
  it("checks a write without saving, and shows that release is refused", async () => {
    const me = userEvent.setup();
    start("connect", "u5");
    await settle();
    await me.click(screen.getByRole("button", { name: /^Check as/ }));
    expect(document.querySelector("main").textContent).toMatch(/This request would work\. Nothing was saved/);
    await me.click(screen.getByRole("button", { name: "Try to release" }));
    await me.click(screen.getByRole("button", { name: /^Check as/ }));
    expect(document.querySelector("main").textContent).toMatch(/A person must do this in Boxy/);
    expect(saved().changes).toHaveLength(buildSeed().changes.length);
    expect(await clean()).toEqual([]);
  });

  it("creates a token that may write", async () => {
    const me = userEvent.setup();
    start("connect", "u5");
    await settle();
    await me.type(screen.getByLabelText("Name"), "Planning system");
    await me.selectOptions(screen.getByLabelText("May"), "write");
    await me.click(screen.getByRole("button", { name: "Create token" }));
    await settle();
    expect(saved().apiTokens[0]).toMatchObject({ name: "Planning system", access: "write" });
  });
});
