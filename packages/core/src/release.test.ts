import { describe, expect, it } from "vitest";
import { MockOmnisTransport, parseRelease, sampleRelease } from "./index";

describe("release notes", () => {
  it("marks the placeholder as a sample with no date", () => {
    const r = parseRelease(sampleRelease);
    expect(r.sample).toBe(true);
    expect(r.date).toBeNull();
    expect(r.highlights.every((h) => h.title.startsWith("見本"))).toBe(true);
  });
  it("matches the version the mock updates to", () =>
    expect(sampleRelease.version).toBe(new MockOmnisTransport().snapshot().update.target));
  it("keeps internal terms out of the highlights", () => {
    const text = JSON.stringify(sampleRelease.highlights);
    for (const word of ["DFU", "dfu_split", "CRC32", "A/B", "0xED000"]) expect(text).not.toContain(word);
    expect(sampleRelease.technical.join("\n")).toContain("0xED000..0x100000");
  });
  it.each([
    { ...sampleRelease, version: "v1" },
    { ...sampleRelease, date: "2026-13-40" },
    { ...sampleRelease, highlights: [] },
    { ...sampleRelease, highlights: [{ title: "" }] },
    { ...sampleRelease, extra: true },
    { ...sampleRelease, sample: "yes" },
  ])("rejects malformed notes %#", (data) => expect(() => parseRelease(data)).toThrow());
  it("accepts a published release", () =>
    expect(parseRelease({ ...sampleRelease, sample: false, date: "2027-01-15" }).date).toBe("2027-01-15"));
});
