import type { NextConfig } from "next";

// The browser only ever talks to the Next.js server. Requests to /api/* are
// forwarded to the Express API, so the auth cookie is same-origin and we need
// no CORS setup.
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  // Dev only (`next dev`). The one "Issue" it kept showing was a hydration mismatch caused
  // by a browser extension adding attributes (bis_skin_checked, bis_register) to the page
  // before React loaded, including to a hidden <div> Next.js renders itself, so the app
  // can't prevent it. This hides the idle indicator; diagnostic badges can still appear,
  // with an × to dismiss them. Production builds (docker compose) have no indicator.
  devIndicators: false,
  experimental: {
    // The proxy cuts request bodies off at 10 MB by default, which would break
    // uploads between 10 and 20 MB. Allow a little over the API's 20 MB limit so
    // oversized files still reach the API and get its clear "larger than 20 MB" error.
    proxyClientMaxBodySize: "21mb",
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default nextConfig;
