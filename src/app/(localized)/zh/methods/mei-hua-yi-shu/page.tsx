import { sharedOpenGraphImageMetadata } from "@/lib/shared-open-graph-image";
import { PublishedCastingGuide } from "@/components/public-reading/published-casting-guide";
import type { Metadata } from "next";
import { MeiHuaNumberFlow } from "@/components/public-reading/mei-hua-number-flow";
import { alternateLanguages, canonicalUrl } from "@/i18n/helpers";
import { zhSeoFor } from "@/content/seo/zh-pages";

const SEO = zhSeoFor("mei-hua-yi-shu");
const CANONICAL = canonicalUrl(SEO.canonicalUrl);

export function generateMetadata(): Metadata {
  return {
    title: { absolute: SEO.finalTitle },
    description: SEO.finalDescription,
    alternates: { canonical: CANONICAL, languages: alternateLanguages("mei-hua-yi-shu") },
    openGraph: { images: [sharedOpenGraphImageMetadata("zh-Hans")], title: SEO.finalTitle, description: SEO.finalDescription, url: CANONICAL, type: "article", locale: "zh_CN" },
  };
}

export default function ChineseMeiHuaPage() {
  return (
    <>
      <MeiHuaNumberFlow locale="zh-Hans" />
      <PublishedCastingGuide method="mei-hua" locale="zh-Hans" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Article",
        headline: SEO.finalH1,
        description: SEO.finalDescription,
        url: CANONICAL,
        inLanguage: "zh-Hans",
        isPartOf: { "@type": "WebSite", name: "Quick I Ching", url: canonicalUrl("/") },
      }) }} />
    </>
  );
}
