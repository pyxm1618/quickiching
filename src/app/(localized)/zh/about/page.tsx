import type { Metadata } from "next";
import Link from "next/link";
import { LegalPageLayout, type LegalSection } from "@/components/info-pages/legal-page-layout";
import { classicalHexagramByNumber } from "@/domain/public-reading/classical";
import { alternateLanguages } from "@/i18n/helpers";
import { SUPPORT_EMAIL_LINK } from "@/navigation/discovery-links";

export const metadata: Metadata = {
  title: "关于 Quick I Ching",
  description: "了解 Quick I Ching 的四种起卦方式、《周易》原文来源，以及如何联系项目提出勘误。",
  alternates: { canonical: "/zh/about", languages: alternateLanguages("about") },
  robots: { index: false, follow: true },
};

const sections: readonly LegalSection[] = [
  {
    id: "casting-methods",
    title: "如何使用 Quick I Ching",
    body: <>
      <p>先想一件你想梳理的事。部分方法也支持跳过问题直接起卦。需要参考示例时，可以阅读<Link href="/zh/guides/how-to-ask-the-i-ching">如何向易经提问</Link>。</p>
      <ul>
        <li><Link href="/zh/methods/three-coin">三枚铜钱</Link>每次投掷三枚虚拟铜钱，得到一爻。投掷六次，由下往上成卦。</li>
        <li><Link href="/zh/methods/yarrow-stalks">蓍草法</Link>在网页上模拟传统的四十九根蓍草起卦，每爻经过三轮分蓍和计数。</li>
        <li><Link href="/zh/methods/mei-hua-yi-shu">梅花易数</Link>采用物数占法。你选的数字定上卦，确认时的当地时辰定下卦，两数之和定一个动爻。工具按照浏览器检测并显示在确认页面上的时区换算当地时辰。</li>
        <li><Link href="/zh/methods/manual-cast">手动起卦</Link>可以录入已有卦象的六个爻值，也可以选择已知的卦并标记动爻。</li>
      </ul>
      <p>四种方法均可免登录查看免费的基础解读。结果会列出<Link href="/zh/guides/primary-relating-hexagrams">本卦及有动爻时的之卦</Link>、实际动爻和反思提示。</p>
    </>,
  },
  {
    id: "text-sources",
    title: "经典原文与现代解读",
    body: <>
      <p>Quick I Ching 提供简体中文和英文的起卦指南、<Link href="/zh/hexagrams">六十四卦资料库</Link>及基础解读。</p>
      <p>经典原文取自<a href={classicalHexagramByNumber(1).source.textSourceUrl}>维基文库《周易》</a>各卦的固定修订版，链接以乾卦为例。项目以这些修订版的简体中文页面为底本，逐字自动核对每卦的卦辞和大象、全部 384 条普通爻辞，以及乾卦用九和坤卦用六。</p>
      <p>资料库分别标明经典原文与 Quick I Ching 的现代解读。项目的原创说明和反思提示来自固定的内容库。遇到多个动爻，解读会按从初爻到上爻的顺序逐一列出，方便对照。</p>
    </>,
  },
  {
    id: "contact",
    title: "勘误与联系",
    body: <>
      <p>如果发现来源、译文或起卦有误，请发邮件至 <a href={SUPPORT_EMAIL_LINK.href}>support@quickiching.com</a>。请附上页面链接、涉及的卦或爻，以及希望核对的文字或来源。</p>
      <p>关于解读或账户的常见问题，请查看<Link href="/zh/help">帮助与支持</Link>。网站如何处理你的信息，请参阅<Link href="/zh/privacy">隐私政策</Link>。</p>
    </>,
  },
];

export default function ChineseAboutPage() {
  return (
    <LegalPageLayout
      title="关于 Quick I Ching"
      lead="Quick I Ching 是一个中英双语工具，通过起卦、经典文本和反思提示，帮助你探索《周易》。"
      sections={sections}
      locale="zh-Hans"
    />
  );
}
