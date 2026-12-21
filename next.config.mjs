import { withWorkflow } from "workflow/next";
import { isNonCanonicalVercelDeployment } from "./src/lib/vercel-deployment.mjs";

export function buildContentSecurityPolicy(environment = process.env) {
  const scriptSources = ["'self'", "'unsafe-inline'", "https://www.googletagmanager.com", "https://*.clarity.ms", "https://challenges.cloudflare.com"];
  const imageSources = ["'self'", "data:", "https://*.google-analytics.com", "https://www.googletagmanager.com", "https://*.clarity.ms", "https://c.bing.com", "https://startupfa.me", "https://www.betterlaunch.co", "https://shipstry.com", "https://launchkiwi.com", "https://saascubes.com", "https://launchbuck.com", "https://sumodir.com/badge.png", "https://tooldirs.com/badge/badge_light.svg", "https://hicyou.com/badge/featured-light.svg", "https://smollaunch.com/badges/featured.svg"];
  const connectSources = ["'self'", "https://*.google-analytics.com", "https://*.analytics.google.com", "https://www.googletagmanager.com", "https://*.clarity.ms", "https://c.bing.com", "https://challenges.cloudflare.com"];
  const frameSources = ["https://challenges.cloudflare.com"];


  return [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imageSources.join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${connectSources.join(" ")}`,
    `frame-src ${frameSources.join(" ")}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function buildCrawlerIndexingHeaders(environment = process.env) {
  return isNonCanonicalVercelDeployment(environment)
    ? [{ key: "X-Robots-Tag", value: "noindex, nofollow" }]
    : [];
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // CI may build an isolated second production bundle for the R3 auth browser
  // proof. Production does not set this variable and remains on Next's .next.
  ...(process.env.QIC_NEXT_DIST_DIR?.trim() ? { distDir: process.env.QIC_NEXT_DIST_DIR.trim() } : {}),
  images: { minimumCacheTTL: 86400, qualities: [75, 90, 95] },
  poweredByHeader: false,
  experimental: {
    globalNotFound: true,
  },
  // Next 15's embedded ESLint runner is incompatible with this repository's ESLint 8 API options.
  // Public V1 runs `bun run lint` explicitly before every Vercel build, so the redundant embedded
  // lint pass is disabled while TypeScript checking remains part of `next build`.
  eslint: { ignoreDuringBuilds: true },
  async redirects() {
    return [
      { source: "/en", destination: "/", permanent: true },
      { source: "/en/:path*", destination: "/:path*", permanent: true },
      {
        source: "/:path*",
        has: [{ type: "host", value: "quickiching.com" }],
        destination: "https://www.quickiching.com/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "ichingcoin.vercel.app" }],
        destination: "https://www.quickiching.com/:path*",
        permanent: true,
      },
      { source: "/i-ching-coin", destination: "/methods/three-coin", permanent: true },
      { source: "/three-coin-method", destination: "/methods/three-coin", permanent: true },
      { source: "/yarrow-stalk-method", destination: "/methods/yarrow-stalks", permanent: true },
      { source: "/mei-hua-yi-shu", destination: "/methods/mei-hua-yi-shu", permanent: true },
      { source: "/casting-methods", destination: "/help#casting-methods", permanent: true },
      { source: "/how-to-ask-the-i-ching", destination: "/guides/how-to-ask-the-i-ching", permanent: true },
      { source: "/changing-lines", destination: "/guides/changing-lines", permanent: true },
      { source: "/primary-and-relating-hexagrams", destination: "/guides/primary-relating-hexagrams", permanent: true },
      { source: "/cast/three_coin", destination: "/", permanent: true },
      { source: "/cast/yarrow_stalk", destination: "/methods/yarrow-stalks", permanent: true },
      { source: "/cast/mei_hua_current_time", destination: "/methods/mei-hua-yi-shu", permanent: true },
    ];
  },
  async headers() {
    const longLivedStaticAssetHeaders = [
      { key: "Cache-Control", value: "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400" },
    ];
    return [
      {
        source: "/performance/:asset",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, s-maxage=31536000, immutable" }],
      },
      {
        source: "/ai-deep-reading/runtime/:asset",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, s-maxage=31536000, immutable" }],
      },
      { source: "/hexagram-detail/delivery/:asset", headers: longLivedStaticAssetHeaders },
      { source: "/hexagrams/delivery/:asset", headers: longLivedStaticAssetHeaders },
      { source: "/ritual/decor/:asset", headers: longLivedStaticAssetHeaders },
      { source: "/navigation/:asset", headers: longLivedStaticAssetHeaders },
      { source: "/mei-hua/:asset", headers: longLivedStaticAssetHeaders },
      { source: "/partner-badges/:asset", headers: longLivedStaticAssetHeaders },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value: buildContentSecurityPolicy(),
          },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...buildCrawlerIndexingHeaders(),
        ],
      },
    ];
  },
};

export default withWorkflow(nextConfig);
