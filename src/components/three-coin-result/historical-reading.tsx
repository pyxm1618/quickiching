import React from "react";
import Link from "next/link";
import { HISTORICAL_MEI_HUA_METHOD, type HistoricalDeepReadingContextSnapshot } from "@/domain/generation/deep-reading-history";
import type { AiDeepReadingViewModel } from "@/domain/generation/deep-reading-view-model";
import { AiDeepReadingResult } from "./ai-deep-reading-result";

// An owner-scoped, already-delivered record must not enter PublicReading's
// active-method/evidence builder or the generate/save/credit client controls.
export function HistoricalReading({ castingId, snapshot, model, locale, pageMode }: {
  castingId: string;
  snapshot: HistoricalDeepReadingContextSnapshot;
  model: AiDeepReadingViewModel;
  locale: "en" | "zh-Hans";
  pageMode: "free" | "deep";
}) {
  const zh = locale === "zh-Hans";
  const prefix = zh ? "/zh" : "";
  const freeHref = `${prefix}/readings/result?session=${encodeURIComponent(castingId)}`;
  const deepHref = `${prefix}/readings/deep?session=${encodeURIComponent(castingId)}`;
  const method = snapshot.castMethod === HISTORICAL_MEI_HUA_METHOD
    ? (zh ? "梅花·当前时间（历史方法）" : "Mei Hua · Current Time (historical)")
    : (zh ? "三硬币法" : "Three-Coin Method");
  const facts = snapshot.facts;
  return <div data-historical-reading-read-only data-original-cast-method={snapshot.castMethod} data-clarity-mask="true">
    <section className="mx-auto my-8 w-full max-w-[1180px] px-4 sm:px-6" aria-label={zh ? "原始卦象" : "Original saved cast"}>
      <h1 className="font-display text-2xl">{zh ? "历史解读（只读）" : "Historical Reading (read-only)"}</h1>
      <p>{zh ? "保留原始起卦与已交付报告；不会重新生成或扣除次数。" : "The original cast and delivered report are preserved. No regeneration or credit charge."}</p>
      <p data-core-question-at-cast>{snapshot.coreQuestionAtCast}</p>
      <dl className="my-4 grid gap-2">
        <div><dt>{zh ? "原始方法" : "Original method"}</dt><dd>{method}</dd></div>
        <div><dt>{zh ? "算法版本" : "Algorithm version"}</dt><dd>{snapshot.methodVersion}</dd></div>
        <div><dt>{zh ? "原始快照版本" : "Snapshot version"}</dt><dd>{snapshot.schemaVersion}</dd></div>
        <div><dt>{zh ? "已交付报告版本" : "Delivered report version"}</dt><dd data-saved-report-version>{model.sourceSchemaVersion}</dd></div>
        <div><dt>{zh ? "原始证据引用" : "Original evidence references"}</dt><dd>{model.evidenceIds?.join(", ")}</dd></div>
        <div><dt>{zh ? "本卦" : "Primary hexagram"}</dt><dd>{facts.primaryHexagramNumber} · {zh ? snapshot.knowledge.primary.chineseName : snapshot.knowledge.primary.name}</dd></div>
        <div><dt>{zh ? "六爻（自下而上）" : "Six lines (bottom-up)"}</dt><dd>{facts.lineValuesBottomUp.join(", ")}</dd></div>
        <div><dt>{zh ? "动爻" : "Changing lines"}</dt><dd>{facts.movingLinePositions.join(", ") || (zh ? "无" : "None")}</dd></div>
        <div><dt>{zh ? "之卦" : "Relating hexagram"}</dt><dd>{facts.relatingHexagramNumber == null ? (zh ? "无" : "None") : `${facts.relatingHexagramNumber} · ${zh ? snapshot.knowledge.relating?.chineseName : snapshot.knowledge.relating?.name}`}</dd></div>
      </dl>
      {pageMode === "free" ? <Link href={deepHref} prefetch={false} className="mystic-button">{zh ? "打开已保存的深度解读" : "Open saved Deep Reading"}</Link> : null}
    </section>
    {pageMode === "deep" ? <AiDeepReadingResult model={model} question={snapshot.coreQuestionAtCast}
      createdAt={snapshot.snapshotAt} locale={locale} freeHref={freeHref} /> : null}
    <div className="mx-auto my-6 flex justify-center"><Link href={`${prefix}/my-readings`} prefetch={false} className="mystic-button-secondary">{zh ? "返回我的解读" : "Back to My Readings"}</Link></div>
  </div>;
}
