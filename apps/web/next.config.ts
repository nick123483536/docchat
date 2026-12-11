import type { NextConfig } from "next";

// The browser only ever talks to the Next.js server. Requests to /api/* are
// forwarded to the Express API, so the auth cookie is same-origin and we need
// no CORS setup.
const apiUrl = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default nextConfig;
