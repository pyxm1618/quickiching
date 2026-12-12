# Quick I Ching 产品需求文档

**版本：** Current SSOT
**同步基线：** 2026-12-12 / Main `3fe151a6`（PR #152 已合并；代码合同不等于线上验收）
**公开语言：** English + 简体中文
**产品形态：** 多玩法 I Ching 在线起卦、文化解释与自我反思平台
**当前产品状态：** Public SEO V1 + deployment-gated Commercial V2

---

## 1. 产品能力边界

### 1.1 Public SEO V1 — 公开免费产品面

目标：让用户从搜索进入后，在没有账号、支付、数据库或生产 AI 凭据的情况下，真正完成一次有阅读价值的 I Ching reading。

核心 SEO intent：`i ching online`。

首页 `/` 是全站核心 SEO Landing Page，默认直接提供 Three-Coin Method；Quick I Ching 的长期定位仍是多种起卦方式的在线 I Ching 平台，不是单纯的 coin-only 网站。

当前公开 SEO 路由提供完整的英中对应索引范围：73 个英文可索引 URL 与 73 个简体中文可索引 URL，共 146 个。中文范围包含首页、四种公开起卦方法、三篇指南、六十四卦目录与 64 个卦象详情页；账号、支付、历史和结果等私有/商业路径仍不进入索引。

当前公开能力：

1. Three-Coin Method
2. Yarrow Stalk Method
3. Mei Hua Yi Shu — Number + Local Double-Hour Casting
4. Manual Cast — deterministic line input

四种方法的免费闭环统一为：

Question-first（铜钱、蓍草、手动可选择免费跳过；梅花当前入口要求输入问题）→ 完成六爻 → 统一 Result Choice → 免费解读（无需登录）或符合资格的付费 Deep Reading。免费展示本卦、动爻及存在时的之卦；登录用户完成正式账户保存后可在 My Readings 回看。未完成会话和有时限的 Pending Completed Reading 是恢复机制，不是浏览器本地历史产品。

免费层至少展示：

- Primary Hexagram number/name
- 六爻图形
- Changing Line positions
- Relating Hexagram number/name（如存在）
- 本卦简洁基础解释
- 变化位置的基础说明
- 之卦简洁基础解释（如存在）
- reflection / interpretive framework / not deterministic prediction / not professional advice 边界

产品边界固定为：**Free = cast interpretation；Paid = personalized situation interpretation。Free never calls AI.** 免费层完整解释卦象本身，不结合私人处境生成个性化判断，也不得暗示通用文本已回答具体问题。付费生成只可经 Deep Reading entitlement、风险评估和不可变输入快照进入服务端工作流。

### 1.2 Commercial V2 — deployment-gated 商业能力面

Commercial V2 不阻断 Public SEO V1。当前独立服务端 capability 为 `auth`、`checkout`、`webhookIngestion`、`paidDeepReading`、`reconcile`，依赖及配置必须满足才可启用，默认 fail closed。

- 用户输入为一个与本次起卦锁定的核心问题；背景、选项等可写在同一问题内，不另设生成前背景问卷或 24 字背景门槛。
- 医疗、法律、投资决策及紧急安全风险不得由占卜替代专业支持。需要澄清或不符合资格时不创建付费任务。
- 账号支持 Google OAuth / Email Magic Link（依部署能力）；完成正式保存的读卦记录进入账户历史。不存在独立本地 History 产品。
- 四种正式方法统一支持 Deep Reading；有效锁定问题、完整并经校验的确定性卦象、账户归属、风险、可用次数与 capability 为共同准入条件。
- 1 / 3 / 5 次一次性次数包，当前服务器目录 USD 2.99 / 6.99 / 9.99，付款成功起 12 个月有效；实际展示及 Provider mapping 以服务端目录及部署验收为准。
- 任务、预留、审核、交付、失败释放、退款与支付账本均由服务端控制。隐私删除、风控、限流、支持及监控遵循当前实施与正式运行手册。
- 生产开启仍须完成相应安全、支付、AI、持久化和真实账户验收；代码合并不等于线上商业能力可用。

### 1.3 P0 Deep Reading 商品合同

- 免费内容完整解释卦象，不调用 AI，不将一般解释冒充用户个人处境的答案。付费价值是结合本次问题、卦象与真实依据的个性化解释，而非固定字数或模块数量。
- 核心问题锁定点：铜钱第一掷、蓍草第一变、梅花确认并起卦、手动两种模式提交完整卦象时。锁定后不可改变问题；新问题必须新起一卦。
- 未填写问题的已完成卦只能免费解读，入口先提示重新起卦，不以登录或购买作为补救。当前付费问题合同：含 CJK 字符的文本去空白、标点、符号后至少 2 个有效 code point，其他文本 trim 后至少 8 个 code point；最多 1000 字符。长度合格不等于语义合格，仍须风险检查。
- 当前请求仅包含 locale；服务从已保存且属于本人账户的起卦恢复锁定问题和经完整性校验的确定性卦象。加密 `deep-reading-context-v2` 快照包含问题、scene、方法/版本、facts、locale、知识及风险版本/结果与时间；不再依赖旧背景问卷或 72 小时 question lock。
- 模型接收本次锁定问题、确定性 facts、locale 和依据 bundle；不得凭空编造用户背景。报告 `deep-reading-v3` 包含 directAnswer、whyThisReading、whatMattersMost、whatToDoNext、uncertaintyAndBoundaries、interpretiveBasisReferences、disclaimer。证据 ID 必须真实、属于该卦和实际动爻范围；乾坤全动可引用独立用九/用六依据。
- 英文正文/要点及免责下限 80/20；简体中文 40/10；具体上下限以 `src/domain/generation/deep-reading-contract.ts` 为准，生成及落库均按 locale 校验并由 Reviewer 审核。报告界面保留完整正文、展示依据及免责声明，不混入未本地化知识库文本挤占正文。
- 每次符合资格的生成预留一次；成功交付后正式扣除，失败或超时释放。5 分钟服务端 deadline、幂等任务、同卦单一活跃任务、用户限流和租约由服务端执行。页面重载恢复正在生成的任务，余额以服务端为准；轮询有边界。
- 未完成且无活跃任务、经资格检查后，可切换 locale 重试；新快照、新任务、预留和新旧 Hash 审计关联在同一事务中建立，锁定问题与卦象保持不变。已交付报告优先返回，不重新生成或扣费。
- 四法完成后使用统一 `/readings/choice?session=…`；`/readings/result` 是免费页，`/readings/deep` 是深度解读页，均按确切 session 解析。Free 无需登录，Deep 必须登录、保存及通过所有资格门禁。已交付历史记录在 My Readings 直接进入报告。历史只读兼容严格限于已验证组合（见 [#148 报告](reports/2026-12-07-historical-deep-reading-readonly.md)）。
- 付款返回按当前账户匹配的订单权威 paid 状态确认，临时失败保留上下文，明确不可重试的 checkout 终态允许新购买。支付和退款资金合同以 [运行手册](PAYMENT_CLOSEOUT_RUNBOOK.md) 为准。

### 1.4 本轮收口和明确延期

PR #152 的独立 Audit 2 已在确切候选上 FINAL PASS，合并代码为 `3fe151a6`。详见 [最终裁决](https://github.com/pyxm1618/quickiching/pull/152#issuecomment-7645686241)；该裁决仅限代码合并，不代表真实生产 Provider 端到端、模型语义质量或完整视觉验收。

继续保留的六项延期：每日一次 Cron、跨独立 WebView/设备 Magic Link 恢复、临时预留退款申请重新筛查政策、Deep Reading 专属 Lighthouse 门禁、历史分页、剩余非阻断 UI/移动端性能。长期未付款归档截止策略尚待 Owner 决策；不因单次 not_found 或订单年龄永久丢失恢复资格。

---

## 2. Public SEO V1 信息架构

### 2.1 Canonical URLs

- `/` — primary intent: `i ching online`
- `/methods/three-coin` — `i ching coin` / `three coin i ching` / `i ching coin toss` cluster
- `/methods/yarrow-stalks` — yarrow stalk cluster
- `/methods/mei-hua-yi-shu` — mei hua / plum blossom cluster
- `/methods/manual-cast` — deterministic manual input cluster
- `/guides/how-to-ask-the-i-ching`
- `/guides/changing-lines`
- `/guides/primary-relating-hexagrams`
- `/hexagrams` — 64 Hexagrams Hub
- `/hexagrams/[fixed-slug]` — 64 fixed entity pages with six line anchors
- `/zh` — 简体中文首页
- `/zh/methods/*` — 对应 4 个公开方法页
- `/zh/guides/*` — 对应 3 个公开指南页
- `/zh/hexagrams` — 简体中文六十四卦目录
- `/zh/hexagrams/[fixed-slug]` — 64 个简体中文卦象详情页
- `/readings/choice`、`/readings/result`、`/readings/deep`、`/my-readings`、`/account`、`/signin`、`/signup`、`/pricing` 及对应 `/zh` 路径 — 非索引业务/工具面，不进入 sitemap。帮助、关于、隐私、条款及可接受使用政策为非索引双语 Info 页面。

等价的英文/中文页面使用 self-canonical、双向 `hreflang` 和 `x-default`；英中公开 SEO 页面按路由注册表提供一一对应的 canonical 与双向 `hreflang`。

原则：**One primary intent = one canonical URL**，不是 one keyword = one URL。

旧近义 URL 必须通过相关 301/308 迁移到上述 canonical，不制造重复内容，也不统一跳首页。

### 2.2 首页固定 TDH

Title:

`I Ching Online — Free Hexagram Reading | Quick I Ching`

Meta Description:

`Use the I Ching online with Three-Coin, Yarrow Stalk, Mei Hua Yi Shu, or Manual Cast. See changing lines and get a free grounded interpretation.`

H1:

`I Ching Online — Cast Your Hexagram`

### 2.3 首页内容顺序

首页采用单一三枚铜钱仪式入口，含正式标题、Question-first / 确认 / 起爻状态、共享导航和公开起卦指南及示例。Other Methods 和 Info 由导航体系统一承载；完成起卦进入独立 Result Choice / Free / Deep 路由。首页不以 Pricing、Preview、Coming Soon 或商业状态说明为主要内容。

### 2.4 方法页

每个方法页保留独立 SEO 信息、真实原理与描述性内链。Three-Coin 方法详情是解释与首页正式起卦 CTA，不另设重复起卦实现；其余三法使用各自正式工具。

---

## 3. Public V1 领域规则

### 3.1 Three Coin

- yang/head = 3；yin/tail = 2
- 每次三枚，得到 6/7/8/9
- 六次起卦，bottom-to-top
- 6 / 9 为 moving lines
- 所有方法共享同一 King Wen mapping / primary / relating 计算
- 正式浏览器随机源使用 Web Crypto，不使用 `Math.random()`
- 已产生单爻不可单独编辑；New reading 清空整次浏览器会话

### 3.2 Yarrow Stalk

Public V1 使用 `yarrow-zhu-xi-digital-v2`：

- 49 working stalks
- 三变成一爻，18 changes 成一卦
- 每一步保留分堆、挂一、两边以四计余数和 ending stalks 的 conservation 证据
- 数字化概率约定显式固定：第一次移除 5/9 为 3:1；后两次移除 4/8 为 1:1
- 最终 6/7/8/9 概率为 1/16, 5/16, 7/16, 3/16
- 浏览器 sessionStorage 支持 interruption/resume

该数字约定不声称所有实体蓍草分堆习惯具有完全相同的经验随机分布。

### 3.3 Mei Hua Yi Shu

当前版本 `mei-hua-number-moment-classical-v1`（`mei_hua_number_time`），采用《梅花易数》卷一物数占例的数字与时辰规则，而非旧公历年月日时法。

用户选择一个正整数，确认时锁定 UTC 毫秒时间与浏览器 IANA 时区。本地时辰序号子=1（23:00–00:59）至亥=12。上卦=数字除八余数；下卦=时辰序号除八余数；动爻=(数字+时辰序号)除六余数；余数为零分别取八/六。年月日不参与运算。六爻和之卦由共享 King Wen 计算，服务器保存时重新验证。历史 Gregorian `mei_hua_current_time` 只读兼容，不可用于新生成。来源与边界见 [provenance](PUBLIC_SEO_V1_PROVENANCE.md) 与 [算法记录](qa/mei-hua-78/ALGORITHM.md)。

### 3.4 Manual Cast

`manual-cast-v1` 支持输入六爻值，或输入本卦和动爻位置。仅做确定性映射和校验，不随机产生卦象；在提交完整卦象时锁定问题。

---

## 4. Free Basic Interpretation

Public V1 不公开复制未经许可的现代英文 I Ching 译文。

基础解读使用 Quick I Ching 原创简洁文本，只解释一般 hexagram theme 与结构变化，不读取用户私人上下文。

Commercial V2 的付费价值边界：围绕用户明确提交并锁定的核心问题进行有依据的个性化深度解释；不捏造未提交的情境或目标。

---

## 5. Trust / Safety

所有公开 reading 维持：

- reflection, not deterministic prediction
- not medical/legal/financial/safety advice
- 不制造焦虑依赖
- 不鼓励为了追求喜欢的答案不断重复占问

Public V1 Legal / Help 页面描述当前真实状态：临时浏览器会话与 Pending 恢复不构成本地历史；账户历史、支付和 Deep Reading 按实际 capability / provider 状态描述。免费阅读绝不发送 AI 请求；付费问题、快照和 provider 处理规则须完整披露。

---

## 6. SEO / HTTP Launch Gate

Canonical production host：`https://www.quickiching.com`。

要求：

- indexable canonical page = 200
- permanent move = 301/308
- missing route = 404；明确撤下的商业 route 可用 410
- 不存在页面不能统一 307 到首页
- self-canonical
- sitemap 仅包含 canonical + indexable + 200 + 有真实价值的页面
- robots 提供 `https://www.quickiching.com/sitemap.xml`
- IndexNow 使用稳定 key 与 dry-run-first CLI；最终独立审核前禁止 production submit
- initial HTML 必须包含页面 TDH、H1、正文介绍和普通 `<a>` / Next `<Link>` 内链

---

## 7. 当前明确不扩展

Public SEO V1 不为了“完整”而默认启用：

- 未配置并未通过安全门禁的 production AI deep reading
- payment / credits / checkout
- 未配置的 production auth / account / cloud history
- 额外 Liu Yao / Wen Wang Gua / 独立于现行梅花的数字起卦方法 / 每日一卦
- AI chat oracle
- community / subscription / CMS / 英语和简体中文以外的额外语言
- 384 个爻级运行时详情页或 4096 个卦变详情页

---

## 8. Public SEO V1 当前验收合同

只有四种方法都完成真实免费闭环、146 个 indexable URL（73 个英文 + 73 个简体中文）技术 SEO 干净、desktop/mobile 核心路径通过、构建和自动化测试通过，才能标记 `READY FOR FINAL SEO AUDIT`。Question-first 核心问题冻结、免费 AI 零请求、付费快照不可变、风险阻断不预留、失败释放、证据验证和语言一致性均须有需求级门禁证据。

独立最终审核通过前：

- 不提交 Google Search Console
- 不向 Bing 发送 production IndexNow
