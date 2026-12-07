## Summary
Briefly explain what this Pull Request changes and why.

## Area
- [ ] Backend API / PostgreSQL (`apps/api`)
- [ ] Web Client (`apps/web`)
- [ ] Shared Domain (`packages/shared`)
- [ ] Desktop / Mobile (`electron`, `android`, `apps/cloud-relay`)
- [ ] Documentation / GitHub Pages (`README`, `docs/`, `.github/`)

## Type of Change
- [ ] Bug fix
- [ ] Feature / Enhancement
- [ ] Refactoring / Performance
- [ ] Documentation / CI

## Verification Checklist
- [ ] `npm run typecheck` passes with 0 errors (or targeted `tsc` for changed packages)
- [ ] `npm run check:encoding` passes (UTF-8 without BOM)
- [ ] Relevant unit/integration tests pass (`npm test -w @dental/shared`, `npm test -w @dental/web`, or `npm test -w @dental/api`)
- [ ] No real secrets, credentials, or patient PII included in diffs or fixtures
- [ ] Screenshots attached (Desktop Light/Dark & Mobile 390px) if UI was modified
