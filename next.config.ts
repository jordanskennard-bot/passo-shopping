import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite is only used for the local demo and tests; never bundle it.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  poweredByHeader: false,
  // Migrations are applied on first database use (lib/db.ts), so every function needs them.
  outputFileTracingIncludes: { "/**/*": ["./db/migrations/**"] },
  images: {
    // Product images come from every shop's own CDN, so any https host is allowed.
    // IMAGE_OPTIMISE=0 serves the shop's original file instead (see components/ProductImage.tsx).
    remotePatterns: [{ protocol: "https", hostname: "**" }],
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 60 * 60 * 24 * 7,
    deviceSizes: [390, 640, 828, 1080],
    imageSizes: [96, 160, 240, 320],
  },
};

export default nextConfig;
