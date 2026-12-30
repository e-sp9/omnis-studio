import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@omnis/ui/tokens.css";
import "@omnis/ui/board.css";
import "./desktop.css";
import { Hud } from "./Hud";
import { Tray } from "./Tray";

// One bundle, two windows: tauri.conf.json opens index.html for the tray
// and index.html?hud for the HUD
const hud = new URLSearchParams(location.search).has("hud");
document.documentElement.dataset.view = hud ? "hud" : "tray";
createRoot(document.getElementById("root")!).render(hud ? <Hud /> : <Tray />);
