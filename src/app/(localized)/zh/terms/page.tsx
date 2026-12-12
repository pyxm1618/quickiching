import type { Metadata } from "next";
import Link from "next/link";
import { alternateLanguages } from "@/i18n/helpers";
import { LegalPageLayout, type LegalSection } from "@/components/info-pages/legal-page-layout";

export const metadata: Metadata = {
  title: "服务条款",
  description: "Quick I Ching 起卦方法、账户、深度解读次数与可选个性化解读服务的使用条款。",
  alternates: { canonical: "/zh/terms", languages: alternateLanguages("terms") },
  robots: { index: false, follow: true },
};

const SECTIONS: readonly LegalSection[] = [
  { title: "服务提供什么", body: <p>Quick I Ching 提供四种可在浏览器中使用的易经起卦方法：三枚铜钱、蓍草、一套公开说明的梅花易数数字与当地时辰约定，以及手动起卦；所有方法均可完整免费解读卦象本身。免费解读绝不调用 AI。定价页开放且所需商业能力与资格条件满足时，四种方法均可申请深度解读；用户须登录并将完整且通过校验的卦象保存到自己的账户。深度解读将清晰的锁定问题、本次确切卦象及实际动爻、存在时的变卦（之卦），与 Quick I Ching 提供的易经材料联系起来。请在三枚铜钱第一掷、蓍草第一变、梅花易数确认并起卦、或手动起卦提交完整卦象（两种输入模式均适用）之前填写问题；问题从该步骤起锁定。</p> },
  { title: "深度解读次数与退款", body: <p>定价页会展示当前次数包价格和有效期，付款通过 Waffo 结算页面处理。付款前请查看支付方结算页面的条款；支付或退款问题可联系 <a href="mailto:support@quickiching.com">support@quickiching.com</a>。深度解读请求需要清晰的锁定问题（相关背景可直接写入问题）、可用次数并通过高风险内容检查；被阻断的请求不会开始生成或预留次数。生成开始时预留一次，成功交付后才扣除；预留后的生成、复核或交付失败会释放次数。免费起卦不会把问题或卦象发送给 AI 提供方。</p> },
  { title: "用于反思，而非确定性预测或专业建议", body: <p>本站用于文化探索和个人反思。起卦结果不能确立事实、保证未来、诊断疾病、确定法律权利，也不提供医疗、法律、财务、投资、税务、紧急事件或安全建议。你仍需对自己的决定负责，并在适当情况下依赖合格专业人士与现实证据。</p> },
  { title: "起卦完整性与重复起卦", body: <p>已经生成的铜钱爻和已经完成的蓍草变化不能在同一次起卦中手工编辑。你可以清除整个浏览器会话后重新开始，但不建议仅为了得到偏好的答案而反复起卦，因为这会削弱工具的反思用途。</p> },
  { title: "方法与解读边界", body: <p>易经与梅花易数在历史传承和解释方式上存在差异。Quick I Ching 会公开说明本站实际采用的计算约定，不宣称某一个网页实现就是唯一正统做法。免费的解读文本是通用说明，并不会自动针对用户的私人处境做个性化判断。</p> },
  { title: "使用规范", body: <p>不得违法使用服务、试图破坏其安全性或可用性、把起卦结果包装成有保证的专业建议，也不得借此制造焦虑、依赖、骚扰，或对他人作出会产生重大后果的未经证实断言。更多边界见 <Link href="/zh/acceptable-use">使用规范</Link>。</p> },
  { title: "知识产权", body: <p>Quick I Ching 不主张拥有历史上的易经传统或已进入公有领域的经典材料。本站原创软件、界面、品牌以及原创说明和解读文本，在适用法律允许的范围内仍受保护。</p> },
  { title: "可用性与变更", body: <p>服务可能发生变化、进入维护或暂时不可用。我们不保证服务永不中断，也不保证任何特定的解读结果。</p> },
  { title: "联系与法定权利", body: <p>问题可发送至 <a href="mailto:support@quickiching.com">support@quickiching.com</a>。本条款无意排除依法不能被排除的强制性消费者权利。</p> },
];

export default function ChineseTermsPage() {
  return <LegalPageLayout locale="zh-Hans" title="服务条款" lead={metadata.description as string} updated="最后更新：2026 年 12 月 12 日" sections={SECTIONS} footer={<p>数据处理详情见 <Link href="/zh/privacy">隐私政策</Link>。</p>} />;
}
