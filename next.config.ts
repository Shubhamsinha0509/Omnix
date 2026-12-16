import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Keeps the dev indicator off the sidebar's profile button (design/README.md).
  devIndicators: { position: "bottom-right" },
  async redirects() {
    return [
      // Connections was renamed Integrations in the redesign; old links (and query strings,
      // such as the Gmail callback's ?connected=gmail) carry over.
      { source: "/workspace/connections", destination: "/workspace/integrations", permanent: true },
    ];
  },
};

// Error tracking (lib/sentry.ts). Source maps go to Sentry only when SENTRY_AUTH_TOKEN,
// SENTRY_ORG and SENTRY_PROJECT are set (on Vercel), so stack traces show the real code;
// without them the build is unchanged and uploads nothing.
const uploadSourceMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  telemetry: false,
  sourcemaps: { disable: !uploadSourceMaps, deleteSourcemapsAfterUpload: true },
});
