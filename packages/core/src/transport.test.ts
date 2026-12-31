import { describe, expect, it } from "vitest";
import { MockOmnisTransport, faults, optical, updateBlock, blocked, type Stage } from "./index";

async function until(t: MockOmnisTransport, stage: Stage) {
  for (let i = 0; i < 60 && t.snapshot().update.stage !== stage; i++) await t.advance();
}

describe("rollback causes", () => {
  it("can restart the demo after disconnecting a fully updated keyboard", async () => {
    const t = new MockOmnisTransport();
    const before = t.snapshot().update;
    await until(t, "done");
    await t.disconnect();
    await t.reset();
    expect(t.snapshot().update).toMatchObject({ stage: "check", version: before.target });
    t.restartDemo();
    expect(t.snapshot().update).toEqual(before);
    expect(t.snapshot().device.link).toBe("未接続");
  });
  it.each([
    [{ fault: faults[4] }, "transfer"],
    [{ fault: faults[6] }, "crc"],
  ] as const)("records %o as %s", async (patch, cause) => {
    const t = new MockOmnisTransport();
    t.simulate(patch);
    await until(t, "rollback");
    expect(t.snapshot().update.cause).toBe(cause);
  });
  it("records a cancel and an unplugged cable", async () => {
    const t = new MockOmnisTransport();
    await until(t, "left");
    await t.reset();
    expect(t.snapshot().update.cause).toBe("cancel");
    await t.reset();
    await until(t, "left");
    t.simulate({ link: "BLE" });
    expect(t.snapshot().update).toMatchObject({ stage: "rollback", cause: "no-usb" });
  });
  it("names what blocks an update with a code and the Phase 1 sentence", () => {
    const t = new MockOmnisTransport({ device: { link: "未接続" } });
    const { device, update } = t.snapshot();
    expect(updateBlock(device, update)).toBe("no-usb");
    expect(blocked(device, update)).toContain("USB");
    expect(updateBlock({ ...device, link: "USB + BLE", fault: faults[1] }, update)).toBe("charge-only");
    expect(updateBlock({ ...device, link: "USB + BLE", optical: 6 }, update)).toBe("optical");
  });
  it("has a word for every state of the optics, and 8 is no fault", () => {
    expect(optical).toHaveLength(9);
    expect(optical[8]).toBe("温度差による起動抑止");
  });
  it("starts disconnected when asked and can slow or fail writes", async () => {
    const t = new MockOmnisTransport({ device: { link: "未接続" } });
    await expect(t.write(t.snapshot().settings)).rejects.toThrow();
    await t.connect();
    t.simulateWrite("disconnect");
    await expect(t.write(t.snapshot().settings)).rejects.toThrow("接続が切れました");
    expect(t.snapshot().device.link).toBe("未接続");
  });
});
