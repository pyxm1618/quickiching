import { describe, expect, it } from "vitest";
import nextConfig, { buildContentSecurityPolicy, buildCrawlerIndexingHeaders } from "./next.config.mjs";
import { CANONICAL_PRODUCTION_VERCEL_PROJECT_ID } from "./src/lib/vercel-deployment.mjs";

const getConfig = async () =>
  typeof nextConfig === "function"
    ? await nextConfig("phase-production-build", { defaultConfig: {} })
    : nextConfig;

describe("Next.js redirect policy", () => {
  it("permanently redirects the bare domain and named Vercel alias to www", async () => {
    const config = await getConfig();
    const redirects = await config.redirects();
    const bare = redirects.find((redirect) => redirect.has?.some((condition) => condition.type === "host" && condition.value === "quickiching.com"));
    const alias = redirects.find((redirect) => redirect.has?.some((condition) => condition.type === "host" && condition.value === "ichingcoin.vercel.app"));
    expect(bare).toMatchObject({ destination: "https://www.quickiching.com/:path*", permanent: true });
    expect(alias).toMatchObject({ destination: "https://www.quickiching.com/:path*", permanent: true });
  });

  it("uses permanent relevant redirects for every known legacy route", async () => {
    const config = await getConfig();
    const redirects = await config.redirects();
    const expected = new Map([
      ["/i-ching-coin", "/methods/three-coin"],
      ["/three-coin-method", "/methods/three-coin"],
      ["/yarrow-stalk-method", "/methods/yarrow-stalks"],
      ["/mei-hua-yi-shu", "/methods/mei-hua-yi-shu"],
      ["/casting-methods", "/help#casting-methods"],
      ["/how-to-ask-the-i-ching", "/guides/how-to-ask-the-i-ching"],
      ["/changing-lines", "/guides/changing-lines"],
      ["/primary-and-relating-hexagrams", "/guides/primary-relating-hexagrams"],
      ["/cast/three_coin", "/"],
      ["/cast/yarrow_stalk", "/methods/yarrow-stalks"],
      ["/cast/mei_hua_current_time", "/methods/mei-hua-yi-shu"],
    ]);
    for (const [source, destination] of expected) {
      expect(redirects.find((redirect) => redirect.source === source)).toMatchObject({ destination, permanent: true });
    }
  });
});

describe("Next.js security headers", () => {
  it("allows the external origins required by analytics, Turnstile, and the homepage partnership badge", async () => {
    const config = await getConfig();
    const headerGroups = await config.headers();
    const globalHeaders = headerGroups.find((group) => group.source === "/:path*")?.headers ?? [];
    const csp = globalHeaders.find((header) => header.key === "Content-Security-Policy")?.value;

    // Next.js 15 still emits framework bootstrap scripts inline in the current
    // static-rendering architecture. Keep script element compatibility, but
    // remove inline event-handler authority via CSP3 script-src-attr.
    expect(csp).toContain("script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://*.clarity.ms");
    expect(csp).toContain("script-src-attr 'none'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("script-src *");
    expect(csp).not.toContain("connect-src *");
    expect(csp).toContain("https://*.google-analytics.com");
    expect(csp).toContain("https://*.analytics.google.com");
    expect(csp).toContain("https://c.bing.com");
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("https://startupfa.me");
    expect(csp).toContain("https://www.betterlaunch.co");
    expect(csp).toContain("https://shipstry.com");
    expect(csp).toContain("https://launchkiwi.com");
    expect(csp).toContain("https://saascubes.com");
    expect(csp).toContain("https://launchbuck.com");
    expect(csp.split("; ").find((directive) => directive.startsWith("img-src "))?.split(" ")).toContain("https://sumodir.com/badge.png");
    expect(csp.split("; ").find((directive) => directive.startsWith("img-src "))?.split(" ")).toContain("https://tooldirs.com/badge/badge_light.svg");
    expect(csp.split("; ").find((directive) => directive.startsWith("img-src "))?.split(" ")).toContain("https://hicyou.com/badge/featured-light.svg");
    expect(csp.split("; ").find((directive) => directive.startsWith("img-src "))?.split(" ")).toContain("https://smollaunch.com/badges/featured.svg");
    expect(csp.split(/[ ;]+/)).not.toContain("https://smollaunch.com");
  });
  it("does not allow the retired Adsterra origin in CSP", () => {
    expect(buildContentSecurityPolicy({ NODE_ENV: "production" })).not.toContain("effectivecpmnetwork.com");
  });
});


describe("Next.js crawler indexing headers", () => {
  it("keeps canonical production free of a noindex response header", () => {
    expect(buildCrawlerIndexingHeaders({
      VERCEL: "1",
      VERCEL_ENV: "production",
      VERCEL_PROJECT_ID: CANONICAL_PRODUCTION_VERCEL_PROJECT_ID,
      VERCEL_GIT_COMMIT_REF: "main",
    })).toEqual([]);
  });

  it("fails closed for staging and preview deployments", () => {
    expect(buildCrawlerIndexingHeaders({
      VERCEL: "1",
      VERCEL_ENV: "production",
      VERCEL_PROJECT_ID: "prj_iKtw9xKmIlEfe44gEocgLr2QDLfE",
      VERCEL_GIT_COMMIT_REF: "staging",
    })).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow" }]);
    expect(buildCrawlerIndexingHeaders({
      VERCEL: "1",
      VERCEL_ENV: "preview",
      VERCEL_PROJECT_ID: CANONICAL_PRODUCTION_VERCEL_PROJECT_ID,
      VERCEL_GIT_COMMIT_REF: "feature/seo",
    })).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow" }]);
    expect(buildCrawlerIndexingHeaders({
      VERCEL: "1",
      VERCEL_ENV: "production",
      VERCEL_PROJECT_ID: "prj_unknown",
      VERCEL_GIT_COMMIT_REF: "main",
    })).toEqual([{ key: "X-Robots-Tag", value: "noindex, nofollow" }]);
  });
});

describe("Next.js static asset caching headers", () => {
  it("applies immutable long-lived caching to hashed runtime asset directories and long-lived caching to optimized static directories", async () => {
    const config = await getConfig();
    const headerGroups = await config.headers();
    const cacheControlFor = (source) =>
      headerGroups.find((group) => group.source === source)?.headers.find((header) => header.key === "Cache-Control")?.value;

    expect(cacheControlFor("/performance/:asset")).toContain("max-age=31536000");
    expect(cacheControlFor("/performance/:asset")).toContain("immutable");
    expect(cacheControlFor("/ai-deep-reading/runtime/:asset")).toContain("max-age=31536000");
    expect(cacheControlFor("/ai-deep-reading/runtime/:asset")).toContain("immutable");

    for (const source of [
      "/hexagram-detail/delivery/:asset",
      "/hexagrams/delivery/:asset",
      "/ritual/decor/:asset",
      "/navigation/:asset",
      "/mei-hua/:asset",
      "/partner-badges/:asset",
    ]) {
      const value = cacheControlFor(source);
      expect(value, source).toContain("public");
      expect(value, source).toContain("max-age=604800");
    }
  });
});
