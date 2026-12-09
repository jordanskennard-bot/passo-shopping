import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite is only used for the local demo and tests; never bundle it.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  poweredByHeader: false,
  // Migrations are applied on first database use (lib/db.ts), so every function needs them.
  outputFileTracingIncludes: { "/**/*": ["./db/migrations/**"] },
  images: {
    // Product images are served as the shop's own file from the shop's CDN.
    // No Vercel image optimisation, and with no remote hosts allowed,
    // /_next/image cannot be used to fetch or resize anyone else's images (DECISIONS 37).
    unoptimized: true,
  },
};

export default nextConfig;
