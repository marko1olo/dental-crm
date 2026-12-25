# Security Policy — DENTE Dental CRM

> **Documentation:** [README.md](README.md) · [Contributing](CONTRIBUTING.md) · [Docs Hub](docs/README.md)

---

## 1. Supported Versions

Security fixes are applied to the active development line:

| Branch / Target | Status | Notes |
| :--- | :--- | :--- |
| `main` | Supported | Primary branch; receives security patches directly |
| Older commits / unmaintained forks | Not supported | Please update to the latest `main` commit |

---

## 2. Threat Model & Core Safeguards

DENTE processes sensitive medical and financial clinic records. Security controls focus on the following boundaries:

1. **Multi-Tenant Isolation (PostgreSQL `FORCE ROW LEVEL SECURITY` & `routeFactories`):**
   Tenant tables enforce `app.current_tenant` session context inside scoped database transactions (`defineTenantQuery`, `defineTenantMutation`, `defineStreamRoute` in `apps/api/src/core/routeFactories.ts`; legacy `withTenantReadCtx` / `withTenantWriteCtx` paths continue migrating), preventing cross-clinic reads or writes even when queries omit explicit filters.
   Runtime PostgreSQL roles must have `NOSUPERUSER NOBYPASSRLS`; migrations `0349–0351` harden RLS policies across tenant tables.
2. **Authentication, Sessions & Webhooks:**
   Session tokens are signed using `AUTH_TOKEN_SECRET` (never hardcoded fallbacks outside `development`/`test`). `verifyActiveStaffSession` validates non-revoked active staff sessions, and inbound webhooks (`VK`, `MAX`, `WhatsApp`, `telephony`, SMS delivery receipts) require configured HMAC/secret verification outside local development. Migration `0353` introduces HMAC pepper indexing for public lookup routes; `0355` adds auth recovery tokens and security policy tables.
3. **Output Escaping, SVG Sanitization & Desktop Hardening:**
   HTML document renderers escape dynamic values through shared `escapeHtml` helpers (`packages/shared/src/`), and signature rendering uses sanitization rather than trusting raw SVG markup.
   In Electron (`electron/`, hardened in `380f17936e`): `osControl` is removed from `electron/preload.cjs` so web renderers cannot invoke OS automation; CBCT popout windows run without preload; Windows process termination enforces process-name allowlist checks; and the local hardware bridge (`dente-hw-agent`) binds strictly to `127.0.0.1` with `X-Dente-Agent-Token` authentication and a strict `outputDir` allowlist (`403 OUTPUT_DIR_FORBIDDEN`).
4. **Financial Integrity & Idempotency:**
   Monetary calculations run in integer minor units (`BIGINT` kopecks). Mutating endpoints require `Idempotency-Key` protection inside the database transaction to prevent duplicate charges or ledger drift.
5. **Medical File, Archive & DICOM Parsing Boundaries:**
   DICOM, XML, and archive uploads are size-bounded (`API_BODY_LIMIT_BYTES`), stream-parsed where applicable, and sanitized against path traversal (`..`), symlinks, and XML/ZIP expansion abuse.
6. **PII / PHI Hygiene & Optional Data Locality:**
   Logs use structured Fastify logging (`request.log`) without printing raw patient payloads or credentials. Optional PHI masking and regional-only AI modes are opt-in and do not leak credentials into client bundles. The licensing service (`apps/control-plane/`, database `dente_control_plane`) is strictly Zero-PHI.
7. **Encrypted Disaster Recovery (`DENTETB2`) & Secret Hygiene:**
   - Encrypted streaming backup/restore (`apps/api/src/services/backup/`) validates authentication tags before commit and restores via a 2-pass FK-DAG without `SET session_replication_role = 'replica'`.
   - Never commit `.env`, API keys, bot tokens, or private certificates to Git.
   - Pre-commit hooks and CI (`security-performance-baseline.yml`) run `gitleaks` secret scanning, and `npm run check:env-contract` verifies all mandatory production variables are declared in `.env.example`.
   - GitHub Pages workflows deploy **only** the `docs/` directory (`path: 'docs'`), never the repository root.

---

## 3. Reporting a Vulnerability

**Do not open a public GitHub Issue for security vulnerabilities.**

Please report suspected vulnerabilities privately:

1. Open the **Security** tab on `marko1olo/dental-crm` -> **Advisories** -> **Report a vulnerability** (private GitHub Security Advisories — no unverified external email or PGP key is published here).
2. Include as much detail as possible:
   - Affected subsystem, endpoint, or file path.
   - Minimal reproduction steps or proof-of-concept request.
   - Potential impact (cross-tenant access, auth bypass, secret exposure, data corruption).

---

## 4. Disclosure & Remediation Targets

- **Initial acknowledgment:** within 48 hours
- **Triage & reproduction:** within 3 business days
- **Patch & coordinated disclosure:** prioritized based on severity, published together with remediation notes on `main`.

---

## 5. Production Deployment Hardening Checklist

Before deploying DENTE for a real clinic:

1. Set `NODE_ENV=production` and define all required secrets listed in `.env.example` (`DATABASE_URL`, `AUTH_TOKEN_SECRET`, `CLINIC_ENCRYPTION_KEY`, `DENTE_CLINICAL_ADMIN_SECRET`, `DENTE_SCHEDULE_ADMIN_SECRET`, `DENTE_SETTINGS_ADMIN_SECRET`, `DENTE_COMMUNICATION_RECEIPT_SECRET`, `DENTE_WEBHOOK_SECRET`).
2. Ensure all development escape hatches (`DENTE_ALLOW_DEMO_LOGIN`, `DENTE_*_ALLOW_UNGUARDED_*`, `CAPACITOR_DEBUG_WEBVIEW`) are unset or `0`.
3. Run PostgreSQL under a non-superuser application role (`NOSUPERUSER NOBYPASSRLS`) so `FORCE ROW LEVEL SECURITY` remains enforced.
4. Terminate TLS in front of the API (e.g., Caddy in `deploy/docker-compose.prod.yml`) and keep database/Redis ports private to localhost or an internal Docker network.
