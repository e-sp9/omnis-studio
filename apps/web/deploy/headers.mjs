// Response headers for omnis-studio.e-sp9.dev. The build writes them to
// dist/_headers; Workers Static Assets applies that file to every response,
// including the index.html served for unknown paths. The checks in verify/
// read this module too, so the policy is stated once.

// Content-Security-Policy, starting from nothing. Each entry says why it is
// there. There is no 'unsafe-inline' and no 'unsafe-eval' anywhere.
export const csp = [
  ["default-src", ["'none'"], "Anything not listed below is refused."],
  [
    "script-src",
    ["'self'", "https://static.cloudflareinsights.com/beacon.min.js", "https://static.cloudflareinsights.com/beacon.min.js/"],
    "Local scripts and Cloudflare Web Analytics. The trailing slash matches the versioned path injected at the edge.",
  ],
  ["style-src", ["'self'"], "One stylesheet on this site. React sets the few dynamic styles through the CSSOM, which this directive does not restrict."],
  ["img-src", ["'self'"], "The SVG favicon is served from this site."],
  ["connect-src", ["'self'"], "The REV.0 model, and the reports of Web Analytics: the script Cloudflare adds posts them to this site."],
  ["font-src", ["'self'"], "Geist and IBM Plex Mono, served from this site."],
  ["base-uri", ["'none'"], "The page has no <base>; an injected one could redirect relative URLs."],
  ["form-action", ["'none'"], "Nothing is submitted anywhere."],
  ["frame-ancestors", ["'none'"], "No site may frame the studio."],
];
export const cspValue = csp.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");

// The studio reaches the keyboard through WebHID (a cable, or Bluetooth once
// it is paired), Web Bluetooth (without the pairing of the system) and WebUSB
// (new firmware), so those are allowed for this origin and for no frame in it.
// They are browser APIs, not requests: connect-src has no part in them.
// Everything the studio never uses is switched off.
export const permissions = [
  ["hid", "(self)"],
  ["bluetooth", "(self)"],
  ["usb", "(self)"],
  ["clipboard-write", "(self)"],
  ["serial", "()"],
  ["camera", "()"],
  ["microphone", "()"],
  ["geolocation", "()"],
  ["payment", "()"],
  ["display-capture", "()"],
];
export const permissionsValue = permissions.map(([f, v]) => `${f}=${v}`).join(", ");

// Applied to every path
export const security = {
  "Content-Security-Policy": cspValue,
  "Permissions-Policy": permissionsValue,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  // This host only. includeSubDomains and preload would cover all of
  // e-sp9.dev and are left to the owner of the zone.
  "Strict-Transport-Security": "max-age=31536000",
};

// Files under /assets/ have a content hash in their names, so they never
// change. They are listed one by one: a pattern such as /assets/* would also
// match a missing file, which the SPA setting answers with index.html, and
// a browser would keep that answer for a year. Everything else keeps the
// Workers default (public, max-age=0, must-revalidate), so index.html is
// checked every time.
export const immutable = "public, max-age=31536000, immutable";

// assets: paths of the hashed files the build wrote, e.g. "assets/index-ab12.js"
export function headersFile(assets = []) {
  const block = (path, h) => [path, ...Object.entries(h).map(([k, v]) => `  ${k}: ${v}`)].join("\n");
  return [
    "# Generated from apps/web/deploy/headers.mjs at build time. Edit that file instead.",
    block("/*", security),
    ...assets
      .filter((a) => a.startsWith("assets/"))
      .sort()
      .map((a) => block("/" + a, { "Cache-Control": immutable })),
    "",
  ].join("\n");
}
