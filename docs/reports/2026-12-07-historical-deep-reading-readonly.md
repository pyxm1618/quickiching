# 历史 Deep Reading 只读缺陷专项修复

日期：2026-12-07 UTC / 2026-12-08 上海。
基线：最新合格 Main `0a437f1f24ea7fcd1d4751184bce4b5d97b6b3a6`。
继承正式 [Main push CI](https://github.com/pyxm1618/quickiching/actions/runs/47729355172) 及 [最新定时 CI](https://github.com/pyxm1618/quickiching/actions/runs/47831506954) SUCCESS。

## 独立确认与证据边界

完整读取 P1 remaining acceptance 的 `CLOSEOUT.md`、原 v3 对账、认证回访失败及观察纠正记录，并核对原 [真实供应商验收](2026-10-31-reading-real-provider-e2e.md) 和实际部署合同 `572f76d58f77e7409a45780707593c4d0fb85ca3`。

对固定 Staging、原账户的两次查询均校验真实服务器 project/branch/endpoint/database/role，并使用 `BEGIN READ ONLY`。原真实报告仍为 `deep-reading-v3` / `mei_hua_current_time` / `mei-hua-gregorian-current-time-v2`，本卦 2、动爻 2、之卦 7、六爻 `[8,6,8,8,8,8]`；job completed、review pass、reservation consumed。

原正文按正式 Schema 解析后的 SHA-256 两次均为：

`ea82597047aa0c1f843287b6fc54f180c54ed1e227b5aec7f8da9a7d8c8227ea`

密文/IV/tag/密钥版本组合摘要、原快照哈希摘要、报告完整性字段摘要及业务计数前后相同。原账户仍有 8 条 v2 + 1 条真实 v3 报告，可用积分仍为 0；全批次账面 available=6 包含过期批次，不能冒称当前可用积分。

独立代码复现定位到：合法历史 AES-GCM 解密之后，当前 active Schema 分别拒绝 `castMethod` 和 `facts.method`；服务及页面加载器抛出 `DEEP_READING_SNAPSHOT_INVALID`。此外，当前 History 过滤旧方法、v2 报告的读映射被撤除；只放开解密仍会让旧方法落入前端三硬币默认分支。

**边界：**线上原认证 GET 500 及 request ID 继承原证据，不冒称取得服务器堆栈。原运行时加密/完整性密钥本地不可用，未以 sensitive 占位符解密、绕过密钥权限或声称验证了线上原快照 MAC。加密、AAD、MAC、合同解析及读取回归在隔离环境用明确标注的合成合同样本验证；真实正文和密文只在授权只读查询内存中处理，未导出。

## 最小修复范围

- 单独的存量读合同仅支持两个有合同及实际数据证据的组合：
  - context-v2 + 历史 Gregorian 当前时间梅花 v2 + 已交付 report-v3；
  - context-v1 + three-coin-v1 + 已交付 report-v2。
- 当前 active 快照、确定性事实、起卦方法/版本及生成报告 Schema **字节未改**。生成解密入口仍必须通过 active Schema；request/workflow 不使用存量读入口。
- 历史读取保留 AES-GCM、密钥版本、casting-ID AAD、原 keyed snapshot hash，并核对历史快照与原密封卦象/方法/版本。缺失快照、替换成当前方法、篡改或非法合同继续拒绝。
- PostgreSQL My Readings 仅增加已交付、已验证的必要旧方法范围；当前四法不额外读取报告正文。内存模式没有历史加密合同数据证据，不伪造快照扩大支持。
- 历史 Choice/Free/Deep 使用只读呈现，不进入当前方法生成/保存/扣分客户端。明确显示原方法与快照、算法、报告版本；保留 v2 全部四条 tensions、五条 signals 及原文本，不把 v2 改称 v3。
- 不实现 commercial-reading-v1 或任意历史版本回退，不恢复旧起卦方法、旧问卷或旧生成能力。

## RED / GREEN

业务代码尚未修改时，新增的 19 项合同回归在合格 Main 上得到 **RED：4 FAIL / 15 PASS**：

| 真实缺陷对应回归 | Main RED | 修复 GREEN |
| --- | --- | --- |
| 历史 v3 服务重新读取 | `DEEP_READING_SNAPSHOT_INVALID` | completed，原问题/方法/版本/报告保留 |
| 所属用户 My Readings | 旧方法被过滤，0 条 | 原方法及六爻正常出现 |
| 所属用户页面加载器 | `DEEP_READING_SNAPSHOT_INVALID` | 原密文解密、原 MAC 验证及原报告恢复 |
| 已交付 v2 配原 v1 快照 | GET 500 | GET 200，明确原 report-v2 |

最终专项扩展至 30 项：重复 GET、只读 Free/Deep/Choice、跨账户 404、未认证 401、软删除 404、ciphertext/tag/MAC/key-version 篡改、错误密钥、AAD、缺失快照、当前方法替换、合法加密且 MAC 匹配的非法历史数据、报告与密封卦象矛盾、当前生成继续拒绝旧合同，全部 PASS。

真实临时 PostgreSQL 中，两类已交付历史样本均在 `READ ONLY` 事务重复读取；原报告、快照、密文、卦象、job、reservation、batch、ledger、workflow 的完整行与计数前后完全一致。数据库拒绝快照 UPDATE 的不可变门禁保留，错误存量 MAC 仍拒绝。

最终本地验证（Node 22.23.2 / Bun 1.3.14 / PostgreSQL 16.10）：

- 全量单元：182 文件 / 1372 测试 PASS。
- 真实临时 PostgreSQL：26 文件 / 172 测试 PASS，含当前四法及 Deep Reading 预留、幂等、审核、失败释放、超时流程。
- Node 脚本合同：160 PASS。
- typecheck、lint、production build、diff hygiene PASS；lint 保留 5 条既有非本次文件的 image warnings。
- 正式 PR CI 必须成功后才作 **MERGE SAFE** 裁决；实际 run/head/check 结果在 PR 收口记录中绑定，不用 Main CI 代替本 PR CI。

所有 RED、早期夹具/本地并行执行失败及最终 GREEN 原件保留于受保护的本地目录：
`~/Library/Application Support/Quick I Ching/operations/2026-12-07-history-deep-reading-readonly/`。

## 停点与继承

实际业务 SQL 写入、AI 生成、积分扣除、真实支付/退款、数据库迁移、配置修改、部署均为 **0**；临时测试库按既有测试脚本建立，不迁移 Staging/Production。支付、退款、部署机制、CI 配置及既有恢复/P0/Staging 验收成果未改。

仅提交修复 PR，等待 Owner 合并；不主动部署或合并。未部署时不声称线上原报告已恢复回访，正式激活后的原账户列表/GET/reload 回访仍待执行。本裁决仅覆盖代码合并安全，不替代原 P1 商业闭环放行。

## 合并前补充：混合历史记录的逐条隔离（2026-12-08）

Owner 认可主体修复后，仅补充核对同账户混合记录。初版 `b254c0ab` 确有列表回归：一条历史快照解密或校验失败，在 `loadMyReadings` 的逐条映射中抛错，导致其他合法记录也无法展示。新增的唯一混合记录回归先得到 RED：`DEEP_READING_SNAPSHOT_INVALID`。

最小增量仅在历史列表的逐条验证中隔离已知的解密、完整性、密封事实及报告合同失败：略过该条目，继续展示其他验证通过的记录。原验证调用全部保留，无未验证数据回退；数据库故障和非预期异常继续抛出。报告 GET、详情页、密码学、历史/active Schema、所有权及生成路径均未修改；异常报告仍拒绝访问。原有报告与卦象矛盾测试的 GET 500 断言保留，仅将列表预期改为排除该项。

一个新增测试使用同一账户的两条合法历史记录夹一条异常记录，分别覆盖损坏密文、未知密钥版本、错误 MAC、合法加密/MAC 下的非法快照合同及非法报告合同：两条合法记录的顺序、方法、问题、六爻/卦象保持不变；异常条目不出现，其 GET 仍 500、Deep 页面仍拒绝；所有行不变，无业务写入或 workflow 启动。

补充本地 GREEN：历史专项 31 项、原 loader 11 项、原生成隔离 3 项，合计 3 文件 / 45 PASS；独立 typecheck、变更文件 lint、diff hygiene PASS。上文全量与业务验收成果继承，不重新规划或扩展整改；新 head 的正式 PR CI 与重新签发的 MERGE SAFE 另在原 PR #148 收口评论中绑定，不能用初版 CI 替代。未另建 PR、未合并或部署。
