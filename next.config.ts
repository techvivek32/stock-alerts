import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * nodemailer is CommonJS and reaches for Node built-ins, so it stays out of
   * the bundle. Storage is MongoDB, whose driver is plain JavaScript and
   * bundles without special handling.
   */
  serverExternalPackages: ["nodemailer"],
};

export default nextConfig;
