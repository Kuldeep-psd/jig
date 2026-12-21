import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false, // the badge would cover Export SVG
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: { root: process.cwd() },
};

export default nextConfig;
