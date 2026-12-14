const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(5000);
    await p.goto("file://" + process.cwd() + "/dist/index.html#supply");
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    await click("18-month forecast");
    await click("Try cutover demo");
    await p.locator(".hz-impact").waitFor();
    console.log(await p.locator(".hz-impact").innerText());
    assert.equal(await p.locator(".hz-impact button").count(), 2);
    assert.equal(
      await p.locator(".hz-scroll").first().locator("thead th").count(),
      19,
    );
    await click("Upside · 130%");
    const download = p.waitForEvent("download");
    await click("Export effective BOM");
    assert((await download).suggestedFilename().includes("PREVIEW"));
    await p
      .locator(".horizon input[type=file]")
      .setInputFiles({
        name: "Forecast_Q.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "Product,Plant,Program,Month,Quantity\n100-00010,P,Q,2027-02,10",
        ),
      });
    await p
      .getByText(/Forecast_Q.csv/)
      .first()
      .waitFor();
    await p.getByLabel("Find forecast part").fill("320-00310");
    assert.equal(
      await p
        .locator(".hz-scroll")
        .first()
        .locator("tbody tr td")
        .first()
        .innerText(),
      "80",
    );
    for (const width of [390, 1440]) {
      await p.setViewportSize({ width, height: 880 });
      await p.waitForTimeout(250);
      const w = await p.evaluate(() => document.body.scrollWidth);
      console.log(width, w);
      assert(w <= width);
    }
    assert.deepEqual(errors, []);
    console.log("PASS 18 months, cutover, scenario, export and import");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
