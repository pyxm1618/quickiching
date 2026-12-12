# Quick I Ching — Documentation and repository tools

Runtime baseline reviewed: 2026-12-12, merged Main `3fe151a62b847bc540cad2daa597777b8c40b249` (PR [#152](https://github.com/pyxm1618/quickiching/pull/152)). This index distinguishes current contracts from immutable historical evidence. Implementation and executable configuration control runtime; a historical PASS, FAIL or deployment record applies only to its recorded candidate/environment.

## Current references

| Document | Purpose |
|---|---|
| [Root README](../README.md) | Product, architecture, stack, local verification and release entrypoint |
| [PRD](PRD.md) | Current product, four casting methods, Free/Deep, account, eligibility, deferrals |
| [Technical design](技术设计文档.md) | Runtime/data flow, versions, persistence, workflow, payment and quality gates |
| [Payment operations](PAYMENT_CLOSEOUT_RUNBOOK.md) | Authority, reconciliation, refund operator separation and one-shot write fence |
| [Public casting and content provenance](PUBLIC_SEO_V1_PROVENANCE.md) | Current calculation conventions, ownership and SEO source boundaries |
| [Classical provenance](PUBLIC_READING_CLASSICAL_PROVENANCE.md) | Fixed classical source records, original verification and use-line distinction |
| [Navigation / Surface Authority](architecture/navigation-surface-authority.md) | Frozen navigation authority and implementation cross-reference |
| [Number + local hour method](qa/mei-hua-78/ALGORITHM.md) | Adopted formula, source and version; active algorithm cross-checked against code |

Bilingual public documentation: Help, About, Privacy, Terms and Acceptable Use under `src/app/(default)/` and `src/app/(localized)/zh/`. Public routes and indexability are owned by `src/i18n/routes.ts`, not by the list of historical screenshots. Server capability flags and environment requirements live in `src/server/capabilities.ts` and `.env.example` (names/examples only).

## Design specifications and historical verification

Preserve the original visual intent, assets, source hashes, dated decisions and observed evidence. These are not live release instructions; any conflicting earlier runtime descriptions are superseded by the current PRD/technical implementation and later recorded decisions.

- [Three-Coin redesign](THREE_COIN_EXPERIENCE_REDESIGN.md) and [original technical specification](THREE_COIN_EXPERIENCE_TECHNICAL_DESIGN.md): original approved scope and visual/motion intent, with current runtime cross-references.
- [Ritual visual design, typography, motion and asset evidence](design/ritual-redesign/): design handoff plus historic QA/capture/measurement records.
- [Hexagram detail delivery and QA](design/hexagram-detail/): approved material provenance, geometry and historic PR #70 records.
- [Scene navigation visual evidence](design/scene-navigation/): historic PR #76 integrations, source measurements and snapshots; #153 partner additions are later runtime changes.
- [Performance records](performance/): historic PR #76 data and **retained active accepted home-mobile baseline**. Do not delete or overwrite the baseline used by automated gates.
- [Account UI acceptance](qa/account-ui/acceptance.md), [Mei Hua #78 QA](qa/mei-hua-78/VERIFICATION.md), [#78 file inventory](qa/mei-hua-78/CHANGED_FILES.md), and [other QA evidence](qa/): snapshots, logs, figures and verification records at the recorded historical SHAs. The adopted Mei Hua algorithm is separately linked above.
- [Reports](reports/): original #76 business/provider evidence, #148 historical report compatibility and #150 refund terminal convergence. Their original test outcomes are not re-dated or upgraded to current production acceptance.
- [Historical implementation plans](superpowers/plans/): original task plans, not active task queues.
- [English knowledge semantic audit](../src/domain/public-reading/knowledge-detail-semantic-audit.md): PR #69 historical content audit.

## PR #152 code closeout (not live commercial acceptance)

[Original independent Audit 2](https://github.com/pyxm1618/quickiching/pull/152#issuecomment-7643950238), [G-04 archive / original 21 items](https://github.com/pyxm1618/quickiching/pull/152#issuecomment-7644364764), [final limited re-audit](https://github.com/pyxm1618/quickiching/pull/152#issuecomment-7645686241), [19/19 exact-head CI](https://github.com/pyxm1618/quickiching/actions/runs/48931745759), [merged Main CI](https://github.com/pyxm1618/quickiching/actions/runs/48938266786).

Six explicitly deferred items: daily Cron frequency, cross-WebView/device Magic Link recovery, refund recovery after transient reserved credits, dedicated authenticated Deep Reading Lighthouse gate, history pagination, remaining non-blocking UI/mobile performance. Long-term unpaid archival cutoff also requires Owner policy. Do not infer real production payment/refund, live model semantic or complete visual acceptance from code-merge evidence.

## Scripts

`package.json`, `.github/workflows/ci.yml`, the staging/operations workflows and their script imports are authoritative. Keep formal CI selectors, security/secret/migration/DB checks, all active browser/lifecycle/SEO/performance gates, their QA fixtures, and reusable asset/source generation tools. In particular, a script containing “audit”, “QA”, “capture”, or “fixture” is not automatically temporary. The real provider semantic evaluation is a separately authorized manual tool; it is not a routine CI command. Never invoke a real provider/payment/refund or deployment merely to verify documentation.

### Retired one-off scripts

The following executable files were retired from the active tree. The review checked package/config/workflow/script references and their historical use. Original QA reports, logs, pictures and Git history remain intact; if reproducing an old report, use its original pinned checkout and the corresponding historical tool, not a current runtime assumption.

- [scripts/ritual-capture.mjs](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/scripts/ritual-capture.mjs) — historical seven-state screenshot/difference harness; current reusable browser and visual gates are retained.
- [scripts/ritual-state-capture.mjs](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/scripts/ritual-state-capture.mjs) — historical seven-state screenshot/difference harness; current reusable browser and visual gates are retained.
- [scripts/ritual-image-compare.py](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/scripts/ritual-image-compare.py) — historical seven-state screenshot/difference harness; current reusable browser and visual gates are retained.
- [scripts/performance-closeout-audit.mjs](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/scripts/performance-closeout-audit.mjs) — historical PR #76 ad hoc performance harness; current targets and gates are in config/performance-gates.json and scripts/ci/lighthouse-gate.mjs.
- [docs/qa/account-ui/action-checks.py](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/docs/qa/account-ui/action-checks.py) — historical local Chrome/Playwright account fixture, replaced for current validation by formal Account/Auth lifecycle gates.
- [docs/qa/account-ui/browser-checks.py](https://github.com/pyxm1618/quickiching/blob/3fe151a62b847bc540cad2daa597777b8c40b249/docs/qa/account-ui/browser-checks.py) — historical local Chrome/Playwright account fixture, replaced for current validation by formal Account/Auth lifecycle gates.

Do not remove retained CI/operations tooling just because it was introduced during an audit. Run only the commands appropriate to the current task and evidence boundary.
