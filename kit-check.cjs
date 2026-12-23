const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 980 } });
    p.setDefaultTimeout(3000);
    const errors = [];
    p.on("pageerror", (e) => {
      console.log("ERROR", e.message);
      errors.push(e.message);
    });
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url());
    });
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 110));
    });
    const go = async (hash) => {
      await p.goto("file://" + process.cwd() + "/dist/index.html#" + hash);
      await p.waitForTimeout(280);
    };
    const shot = async (name) => {
      await p.waitForTimeout(350);
      await p.screenshot({ path: "kit-" + name + ".png" });
      console.log(
        name,
        await p.evaluate(() => [
          innerWidth,
          document.documentElement.scrollWidth,
        ]),
      );
    };
    const btn = (name) => p.getByRole("button", { name, exact: true });
    await go("desk");
    await shot("desk");
    await btn("Search workspace").click();
    await shot("search");
    await p.keyboard.type("320-00310");
    await p.keyboard.press("Enter");
    await shot("item");
    await p.waitForURL("**#item-320-00310");
    const tabs = p.getByRole("tab");
    await tabs.first().focus();
    await p.keyboard.press("ArrowRight");
    await p.waitForTimeout(180);
    assert.equal(await tabs.nth(1).getAttribute("aria-selected"), "true");
    await btn("Search workspace").click();
    await p.keyboard.press("Escape");
    await p.locator(".kit-search").waitFor({ state: "hidden" });
    // focus goes back to the button a moment after the dialog has gone
    await p.waitForFunction(
      () => document.activeElement?.getAttribute("aria-label") === "Search workspace",
    );
    await go("reports");
    await shot("reports");
    const sector = p.locator(".kit-donut .pie-sector").first();
    const box = await sector.boundingBox();
    const arc = { position: { x: 4, y: box.height / 2 } }; // 9 o'clock, on the ring of the largest slice
    await sector.hover(arc);
    await p.waitForTimeout(200);
    assert.match(await p.locator(".share-value strong").innerText(), /%/);
    await sector.click(arc);
    await p.locator(".breakdown a").first().waitFor();
    await go("bom-100-00010");
    await btn("Assembly map").click();
    await shot("map");
    assert.equal(await p.locator(".part-node").count(), 4);
    console.log("nodes", await p.locator(".part-node").count());
    await btn("Explore 200-00021").click();
    await shot("branch");
    await btn("Next lines").click();
    await btn("Previous lines").click();
    await p.getByLabel("Search BOM").fill("320-00310");
    await shot("match");
    await p.locator(".map-hit").getByText("320-00310").waitFor();
    await p.getByLabel("Search BOM").fill("NO-MATCH-XYZ");
    await p.getByText(/No matching parts. Clear/).waitFor();
    await p.getByLabel("Search BOM").fill("320-00310");
    const darkMode = async () => {
      await p.getByRole("button", { name: /account and settings/i }).click();
      await p.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
      await p.keyboard.press("Escape");
    };
    await darkMode();
    await shot("dark");
    await darkMode();
    await p.setViewportSize({ width: 390, height: 900 });
    await shot("phone");
    await p.locator(".map-stack .map-hit").waitFor();
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await go("item-320-00310");
    await shot("phone-part");
    console.log(errors);
    assert.equal(errors.length, 0);
  } finally {
    await b.close();
  }
})();
