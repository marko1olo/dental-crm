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
| `apps/cloud-relay/` | `@dental/cloud-relay` — WebSocket tunnel relay for hybrid deployments | Node.js, `ws`, Zod |
| `packages/shared/` | `@dental/shared` — Shared domain logic, math, schemas, dental charts | TypeScript, Zod |
| `electron/` | `@dental/desktop` — Windows standalone desktop wrapper | Electron 35 |
| `android/` | Capacitor Android wrapper | Capacitor 8 |
| `deploy/` | Production VPS Docker Compose (`Caddy`, `Redis`, `cloud-relay`, `booking-server`) | Docker Compose, Caddy v2 |
| `installer/` | On-premises service installers for macOS (`launchd`) & Windows (`WinSW` / Inno Setup) | Bash, PowerShell, Node.js |
| `scripts/` | Verification gates, `dente-cli.mjs`, OpenAPI generator, UI X-Ray | Node.js ESM |
| `docs/` | Technical docs, architecture specs, and GitHub Pages showcase | Markdown, HTML/CSS/JS |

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
3. **Strict TypeScript Boundaries:**
   Avoid `any`, `as unknown as`, non-null assertions (`!`), and blind `as T` casts at I/O boundaries (`req.body`, `res.json()`, `JSON.parse()`). Validate inputs and payloads with Zod `safeParse` or explicit type guards.
4. **Honest Error Handling & Mutation Idempotency:**
   Do not swallow errors with empty `catch {}` or `.catch(() => null)`. Mutating HTTP requests carry an `Idempotency-Key` (UUIDv7) processed inside the same database transaction.
5. **UTF-8 Without BOM & Clinical Language Hygiene:**
   All source and documentation files must be UTF-8 without BOM (`npm run check:encoding`). User-facing UI text uses clear, calm clinical language without internal developer jargon or raw regulatory codes.
6. **Real Behavior Tests:**
   Tests must execute real modules (`SUT`) and verify edge cases/failure paths (`401`, `403`, `409`, `422`), rather than matching source strings via regex or testing mocks of the code under test.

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

# Run quality ratchet and repository safety checks
npm run check:ratchet -- --no-tighten
```

For UI changes, verify both Desktop (`1440x900`) and Mobile (`390x844`) layouts in Light and Dark themes with zero horizontal overflow and clear contrast.

---

## 5. Pull Request Workflow

1. Fork the repository and create a topic branch from `main` (e.g., `fix/schedule-overlap` or `feat/i18n-locale-switcher`).
2. Keep commits focused using Conventional Commits (`feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`).
3. Update relevant documentation (`README.md`, package `README.md`, or `docs/`) when changing commands, schemas, or API routes.
4. Open a PR using the repository template with exact test/check results and screenshots for any UI changes.
