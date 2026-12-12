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
            <section className={styles.helpQuestion}><h3>四种起卦都免费吗？</h3><p>是。三枚铜钱、蓍草、梅花易数数字与时辰起卦和手动起卦，都可以得到本卦、动爻、存在时的之卦以及通用基础解读，不要求登录或付款。</p></section>
            <div className={styles.helpQuestion}><p>起卦概念可以继续查看 <Link href="/zh/guides/changing-lines">动爻说明</Link> 和 <Link href="/zh/guides/primary-relating-hexagrams">本卦与之卦</Link>。</p></div>
          </section>
        </div>
        <div className={styles.helpRow}>
          <PaperArtwork kind="helpBottom" />
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><UserRound /></span><span>账户与记录</span></h2>
            <section className={styles.helpQuestion}><h3>我的解读保存在哪里？</h3><p>尚未完成的起卦步骤可以使用浏览器会话存储（<code>sessionStorage</code>），用于刷新后的临时恢复；已完成但尚未保存到账户的起卦可以在浏览器中按本次记录暂存，供 60 分钟内恢复。登录后，四种方法的起卦完成正式账户保存流程后，都可在“我的解读”中查看。系统不再提供独立的浏览器本地历史产品。</p></section>
          </section>
          <section className={styles.helpGroup}>
            <PaperArtwork kind="legal" />
            <h2><span className={styles.helpIcon} aria-hidden="true"><BookOpen /></span><span>深度解读</span></h2>
            <section className={styles.helpQuestion}><h3>能否获得针对我具体处境的解读？</h3><p>免费的完整解读说明卦象本身，绝不调用 AI。三枚铜钱、蓍草、梅花易数和手动起卦都使用同一深度解读流程，只有定价页显示可用且所需商业能力已开放时才能申请。你需要登录，锁定一个清晰的核心问题（需要的现实背景可直接写在问题中，不另设背景表单），将完整且通过校验的卦象保存到自己的账户，并持有一次可用解读次数。请在三枚铜钱的第一掷、蓍草的第一变、梅花易数的“确认并起卦”，或手动起卦提交完整卦象之前填写问题；手动起卦的两种输入方式均适用。问题从这一步起与本次起卦绑定，不能再更换。深度解读会结合这个问题、本次确切卦象与实际动爻、存在时的之卦，以及 Quick I Ching 提供的易经材料。已完成的起卦如果没有锁定问题，就只能查看免费结果；如需深度解读，请带着问题重新起卦。问题需要进一步说明时不会开始生成；医疗、法律、投资、紧急安全等高风险请求会在生成前被阻断。成功交付的报告会随账户记录保存，可在“我的解读”中直接查看。切换界面语言不会对已交付报告再次生成或扣费。</p></section>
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
