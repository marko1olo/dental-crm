# AGENTS.md — Clinic MVP / DENTE CRM SSOT
SSOT: `GEMINI.md` (`8e..8bq`), `.agents/THE_HAMMER_MASTER_PROMPT.md`, `.agents/AGENTS.md`. Диспетчер волн (`Эшелон 0→5`): `.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md` (синхронизирует 4 `v2-horizon/*.md` + `GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md`). Реестр: `SYSTEMIC_ROT_RATCHET.md`.

## Операционный протокол
Уровень|Правило|Фокус задач
---|---|---
**P0 БЛОКЕР**|Стоп. Сначала сюда.|Грязный worktree, сбои `tsc` (`shared`/`api`/`web`), битые импорты каркаса, хвосты активных полуволн
**P1 ГНИЛЬ**|После P0.|`routeFactories` (`B2.2` до 0 `raw`/`withTenantCtx`/`"public"` + выкл. `onRoute`), отзыв сессий & `KeyRing` (`S1-B`), леджер возвратов/ЗП и `*Rub->*Kopecks` (`B3`), потоковый DR и DDL (`0309..0314`)
**P2 ДОЛГ**|При закрытых P0.|`check:ratchet`, `audit:dice`, 6-слойный CSS DAG (`F2-A`) -> `ModalOrchestrator` (`F1-B`) -> ~70 экранов на UI Kit (`F2-C` + 4-State + `check:ui-xray --all`)
**P3 ПЛАНОВОЕ**|Финал после DDL `0309..0314`.|Сквош DDL (`ROT-014` в `B7`), консолидация алиасов API (`B8`), уборка разовых скриптов (`F7/F8`)

**Worktree & Main-Only:** Всегда `main` (`git checkout -b` = бан), `git status` на старте, пофайловый `git add <file>`, коммит + push в `origin`/`gitlab`. Остальные инварианты (Claim Protocol, 8az, Scout⇄Fixer, 6Г) — в `.agents/AGENTS.md` и `GEMINI.md`.
