/**
 * The response headers the website is served with. This is the one place they are written:
 * vite.config.ts serves them from `vite preview` (and all but the policy from `vite dev`), and
 * tests/e2e/security-headers.spec.ts checks that render.yaml lists exactly these for the hosted site.
 */

/** The policy for a build that talks to the API at `apiUrl` (its VITE_API_URL). */
export function contentSecurityPolicy(apiUrl: string) {
  return [
    "default-src 'self'",
    // No inline scripts: public/theme.js sets the saved theme before the first paint instead.
    "script-src 'self'",
    // React sets style={...} through the DOM, which a policy does not block, so no inline styles.
    "style-src 'self'",
    // The chart and icons are inline SVG, so pictures come only from the site itself.
    "img-src 'self'",
    "font-src 'self'",
    // The API is on its own address. Downloads are blob: links, which this does not cover.
    `connect-src 'self' ${new URL(apiUrl).origin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Every header, in the order render.yaml lists them. */
export function securityHeaders(apiUrl: string): Record<string, string> {
  return {
    "Content-Security-Policy": contentSecurityPolicy(apiUrl),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}
