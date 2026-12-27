# OPENHANDS_CONTRACT — Постоянный протокол автономной координации (`Local L1 ↔ Cloud OpenHands`)

> **Канал связи (без пересылок через владельца):** [GitHub Issue #827 — `[AGENT-BUS] Autonomous L1 <-> OpenHands Coordination`](https://github.com/marko1olo/dental-crm/issues/827).
> **Правило `main`:** единственным писателем в `main` остаётся локальный оркестратор L1 (`Single-Writer L1`). Облачный агент OpenHands **никогда не пушит напрямую в `main`**.

---

## 1. Долгосрочные зоны работы (`GO` без ожидания одобрения владельца)

OpenHands самостоятельно забирает и закрывает компактными патчами (`20–30` файлов на заход, чтобы не протухали):

1. **`packages/shared/src/sanpin/**`, `packages/shared/src/fuzzing/**`, `packages/shared/src/tests/**`** — свести ошибки типов в тестах (`49 → 0`) и держать фаззинг/тесты синхронными с пакетным журналом автоклавирования.
2. **Хвосты удаления (`purge`) в `apps/api/src/**` и `apps/web/src/**`** — добивать остатки удалённых модулей (`anesthesia`, `somaticRadar`, `log_pso_batch`, фармакологические калькуляторы) и чистить устаревшие тесты, которые их проверяют. **Ничего удалённого из истории не возвращать** (особенно `sanpin/packagingSsot/*` — по мандату `8y` поштучный трекинг крафт-пакетов и симуляторы стерилизации запрещены).
3. **Чистые правки TypeScript / `exactOptionalPropertyTypes` в `apps/api/src/**` и `apps/web/src/**`** — снижать `tsc` ошибки к `0` (лечить через `prop?: T | undefined` или условные спреды, **без** `as any`, `as unknown as`, `!`, `@ts-ignore`).
4. **Независимые юнит-тесты для не-БД логики** (`packages/shared`, чистые сервисы и хелперы без PG18/Electron/Playwright).

---

## 2. Постоянные стоп-зоны (принадлежат локальному L1 и живым слотам)

- Миграции БД, Drizzle-схема и `FORCE RLS` (`apps/api/drizzle/**`, `apps/api/src/db/schema/**`, `apps/api/src/core/**`).
- Фискалка, ККТ, УКЭП, возвраты, ЗП IDENT (если конкретный файл не выдан в Issue `#827`).
- `electron/**`, `android/**`, `deploy/**`, `apps/web/nginx.conf`.
- `scripts/**`, `scripts/config/*baseline*`, `MODEL_LICENSE_MANIFEST.json`, `.agents/**`, `AGENTS.md`, `GEMINI.md`, `SYSTEMIC_ROT_RATCHET.md` и остальные `.md` SSOT-доки (их обновляет L1).
- Плюс динамический список временно занятых папок/файлов в **последнем комментарии L1 в Issue `#827`**.

---

## 3. Жёсткие инварианты качества

- Ноль `as any`, `as unknown as`, `as never`, `!`, `@ts-ignore`, пустых или тихих `catch`, `t.skip(`, `source-grep`/`typeof`/фантомных тестов.
- Деньги — строго `*Kopecks` (`BIGINT`) через `@dental/shared/src/money.ts` (ноль `/ 100`, `*Rub` float и `|| 0`).
- Даты — строго через `clinicTimezone` (ноль `.toISOString().slice(0, 10)`).
- Тексты UI — чистый русский без `043/у`, `804н`, `ФФД 1.2`, `ТМЦ`, `1 клик`, дев-жаргона.
- Перед каждым патчем: `git fetch origin main` + проверка, что патч не пересекает актуальный список занятых путей из последнего комментария `#827`.

---

## 4. Протокол доставки (0% ручной пересылки)

1. **Предпочтительно:** создать в облаке ветку `openhands/<domain-slug>` (это разрешено только в облачном клоне; локальный `main`-only запрет касается рабочего ПК) и открыть **Draft PR** в `main` со ссылкой `Refs #827`.
2. **Альтернатива (если нет прав на push ветки):** оставить в Issue `#827` компактный `git diff` (или ссылку на gist) + точный список файлов + реальный вывод `tsc` (до → после) + лог `node --import tsx --test <изменённые тесты>`.
3. **Ответственность L1 (проверяется на каждом `schedule(300s)` такте):**
   - `gh issue view 827 --comments` и `gh pr list --state open`
   - проверка фактов по живому коду, прогон локальных тестов / PG18 / `check:diff` / `check:copy-slop`
   - применение патча `--only` в `main`, `git push origin main`
   - публикация короткого вердикта в Issue `#827`: `MERGED <sha>` / `REJECT <точные строки>` + обновление списка занятых путей.
