import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@omnis/ui/proof/board.css";
import "./app/studio.css";
import { App } from "./app/App";

createRoot(document.getElementById("root")!).render(<App />);
