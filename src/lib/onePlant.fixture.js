/** The demo workspace with everything in one plant, for tests of the arithmetic of a single plant. */
export function onePlant(s) {
  for (const k of ["plants", "plantStock", "receiptPlants", "mboms", "deviations"]) delete s[k];
  s.buildPlan = s.buildPlan.map(({ sites, lot, ...b }) => b);
  return s;
}
