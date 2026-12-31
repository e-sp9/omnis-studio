import { decode, MockOmnisTransport, settingsFile, WebBluetoothTransport, WebOmnisTransport, type BluetoothApi, type FirmwareFiles, type HidApi, type Memory, type UsbApi } from "@omnis/core";

// What the studio talks to. It opens with the virtual keyboard of the demo;
// a real one takes over when it is chosen from the browser's list.
const { hid, usb, bluetooth } = navigator as Navigator & { hid?: HidApi; usb?: UsbApi; bluetooth?: BluetoothApi };

export const demo = new MockOmnisTransport({
  device: { link: "未接続" },
  // About one report each way and one item written to Flash
  writeDelayMs: 60,
});

// Firmware published for a real keyboard. There is none yet, so the studio
// offers no update for one.
const files: FirmwareFiles | null = null;

const KEY = "omnis-studio:device";
const memory: Memory = {
  get() {
    try {
      return decode(localStorage.getItem(KEY)!);
    } catch {
      return undefined;
    }
  },
  set(s) {
    try {
      localStorage.setItem(KEY, settingsFile(s));
    } catch {
      /* storage blocked: a few keys may read back under another name */
    }
  },
};
// The two ways to a real keyboard. The first is the list of the system: a
// cable, or Bluetooth once it is paired there. The second looks for it over
// Bluetooth without the system, for where the first does not show it.
export const keyboards = {
  hid: new WebOmnisTransport({ hid, usb }, { files, memory }),
  bluetooth: new WebBluetoothTransport(bluetooth, { memory }),
};
keyboards.hid.pairWith(keyboards.bluetooth);
export type Way = keyof typeof keyboards;

// Which of them this browser has
export const supported = { hid: hid != null, bluetooth: bluetooth != null };
