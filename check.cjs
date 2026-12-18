const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true }),
    p = await b.newPage({ viewport: { width: 1440, height: 960 } });
  p.on("pageerror", (e) => console.log("ERROR", e.message));
  await p.goto("file://" + process.cwd() + "/dist/index.html");
  for (const key of [
    "desk",
    "exchange",
    "calendar",
    "scenario",
    "config",
    "reports",
    "files",
    "quality",
    "compliance",
    "portal",
    "inbox",
    "factory",
    "audit",
    "assist",
    "erp",
    "supply",
    "items",
    "companies",
    "item-200-00021",
    "changes",
    "change-ECO-0006",
    "bom",
    "home",
    "learn",
    "guide",
    "desk",
  ]) {
    await p.evaluate((k) => (location.hash = k), key);
    await p.waitForTimeout(80);
    console.log(key, await p.locator("h1").allTextContents());
    if (key === "desk") await p.screenshot({ path: "desk.png" });
  }
  await p.getByRole("button", { name: /^Account and settings/ }).click();
  await p.getByRole("menuitemcheckbox", { name: "Dark mode" }).click();
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 390, height: 844 });
  await p.screenshot({ path: "phone.png" });
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
