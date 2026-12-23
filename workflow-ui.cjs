const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1360, height: 915 } });
    p.setDefaultTimeout(3500);
    const errors = [];
    p.on("pageerror", (e) => {
      console.error(e.message);
      errors.push(e.message);
    });
    const goto = async (hash) => {
      await p.goto("file://" + process.cwd() + "/dist/index.html#" + hash);
      await p.waitForTimeout(160);
    };
    // People, theme and row height live in the account menu at the top right.
    const accountMenu = async () => {
      await p.getByRole("button", { name: /account and settings/i }).click();
      return p.getByRole("menu");
    };
    const actAs = async (name) =>
      (await accountMenu()).getByRole("menuitemradio", { name }).click();
    await goto("controls");
    await actAs("Sam");
    await p.getByText("Add approval rule", { exact: true }).click();
    await p.locator(".flowform [name=signer]").first().selectOption("u4");
    await p.getByText("Save approval rule", { exact: true }).click();
    await p
      .getByText("Dana Okafor · Sequential", { exact: false })
      .first()
      .waitFor();
    await goto("reports");
    await p
      .locator(".flowtabs button")
      .filter({ hasText: "Parts at risk" })
      .click();
    await p.getByLabel("Filter report").fill("320-00310");
    assert.equal(await p.locator(".flowtable tbody tr").count(), 1);
    await p.getByLabel("Filter report").fill("");
    await p
      .getByText("Operations review", { exact: true })
      .evaluate((x) => x.scrollIntoView({ block: "center" }));
    await p.screenshot({ path: "review-report.png" });
    await goto("item-200-00031");
    await p
      .getByText("History", { exact: false })
      .filter({ visible: true })
      .first()
      .click();
    await p.getByText("Differences only").waitFor();
    await p.getByText("Differences only").click();
    await goto("compliance");
    await p.getByLabel("Part or assembly").first().selectOption("700-00500");
    await p.getByText("IVE-TWR-HC-KIT", { exact: true }).first().waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS approval rule, report drill-down, revision compare, kit supplier declarations",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
