import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout, type LegalSection } from "@/components/info-pages/legal-page-layout";
import { classicalHexagramByNumber } from "@/domain/public-reading/classical";
import { alternateLanguages } from "@/i18n/helpers";
import { SUPPORT_EMAIL_LINK } from "@/navigation/discovery-links";

export const metadata: Metadata = {
  title: "About Quick I Ching",
  description: "Learn how Quick I Ching's four casting methods work, where its classical texts come from, and how to contact the project.",
  alternates: { canonical: "/about", languages: alternateLanguages("about") },
  robots: { index: false, follow: true },
};

const sections: readonly LegalSection[] = [
  {
    id: "casting-methods",
    title: "How to use Quick I Ching",
    body: <>
      <p>Start with something you want to think through. Some methods let you cast without a written question. The <Link href="/guides/how-to-ask-the-i-ching">guide to asking a question</Link> has examples if you want help phrasing it.</p>
      <ul>
        <li><Link href="/methods/three-coin">Three Coin</Link> forms one line from each toss of three virtual coins. The six tosses build the hexagram from the bottom up.</li>
        <li><Link href="/methods/yarrow-stalks">Yarrow Stalks</Link> uses a digital model of the traditional 49-stalk procedure, with three rounds of counting to form each line.</li>
        <li><Link href="/methods/mei-hua-yi-shu">Mei Hua Yi Shu</Link> follows the object-number method. Your chosen number gives the upper trigram, the local two-hour branch when you confirm gives the lower trigram, and their sum selects one changing line. The tool uses the time zone detected by your browser and shown on the confirmation screen.</li>
        <li><Link href="/methods/manual-cast">Manual Cast</Link> lets you enter the six line values from a cast you made elsewhere or choose a known hexagram and mark any changing lines.</li>
      </ul>
      <p>All four methods offer a free basic reading without an account. It shows the <Link href="/guides/primary-relating-hexagrams">primary hexagram and any relating hexagram</Link>, the changing lines when present, and prompts for reflection.</p>
    </>,
  },
  {
    id: "text-sources",
    title: "Classical text and editorial interpretation",
    body: <>
      <p>Quick I Ching publishes practical casting guides, a <Link href="/hexagrams">reference library of all 64 hexagrams</Link>, and basic readings in English and Simplified Chinese.</p>
      <p>The classical Chinese text is drawn from fixed revisions of the <a href={classicalHexagramByNumber(1).source.textSourceUrl}>Wikisource edition of the Zhouyi, shown here for Qian</a>. The project uses automated checks to compare the stored Simplified Chinese text with those revisions, covering each hexagram’s Judgment and Image, all 384 ordinary line statements, and the extra statements for Qian and Kun.</p>
      <p>The library labels Quick I Ching’s English renderings and modern interpretations separately. The project’s own explanations and reflection prompts are drawn from a fixed catalog. When a reading has multiple changing lines, it presents them in order from the bottom up so you can consider each one.</p>
    </>,
  },
  {
    id: "contact",
    title: "Corrections and support",
    body: <>
      <p>To report a source, translation, or casting error, email <a href={SUPPORT_EMAIL_LINK.href}>support@quickiching.com</a>. Include the page URL, the hexagram or line involved if relevant, and the wording or source you think should be checked.</p>
      <p>For questions about readings or accounts, see <Link href="/help">Help &amp; Support</Link>. The <Link href="/privacy">Privacy Policy</Link> describes how the site handles your information.</p>
    </>,
  },
];

export default function AboutPage() {
  return (
    <LegalPageLayout
      title="About Quick I Ching"
      lead="Quick I Ching is a bilingual tool for exploring the I Ching through casting, classical texts, and guided reflection."
      sections={sections}
    />
  );
}
