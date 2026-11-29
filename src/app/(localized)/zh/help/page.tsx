import type { Metadata } from "next";
import Link from "next/link";
import { alternateLanguages } from "@/i18n/helpers";
import { InfoPageShell } from "@/components/info-pages/info-page-shell";
import { BookOpen, Layers3, UserRound } from "lucide-react";
import { GuideDecoration, PaperArtwork } from "@/components/info-pages/paper-artwork";
import styles from "@/components/info-pages/info-pages.module.css";

export const metadata: Metadata = {
  title: "帮助与支持",
  description: "Quick I Ching 四种起卦方法、浏览器记录、梅花易数时区、深度解读次数与退款的中文帮助。",
  alternates: { canonical: "/zh/help", languages: alternateLanguages("help") },
  robots: { index: false, follow: true },
};

export default function ChineseHelpPage() {
  return (
    <InfoPageShell variant="help" title="帮助与支持" lead={<><strong>需要帮助？</strong><span>这里汇总起卦、解读、账户与深度解读的常见问题。</span></>}>
      <section className={styles.helpPanel}>
        <div className={styles.helpRow}>
          <PaperArtwork kind="helpTop" />
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><GuideDecoration kind="coins" /></span><span>开始使用</span></h2>
            <section className={styles.helpQuestion}><h3>为什么梅花易数需要时区？</h3><p>梅花易数使用你选的数字和确认时的当地时辰。时区用于将确认时刻换算为当地钟表时间，并计入适用的夏令时偏移。</p></section>
          </section>
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><Layers3 /></span><span>理解你的解读</span></h2>
            <section className={styles.helpQuestion}><h3>四种起卦都免费吗？</h3><p>是。三枚铜钱、蓍草、梅花易数物数起卦和手动起卦，都可以得到本卦、动爻、存在时的之卦以及通用基础解读，不要求登录或付款。</p></section>
            <div className={styles.helpQuestion}><p>起卦概念可以继续查看 <Link href="/zh/guides/changing-lines">动爻说明</Link> 和 <Link href="/zh/guides/primary-relating-hexagrams">本卦与之卦</Link>。</p></div>
          </section>
        </div>
        <div className={styles.helpRow}>
          <PaperArtwork kind="helpBottom" />
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><UserRound /></span><span>账户与记录</span></h2>
            <section className={styles.helpQuestion}><h3>我的解读保存在哪里？</h3><p>当前起卦或尚未完成的步骤可以使用浏览器会话存储（<code>sessionStorage</code>），用于刷新后的临时恢复。登录后的三枚铜钱起卦完成正式账户保存后，可在“我的解读”中查看。系统不再提供独立的浏览器本地历史产品。</p></section>
          </section>
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><BookOpen /></span><span>深度解读</span></h2>
            <section className={styles.helpQuestion}><h3>能否获得针对我具体处境的解读？</h3><p>免费的完整解读说明卦象本身，绝不调用 AI。定价页显示可购买时，登录用户可以申请三枚铜钱起卦的深度解读：结合第一掷前锁定的问题、你补充的现实背景、本次确切卦象与实际动爻、存在时的变卦（之卦），以及 Quick I Ching 提供的易经材料。背景不足或请求触及医疗、法律、投资、紧急安全等高风险边界时，不会开始生成。成功交付的报告保存在账户历史中。如果起卦前跳过了问题，本次只能查看免费结果；需要带着问题重新起卦。</p></section>
            <section className={styles.helpQuestion}><h3>次数包与退款怎么处理？</h3><p>购买需要登录；价格、有效期和适用退款条款会在付款前展示。符合条件的深度解读开始时会预留一次，成功交付后才正式扣除；预留后的生成或复核失败会释放次数。生成开始前被风险规则阻断的请求不会创建付费解读任务。</p></section>
          </section>
        </div>
        <div className={styles.helpSupport}>
          <PaperArtwork kind="secondary" /><h2>还需要帮助？</h2><p>请发送邮件至 <a href="mailto:support@quickiching.com">support@quickiching.com</a>。如需了解文本来源或提出勘误，请参阅<Link href="/zh/about">关于 Quick I Ching</Link>。</p><Link href="/zh">开始起卦</Link>
        </div>
      </section>
    </InfoPageShell>
  );
}
