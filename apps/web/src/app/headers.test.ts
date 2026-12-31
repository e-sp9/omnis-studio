import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module shared with the build and the checks
import { csp, cspValue, headersFile, permissions, permissionsValue, security } from "../../deploy/headers.mjs";

describe("response headers", () => {
  it("limits the generated site-wide CSP to local resources and Cloudflare Web Analytics", () => {
    const file: string = headersFile();
    const policies = [...file.matchAll(/^  Content-Security-Policy: (.+)$/gm)];
    expect(policies).toHaveLength(1);
    expect(file).toContain(`/*\n  Content-Security-Policy: ${cspValue}\n`);
    const directives = policies[0][1].split(";").map((part) => part.trim().split(/\s+/));
    expect(directives).toEqual([
      ["default-src", "'none'"],
      ["script-src", "'self'", "https://static.cloudflareinsights.com/beacon.min.js", "https://static.cloudflareinsights.com/beacon.min.js/"],
      ["style-src", "'self'"],
      ["img-src", "'self'"],
      ["connect-src", "'self'"],
      ["font-src", "'self'"],
      ["base-uri", "'none'"],
      ["form-action", "'none'"],
      ["frame-ancestors", "'none'"],
    ]);
    for (const [name, , why] of csp) expect([name, why.length > 10]).toEqual([name, true]);
  });
  it("keeps the three ways to the keyboard open for this origin only, and nothing else but the clipboard", () => {
    const open = permissions.filter(([, who]: [string, string]) => who !== "()");
    expect(open).toEqual([["hid", "(self)"], ["bluetooth", "(self)"], ["usb", "(self)"], ["clipboard-write", "(self)"]]);
    expect(permissionsValue.split(", ").filter((p: string) => p.startsWith("bluetooth"))).toEqual(["bluetooth=(self)"]);
    // They are not requests, so the policy for those stays as tight as it was
    expect(cspValue).toContain("connect-src 'self';");
  });
  it("caches each hashed asset for good, never a pattern, and leaves index.html to revalidate", () => {
    const file: string = headersFile(["assets/index-ab12.js", "assets/jost-cd34.woff2", "index.html", "licenses/jost-OFL.txt"]);
    expect(file).toContain("/assets/index-ab12.js\n  Cache-Control: public, max-age=31536000, immutable");
    expect(file).toContain("/assets/jost-cd34.woff2\n  Cache-Control: public, max-age=31536000, immutable");
    expect(file).not.toContain("/assets/*");
    expect(file.split("Cache-Control")).toHaveLength(3);
    expect(security["X-Content-Type-Options"]).toBe("nosniff");
    expect(security["Strict-Transport-Security"]).not.toMatch(/includeSubDomains|preload/);
  });
});
