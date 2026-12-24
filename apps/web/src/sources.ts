import {
  MockOmnisTransport,
  parseRelease,
  sampleRelease,
  type OmnisTransport,
  type Release,
} from "@omnis/core";

// The one place that decides what the studio talks to. Step 1 has no code
// that reaches a real keyboard: connecting, writing and updating all run on
// the virtual keyboard below, and the screen says so while `kind` is "mock".
// Phase 2 replaces this module with WebHID / WebUSB DFU and a real feed of
// release notes. A real transport must read the keyboard back after a failed
// or timed-out write before writing again: a write reported as timed out may
// still have arrived (packages/core/src/sync.ts, runWrite).
export type Backend = {
  kind: "mock";
  transport: OmnisTransport;
  // Fault injection for the demo controls; only the mock has it
  mock: MockOmnisTransport;
  // Whether this browser has the APIs a real keyboard needs
  supported(): boolean;
  // Notes for the firmware the update would install
  release(): Promise<Release>;
};

const mock = new MockOmnisTransport({
  device: { link: "未接続" },
  writeDelayMs: 280,
});

export const backend: Backend = {
  kind: "mock",
  transport: mock,
  mock,
  supported: () => "hid" in navigator && navigator.hid != null && "usb" in navigator && navigator.usb != null,
  release: async () => parseRelease(sampleRelease),
};
