---
name: dente-routes-qa
description: >-
  Use BEFORE adding/renaming/removing API routes, wiring *Api.ts clients,
  running quality gates (check:ratchet, check:doors, audit:dice,
  check:route-callers), using agy-fast CLI, or updating wave status trackers.
---
# DENTE Route Topology, Gates, agy-fast & Trackers

## Mandatory Reading (before coding — STRICT FOR ALL AGENTS & SUBAGENTS)
- `.agents/architecture/v2-horizon/05C_ROUTE_TOPOLOGY_ORPHANS_DUPLICATES_AND_WIRE_TO_UI_AUDIT.md`
- `.agents/API_ROUTES_CATALOG.md` (relevant section via `batch_search`)
- `.agents/COMMANDS_AND_TESTS.md`
- `.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md` and `SYSTEMIC_ROT_RATCHET.md`

> **ЖЁСТКОЕ ПРАВИЛО (ЗАПРЕТ СКИММИНГА):** До ЛЮБОГО анализа, правки или вывода физически прочитай **КАЖДЫЙ** файл выше ЦЕЛИКОМ (`read_file` чанками до EOF; для огромного `API_ROUTES_CATALOG.md` — нужный раздел целиком), а также все документы, библии, скиллы и целевые файлы, указанные в ТЗ, плане или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл. Если путь не найден — найди через `batch_search` и укажи явно, не скипай молча. При спавне субагентов передавай этот список явно и проверяй факт чтения. В отчёте обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё сдача = БРАК и возврат.

## Core Invariants
1. **3× Route Closure (`05C`):** Before touching a route, search `batch_search` + `trace_path` + `05C`. Keep 1 canonical URL (0 alias clones, 0 blind `fetch(url)`). Wire every new route immediately to `*Api.ts`/UI + verify `check:route-callers` (`--live`) and `openapi:generate`. **BAN adding new routes to `KNOWN_DEAD_ROUTES`**; Boy-Scout `-1..5` orphan/alias cleanups in the same domain.
2. **Double-Counter & Anti-Fake Tests (`8bk/8bq`):** Burn `as T`/`as Record`/`x!`, 3 silent `catch` classes, `test-env-sniff`, `test-phantom-no-sut`, `test-source-grep`, `typeof`-only, `.skip`, `vi.mock` on SUT. `tsc` errors must fall alongside debt counters.
3. **15 DoD Gates (Exit 0):** `check:diff`, `check:encoding`, `check:ratchet` & `check:doors`, `audit:dice`, `check:backend-rot`/`stub-overrides`/`route-callers`, `check:fetch-response`, `check:dynamic-imports`, `check:react-hooks`, `check:buttons`/`ui-purity`/`css-tokens`, `check:migration-drift`, `typecheck` (L1 global; workers `tsc | Select-String`), `test:infra`+domains (`<=10s`), live `check:ui-xray` + 4-State PNG, tracker sync (`00_MASTER_EXECUTION_ORDER.md` + `SYSTEMIC_ROT_RATCHET.md` + `v2-horizon/*.md`), `--only` commit & push on `main`.
4. **Tools:** `agy-fast` + `codebase-memory` (`C-Clinic_MVP-dental-crm`); CLI fallback with `--json-b64` and `slice path::sym` documented in `.agents/COMMANDS_AND_TESTS.md`.
