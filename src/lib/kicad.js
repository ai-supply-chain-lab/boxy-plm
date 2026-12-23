// Reads KiCad schematics (KiCad 7 and newer) without KiCad: the .kicad_sch files go in, one row per
// placed component comes out. The reader follows the sheet tree the way KiCad does, so a sheet used
// twice is counted twice and a missing sheet file is an error, never a silently short BOM.

export const MAX_CAD_BYTES = 40_000_000;

/** KiCad files are nested lists in brackets. Returns nested arrays of strings. */
export function parseList(text) {
  const root = [];
  const stack = [root];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === "(") {
      const list = [];
      stack[stack.length - 1].push(list);
      stack.push(list);
      i++;
    } else if (c === ")") {
      if (stack.length < 2) throw Error("the file has a stray closing bracket");
      stack.pop();
      i++;
    } else if (c === '"') {
      let out = "";
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < n) {
          i++;
          out += text[i] === "n" ? "\n" : text[i] === "t" ? "\t" : text[i];
        } else out += text[i];
        i++;
      }
      if (i >= n) throw Error("the file ends in the middle of a text value");
      i++;
      stack[stack.length - 1].push(out);
    } else if (/\s/.test(c)) i++;
    else {
      const from = i;
      while (i < n && !/[\s()"]/.test(text[i])) i++;
      stack[stack.length - 1].push(text.slice(from, i));
    }
  }
  if (stack.length !== 1) throw Error("the file is cut short");
  return root;
}

const all = (node, tag) => node.filter((x) => Array.isArray(x) && x[0] === tag);
const one = (node, tag) => node.find((x) => Array.isArray(x) && x[0] === tag);
const value = (node, tag) => one(node, tag)?.[1];
const fileName = (path) => String(path).split(/[\\/]/).pop();
const props = (node) =>
  Object.fromEntries(all(node, "property").map((p) => {
    // KiCad 9 and newer may mark a property (property private "Name" "Value" ...)
    const words = p.slice(1).filter((x) => !Array.isArray(x));
    return words[0] === "private" ? [words[1], words[2] ?? ""] : [words[0], words[1] ?? ""];
  }));

/**
 * files: [{ name, text }], every .kicad_sch file of one project.
 * Returns { parts, notes, project }. parts: [{ ref, value, footprint, fields, fitted }].
 * Throws with a plain reason when the BOM would be wrong or incomplete.
 */
export function readKicad(files) {
  if (!files?.length) throw Error("Choose at least one .kicad_sch file.");
  if (files.reduce((sum, f) => sum + f.text.length, 0) > MAX_CAD_BYTES) throw Error("The files are over 40 MB together.");
  const sheets = new Map();
  for (const f of files) {
    const name = fileName(f.name);
    let tree;
    try {
      tree = parseList(f.text)[0];
    } catch (e) {
      throw Error(name + " could not be read: " + e.message + ".");
    }
    if (tree?.[0] !== "kicad_sch") throw Error(name + " is not a KiCad schematic. Choose .kicad_sch files.");
    if (sheets.has(name)) throw Error("Two files are called " + name + ". Import one project at a time.");
    sheets.set(name, tree);
  }
  const children = new Set();
  for (const tree of sheets.values())
    for (const sh of all(tree, "sheet")) children.add(fileName(props(sh).Sheetfile || props(sh)["Sheet file"] || ""));
  const roots = [...sheets.keys()].filter((name) => !children.has(name));
  if (roots.length > 1)
    throw Error("These files belong to more than one project: " + roots.join(", ") + ". Choose the files of one project.");
  if (!roots.length) throw Error("The main sheet is missing. Add the .kicad_sch file with the project's name.");

  const root = sheets.get(roots[0]);
  const rootId = value(root, "uuid");
  const byRef = new Map();
  const notes = [];
  let unnumbered = 0;
  let leftOut = 0;

  const walk = (tree, path, inBom, fitted, trail) => {
    for (const sym of all(tree, "symbol")) {
      const fields = props(sym);
      const placed = one(sym, "instances");
      if (!placed) throw Error("This schematic was saved by KiCad 6 or older. Open it in KiCad 7 or newer, save it, and try again.");
      const here = all(placed, "project")
        .flatMap((p) => all(p, "path"))
        .find((p) => p[1] === path);
      const ref = here ? value(here, "reference") : fields.Reference;
      if (!ref || ref.startsWith("#")) continue; // power and ground symbols are not parts
      if (!here) throw Error((fields.Reference || "A symbol") + " has no place in this project's sheet tree. Open the project in KiCad, save all sheets, and try again.");
      if (!inBom || value(sym, "in_bom") === "no") {
        leftOut++;
        continue;
      }
      if (/\?$/.test(ref)) {
        unnumbered++;
        continue;
      }
      const isFitted = fitted && value(sym, "dnp") !== "yes";
      const known = byRef.get(ref);
      if (known) {
        // one chip drawn as several units (an op-amp's A and B halves) is still one part
        if (known.fields.Value !== fields.Value || known.fields.Footprint !== fields.Footprint)
          throw Error(ref + " is used for two different parts. Run the electrical rules check in KiCad and fix the numbering.");
        // KiCad treats the chip as not fitted when any of its units says so
        known.fitted &&= isFitted;
        continue;
      }
      byRef.set(ref, { ref, value: fields.Value || "", footprint: fields.Footprint || "", fields, fitted: isFitted });
    }
    for (const sh of all(tree, "sheet")) {
      const p = props(sh);
      const name = fileName(p.Sheetfile || p["Sheet file"] || "");
      const next = sheets.get(name);
      if (!next) throw Error("The sheet " + name + " is missing. Choose every .kicad_sch file in the project folder, or the BOM would be short.");
      if (trail.includes(name)) throw Error("The sheet " + name + " contains itself.");
      walk(next, path + "/" + value(sh, "uuid"), inBom && value(sh, "in_bom") !== "no", fitted && value(sh, "dnp") !== "yes", [...trail, name]);
    }
  };
  walk(root, "/" + rootId, true, true, [roots[0]]);
  if (unnumbered)
    throw Error(unnumbered + " symbol" + (unnumbered === 1 ? " has" : "s have") + " no number yet (such as R?). Annotate the schematic in KiCad first.");
  if (leftOut) notes.push(leftOut + " symbol" + (leftOut === 1 ? " is" : "s are") + " marked \"exclude from BOM\" in KiCad and left out.");
  if ([...sheets.values()].some((t) => all(t, "symbol").some((x) => JSON.stringify(one(x, "instances") || []).includes('["variant"'))))
    notes.push("This project has design variants. Only the base design is read.");
  const unused = [...sheets.keys()].filter((x) => x !== roots[0] && !children.has(x));
  if (unused.length) notes.push("Not used by the main sheet: " + unused.join(", ") + ".");
  const title = one(root, "title_block") || [];
  return {
    parts: [...byRef.values()],
    notes,
    project: {
      key: "kicad:" + rootId,
      title: value(title, "title") || roots[0].replace(/\.kicad_sch$/, ""),
      label: value(title, "rev") ? "Rev " + value(title, "rev") : "",
      file: roots[0],
    },
  };
}
