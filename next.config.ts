import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/agent/:path*",
        // Dev: proxy to the local uvicorn server (same role as the
        // server.proxy block in vite.config.ts). Prod: hand the FULL
        // subpath (/api/agent/chat, /api/agent/health, …) to the
        // /api/agent Vercel function — dropping :path* here would
        // flatten POST /api/agent/chat to /api/agent and 404.
        destination: isDev
          ? "http://localhost:8000/api/agent/:path*"
          : "/api/agent/:path*",
      },
    ];
  },
};

export default nextConfig;
