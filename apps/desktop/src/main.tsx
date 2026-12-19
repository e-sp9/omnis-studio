import { createRoot } from "react-dom/client";
import "@omnis/ui/proof/tokens.css";
import "@omnis/ui/proof/parts.css";
import "@omnis/ui/proof/board.css";
import "@omnis/ui/proof/plate.css";
import "@omnis/ui/proof/fonts.css";
import "./desktop.css";
import { Hud } from "./Hud";
import { Tray } from "./Tray";

// One bundle, two windows: tauri.conf.json opens index.html for the tray
// and index.html?hud for the HUD
const hud = new URLSearchParams(location.search).has("hud");
document.documentElement.dataset.view = hud ? "hud" : "tray";
createRoot(document.getElementById("root")!).render(hud ? <Hud /> : <Tray />);
