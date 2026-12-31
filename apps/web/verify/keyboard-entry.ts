import { FakeKeyboard } from "../../../packages/core/src/fake-keyboard";

// The keyboard the end-to-end checks plug in: the same one the unit tests of
// the transport use, offered to the page as navigator.hid, navigator.usb and
// navigator.bluetooth.
const board = new FakeKeyboard();
// Chosen on an earlier visit, for a check that loads the page again. What was
// written to the keyboard by then is still on it.
board.permitted = sessionStorage.getItem("permitted") !== null;
board.plugged = sessionStorage.getItem("unplugged") === null;
const kept = sessionStorage.getItem("board");
if (kept) {
  const { macros, behavior, records, ...tables } = JSON.parse(kept);
  Object.assign(board, tables, {
    macros: Uint8Array.from(macros),
    behavior: new Map(behavior),
    records: new Map(records.map(([id, d]: [number, number[]]) => [id, Uint8Array.from(d)])),
  });
}
addEventListener("pagehide", () => {
  const { keymap, morse, combos, macros, behavior, records } = board;
  const plain = { keymap, morse, combos, macros: [...macros], behavior: [...behavior], records: [...records].map(([id, d]) => [id, [...d]]) };
  sessionStorage.setItem("board", JSON.stringify(plain));
});
Object.defineProperty(navigator, "hid", { value: board.hid, configurable: true });
Object.defineProperty(navigator, "usb", { value: board.usb, configurable: true });
Object.defineProperty(navigator, "bluetooth", { value: board.bluetooth, configurable: true });
Object.assign(window, { board });
