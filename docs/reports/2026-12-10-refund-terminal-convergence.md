# 退款终态收敛专项修复与合并后验收方案

基线：Main `465f2724d180edabaa57b8f05e47cc7165cff2e9` / #149。

本报告只交付代码修复和原样本的后续安全验收方案。真实支付、Merchant 退款接受、Provider refund succeeded、订单 refunded、新来源 grant/revoke 各一次及余额 **1 → 2 → 1** 均完整继承；不将这些成果改写为未执行或 Provider 拒绝。本轮没有执行真实退款收敛、支付、退款、迁移、配置修改或主动部署。最终代码 MERGE SAFE 需绑定唯一 PR 的最终 head 和正式 CI；不等于商业闭环已经 PASS。

## 直接根因

实际运行时调用链：

`POST /api/webhooks/waffo → createProductionWaffoWebhookService → 验签并记录 inbox/outbox → startPaymentOutboxWorkflow → dispatchPendingPaymentOutboxStep → createOutboxDispatcher → repository.processInbox`。

原 Main 的 ingestion 与正式 reconciliation 使用 `CloseoutPaymentRepository`，但 durable workflow 实例化了 `PostgresPaymentRepository`。其旧 revoke 更新订单、来源积分及回调状态，记录 `credits_revoked`，却不结算退款 intent。随后的正式 Provider READ 进入共享核心，发现订单已 refunded 而 intent 未结算，返回 `REFUND_ORDER_ALREADY_REFUNDED_WITHOUT_INTENT_SETTLEMENT`。

只读核验原验收库确认：原 refund business eventId 就是正式 Provider refund ID；intent、买家、内部/外部订单、Provider order/payment/product、Test、USD 2.99、签名记录与原 grant/revoke 来源一致。历史 `credits_revoked` 和后续 `refund_settlement_financial_review` 时间线与该调用链直接吻合，不是身份冲突、重复撤销或 Provider 退款失败。

原验收报告及证据位于：

`~/Library/Application Support/Quick I Ching/operations/2026-12-10-p1-refund-fix-final-commercial-acceptance/`。

当前索引的 **143 个文件**已核对 SHA-256/长度，无差异。新增私有只读证据、RED/GREEN、工具链/环境修正记录及正式 PR CI 保存于独立的 `2026-12-10-p1-refund-terminal-convergence/`，不覆写历史。

2026-12-11 接管时原目录已丢失，但原 Git index 与最后不可变快照完整保留。经 Owner 批准，精确恢复原快照至原路径，沿用原 Git 工作区登记并保留原暂存边界；未新建替代 worktree。原 Git 元数据、原会话、暂存/未暂存差量及两组原工件均另行备份于 `2026-12-11-p1-refund-terminal-takeover/`，143 个原证据重新核对仍全部匹配。

原样本的正式 Provider 原响应与新鲜只读不可变快照已在真实结算核心中完成**离线演算**：只使用虚拟 SQL / 未来 lease，计划新增 grant/revoke 和订单写入均为 0，恢复审计引用原 revoke ID 且 `quantityRevoked=0`。真实数据库与 Provider 写入为 0，实际 intent 仍 reconciliation_required；这不是商业收敛执行或 PASS。

## 最小修复与安全边界

- workflow 使用现有 `CloseoutPaymentRepository`，正常退款与 reconciliation 复用结算核心。
- 拒绝明确但无效/未知/跨订单的 intent 关联，不能回退猜测该订单的其他 intent，也不能冻结或结算原失败订单。既有 Provider 控制台空关联路径保持不变。
- webhook 结算不会用缺失的 ticket/refund 字段覆盖已持久化的 Provider 引用。
- 已 revoked 的历史样本只能由正式 Provider READ、当前 reconciliation lease 和完整原始来源证据收敛。不会仅凭 refunded 放行，也不会重新撤销、重新派发或手工补写。
- 在同一事务中收敛 intent、清除该批次的残留 refund lock，并追加 `refund_terminal_recovered`；原订单退款时间、原账本、回调、异常审计及派发计数不改写。
- 对应 review 只允许同一订单/退款 inbox 的原收敛异常按 `open → resolved / resolved_at` 合同处理。当前真实样本的 review 行数为 **0**，只有原异常审计；不能为它制造 review 行，更不能删除异常审计。
- Provider 身份/金额/引用不一致、签名或账本来源缺失、冲突、其他未关闭财务审查、过期竞争 lease 等均继续 fail-closed。Provider write fence、reconciliation cap、签名/幂等/不可变性门禁均未修改。

## RED / GREEN

新增 PostgreSQL 回归直接执行 `dispatchPendingPaymentOutboxStep`，不 mock repository 或 outbox dispatcher；仅使用 runner 创建的本机临时 PostgreSQL、合成 RSA 签名及隔离 Provider 边界替身，没有真实 Provider 请求或新 Waffo Test 样本。

- RED：生产源码保持指定 Main，实际 consumer 重现 intent processing；回调先赢及并发也重现 reconciliation_required。旧真实 consumer 生成的 revoked 账本不能恢复 intent。原有 26 个 PostgreSQL suites 继续通过。
- GREEN：正常 succeeded/failed、reconciliation 先于 webhook、webhook 在 Provider READ 期间先赢、并发、已 refunded/revoked 且 intent processing/quarantined 的恢复、恢复幂等和并发 lease、原来源完整保留、匹配 review 关闭、不完整/冲突证据拒绝，以及原不可变性防护均通过。
- 最后关联差量 RED：同一实际入口新增 unknown / malformed / foreign 三项回归，原结算 authority 未改时 **3 failed / 215 passed**；明确错误关联会错误结算当前 intent 或改写跨订单的原失败来源。
- 最后差量 GREEN：恢复的原修复源码及回归文件与中断前记录的 SHA-256 一致；仅补跑直接受影响的 **3 suites / 55 tests PASS**，其中实际 workflow 入口 **46 tests PASS**，并验证既有合法关联与 Provider 控制台空关联退款合同。只使用隔离本机 PostgreSQL 与 Provider 替身，原生产源码无需重写。
- 继承上轮 **27 suites / 215 tests PASS**。新增三项关联回归后的完整 **27 suites / 218 tests** 由唯一 PR 的正式 CI 执行；最终 PASS 和 MERGE SAFE 绑定该 PR 最终 head 与正式门禁，不把未执行的完整本地回归写成 PASS。
- 全量单测：**183 suites / 1415 tests PASS**；专项单测 **19 suites / 140 tests PASS**；script contracts **160 PASS**；lint、typecheck、依赖安全回归 PASS。正式 PR CI 仍是最终合并裁决的必要依据。
- 初次本机 socket 路径过长、测试工件校准及时间戳类型修正记录均保留；没有为通过测试解除不可变性 trigger 或改动任何生产/CI 安全基线。
- 中断前最后一次 PostgreSQL 运行在创建测试库时因 `No space left on device` 停止，并非关联回归 GREEN。其已通过的单测、专项单测、lint、typecheck、script contracts 和安全回归与恢复源码哈希匹配，直接继承；本次只补齐必要差量及正式 PR CI。

## 合并后：仅对原退款样本的安全收敛验收

**只绑定原订单 `cfc5b0fe-6fbe-404f-8933-c724290f51cf` 与 intent `eab77549-8a4b-463d-9dbe-f98f8c41fb95`。本方案未执行；等待 Owner 合并及批准后续运行窗口。**

1. **发布准入。** 确认唯一 PR 由 Owner 合并、合并 Main CI PASS，并确认 Owner 管理的既有 Staging 发布实际服务该修复 SHA。沿用既有项目/域名/配置；不主动部署，不解除历史停止或派发栅栏。
2. **只读前置证据。** 复用原受保护连接并在 `BEGIN READ ONLY` 下确认同一 project/branch/endpoint/database/role。重新只读核验同一订单、intent、ticket/refund、原签名回调的 hash/eventId/关联、原 grant/revoke IDs、批次、原失败 intent 和原来源。正式 Merchant Provider READ 须唯一且严格匹配，ticket/refund 均 succeeded；不发起 mutation。当前已成功退款的证据全部继承，不重新支付或退款。
3. **执行条件。** 原 intent 仍 attempt=1 / confirmed，审批和 dispatch 记录在，reconciliation cap 未耗尽且无活动竞争 lease。现有 selector 把 `next_reconcile_at=null` 视为可领取；**不需要也不允许手工重排、重置 attempt 或解除隔离记录**。若不满足，停止而非修改数据库。
4. **限制既有 sweep 的影响面。** 执行前只读确认唯一可领取 refund candidate 就是本 intent；其余 outbox、payment recovery、过期 checkout、timeout/reservation/workflow cleanup 均无待执行工作。有任何额外候选或未知身份就停止，不借全局 sweep 处理其他问题。
5. **一次正式运行。** 只有 Owner 批准后，才通过既有鉴权 `/api/internal/reconcile` 运行一次，保存真实 HTTP 状态、request ID、业务响应与 Runtime 证据。不要调用 `/dispatch`，不要 replay 原回调，不把 CLI exit=0 或空日志当作成功。
6. **只读验收。** intent 必须最终 succeeded，Provider ticket/refund 引用匹配原正式证据，next/lease 清空，attempt 仍 1；订单仍 refunded 且原 refundedAt 不变。新来源 total=1 / available=reserved=consumed=0 / revoked=1，原 grant/revoke IDs、数量和条数均不变；原来源 available=1 / revoked=0，原失败 intent 状态、错误、attempt 和停止栅栏不变；余额仍 1。
7. **审计与幂等。** 只新增一次有原来源 IDs/hash/Provider 引用、`quantityRevoked=0` 的恢复审计，原异常审计仍存在。若原 review 确为 0，之后仍为 0；若存在精确匹配的异常行，只关闭该行并保留 reason/history。通过随后的正常只读观察确认终态稳定；若需额外正式 replay 验收，须另获 Owner 授权并再次证明无其他 sweep 工作，不自动重跑。

**停止条件：** 证据缺失/冲突、多条 Provider 记录、金额/币种/身份不一致、额外候选、cap 或 lease 不满足、请求结果未知、任何第二次派发/撤销迹象。保持原资金成功事实和历史证据，商业闭环继续 BLOCKED；不 reset、不手改数据库、不制造新样本、不处理 P2。
