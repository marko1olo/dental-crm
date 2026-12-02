# AGENTS.md — Clinic MVP / DENTE Dental CRM Workspace SSOT

> 🏛️ SSOT: `GEMINI.md` (46 мандатов `8e..8bq`). Конституция: `.agents/THE_HAMMER_MASTER_PROMPT.md`. Единый сквозной диспетчер волн `Эшелон 0→5`: `.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md` (синхронизирует все 4 `v2-horizon/*.md` + исторический `GLOBAL_ARCHITECTURAL_REMEDIATION_PLAN.md`). Реестр: `SYSTEMIC_ROT_RATCHET.md`.

## ⚡ ОПЕРАЦИОННЫЙ ПРОТОКОЛ ПАРАЛЛЕЛЬНОЙ РАБОТЫ

| Уровень | Правило | Фокус класса задач |
|---|---|---|
| **P0 БЛОКЕР** | Стоп. Сначала сюда. | Грязный worktree, сбои `tsc` (`shared`/`api`/`web`), битые импорты каркаса, незакрытые хвосты активных полуволн |
| **P1 ГНИЛЬ** | После P0. | Типизированные фабрики маршрутов (`B2.2` до 0 `raw`/`withTenantCtx`/`"public"` + выключение `onRoute`), единый контур отзыва сессий & `KeyRing` (`S1-B`), единый леджер возвратов/ЗП и `*Rub->*Kopecks` (`B3`), полное потоковое DR-восстановление и инвентаризация, последовательные DDL (`0309..0314`) |
| **P2 ДОЛГ** | При закрытых P0. | Весь `check:ratchet` (двойной счётчик + 6Г тесты), `audit:dice`, 6-слойный CSS DAG (`F2-A`) -> `ModalOrchestrator` (`F1-B`) -> пошаговый перевод всех ~70 экранов на UI Kit (`F2-C` с 4-State Proof + `check:ui-xray --all`) |
| **P3 ПЛАНОВОЕ** | Строго в финале после DDL `0309..0314`. | Финальный сквош исторических миграций DDL (`ROT-014` в `B7`), консолидация устаревших алиасов API (`B8`), уборка одноразовых скриптов (`F7/F8`) |

**Claim Protocol & Анти-Недоделки:** Старт → `🔒` в `SYSTEMIC_ROT_RATCHET.md` и профильном `v2-horizon/*.md`. Завершение/коммит → `✅ DONE` (`<hash>`, ДО→ПОСЛЕ) в `SYSTEMIC_ROT_RATCHET.md`, профильном `v2-horizon/*.md` и `00_MASTER_EXECUTION_ORDER.md`. Запрещено бросать волны на полпути (`F1` без `F1-B`, `F2` без `F2-A/C`, `B2` с остатком `raw`/`"public"`, `Visual Audit` на 5–8 экранах вместо всех ~70 `SCREEN_TARGETS`). Брошен `>60 мин` — снимает L1.
**Worktree & Main-Only:** Всегда `main` (`git checkout -b` = бан). `git status` на старте; `git add <file>` пофайлово (запрет `git add .`). Отчёт без коммита = БРАК.
**ДО/ПОСЛЕ & Honest Tests:** Таргетные тесты (без source-grep/фантомов, Часть 6Г), счётчики `any`/`tsc` оба вниз (`global typecheck` запускает L1, воркеры — таргетно `tsc | Select-String`).
**Scout⇄Fixer & Масштаб (8az):** На каждом старте/спавне честно читай реальный системный скоуп (`00_MASTER_EXECUTION_ORDER.md`, `v2-horizon/*.md`, `SYSTEMIC_ROT_RATCHET.md`, `THE_HAMMER_MASTER_PROMPT.md`) и веди масштабную сквозную работу (`UI⇄API⇄Shared⇄PG18`) без микро-заплаток. Нашёл реальный косяк по ходу изучения — доизучи цепочку и сразу чини с тестом и `--only` коммитом (вне `🔒` пиров и очереди DDL; зависимое сдавай 1:1 Verbatim досье). Fixer сам доразведует контур, правит SSOT, `git rm` дубли (2FP). `[ПРОВЕРЕНО: ЧИСТО]` свято.
