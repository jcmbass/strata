import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/agent/:path*",
        // Dev: proxy to the local uvicorn server (same role as the
        // server.proxy block in vite.config.ts). Prod: same-path
        // passthrough to the /api/agent Vercel function — mirrors
        // the rewrite vercel.json declares today.
        destination: isDev
          ? "http://localhost:8000/api/agent/:path*"
          : "/api/agent",
      },
    ];
  },
};

export default nextConfig;