const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  { pathToFileURL } = require("node:url");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 980 } }),
      errors = [];
    p.setDefaultTimeout(7000);
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.log(e.message);
    });
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    const url = pathToFileURL(process.cwd() + "/dist/index.html").href;
    // People, theme and row height live in the account menu at the top right.
    const accountMenu = async () => {
      await p.getByRole("button", { name: /account and settings/i }).click();
      return p.getByRole("menu");
    };
    const actAs = async (name) =>
      (await accountMenu()).getByRole("menuitemradio", { name }).click();
    const actingAs = async (name) => {
      const menu = await accountMenu();
      const on = await menu.getByRole("menuitemradio", { name }).getAttribute("aria-checked");
      await p.keyboard.press("Escape");
      return on === "true";
    };
    await p.goto(url + "#desk");
    await actAs("Priya");
    await p.getByText("Open manufacturing demo", { exact: true }).click();
    await p.locator(".factoryRoutes").waitFor();
    assert(await actingAs("Marco"));
    await actAs("Sam");
    await p.reload();
    await p.locator(".factoryRoutes").waitFor();
    assert(await actingAs("Sam"));
    const go = async (key) => {
      await p.evaluate((key) => (location.hash = key), key);
      await p.waitForTimeout(550);
    };
    for (const width of [1440, 390]) {
      await p.setViewportSize({ width, height: 980 });
      for (const k of [
        "desk",
        "reports",
        "quality",
        "compliance",
        "portal",
        "changes",
        "change-ECO-0123",
        "item-200-08000",
        "erp",
        "files",
      ]) {
        await go(k);
        if (k === "reports") {
          await p.locator(".receiptChart button").first().click();
          await p.getByLabel("History supplier").selectOption({ index: 1 });
          await p.getByText("2 purchase lines", { exact: true }).click();
          await p.getByLabel("Receipt history", { exact: true }).waitFor();
        }
        if (k === "quality")
          await p.getByText("Review CAPA-S08", { exact: true }).waitFor();
        if (k === "compliance")
          await p
            .getByText(/declaration gaps across/)
            .first()
            .waitFor();
        const status = await p.evaluate(() => [
          document.body.scrollWidth,
          document.querySelector("main h1")?.textContent,
        ]);
        console.log(k, width, ...status);
        if (status[0] > width || !status[1]) errors.push([k, width, status]);
      }
    }
    await p.getByText("Return to starter workspace").click();
    await p.getByText("Open manufacturing demo", { exact: true }).waitFor();
    assert(await actingAs("Priya"));
    assert.deepEqual(errors, []);
    console.log(
      "PASS manufacturing persistence, isolated starter, role switch, purchasing drilldown, laptop and phone",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
