const { chromium } = require("playwright");
const fs = require("fs"),
  assert = require("assert"),
  { spawn } = require("child_process");
const pilot = spawn(process.execPath, ["team.mjs"], {
  env: {
    ...process.env,
    BOXY_TEST: "1",
    BOXY_HOSTED: "0",
    ERP_CONNECTOR_URL: "",
    PORT: "4197",
    ERP_GATEWAY: "",
    AI_GATEWAY: "",
    MARKET_GATEWAY: "",
  },
  stdio: ["ignore", "ignore", "inherit"],
});
// Open a page from its section menu. The menu lists primary pages only; a
// related page (like Supply imports) is reached through its family tab strip.
async function go(page, section, id) {
  await page.getByRole("button", { name: section, exact: true }).click();
  const direct = page.locator(`.topnav a[href="#${id}"]`);
  if (await direct.count()) return direct.click();
  await page.keyboard.press("Escape");
  await page.evaluate((h) => (location.hash = h), id);
  await page.locator(`.family a[href="#${id}"], main`).first().waitFor();
}
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const errors = [];
    const page = async () => {
      const p = await b.newPage({ viewport: { width: 1440, height: 940 } });
      p.setDefaultTimeout(3500);
      p.on("pageerror", (e) => errors.push(e.message));
      return p;
    };
    const p = await page();
    // People, theme and row height live in the account menu at the top right.
    const accountMenu = async () => {
      await p.getByRole("button", { name: /account and settings/i }).click();
      return p.getByRole("menu");
    };
    const actAs = async (name) =>
      (await accountMenu()).getByRole("menuitemradio", { name }).click();
    const darkMode = async () => {
      await (await accountMenu()).getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
      await p.keyboard.press("Escape");
    };
    await p.goto("file://" + process.cwd() + "/dist/index.html");
    await p.waitForTimeout(420);
    await p.screenshot({ path: "desk.png" });
    await darkMode();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(450);
    await p.screenshot({ path: "phone.png" });
    await p.setViewportSize({ width: 1280, height: 920 });
    await p.waitForTimeout(400);
    await p.screenshot({ path: "dark.png" });
    await darkMode();
    await go(p, "Planning", "exchange");
    await p
      .getByLabel("CSV import")
      .fill(
        "part,po_line,quantity,arrival\n320-00310,A,100,2027-05-03\n320-00310,B,2000,2027-05-18",
      );
    await p.getByText("Apply import").click();
    // the app confirms in its own dialog now, not the browser's
    await p.getByRole("button", { name: /^Apply \d+ rows$/ }).click();
    await p.getByText("Plan updated.").waitFor();
    await go(p, "Planning", "calendar");
    await p
      .locator("tr")
      .filter({ hasText: "320-00310" })
      .getByText("2026-08-24")
      .waitFor();
    await p.screenshot({ path: "calendar.png" });
    await p
      .locator("tr")
      .filter({ hasText: "320-00310" })
      .getByRole("link", { name: /Review/ })
      .click();
    await p.getByText("Projected inventory").waitFor();
    await p.getByText("1,580 short").waitFor();
    await p.screenshot({ path: "scenario.png" });
    await p.getByText("Create follow-up task").click();
    await p
      .getByText(/Confirm earlier delivery/)
      .first()
      .waitFor();
    assert.equal(
      Number(await p.locator(".notify strong").innerText()),
      await p.locator("main .queue").count(),
    );
    await p.locator('a[href="#assist"]').click();
    await p
      .getByLabel("Question", { exact: true })
      .fill("lead time for chassis kit");
    await p.getByRole("button", { name: "Ask", exact: true }).click();
    await p.getByText(/700-00500.*Lead time · 8 weeks/).waitFor();
    await p.getByText("What if Mouser stops shipping?").click();
    await p.getByText(/Mouser is listed/).waitFor();
    console.log(
      "PASS CSV to calendar, scenario, follow-up and supplier exposure",
    );
    await go(p, "Operations", "quality");
    await p.getByText("+ New record").click();
    const dialog = p.locator("dialog");
    await dialog.locator("select").first().selectOption("CAPA");
    await dialog.getByLabel("Title").fill("Fan containment");
    await dialog.getByLabel("Part or assembly").selectOption("510-00077");
    await dialog.getByLabel("Severity").selectOption("Major");
    await p.getByText("Save record").click();
    await p
      .locator("tr")
      .filter({ hasText: "Fan containment" })
      .getByText("Create ECR")
      .click();
    await p.waitForURL(/#change-ECR-\d+$/);
    await actAs("Priya");
    await p
      .locator("input[type=file]:not([aria-label^=Replace])")
      .first()
      .setInputFiles({
        name: "review.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("test"),
      });
    await p.getByText("review.txt", { exact: true }).first().waitFor();
    await p.reload();
    await p.getByText("review.txt", { exact: true }).first().waitFor();
    await p
      .getByLabel("Replace review.txt")
      .setInputFiles({
        name: "updated.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("updated"),
      });
    await p.getByRole("link",{name:"updated.txt · v2"}).waitFor();
    await p.reload();
    await p.getByText("Earlier versions (1)").click();
    await p.getByRole("link",{name:/review.txt · v1/}).waitFor();
    console.log("PASS CAPA to ECR with persisted file and replacement history");
    await p
      .locator("input[type=file]:not([aria-label^=Replace])")
      .first()
      .setInputFiles({
        name: "review.stl",
        mimeType: "model/stl",
        buffer: Buffer.from("vertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0"),
      });
    await p.getByText("review.stl", { exact: true }).first().waitFor();
    await go(p, "Product", "files");
    await p
      .locator("tr")
      .filter({ hasText: "review.stl" })
      .getByRole("button", { name: "Review" })
      .click();
    await p.locator("canvas").waitFor();
    await p.getByText("Edges off").click();
    await p.getByText("Edges on").waitFor();
    await p.keyboard.press("Escape");
    console.log("PASS uploaded STL inspection");
    await go(p, "Operations", "erp");
    await p.getByText("Simulate sync").click();
    await p.getByText("Simulation matched").waitFor();
    await p.getByLabel("Simulate missing ERP part").selectOption("200-00031");
    await p.getByText("Simulate sync").click();
    await p.getByText("Simulation failed").waitFor();
    console.log("PASS simulated sync and mismatch");
    const codes = Object.fromEntries(
      fs
        .readFileSync("test-codes.tsv", "utf8")
        .split("\n")
        .map((x) => [x.split("\t")[0], x.split("\t")[3]]),
    );
    const login = async (id, offline = false) => {
      const t = await page();
      // without the live feed this page cannot pull a teammate's save first,
      // so its own save must hit the conflict check
      if (offline) await t.route("**/events", (r) => r.abort());
      await t.goto("http://127.0.0.1:4197/");
      await t.locator("[name=code]").fill(codes[id]);
      await t.getByText("Sign in").click();
      await t.waitForLoadState();
      return t;
    };
    const a = await login("u1"),
      v = await login("u3", true);
    await a.locator("main h1", { hasText: "Home" }).waitFor();
    await go(a, "Operations", "portal");
    await a.getByText("+ New record").click();
    const f = a.locator("dialog");
    await f.getByLabel("Record type").selectOption("Request");
    await f.getByLabel("Title").fill("Confirm capacity");
    await f.getByLabel("Supplier").first().selectOption("s1");
    await a.getByText("Save record").click();
    await a.getByText("Confirm capacity", { exact: true }).first().waitFor();
    await v.getByRole("tab", { name: "Planner board" }).click();
    await v.getByText("Run a what-if").click();
    await v.getByText("Apply supply terms").click();
    await v.getByText(/held back so nothing gets overwritten/).waitFor();
    await v.getByRole("button", { name: "Load latest state" }).click();
    const vendor = await login("vendor-s1");
    await vendor.locator("textarea").first().fill("Confirmed 600");
    await vendor.getByText("Respond and acknowledge").first().click();
    await a.reload();
    await a
      .locator("summary")
      .filter({ hasText: "Confirm capacity" })
      .first()
      .click();
    await a
      .getByText(/response · Confirmed 600/)
      .first()
      .waitFor();
    const other = await login("vendor-s2");
    assert.equal(await other.getByText("Confirm capacity").count(), 0);
    console.log("PASS team accounts, stale writes and isolated supplier reply");
    const admin = await login("u5");
    await go(admin, "Workspace", "audit");
    await admin.getByLabel("New staff name").fill("Demo Planner");
    await admin.getByLabel("New role").selectOption("Supply Chain");
    await admin.getByText("Create account").click();
    await admin.getByText(/Copy this private sign-in code/).waitFor();
    await admin
      .locator("tr")
      .filter({ hasText: "Demo Planner" })
      .getByText("Disable")
      .click();
    await admin.getByRole("button", { name: "Revoke access" }).click();
    await admin
      .locator("tr")
      .filter({ hasText: "Demo Planner" })
      .getByText("Off")
      .waitFor();
    const quality = await login("u4");
    await quality.evaluate(() => (location.hash = "change-ECO-0006"));
    await quality.getByLabel("Confirm with your access code").fill(codes.u4);
    await quality.getByRole("button", { name: "Approve", exact: true }).click();
    await quality.getByText("Quality approved.", { exact: true }).waitFor();
    console.log("PASS assigned approver reauthentication");
    assert.deepEqual(errors, []);
    console.log("PASS team account lifecycle and no browser exceptions");
  } finally {
    await b.close();
    pilot.kill();
  }
})().catch((e) => {
  pilot.kill();
  console.error(e);
  process.exit(1);
});
