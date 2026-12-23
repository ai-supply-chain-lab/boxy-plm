import { Shell } from "./Shell.jsx";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { hasUnsaved } from "./components/UnsavedGuard.jsx";
import Home from "./pages/Home.jsx";
import ItemList from "./pages/ItemList.jsx";
import ItemDetail from "./pages/ItemDetail.jsx";
import NewItem from "./pages/NewItem.jsx";
import BomExplorer from "./pages/BomExplorer.jsx";
import ChangeList from "./pages/ChangeList.jsx";
import ChangeDetail from "./pages/ChangeDetail.jsx";
import NewChange from "./pages/NewChange.jsx";
import Companies from "./pages/Companies.jsx";
import Guide from "./pages/Guide.jsx";
import Learn from "./pages/Learn.jsx";
import SupplyPlan from "./pages/SupplyPlan.jsx";
import Fields from "./pages/Fields.jsx";
import Workflows from "./pages/Workflows.jsx";
import { PlantsPage, MbomPage, DeviationsPage } from "./pages/Plants.jsx";
import { CutoverPage } from "./boxy/Cutover.jsx";

function useHash() {
  const read = () => window.location.hash.slice(1) || "desk";
  const [h, setH] = useState(read);
  const shown = useRef(h);
  useEffect(() => {
    const on = () => {
      const next = read();
      // Unsaved work: leave the page as it is; the guard puts the address back and asks first.
      if (hasUnsaved() && next !== shown.current) return;
      if (next === shown.current) return;
      const swap = () => {
        shown.current = next;
        flushSync(() => setH(next));
        window.scrollTo(0, 0);
      };
      // Swap the page and reset the scroll in one step, so there is no jump to the top before the new page appears.
      swap();
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return h;
}

function route(h) {
  if (h.startsWith("supplier-"))
    return { nav: "companies", el: <Companies supplier={h.slice(9)} /> };
  if (h.startsWith("item-"))
    return { nav: "items", el: <ItemDetail id={h.slice(5)} /> };
  if (h.startsWith("bom-"))
    return { nav: "bom", el: <BomExplorer id={h.slice(4)} /> };
  if (h.startsWith("change-"))
    return { nav: "changes", el: <ChangeDetail id={h.slice(7)} /> };
  const [page, arg] = h.split("/");
  if (page === "plants") return { nav: page, el: <PlantsPage arg={arg} /> };
  if (page === "cutover") return { nav: page, el: <CutoverPage key={arg || ""} arg={arg} /> };
  if (page === "mbom") return { nav: page, el: <MbomPage arg={arg} /> };
  if (page === "deviations") return { nav: page, el: <DeviationsPage arg={arg} /> };
  if (["controls", "exposure"].includes(h)) return { nav: h, el: null };
  switch (h) {
    case "items":
      return { nav: "items", el: <ItemList /> };
    case "new-item":
      return { nav: "items", el: <NewItem /> };
    case "bom":
      return { nav: "bom", el: <BomExplorer id="100-00010" /> };
    case "changes":
      return { nav: "changes", el: <ChangeList /> };
    case "new-ecr":
      return { nav: "changes", el: <NewChange type="ECR" /> };
    case "new-eco":
      return { nav: "changes", el: <NewChange type="ECO" /> };
    case "companies":
      return { nav: "companies", el: <Companies /> };
    case "guide":
      return { nav: "guide", el: <Guide /> };
    case "supply":
      return { nav: "supply", el: <SupplyPlan /> };
    case "fields":
      return { nav: "fields", el: <Fields /> };
    case "workflows":
      return { nav: "workflows", el: <Workflows /> };
    case "learn":
      return { nav: "learn", el: <Learn /> };
    default:
      return { nav: "home", el: <Home /> };
  }
}

export default function App() {
  const h = useHash();
  const { nav, el } = route(h);
  return (
    <Shell
      h={h}
      nav={nav}
      el={el}
    />
  );
}
