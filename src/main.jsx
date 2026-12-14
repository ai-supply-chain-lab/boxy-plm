import { createRoot } from "react-dom/client";
import { StoreProvider } from "./lib/store.jsx";
import App from "./App.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <StoreProvider>
    <App />
  </StoreProvider>,
);
import "./planner.css";

import "./hardware.css";
import "./studio.css";
import "@xyflow/react/dist/style.css";
import "./kit.css";
