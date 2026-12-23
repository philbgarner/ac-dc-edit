import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
// Right after it, and in this order: the domain stylesheets have rules as specific as these.
import "./styles/base.module.css";
import "./styles/controls.module.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
