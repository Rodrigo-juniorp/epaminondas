import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "highlight.js/styles/atom-one-dark.css";
import "./styles.css";
import { App } from "./App";

const container = document.getElementById("root");
if (!container) throw new Error("Elemento #root não encontrado.");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
