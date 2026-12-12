# Public SEO V1 provenance

Updated: 2026-12-12 (post-#152 runtime cross-check; original classical sources retained)

This file records the rules and content provenance used by the credential-free Public SEO V1. It is intentionally narrower than the deployment-gated Commercial V2 implementation.

## Three-Coin Method

Public V1 keeps the existing pure domain rule: each of three independent coin faces is valued as yin/tail = 2 or yang/head = 3; the sum produces 6, 7, 8, or 9. Six lines are created bottom-to-top. Values 6 and 9 move. Browser randomness is supplied by Web Crypto (`crypto.getRandomValues`), while the domain function remains deterministic under an injected bit source.

No `Math.random()` production path is used.

## King Wen mapping and line orientation

`src/domain/casting/hexagrams/king-wen.ts` is the single 64-hexagram mapping used by all four public methods. `src/domain/casting/hexagrams/compute.ts` converts six bottom-up yin/yang line states into the primary King Wen number, identifies moving positions, flips only those positions, and derives the relating number. Manual Cast supplies deterministic line values to the same engine; it never samples randomness.

The bit convention is deliberately explicit because reversing a trigram silently produces valid-looking but wrong King Wen numbers:

- bit 0 = bottom line, bit 1 = middle line, bit 2 = top line;
- yang = 1, yin = 0;
- Qian = `111`, Dui = bottom-up `110` visually / numeric bits `011`, Li = `101`, Zhen = bottom-up `100` visually / numeric bits `001`;
- Xun = bottom-up `011` visually / numeric bits `110`, Kan = `010`, Gen = bottom-up `001` visually / numeric bits `100`, Kun = `000`.

Traditional polarity descriptions provide an independent orientation check. A classical commentary witness states that Zhen and Dui have yin above and yang below, while Gen and Xun have yang above and yin below: Chinese Text Project, https://ctext.org/wiki.pl?chapter=756029&if=gb&remap=gb .

Public V1 tests independently lock all eight doubled trigrams, asymmetric hexagrams including 38 (Fire over Lake) and 49 (Lake over Fire), and every single-line change from Hexagram 1 and Hexagram 2. This prevents symmetric Qian/Kun/Li/Kan fixtures from masking a bottom/top reversal in Dui, Zhen, Xun, or Gen.

Public V1 does not publish modern copyrighted Judgment or Line translations. The short English hexagram labels are brief identifiers; the explanatory Basic Interpretation prose is original Quick I Ching text.

## Yarrow Stalk Method

Primary classical procedural basis:

- *Zhouyi*, Xici I: the Great Expansion uses 49; divide into two, hang one, count by fours, collect remainders. Chinese Text Project: https://ctext.org/text.pl?if=gb&node=46928&show=parallel
- A traditional commentary witness preserving the 49-stalk procedure: https://ctext.org/wiki.pl?chapter=756029&if=gb&remap=gb

Quick I Ching uses an explicit **Zhu Xi-style digital probability convention**. It does not claim that every human physical split gesture has one fixed empirical distribution.

For each line:

1. Start with 49 working stalks.
2. First change: sample a valid change removing 5 with probability 3/4 or 9 with probability 1/4.
3. Second and third changes: sample valid changes removing 4 or 8 with equal probability.
4. For the selected removal outcome, record a real left/right split whose one-from-right and remainder-by-four arithmetic exactly produces that outcome.
5. After three changes, remaining stalks / 4 gives 6, 7, 8, or 9.
6. Repeat bottom-to-top for six lines (18 changes).

The resulting line probabilities are exactly:

- 6: 1/16
- 7: 5/16
- 8: 7/16
- 9: 3/16

The implementation consumes one unbiased integer sample per change from a sample space divisible by the reachable conditional split counts. The same draw determines both the target removal class and a valid split inside that class, avoiding a hidden modulo bias while preserving the existing replay/idempotency expectation that one random integer is consumed per change.

The implementation records conservation data for every change. Unfinished progress uses method-specific browser sessionStorage; explicit Resume restores it. Completed casts use an exact-ID Pending Completed Reading localStorage handoff (60-minute TTL), not a local history product. Free remains credential-free; authenticated account saves and My Readings are separate from that handoff.

## Mei Hua Yi Shu — number and confirmed local double-hour

The active implementation is `src/domain/casting/mei-hua/number-time.ts`, method `mei_hua_number_time`, algorithm `mei-hua-number-moment-classical-v1`, convention `mei-hua-classical-object-number-hour-v1`.

Primary basis: *Mei Hua Yi Shu*, volume 1, “物数占例”, “周易卦数”, “卦以八除”, “爻以六除” and the double-hour numbering in “年月日时起例”: https://zh.wikisource.org/wiki/%E6%A2%85%E8%8A%B1%E6%98%93%E6%95%B8/%E5%8D%B7%E4%B8%80 . See the adopted rule and textual cross-checks in [PR #78 algorithm record](qa/mei-hua-78/ALGORITHM.md).

Inputs are the user's positive integer and the exact UTC millisecond and browser IANA timezone at confirmation. Convert the instant to local civil hour with Intl, then use the Earthly-Branch double-hour ordinal Zi=1 (23:00–00:59) through Hai=12 (21:00–22:59).

- Upper trigram = user number modulo 8 (zero → 8).
- Lower trigram = local double-hour ordinal modulo 8 (zero → 8).
- Moving line = (user number + double-hour ordinal) modulo 6 (zero → 6).
- Trigram numbering: Qian 1, Dui 2, Li 3, Zhen 4, Xun 5, Kan 6, Gen 7, Kun 8.

Year, month and day do not enter the formula; no lunar calendar or date rollover arithmetic is used. IANA timezone conversion accounts for local offsets. The sealed inputs are reproducible; the server recomputes and rejects mismatched client facts. This is a documented computational convention, not an assertion that all Mei Hua schools use the same rule.

The former Gregorian current-time convention (`mei_hua_current_time` / `mei-hua-gregorian-current-time-v2`) is retired for new casts. Its original description remains available in the [historical version of this provenance document](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/docs/PUBLIC_SEO_V1_PROVENANCE.md); valid delivered historical reports use the explicitly limited [read-only compatibility contract](reports/2026-12-07-historical-deep-reading-readonly.md).

## Free Basic Interpretation

`src/domain/interpretation/basic.ts` contains original Quick I Ching prose. It is intentionally concise and explains general hexagram themes only. It does not copy a modern I Ching English translation and does not include copyrighted modern Judgment or Line text.

Public V1 free output includes:

- primary hexagram number/name and six-line figure;
- changing-line positions;
- relating hexagram number/name and figure when applicable;
- original basic primary and relating summaries;
- a structural explanation of change;
- a reflection / non-deterministic / non-professional-advice boundary.

Free interpretation explains the cast itself and never calls AI. The former free personalized interpreter and its public API, feature flags and associated rate limiter have been retired. Auth has its own separately scoped anti-abuse controls. No unauthenticated public AI interpretation endpoint remains. Paid Deep Reading is a separate server-gated product: it requires the valid frozen question (including any context in that question), risk clearance, a saved owned cast, available entitlement, enabled capability, an encrypted input snapshot and the cited knowledge bundle before generation can start. No separate background questionnaire is active. Production availability remains deployment-controlled and requires live account and provider acceptance.

## Interpretation catalog authorship and ownership boundaries

The current expanded free-reading catalog lives under `src/domain/interpretation/v2/`. It is static, deterministic TypeScript content rather than runtime-generated prose.

Each of the 64 hexagram interpretation records directly carries its authored `coreTheme`, `coreMeaning`, `strength`, `challenge`, `orientation`, `structureInterpretation`, three `reflectionQuestions`, three `watchFor` observations, `transitionTheme`, and `stabilityTheme`.

The line catalog contains exactly 64 × 6 = 384 ordinary line interpretation records. Each line directly supplies `theme`, `meaning`, `changeDynamic`, `caution`, `reflection`, and `synthesisPhrase`. The shared `authoredLine()` helper in `src/domain/interpretation/v2/profile.ts` only assembles those supplied fields; catalog building adds objective hexagram number and line position and does not manufacture semantic meaning from a generic line-position paragraph or prose template.

Quick I Ching renders every actual changing line in bottom-to-top order and synthesizes all of them. It does not apply an ancient line-selection hierarchy that suppresses some moving lines in favor of one selected line. That is a Quick I Ching presentation convention, not a claim that one universal classical selection rule exists.

All user-facing English in this catalog is Quick I Ching original prose. Classical and historical materials are semantic cross-checks rather than production copy. Chinese Text Project's *Book of Changes* was used to cross-check received sequence, line order, and broad classical context; James Legge's 1899 *I Ching* was used only as a historical English bibliographic cross-check where useful. No Legge passage, modern commercial translation, or modern I Ching website prose is reproduced as catalog text.

Ownership is explicit: casting code owns **what was cast**; the interpretation catalog owns **how that fixed structure is explained**; result UI owns **how that explanation is presented**. Given the same six line values, the casting facts, selected static records, and deterministic synthesis remain stable. There is no LLM/API call, CMS lookup, or random prose generation in the free interpretation catalog.

## Classical hexagram source records

`src/domain/public-reading/classical.ts` stores one record for each of the 64 hexagrams, including the classical Chinese Judgment and Image text, fixed entity slug, source URLs, six stable line positions, and attribution metadata. The 384 ordinary lines and 乾/坤 `用九`/`用六` snapshot are documented in `docs/PUBLIC_READING_CLASSICAL_PROVENANCE.md`; the public result labels them as classical text and links to the fixed Wikisource revision. QuickIChing summaries and line-position hints remain separate product content.

## Search-engine implementation references

Technical SEO implementation is based on current official guidance, including:

- Google Search Central canonicalization and redirects: https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls and https://developers.google.com/search/docs/crawling-indexing/301-redirects
- Google sitemaps: https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap
- Google robots/noindex: https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag
- IndexNow protocol: https://www.indexnow.org/documentation
- Bing IndexNow setup: https://www.bing.com/indexnow/getstarted

IndexNow is implemented dry-run-first. The launch-preparation work must not send the production submission before the independent final audit.
