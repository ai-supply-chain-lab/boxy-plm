const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const { buildSeed } = await import("./src/data/seed.js");
  const s = buildSeed();
  const part = s.items.find((i) => i.id === "320-00310"),
    rev = s.revisions.find(
      (r) => r.itemId === part.id && r.status === "Released",
    ),
    line = s.bomLines.find(
      (l) =>
        l.childItemId === part.id &&
        s.revisions.some(
          (r) =>
            r.id === l.parentRevId &&
            r.status === "Released" &&
            r.itemId === "200-00021",
        ),
    );
  assert.ok(line);
  for (let i = 0; i < 350; i++) {
    let id = "320-" + (10000 + i);
    s.items.push({ ...part, id, number: id });
    s.revisions.push({
      ...rev,
      id: "r" + id,
      itemId: id,
      description: "Test " + i,
    });
    s.bomLines.push({ ...line, id: "l" + id, childItemId: id });
    s.stock[id] = { onHand: 0, onOrder: 0 };
  }
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1400, height: 940 } });
    let errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.addInitScript(
      (s) => localStorage.setItem("boxy-pilot-1", JSON.stringify(s)),
      s,
    );
    await p.goto("file://" + process.cwd() + "/dist/index.html#desk");
    await p.waitForTimeout(450);
    await p.getByRole("tab", { name: "Planner board" }).click();
    const grid = p.locator(".matrix"),
      count = Number(
        await p.locator(".exceptions").getAttribute("aria-rowcount"),
      );
    console.log(count, await p.locator("tbody tr[data-index]").count());
    assert(count > 350);
    assert((await p.locator("tbody tr[data-index]").count()) < 80);
    await grid.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await p.waitForTimeout(300);
    assert.equal(
      Number(
        await p
          .locator("tbody tr[data-index]")
          .last()
          .getAttribute("aria-rowindex"),
      ),
      count,
    );
    await p.getByLabel("Filter parts").fill("320-10349");
    await p.waitForTimeout(200);
    assert.equal(await p.locator("tbody tr[data-index]").count(), 1);
    assert.deepEqual(errs, []);
    console.log("Virtualized planner, last row and search passed");
  } finally {
    await b.close();
  }
})();
