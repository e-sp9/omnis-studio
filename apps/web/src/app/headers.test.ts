import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module shared with the build and the checks
import { csp, cspValue, headersFile, permissions, security } from "../../deploy/headers.mjs";

describe("response headers", () => {
  it("starts the CSP from nothing and never allows inline code or eval", () => {
    expect(cspValue.startsWith("default-src 'none'")).toBe(true);
    expect(cspValue).not.toMatch(/unsafe-|data:|https?:|\*/);
    for (const [name, , why] of csp) expect([name, why.length > 10]).toEqual([name, true]);
    expect(cspValue).toContain("frame-ancestors 'none'");
  });
  it("keeps WebHID and WebUSB open for this origin", () => {
    expect(permissions).toContainEqual(["hid", "(self)"]);
    expect(permissions).toContainEqual(["usb", "(self)"]);
  });
  it("caches hashed assets for good and leaves index.html to revalidate", () => {
    const file: string = headersFile();
    expect(file).toContain("/assets/*\n  Cache-Control: public, max-age=31536000, immutable");
    expect(file.split("Cache-Control")).toHaveLength(2);
    expect(security["X-Content-Type-Options"]).toBe("nosniff");
    expect(security["Strict-Transport-Security"]).not.toMatch(/includeSubDomains|preload/);
  });
});
