import React from "react";
import Link from "next/link";
import { buildHexagramResult } from "@/domain/casting/hexagrams/compute";
import { meiHuaFromNumberAndTime } from "@/domain/casting/mei-hua/number-time";
import { classicalHexagramByNumber } from "@/domain/public-reading/classical";
import styles from "./published-casting-guide.module.css";

const THREE_COIN_EXAMPLE = buildHexagramResult({
  method: "three_coin",
  lineValuesBottomUp: [7, 8, 9, 7, 6, 8],
});

const MEI_HUA_EXAMPLE = meiHuaFromNumberAndTime({
  number: 17,
  utcMillis: Date.UTC(2026, 9, 31, 12),
  ianaTimeZone: "Asia/Shanghai",
});

const MANUAL_EXAMPLE = buildHexagramResult({
  method: "manual",
  lineValuesBottomUp: [9, 8, 8, 8, 8, 8],
});

const RESOURCES = {
  question: ["/guides/how-to-ask-the-i-ching", "How to ask the I Ching", "如何向易经提问"],
  changing: ["/guides/changing-lines", "Guide to changing lines", "动爻指南"],
  relating: ["/guides/primary-relating-hexagrams", "Understanding the primary and relating hexagrams", "如何读本卦与之卦"],
  library: ["/hexagrams", "Explore all 64 hexagrams", "查阅六十四卦"],
  meiHua: ["/methods/mei-hua-yi-shu", "Cast by number and time with Mei Hua Yi Shu", "用梅花易数按数字和时辰起卦"],
  manual: ["/methods/manual-cast", "Enter a cast by hand", "手动录入卦象"],
  threeCoin: ["/", "Try a three-coin cast", "试试三枚铜钱起卦"],
} as const;

const METHOD_RESOURCES = {
  "three-coin": ["question", "changing", "relating", "library", "meiHua", "manual"],
  "mei-hua": ["question", "changing", "relating", "library", "threeCoin", "manual"],
  manual: ["changing", "relating", "library", "threeCoin"],
} as const satisfies Record<string, readonly (keyof typeof RESOURCES)[]>;

type PublishedMethod = keyof typeof METHOD_RESOURCES;
type PublishedLocale = "en" | "zh-Hans";

export function PublishedCastingGuideJump({ locale = "en" }: { locale?: PublishedLocale }) {
  return (
    <a href="#casting-guide" className={styles.jump}>
      {locale === "zh-Hans" ? "起卦指南与示例" : "Guide & example"}
      {" "}<span aria-hidden="true">↓</span>
    </a>
  );
}

export function PublishedCastingGuide({
  method,
  locale = "en",
}: {
  method: PublishedMethod;
  locale?: PublishedLocale;
}) {
  const zh = locale === "zh-Hans";
  const t = (en: string, chinese: string) => zh ? chinese : en;
  const prefix = zh ? "/zh" : "";
  const result = method === "three-coin" ? THREE_COIN_EXAMPLE : method === "mei-hua" ? MEI_HUA_EXAMPLE : MANUAL_EXAMPLE;
  const positions = "movingLinePosition" in result ? [result.movingLinePosition] : result.movingLinePositions;
  const positionLabel = positions.join(t(" and ", "、"));
  const values = result.lineValuesBottomUp.join(" · ");

  function hexagramLink(number: number) {
    const hexagram = classicalHexagramByNumber(number);
    return (
      <Link href={`${prefix}/hexagrams/${hexagram.slug}`} prefetch={false}>
        {t(`Hexagram ${number} · ${hexagram.englishName}`, `第 ${number} 卦 · ${hexagram.chineseName}`)}
      </Link>
    );
  }

  return (
    <section className={styles.guide} aria-labelledby="casting-guide" data-published-casting-guide={method}>
      <div className={styles.inner}>
        <div className={styles.columns}>
          <div className={styles.instructions}>
            {method === "three-coin" ? (
              <>
                <h2 id="casting-guide">{t("How to cast and read the I Ching", "三枚铜钱如何起卦、读卦")}</h2>
                <p>{t(
                  "Begin with one situation you can describe clearly. A question like “What should I pay attention to before expanding this project?” gives you more to reflect on than asking whether it will succeed.",
                  "先选一件你能说清楚的事。比起问「这个项目会成功吗？」，问「扩大项目前，我该留意什么？」更容易把卦象和眼前的选择联系起来。",
                )}</p>
                <p>{t(
                  "Each toss of three coins makes one line. Count 3 for heads and 2 for tails, then add the three values. The first toss makes the bottom line and the sixth makes the top. A 6 is changing yin, a 9 is changing yang, and 7 (yang) and 8 (yin) stay as cast.",
                  "每次同时掷三枚铜钱，正面记 3、反面记 2，三个数相加就是一爻。第一次是最下方的初爻，第六次是最上方的上爻。6 为老阴、9 为老阳，都会变化；7 为少阳、8 为少阴，保持原样。",
                )}</p>
                <p>{t(
                  "Read the original figure as the primary hexagram. Use the changing lines to see where the situation calls for attention. Flipping just those lines gives the relating hexagram, a way to consider how the situation might develop.",
                  "先看本卦，了解眼前的处境，再读动爻，找出特别值得留意的地方。只把动爻的阴阳反转，就得到之卦，可以用它来思考事态可能怎样演变。",
                )}</p>
              </>
            ) : method === "mei-hua" ? (
              <>
                <h2 id="casting-guide">{t("How number and time make a Mei Hua cast", "梅花易数如何用物数和时辰起卦")}</h2>
                <p>{t(
                  "This tool uses the object-number rule from Mei Hua Yi Shu, volume one. Pick a positive whole number, such as a count of objects you noticed, then confirm the moment shown by the tool. The cast uses the local double-hour in the time zone displayed. The year, month and day do not enter the calculation.",
                  "这里用《梅花易数》卷一的物数占例。先选一个正整数，例如眼前物件的数量，再确认页面显示的时刻。起卦按所显示时区的当地时辰计算，年月日不参与运算。",
                )}</p>
                <p>{t(
                  "The local double-hours are numbered from Zi (23:00–00:59, 1) through Hai (21:00–22:59, 12). Divide your number by 8 for the upper trigram, and the double-hour number by 8 for the lower trigram. Use each remainder to look up the trigram: 1 Qian, 2 Dui, 3 Li, 4 Zhen, 5 Xun, 6 Kan, 7 Gen, 8 Kun. A remainder of zero counts as 8.",
                  "当地时辰从子时（23:00–00:59）记 1，到亥时（21:00–22:59）记 12。选定的数除以 8，取余数为上卦；时辰数除以 8，取余数为下卦。卦序是乾一、兑二、离三、震四、巽五、坎六、艮七、坤八，余 0 按 8 算。",
                )}</p>
                <p>{t(
                  "Add your number and the double-hour number, and take the remainder after dividing by 6. That gives the single changing line, counting from the bottom. A remainder of zero selects line 6.",
                  "把选定的数和时辰数相加，除以 6 取余数。由下往上数，余几就是第几爻动，余 0 则为上爻动。",
                )}</p>
              </>
            ) : (
              <>
                <h2 id="casting-guide">{t("How to enter an existing I Ching cast", "怎样手动录入已有的易经卦象")}</h2>
                <p>{t(
                  "Use Manual Cast to read a result you already have, such as one you recorded after tossing coins at home. Either input mode reconstructs the cast directly from your notes.",
                  "如果你手上已有卦象，比如用铜钱掷过一卦，可以在这里录入。只要记下了六个爻值，或知道本卦和动爻的位置，就能还原原来的卦象。",
                )}</p>
                <ol>
                  <li><strong>{t("Enter Six Lines", "输入六爻")}</strong>{t(
                    " when you know the values. Start at the bottom and enter each one in order: 6 for old yin, 7 for young yang, 8 for young yin and 9 for old yang. Values 6 and 9 mark changing lines.",
                    "：已知爻值时，从最下方的初爻依次输入。6 是老阴、7 是少阳、8 是少阴、9 是老阳，其中 6 和 9 为动爻。",
                  )}</li>
                  <li><strong>{t("Choose Hexagram + Moving Lines", "选择本卦 + 动爻")}</strong>{t(
                    " when you know the original hexagram. Select it and mark each moving position, starting the count at the bottom. Leave the lines unmarked if none are changing.",
                    "：已知本卦时，先选本卦，再标出动爻的位置，爻位从最下方开始数。如果没有动爻，就不必标记。",
                  )}</li>
                </ol>
                <p>{t(
                  "When there are changing lines, the tool flips only those positions to form the relating hexagram. A cast with all stable lines has only a primary hexagram.",
                  "有动爻时，工具只反转这些爻的阴阳，得到之卦。六爻都不动时，只有本卦。",
                )}</p>
              </>
            )}
          </div>

          <div className={styles.example}>
            <h3>{t("Worked example", "起卦示例")}</h3>
            {method === "three-coin" ? (
              <p>{t(
                "“What should I pay attention to before expanding this project?” The first toss has one head and two tails, so the bottom line is 7. Here is the full cast.",
                "「扩大项目前，我该留意什么？」第一次掷出一正两反，合计为 7，所以初爻为少阳。六次结果如下。",
              )}</p>
            ) : method === "mei-hua" ? (
              <p>{t(
                "Choose 17 and use 20:00 in Shanghai as the example moment. This is the Xu double-hour, numbered 11. The remainders of 17 ÷ 8 and 11 ÷ 8 are 1 (Qian) and 3 (Li), so Qian sits above Li. 17 + 11 = 28, and 28 divided by 6 leaves a remainder of 4.",
                "以数字 17、上海当地时间 20:00 为例。20:00 属戌时，时辰数为 11。17 除以 8 余 1（乾），11 除以 8 余 3（离），因此上乾下离。17 加 11 得 28，除以 6 余 4。",
              )}</p>
            ) : (
              <p>{t(
                "In Enter Six Lines, put 9 in the bottom row and 8 in each row above it. In Choose Hexagram + Moving Lines, choose Hexagram 24 and mark only the bottom line. Either way, this is the result you should see.",
                "用「输入六爻」时，最下面一行填 9，上面五行都填 8。用「选择本卦 + 动爻」时，选第 24 卦（复），只标记最下方的初爻。两种方式得到的结果如下。",
              )}</p>
            )}
            <dl className={styles.facts}>
              <div><dt>{t("Lines · bottom to top", "爻值（自下而上）")}</dt><dd>{values}</dd></div>
              <div><dt>{t("Primary", "本卦")}</dt><dd>{hexagramLink(result.primaryHexagramNumber)}</dd></div>
              <div><dt>{t("Changing", "动爻")}</dt><dd>{t(positions.length === 1 ? `Line ${positionLabel}` : `Lines ${positionLabel}`, `第 ${positionLabel} 爻`)}</dd></div>
              {result.relatingHexagramNumber !== null ? (
                <div><dt>{t("Relating", "之卦")}</dt><dd>{hexagramLink(result.relatingHexagramNumber)}</dd></div>
              ) : null}
            </dl>
            {method === "three-coin" ? (
              <>
                <p>{t(
                  "Line 3 changes from yang to yin, and line 5 changes from yin to yang. Those two changes turn Abundance into Following.",
                  "第三爻由阳变阴，第五爻由阴变阳。只变这两爻，丰卦就成为随卦。",
                )}</p>
                <p>{t(
                  "For the project question, Abundance suggests there is already plenty in motion. Line 3 draws attention to a limit on what you can do alone, while line 5 points toward welcoming help. Following offers a useful next step: before adding work, ask one teammate what is blocked and agree on one priority together.",
                  "回到项目的问题，丰卦让人想到事情正多、资源也聚在一起。九三提醒你，单靠自己能做的事有限；六五则提示可以接纳他人的帮助。结合之卦随卦，下一步可以先不加任务，找一位同事问清卡在哪里，再一起定下一件最该做的事。",
                )}</p>
              </>
            ) : null}
          </div>
        </div>

        <div className={styles.resources}>
          <h3>{t("Guides and reference", "指南与查阅")}</h3>
          <ul>
            {METHOD_RESOURCES[method].map((key) => {
              const [href, en, chinese] = RESOURCES[key];
              return <li key={key}><Link href={prefix && href === "/" ? prefix : prefix + href} prefetch={false}>{t(en, chinese)}</Link></li>;
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}
