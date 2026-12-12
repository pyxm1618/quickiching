# Quick I Ching

Quick I Ching is a production **I Ching online** application with four casting methods, bilingual English / Simplified Chinese public reading content, free hexagram interpretation, and capability-gated account, credit, checkout, and Deep Reading features.

**Live website:** https://www.quickiching.com

## What Quick I Ching does

- Cast an I Ching reading with the Three-Coin, Yarrow Stalk, Mei Hua Yi Shu, or Manual Cast method.
- Show the complete six-line hexagram, primary hexagram, changing lines, and relating hexagram when moving lines exist.
- Provide an original free basic interpretation of the cast without sending the free reading to an AI provider.
- Publish guides plus a 64-hexagram reference library in English and Simplified Chinese.
- Provide account-backed My Readings, one-time Deep Reading credit packs, checkout, and personalized Deep Reading surfaces when their production capabilities are enabled.

## Public casting methods

1. `/` — Three-Coin Method; `/methods/three-coin` is the explanatory SEO page and links to the single casting entry
2. `/methods/yarrow-stalks` — Yarrow Stalk Method
3. `/methods/mei-hua-yi-shu` — Mei Hua Yi Shu, classical object-number plus local double-hour convention
4. `/methods/manual-cast` — deterministic Manual Cast

All four free methods use the same shared King Wen mapping and primary / relating hexagram computation. Mei Hua seals the chosen positive integer, confirmation instant and IANA time zone; year/month/day are not arithmetic inputs. The retired Gregorian current-time method is not a new-cast option. Manual Cast accepts either six line values or a primary hexagram plus changing-line positions.

The free interpretation explains the cast itself. It does not use the user's private situation as model input and does not require sign-in, payment, credits, a production database, or an AI request.

## Public knowledge and SEO surfaces

English public content includes:

- `/`
- four casting-method pages
- three I Ching guides
- `/hexagrams`
- 64 fixed hexagram detail pages

Simplified Chinese provides an equivalent public set under `/zh`.

The route registry currently exposes **73 English + 73 Simplified Chinese indexable URLs = 146 canonical indexable URLs**. Equivalent English / Chinese pages emit canonical and bidirectional `hreflang` metadata.

The canonical production host is:

`https://www.quickiching.com`

Homepage primary search intent:

`i ching online`

Legacy near-synonym routes use permanent redirects to the relevant canonical page rather than creating duplicate doorway pages.

Commercial, account, reading-result, and other private utility surfaces are excluded from the public SEO sitemap or marked non-indexable as appropriate.

## Reading and account surfaces

- `/readings/choice?session=…` is the shared completion choice; `/readings/result?session=…` is Free Reading and `/readings/deep?session=…` is Deep Reading. Each resolves the exact cast identity and has a Simplified Chinese counterpart under `/zh`.
- Free Reading is available without authentication. In-progress method state uses sessionStorage; a verified completed-but-not-yet-saved cast uses exact-ID localStorage with a 60-minute TTL, not a browser history product.
- `/my-readings` is authenticated account-backed history; delivered paid reports are labelled and link directly to their Deep Reading.
- Account, sign-in, pricing, purchase-return, and reading-management surfaces have English and Simplified Chinese counterparts where implemented.
- The former browser-only `/history` description is no longer the current account-history model.

## Deep Reading

Deep Reading is the paid, question-aware interpretation product. It connects the locked core question (including any situation details entered in that question) to the exact cast and cited I Ching source material. There is no separate context-enrichment questionnaire in the current generation request.

All four current methods share the same eligibility contract: a valid locked question, complete verified deterministic cast facts, persisted ownership, risk clearance, one available credit, and enabled commercial capabilities. Question locking occurs at the first toss (Three-Coin), first change (Yarrow Stalk), Confirm & Cast (Mei Hua), or submission of the completed hexagram (both Manual Cast modes). A cast without a question is free-only; a new question requires a new cast.

The active encrypted input snapshot is `deep-reading-context-v2` and newly generated reports are `deep-reading-v3`. For questions containing CJK characters, the validator requires at least two non-whitespace/non-punctuation/non-symbol code points; otherwise at least eight trimmed code points are required, subject to the 1,000-character limit. English and Simplified Chinese generation have locale-specific schema and reviewer validation. The result displays interpretive evidence references and a disclaimer.

Generation, review, delivery, and credit consumption are server-authoritative. An active generation is restored after reload; failed or timed-out work releases the reservation. A failed attempt may retry in another language only before delivery and without an active job, preserving the locked question, facts and audit lineage. A delivered report is returned without regeneration or a second debit. Only explicitly supported historical reports are readable, including the two read-only combinations documented in [historical compatibility](docs/reports/2026-12-07-historical-deep-reading-readonly.md).

Production availability is controlled by server-side capability resolution. Implementation and green CI are not proof of live provider availability or semantic quality.

## Pricing and payments

Quick I Ching implements one-time Deep Reading credit packs and a formal pricing / purchase flow.

Checkout availability is capability-gated. When checkout is disabled or its required provider configuration is invalid, the product remains unavailable rather than falling back to an unsafe payment path.

Waffo is the approved payment integration for the current one-time credit-pack implementation (1 / 3 / 5 credits; see the server catalog). Provider payment state, amount, currency, entitlement grant, refund eligibility, and refund settlement remain server-authoritative. The return page confirms only the authenticated matching paid order, not an increase in balance. Missed-payment recovery rotates unresolved orders, including timeouts and not_found, rather than closing them on an arbitrary age threshold; refund decisions and one-shot Merchant dispatch remain separate.

Operational payment rules are documented in `docs/PAYMENT_CLOSEOUT_RUNBOOK.md`.

## Trust and safety

Public readings are framed as reflection rather than deterministic prediction and are not medical, legal, financial, or safety advice.

Risk checks and commercial eligibility are handled before paid generation. A blocked or invalid-question Deep Reading must not create a generation job or consume a credit. Account deletion erases question/report content and authentication records, redacts refund reasons and retains necessary pseudonymous financial/audit records under the privacy policy.

## Domain architecture

Shared pure casting logic lives under `src/domain/casting`, including:

- Three-Coin
- Yarrow Stalk
- Mei Hua Yi Shu
- shared hexagram computation
- King Wen mapping

Browser randomness is adapted through Web Crypto rather than `Math.random()`.

Original free interpretation content lives under `src/domain/interpretation`.

Casting-algorithm and content provenance are documented in:

- `docs/PUBLIC_SEO_V1_PROVENANCE.md`
- `docs/PUBLIC_READING_CLASSICAL_PROVENANCE.md`

## Stack

- Bun 1.3.14
- Next.js 15.5.29 App Router
- React 19.0.8
- TypeScript
- Tailwind CSS v4
- Vitest
- Better Auth 1.7.25
- Drizzle ORM 0.45.x + PostgreSQL
- Waffo Pancake TS 0.19.1
- Vercel Workflow 4.8.5
- AI SDK 7.0.77, Resend 6.22.0, Three.js 0.186.x

## Deployment and capability model

Vercel is the production deployment target.

`vercel.json` enables automatic Git deployments for `main` only; `staging` and all other branches are disabled. It installs with Bun 1.3.14 using the frozen lockfile, builds with `bun run build`, and schedules `/api/internal/reconcile` daily.

Staging uses the existing controlled release mechanisms: `CI / Staging deploy` in `.github/workflows/ci.yml` runs only after `CI / Required` succeeds on a push to `staging` and deploys that exact SHA; `.github/workflows/staging-manual-deploy.yml` accepts an explicitly selected full 40-character commit SHA. Both target the separate `quickiching-staging` project and `https://staging.quickiching.com`. Their Vercel Production deployment target belongs to that Staging project, not the live Production project. Production remains on the `quickiching` project at `https://www.quickiching.com`; these documents do not change either environment or authorize a deployment.

Commercial production behavior is controlled by the server-side capability system in `src/server/capabilities.ts`.

Current commercial capabilities are:

- `auth`
- `checkout`
- `webhookIngestion`
- `paidDeepReading`
- `reconcile`

Missing, disabled, or invalid capability requirements fail closed.

## Local verification

```bash
bun install --frozen-lockfile
bun run lint
bun run typecheck
bun run test
# PostgreSQL 16 executables (initdb, pg_ctl, createdb) must be on PATH; the script creates and removes its own isolated databases:
bun run test:postgres:serial
bun run build
bun run verify:classical-sources
bun run indexnow
```

`bun run indexnow` is dry-run first. Production submission should only be used under the repository's release and audit controls.

CI selects targeted database, reading/lifecycle, navigation, localized browser, public SEO, account/info, payment/refund, security, hexagram and performance gates based on actual changed files. Do not treat a skipped gate as a pass. The daily reconcile schedule and known deferred work are documented in the [current product and technical references](docs/README.md).

## Sources of truth

See the [documentation and script index](docs/README.md) for current contracts, historical specifications/evidence and retired local tools. Historical reports are not current release instructions.

- Product requirements: `docs/PRD.md`
- Technical design: `docs/技术设计文档.md`
- Localized public route registry: `src/i18n/routes.ts`
- Commercial capability resolution: `src/server/capabilities.ts`
- Payment operations: `docs/PAYMENT_CLOSEOUT_RUNBOOK.md`
- Public casting provenance: `docs/PUBLIC_SEO_V1_PROVENANCE.md`
- Classical reading provenance: `docs/PUBLIC_READING_CLASSICAL_PROVENANCE.md`
- Dependency versions and scripts: `package.json`
- Production deployment contract: `vercel.json`
- CI gates: `.github/workflows/ci.yml`

Executable configuration and current code control live runtime behavior. Product and technical documents define the intended contracts but do not override current capability resolution or deployment state.

## License

This repository does not currently grant an open-source license for the Quick I Ching application source code, first-party interpretation content, or first-party project assets.

Third-party libraries, classical source material, fonts, and other external assets remain subject to their respective licenses, provenance requirements, terms, and notices.
