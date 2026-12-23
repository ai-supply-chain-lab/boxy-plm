const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const errors = [];
    const p = await b.newPage({ viewport: { width: 1440, height: 960 } });
    p.setDefaultTimeout(2800);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    const go = async (key) => {
      await p.evaluate((k) => (location.hash = k), key);
      await p.waitForTimeout(75);
    };
    const btn = (name) => p.getByRole("button", { name, exact: true });
    const label = (name) => p.getByLabel(name, { exact: true });
    const accountMenu = async () => {
      await p.getByRole("button", { name: /account and settings/i }).click();
      return p.getByRole("menu");
    };
    const setting = async (name) => {
      const menu = await accountMenu();
      await menu.getByRole("menuitemcheckbox", { name, exact: true }).click();
      await p.keyboard.press("Escape");
    };
    const isChecked = async (name) => {
      const menu = await accountMenu();
      const state = await menu
        .getByRole("menuitemcheckbox", { name, exact: true })
        .getAttribute("aria-checked");
      await p.keyboard.press("Escape");
      return state;
    };
    // Home opens on "Needs you"; the exceptions table is on its second tab, also after a reload.
    const board = () => p.getByRole("tab", { name: "Planner board" }).click();
    const screen = async (name) => {
      if (process.env.CAPTURE) await p.screenshot({ path: name + ".png" });
    };
    await p.goto(pathToFileURL(process.cwd() + "/dist/index.html").href);
    await p.locator("main h1", { hasText: "Home" }).waitFor();
    await p.evaluate(() => document.fonts.ready);
    await screen("finaldesk");
    await btn("Planning").focus();
    await p.keyboard.press("ArrowDown");
    await p.waitForFunction(
      () => document.activeElement?.getAttribute("href") === "#desk",
    );
    await p.keyboard.press("Escape");
    assert.equal(await btn("Planning").getAttribute("aria-expanded"), "false");
    await board();
    await btn("Collapse banner").click();
    await p.reload();
    await board();
    await btn("Expand banner").waitFor();
    await btn("Planning").click();
    await p.locator('.topnav a[href="#reports"]').click();
    await btn("Expand banner").click();
    await p.locator(".months button").first().waitFor();
    await p.waitForTimeout(200);
    await screen("hardware-reports");
    await btn("Parts").click();
    assert.equal(
      await p
        .locator(".barspace b")
        .evaluateAll((el) => el.reduce((t, e) => t + Number(e.textContent), 0)),
      parseInt(await btn(/short parts/).innerText()),
      "the chart holds every short part once",
    );
    await p.locator(".months button").first().click();
    await p.locator(".breakdown a").first().waitFor();
    await btn("Close breakdown").click();
    await p.locator(".legendlist button").filter({ hasText: "Mouser" }).click();
    assert.equal(await p.locator(".breakdown a").count(), 2);
    await p.locator('.breakdown a[href="#scenario/320-00310"]').click();
    await p.waitForURL("**#scenario/320-00310");
    await go("reports");
    await btn("Capture plan").click();
    await p.getByText("Baseline", { exact: true }).waitFor();
    await go("desk");
    await board();
    console.log(
      "PASS keyboard menus, collapsed banner, live chart counts, drill-through and snapshots",
    );
    const rows = await p
      .locator(".exceptions tbody button[aria-label^='Review ']")
      .evaluateAll((el) => el.map((e) => e.getAttribute("aria-label").slice(7)));
    await btn("Review " + rows[0]).click();
    await p.getByRole("dialog").waitFor();
    await screen("finalreview");
    await btn("Next part").click();
    assert.equal(
      await p
        .locator(".inspectbody .pn")
        .innerText()
        .then((t) => t.trim()),
      rows[1],
    );
    await btn("Previous part").click();
    await p.keyboard.press("Escape");
    assert.equal(await p.locator("dialog").count(), 0);
    await btn("Order by").click();
    assert.equal(
      await p.locator("th[data-col=deadline]").getAttribute("aria-sort"),
      "descending",
    );
    await label("Select 320-00310").check();
    const [d] = await Promise.all([
      p.waitForEvent("download"),
      btn("Export selected").click(),
    ]);
    let csv = fs
      .readFileSync(await d.path(), "utf8")
      .trim()
      .split(/\r?\n/);
    assert.equal(csv.length, 2);
    assert(csv[1].includes("320-00310"));
    await btn("Choose columns").click();
    await label("On hand").check();
    await btn("Done").click();
    await label("Filter parts").fill("320-00310");
    await btn("Save view").click();
    await p.reload();
    await board();
    await p.locator(".exceptions td[data-col=stock]").waitFor();
    assert.equal(await p.locator(".exceptions tbody tr").count(), 1);
    await label("Filter parts").fill("");
    await btn("Filter exceptions").click();
    await label("Priority").selectOption("ltb");
    await btn("Done").click();
    assert((await p.locator(".exceptions tbody tr").count()) >= 1);
    await btn("Clear filters").click();
    const product = p.locator(".lp-cov button").first();
    const [, parts] = (await product.locator("small").innerText()).split("/");
    await product.click();
    assert.equal(await product.getAttribute("aria-pressed"), "true");
    assert.equal(
      await p.locator(".exceptions tbody tr").count(),
      Number(parts),
      "picking a product filters the table to its components",
    );
    await btn("Clear filters").click();
    assert.equal(await product.getAttribute("aria-pressed"), "false");
    // Density and theme live in the account menu; compact rows are the default.
    await setting("Compact rows");
    await btn("Show sidebar").click();
    await setting("Dark mode");
    await p.reload();
    await board();
    assert.equal(await btn("Show sidebar").getAttribute("aria-pressed"), "true");
    assert.deepEqual(
      [await isChecked("Compact rows"), await isChecked("Dark mode")],
      ["false", "true"],
    );
    await label("Filter parts").fill("");
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.waitForTimeout(300);
    await screen("finaldark");
    await p.keyboard.press("Control+k");
    await p
      .getByRole("combobox", { name: "Search", exact: true })
      .fill("Mouser");
    await p.keyboard.press("Enter");
    await btn("Hide parts").first().waitFor();
    await p.keyboard.press("/");
    await p
      .getByRole("combobox", { name: "Search", exact: true })
      .fill("320-00310");
    await p.keyboard.press("Enter");
    await p.waitForURL("**#item-320-00310");
    console.log(
      "PASS part review, sort, export, column choice, filters, preferences, supplier and part lookup",
    );
    await go("bom");
    await btn("Collapse to level 1").click();
    await label("Search BOM").fill("320-00310");
    assert((await p.locator(".view-bom .dt tr[data-hit=true]").count()) > 0);
    assert((await p.locator(".view-bom .dt .lv0").count()) > 0);
    await btn("Flattened totals").click();
    assert.equal(await p.locator(".view-bom .dt tbody tr").count(), 1);
    await go("guide");
    await label("Search glossary").fill("CAPA");
    assert.equal(await p.locator(".terms dt").count(), 1);
    await setting("Dark mode");
    await setting("Compact rows");
    await btn("Show sidebar").click();
    await go("desk");
    await p.evaluate(() => localStorage.removeItem("lp-view"));
    await p.reload();
    await board();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(300);
    await screen("finalphone");
    await label("Sort exceptions").selectOption("coverage");
    await btn("Open navigation").click();
    await p
      .getByRole("dialog")
      .getByRole("link", { name: "Part library" })
      .click();
    await label("Filter items").waitFor();
    assert.equal(
      await p
        .locator(".dt[data-view=parts] tbody tr:not(.dt-pad):first-of-type td:first-child")
        .getAttribute("data-l"),
      "Part number",
    );
    await screen("finalitems");
    await go("bom");
    const frame = p.locator(".view-bom .dt-scroll");
    await frame.evaluate((e) => (e.scrollLeft = 400));
    await p.waitForTimeout(100);
    assert(
      (await p.locator(".view-bom .dt tbody td").first().boundingBox()).x >= 0,
    );
    await p.locator(".view-bom .term").first().focus();
    await p.getByRole("tooltip").waitFor();
    assert(await p.evaluate(() => document.body.scrollWidth <= document.documentElement.clientWidth));
    console.log(
      "PASS phone navigation, labels, BOM search and pinned ID, tooltips, glossary",
    );
    const screens = [
      "controls",
      "exposure",
      "desk",
      "bom",
      "items",
      "supply",
      "assist",
      "changes",
      "guide",
      "scenario",
      "exchange",
      "audit",
      "quality",
      "portal",
      "files",
      "companies",
      "reports",
      "home",
      "learn",
      "erp",
      "config",
      "factory",
      "calendar",
      "inbox",
      "compliance",
      "change-ECO-0006",
      "item-200-00021",
    ];
    for (const width of [360, 390, 768, 1024, 1280, 1440]) {
      await p.setViewportSize({ width, height: 900 });
      for (const r of screens) {
        await go(r);
        if (!(await p.locator("main h1").count()))
          errors.push("Missing heading " + r);
        const w = await p.evaluate(() => document.body.scrollWidth);
        if (w > width) errors.push([r, width, w]);
      }
      console.log(width, "checked", screens.length, "screens");
    }
    assert.deepEqual(errors, []);
    console.log("PASS no page overflow, exceptions or remote requests");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
