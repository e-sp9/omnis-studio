import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@omnis/ui/tokens.css";
import "@omnis/ui/board.css";
import "./app/studio.css";
import { App } from "./app/App";

createRoot(document.getElementById("root")!).render(<App />);
