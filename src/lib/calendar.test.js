import { expect, it } from "vitest";
import { ageDays, calendarDays } from "./calendar.js";

it("counts an evening change as zero on the same local day", () => {
  const evening = new Date(2026, 11, 12, 20, 30).toISOString();
  expect(ageDays(evening, "2026-12-12")).toBe(0);
  expect(calendarDays(evening, "2026-12-12")).toBe(0);
  expect(ageDays(evening, new Date(2026, 11, 12, 23, 59))).toBe(0);
});

it("counts local midnight boundaries for open and released changes", () => {
  for (const [month, day] of [[2, 8], [10, 1], [11, 12]]) {
    const start = new Date(2026, month, day, 0, 1).toISOString();
    const evening = new Date(2026, month, day, 23, 59).toISOString();
    const next = new Date(2026, month, day + 1, 0, 1).toISOString();
    expect(ageDays(start, evening)).toBe(0);
    expect(ageDays(evening, next)).toBe(1);
    expect(ageDays(start, next)).toBe(1);
  }
});

it("keeps overdue business dates signed and change ages nonnegative", () => {
  expect(calendarDays("2026-12-12", "2026-12-10")).toBe(-2);
  expect(ageDays("2026-12-12", "2026-12-10")).toBe(0);
});
