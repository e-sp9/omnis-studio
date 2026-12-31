import { BOARD, desk, FakeKeyboard, listed } from "../../../packages/core/src/fake-keyboard";

// The keyboard the end-to-end checks plug in: the same one the unit tests of
// the transport use, offered to the page as navigator.hid, navigator.usb and
// navigator.bluetooth.
const board = new FakeKeyboard();
// Chosen on an earlier visit, for a check that loads the page again. What was
// written to the keyboard by then is still on it.
board.permitted = sessionStorage.getItem("permitted") !== null;
board.plugged = sessionStorage.getItem("unplugged") === null;
// Anything else it should start with, such as over the air and out of reach
Object.assign(board, JSON.parse(sessionStorage.getItem("starts") ?? "{}"));
// A second one that looks the same, in a drawer until a check takes it out
const other = Object.assign(new FakeKeyboard(), { plugged: false, chooser: "cancel" });
const { holds, ...second } = JSON.parse(sessionStorage.getItem("other") ?? "{}");
if (holds) other.load(holds);
Object.assign(other, second);
// Which keyboard each of them says it is. Null: firmware that does not say so
const ids = JSON.parse(sessionStorage.getItem("ids") ?? "null") ?? [BOARD, "0f1e2d3c4b5a6978"];
[board, other].forEach((b, i) => (b.info.id = ids[i]));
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
// Which of the four interfaces of the two on a cable the browser lists, and in
// what order: one list for each time it is asked, and the last one from then on
const lists: number[][] = JSON.parse(sessionStorage.getItem("lists") ?? "[]");
const hid = listed(desk(board, other), (all) => {
  const wired = all.filter((p) => p.collections.length === 1);
  if (!lists.length || wired.length < 4) return all;
  const list = lists.length > 1 ? lists.shift()! : lists[0];
  return [...all.filter((p) => !wired.includes(p)), ...list.map((i) => wired[i])];
});
Object.defineProperty(navigator, "hid", { value: hid, configurable: true });
Object.defineProperty(navigator, "usb", { value: board.usb, configurable: true });
// A browser without Web Bluetooth ("api"), or one that shows a page none of the
// devices it was allowed to use ("list")
const without = sessionStorage.getItem("without");
const { requestDevice } = board.bluetooth;
Object.defineProperty(navigator, "bluetooth", { value: without === "api" ? undefined : without === "list" ? { requestDevice } : board.bluetooth, configurable: true });
Object.assign(window, { board, other, lists });
