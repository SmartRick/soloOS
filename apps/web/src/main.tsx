import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { TooltipProvider } from "./components/ui/tooltip";
import "./styles/tokens.css";
import "./styles/shadcn.css";
import "./styles/app.css";
import "./styles/workspace.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <TooltipProvider delayDuration={350}>
      <App />
    </TooltipProvider>
  </StrictMode>,
);
