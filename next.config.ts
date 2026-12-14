import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // No Cache Components: signed-in pages read live data from Convex on the
  // client, so there is nothing to cache or prerender per request.
  turbopack: {
    // Pin the project root (a stray lockfile in a parent folder confuses detection).
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
