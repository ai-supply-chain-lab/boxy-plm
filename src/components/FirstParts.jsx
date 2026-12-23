/** Screens that need parts before they can show anything. A new company starts with none. */
const NEEDS = {
  bom: ["Assembly map", (s) => !s.bomLines.length, "This screen draws what each product is made of. Add parts, then list the parts inside one of them."],
  scenario: ["What-if scenario", (s) => !s.aml.length, "This screen tests a delay or a price change on a part you buy. Add a part and who makes it first."],
  ltb: ["Last-time buy", (s) => !s.aml.length, "This screen works out one final order for a part that is going away. Add a part and who makes it first."],
};
export const needsParts = (s, page) => !!NEEDS[page]?.[1](s);

export function FirstParts({ page }) {
  const [title, , why] = NEEDS[page];
  return (
    <>
      <div className="heading">
        <div>
          <h1>{title}</h1>
          <div className="muted">Nothing to show yet</div>
        </div>
      </div>
      <section className="pane">
        <p>{why}</p>
        <p>
          <a href="#import">Import parts from a spreadsheet</a> or <a href="#new-item">create one part</a>.
        </p>
      </section>
    </>
  );
}
