import { decode, MockOmnisTransport, settingsFile, WebOmnisTransport, type FirmwareFiles, type HidApi, type UsbApi } from "@omnis/core";

// What the studio talks to. It opens with the virtual keyboard of the demo;
// a real one takes over when it is chosen from the browser's list.
const { hid, usb } = navigator as Navigator & { hid?: HidApi; usb?: UsbApi };

export const demo = new MockOmnisTransport({
  device: { link: "未接続" },
  // About one report each way and one item written to Flash
  writeDelayMs: 60,
});

// Firmware published for a real keyboard. There is none yet, so the studio
// offers no update for one.
const files: FirmwareFiles | null = null;

const KEY = "omnis-studio:device";
export const keyboard = new WebOmnisTransport(
  { hid, usb },
  {
    files,
    memory: {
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
    },
  },
);

// Whether this browser has the APIs a real keyboard needs
export const supported = () => hid != null && usb != null;
