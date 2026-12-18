import { createRoot } from "react-dom/client";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import "./tokens.css";
import "./styles.css";
import "./planner.css";
import "./hardware.css";
import "./studio.css";
import "@xyflow/react/dist/style.css";
import "./kit.css";
import "./polish.css";
import "./redesign/overview.css";
import "./redesign/titleblock.css";
import "./redesign/table.css";
import "./redesign/charts.css";
import "./redesign/eco.css";
import "./redesign/bom.css";
import "./redesign/findings.css";
import "./redesign/system.css";
import "./redesign/print.css";

createRoot(document.getElementById("root")).render(
  <StoreProvider>
    <App />
  </StoreProvider>,
);
