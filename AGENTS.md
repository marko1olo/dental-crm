# AGENTS.md — Clinic MVP / DENTE CRM SSOT
SSOT: `GEMINI.md` (`8e..8bq`), `.agents/THE_HAMMER_MASTER_PROMPT.md`, `.agents/AGENTS.md`. Диспетчер волн (`v3→v4`): `.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md`, 48-волновой (+Поэкранная UI/UX Библия + Техконтракты) Мастер-План к релизу: `08_RELEASE_MASTERPLAN_42_WAVES.md` (`08A..08F`), обойма для Hydrogen: `07_HYDROGEN_READY_TASK_CARDS.md`, скользкие места & i18n: `05_DEEP_SLIPPERY_EDGES_I18N_AND_SYSTEM_BLINDSPOTS_AUDIT.md`, Runbook РФ & P0-контракты: `06_DEPLOYMENT_RUNBOOK_RF_AND_P0_SLIPPERY_FIX_CONTRACTS.md`, стратегия v4: `04_HORIZON_V4_STRATEGIC_ARCHITECTURE_AND_FUTURE_ROADMAP.md` (архив v1/v2 → `v2-horizon/_archive/`). Реестр: `SYSTEMIC_ROT_RATCHET.md`.

## Операционный протокол
Уровень|Правило|Фокус задач
---|---|---
**P0 БЛОКЕР**|Стоп. Сначала сюда.|Грязный worktree, сбои `tsc` (`shared`/`api`/`web`), битые импорты каркаса, активные `🔒` полуволны
**P1 ГНИЛЬ**|После P0.|Хвосты AI/Vision 152-ФЗ (`V1`), изоляция `routeFactories`/`FORCE RLS` (вкл. `onRoute`), леджер возвратов/ЗП и `*Kopecks`, честная периферия и DR
**P2 ДОЛГ**|При закрытых P0.|`check:ratchet` до 0, `audit:dice`, Настройки (`S4/S6`), Брендинг/Витрина (`F10-B`), ~70-Screen `check:ui-xray --all` + 4-State Proof
**P3 ПЛАНОВОЕ**|Финал Эшелона 5.|Глобальные 70-Screen E2E (`F7/F8`), финальная зачистка скриптов/алиасов и релизный прогон 15 DoD-гейтов

**Worktree, Инструменты & Main-Only:** Всегда `main` (`git checkout -b` = бан). В 6-воркерном конвейере L1 коммитит и пушит сериализованно (`Single-Writer L1`, либо авторы в `Workspace: "share"`): в общем `worktree` воркеры сдают L1 точный список путей (без `git commit`/`push`/`stash`/`rebase`); пофайловый `git add <file>`, `pre-commit`, `audit:dice`/`typecheck` — на слое L1; при `server restart` L1 сбрасывает готовые хвосты в commit+push. Разведка: `codebase-memory` (граф вызовов/2FP/дифф) + `agy-fast` (`quick_outline` до `read_file` при `>300`L/`>=3` файлах, `run_checks compact`, 0 пачек `run_command`).
