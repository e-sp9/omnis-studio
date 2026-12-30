import { FakeKeyboard } from "../../../packages/core/src/fake-keyboard";

// The keyboard the end-to-end checks plug in: the same one the unit tests of
// the transport use, offered to the page as navigator.hid and navigator.usb.
const board = new FakeKeyboard();
// Chosen on an earlier visit, for a check that loads the page again
board.permitted = sessionStorage.getItem("permitted") !== null;
Object.defineProperty(navigator, "hid", { value: board.hid, configurable: true });
Object.defineProperty(navigator, "usb", { value: board.usb, configurable: true });
Object.assign(window, { board });
