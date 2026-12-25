# Contributing to DENTE Dental CRM

Thank you for your interest in improving **DENTE Dental CRM** (`marko1olo/dental-crm`). This guide explains the repository layout, local development setup, architectural invariants, and verification workflow.

> **Documentation Hub:** [README.md](README.md) · [Architecture Index](README_ARCHITECTURE.md) · [Docs Hub](docs/README.md) · [Security Policy](SECURITY.md)

---

## 1. Repository Layout

DENTE is a TypeScript monorepo managed with npm workspaces:

| Path | Workspace / Role | Stack |
| :--- | :--- | :--- |
| `apps/web/` | `@dental/web` — Clinical workstation & patient portal SPA | React 19, Vite 6, Tailwind CSS v4, Zustand, TanStack Query |
| `apps/api/` | `@dental/api` — REST & WebSocket backend + Drizzle migrations | Fastify 5, Drizzle ORM, PostgreSQL 18 (`pg`), Zod |
| `apps/website/` | `@dental/website` — Public product landing site (SSG) | Vite, React, TypeScript |
| `apps/control-plane/` | `@dental/control-plane` — Zero-PHI licensing, billing & fleet service | Node.js, PostgreSQL (`dente_control_plane`), Zod |
| `apps/cloud-relay/` | `@dental/cloud-relay` — WebSocket tunnel relay for hybrid deployments | Node.js, `ws`, Zod |
| `packages/shared/` | `@dental/shared` — Shared domain logic, money math, Zod schemas, generated OpenAPI client | TypeScript, Zod |
| `packages/n8n-nodes-dente/` | Community `n8n` nodes for the Open Platform | TypeScript |
| `electron/` | `@dental/desktop` — Windows standalone desktop wrapper | Electron 35 |
| `android/` | Capacitor Android wrapper | Capacitor 8 |
| `deploy/` | Production VPS Docker Compose (`Caddy`, `Redis`, `cloud-relay`, `booking-server`) | Docker Compose, Caddy v2 |
| `installer/` | On-premises service installers for macOS (`launchd`) & Windows (`WinSW` / Inno Setup) | Bash, PowerShell, Node.js |
| `scripts/` | Verification gates, `dente-cli.mjs`, OpenAPI generator, UI X-Ray | Node.js ESM |
| `docs/` | Technical docs, architecture specs, and GitHub Pages showcase | Markdown, HTML/CSS/JS |
| `.agents/` | Engineering governance: canonical domain specs and release plans (`architecture/v2-horizon/`) | Markdown |

---

## 2. Prerequisites & Local Setup

- **Node.js:** `>= 22.0.0` (CI runs Node 24)
- **npm:** `>= 10.0.0`
- **PostgreSQL:** `18.x` running on `127.0.0.1:5432` (or via `docker compose up -d postgres`)

```bash
# 1. Clone and install dependencies
git clone https://github.com/marko1olo/dental-crm.git
cd dental-crm
npm install

# 2. Configure environment variables
cp .env.example .env
# Set DATABASE_URL and local dev secrets inside .env

# 3. Build shared contracts package
npm run build -w @dental/shared

# 4. Apply database migrations
npm run db:migrate

# 5. Check environment diagnostics
npm run dente:doctor

# 6. Start API (127.0.0.1:4100) and Web (127.0.0.1:5173)
npm run dev
```

---

## 3. Core Engineering Invariants

Every pull request is reviewed against these repository rules:

1. **Integer Money Only (`BIGINT` Kopecks):**
   All financial amounts, splits, discounts, deposits, and payroll calculations must use integer minor units (`*Kopecks` / `BIGINT`) and shared helpers in `packages/shared/src/money.ts`. Floating-point currency math (`/ 100`, `* 0.01`, float rubles) is rejected.
2. **Strict Multi-Tenant Isolation (PostgreSQL `FORCE RLS`):**
   Tenant-scoped queries must execute inside a tenant transaction context (`withTenantReadCtx` / `withTenantWriteCtx` via `routeFactories`), never bypassing `organizationId` isolation or leaking data across clinics.
3. **Strict TypeScript Boundaries (`exactOptionalPropertyTypes: true`):**
   Avoid `any`, `as unknown as`, non-null assertions (`!`), and blind `as T` casts at I/O boundaries (`req.body`, `res.json()`, `JSON.parse()`). Handle optional properties explicitly (`prop?: T | undefined;`) or via conditional spreads instead of unsafe casts. Validate inputs and payloads with Zod `safeParse` or explicit type guards.
4. **Honest Error Handling & Mutation Idempotency:**
   Do not swallow errors with empty `catch {}` or `.catch(() => null)`. Mutating HTTP requests carry an `Idempotency-Key` (UUIDv7) processed inside the same database transaction.
5. **UTF-8 Without BOM & Clinical Language Hygiene:**
   All source and documentation files must be UTF-8 without BOM (`npm run check:encoding`). User-facing UI text uses clear, calm clinical language without internal developer jargon or raw regulatory codes.
6. **Real Behavior Tests:**
   Tests must execute real modules (`SUT`) and verify edge cases/failure paths (`401`, `403`, `409`, `422`), rather than matching source strings via regex or testing mocks of the code under test. No `.skip`, no `vi.mock` of the SUT, synthetic mock keys only.
7. **Doctor Autonomy (never-disabled primary actions):**
   *Save*, *Print*, *Pay* and *Complete visit* are never `disabled` because of secondary fields; missing required data triggers soft focus on the field instead. Drafts autosave and are reset on every close path (`resetDraft()`).
8. **Monotonic Migrations & Clinic Timezone:**
   New SQL files take the next free slot above the current migration head (`0356_clinical_tasks_columns_and_index_dedup.sql` as of `2026-12-25`, next `0357+`) in [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) and must pass `npm run check:migration-drift` with `0` drift. Never `SET session_replication_role = 'replica'`. Format clinic-facing calendar dates in `clinicTimezone` instead of `.toISOString().slice(0, 10)`.
9. **Single Source of Truth:**
   One cashbox, one catalog, one `money.ts`, one API client per domain (`services/*Api.ts`). Before adding a module, search for an existing implementation; duplicates are removed, not forked.

---

## 4. Verification Commands

Run these checks locally before opening a Pull Request:

```bash
# Build @dental/shared and run 6-stage TypeScript check
npm run typecheck

# Verify UTF-8 encoding (no BOM, no mojibake)
npm run check:encoding

# Verify dynamic imports and .env.example contract
npm run check:dynamic-imports
npm run check:env-contract

# Run package test suites
npm test -w @dental/shared
npm test -w @dental/web
npm test -w @dental/api

# Run quality ratchet and repository safety checks (35 check:* scripts in package.json)
npm run check:ratchet -- --no-tighten
npm run check:diff                  # staged diff: no any/silent catch/secrets/hacks
npm run check:copy-slop             # Russian UX/docs editorial check
npm run check:route-factories       # AST check for routeFactories & RLS boundaries
npm run check:migration-drift       # schema ⇄ SQL parity (must be 0)
npm run check:doors -- --strict     # single-door SSOT guard
npm run audit:dice -- --strict      # random architectural sample (run without a fixed seed)
npm run check:ready                 # full pre-PR aggregate gate suite
```

For UI changes, capture the **4-state proof** on the live app (`http://127.0.0.1:5173/` with the real API): desktop `1440x900` and mobile `390x844`, each in Light and Dark. Required: zero horizontal overflow, zero clipped labels (`...`), touch targets `>= 44px` on mobile, exactly one primary action per surface, and `npm run check:ui-xray` passing for the touched screens. Store proofs under `docs/proofs/<domain>/`.

---

## 5. Pull Request Workflow

1. **External contributors:** fork the repository and work on a topic branch in your fork (e.g., `fix/schedule-overlap`), then open a PR against `main`. **Core team and automation agents** commit directly to `main` (no branches), staging files individually (`git add <file>` / `git commit --only <paths>`, never `git add .`).
2. Keep commits focused using Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`) with a body covering *Why*, *What*, and *Proof* (commands and their results).
3. Update relevant documentation (`README.md`, package `README.md`, `docs/`, and the wave status in `.agents/architecture/v2-horizon/` plus [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md)) in the same commit when changing commands, schemas, API routes, or closing a planned wave.
4. Open a PR using the repository template with exact test/check results and screenshots for any UI changes. Scaffolding, seed data, or a narrow stub is reported as *partial*, never as done.

## 6. Where to Pick Work

1. [`00_MASTER_EXECUTION_ORDER.md`](.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) — current slots, file scopes already claimed, next queue.
2. [`07_HYDROGEN_READY_TASK_CARDS.md`](.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) — self-contained task cards `H-1..H-68` with scope and DoD.
3. [`SYSTEMIC_ROT_RATCHET.md`](SYSTEMIC_ROT_RATCHET.md) — open debt items (`ROT-*`) and active claims; do not touch files inside a claimed scope.
