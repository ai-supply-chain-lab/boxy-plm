const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 940 } });
    p.setDefaultTimeout(2500);
    const errs = [];
    p.on("pageerror", (e) => {
      console.log(e.message);
      errs.push(e.message);
    });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const input = (name) => p.locator(".labform [name=" + name + "]");
    await p.goto("file://" + process.cwd() + "/dist/index.html#exposure");
    await p.locator(".worksheet").waitFor();
    await p.screenshot({ path: "lab.png" });
    const cell = p.getByLabel("300-00090 onHand");
    await cell.fill("900");
    await button("Apply 1 edits").click();
    await p.getByRole("dialog").getByRole("button", { name: "Apply 1 edits",exact:true }).click();
    await p.reload();
    assert.equal(await cell.inputValue(), "900");
    await button("Workspace").click();
    await p.locator('.topnav a[href="#controls"]').click();
    await button("New assignment").click();
    await input("type").selectOption("FMEA");
    await input("owner").selectOption("u3");
    for (const [k, v] of Object.entries({
      title: "Supplier delay",
      criteria: "Verify second source",
      severity: "8",
      occurrence: "5",
      detection: "3",
    }))
      await input(k).fill(v);
    await button("Assign work").click();
    await p.getByText(/RPN 120/).click();
    await p.getByLabel("Result evidence").fill("Verified against AVL");
    await button("Complete").click();
    await p.locator(".workrow .stamp.ok").waitFor();
    await p.screenshot({ path: "gate.png" });
    for (const width of [360, 390, 768, 1024, 1440]) {
      await p.setViewportSize({ width, height: 850 });
      for (const x of ["controls", "exposure", "inbox", "erp"]) {
        await p.evaluate((x) => (location.hash = x), x);
        await p.waitForTimeout(120);
        assert(await p.locator("h1").count());
        const w = await p.evaluate(() => document.body.scrollWidth);
        if (w > width) errs.push([x, width, w]);
      }
    }
    assert.deepEqual(errs, []);
    console.log("PASS inventory persistence, FMEA, control history and widths");
  } finally {
    await b.close();
  }
})();
