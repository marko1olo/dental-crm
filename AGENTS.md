# AGENTS.md — Clinic MVP / DENTE CRM SSOT
SSOT: `GEMINI.md` (`8e..8bq`), `.agents/THE_HAMMER_MASTER_PROMPT.md`, `.agents/AGENTS.md`, `SYSTEMIC_ROT_RATCHET.md`. Планы `.agents/architecture/v2-horizon/`: диспетчер `00_MASTER_EXECUTION_ORDER.md`, 60-волновой Мастер-План `08_RELEASE_MASTERPLAN_42_WAVES.md` (`08A..08L`: `08E` UI/UX Библия + `08F` Техконтракты), карточки `07_HYDROGEN_READY_TASK_CARDS.md` (`H-1..H-32`), `04..06_*.md` (архив → `_archive/`).

## Операционный протокол
Уровень|Правило|Фокус задач
---|---|---
P0 БЛОКЕР|Стоп. Сначала сюда.|Грязный worktree, сбои `tsc` (`shared`/`api`/`web`), битые импорты каркаса, активные `🔒` полуволны
P1 ГНИЛЬ|После P0.|Хвосты AI/Vision 152-ФЗ (`V1`), изоляция `routeFactories`/`FORCE RLS` (вкл. `onRoute`), леджер возвратов/ЗП и `*Kopecks`, честная периферия и DR
P2 ДОЛГ|При закрытых P0.|`check:ratchet` до 0, `audit:dice`, Настройки (`S4/S6`), Брендинг/Витрина (`F10-B`), ~70-Screen `check:ui-xray --all` + 4-State Proof
P3 ПЛАНОВОЕ|Финал Эшелона 5.|Глобальные 70-Screen E2E (`F7/F8`), финальная зачистка скриптов/алиасов и релизный прогон 15 DoD-гейтов

Worktree, Инструменты & Main-Only: Всегда `main` (`git checkout -b` = бан). L1 коммитит и пушит сериализованно (`Single-Writer L1`, либо `Workspace: "share"`): воркеры в общем `worktree` сдают пути (без `commit`/`push`/`stash`/`rebase`); `git add <file>`, `pre-commit`, `audit:dice`/`typecheck` — L1. Разведка: `codebase-memory` (граф/2FP/дифф) + `agy-fast` (`quick_outline(skeleton)` до `read_file` при `>300`L/`>=3`, `read_slices(symbols)`, `batch_search(symbol/related/enclosing)`, `apply_edits` без bounds, `run_checks compact failFast`, `--json-b64`, 0 пачек `run_command`).
Документирование: я не читаю чат-отчёты — все баги, прогнозы и схожие классы сканом пиши сразу в `SYSTEMIC_ROT_RATCHET.md` и `v2-horizon/*.md`.
Качество: каждый `flash`-критик ставит балл Ильяхова (`Пиши, сокращай`/анти-ИИ-слоп); пойманный класс дефекта → сразу в гарды `scripts/`.
