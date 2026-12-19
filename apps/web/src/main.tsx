import { createRoot } from "react-dom/client";
import "@omnis/ui/proof/proof.css";
import "@omnis/ui/proof/fonts.css";
import { App } from "./app/App";

createRoot(document.getElementById("root")!).render(<App />);
