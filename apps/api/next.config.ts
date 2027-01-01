import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@diana/contracts"],
  typescript: {
    tsconfigPath: "./tsconfig.build.json",
  },
};

export default nextConfig;
