---
name: visual-audit-pipeline
description: >
  Промышленный многораундовый конвейер тотального визуального аудита фронтенда DENTE CRM:
  живой сбор скриншотов + DOM X-Ray телеметрии по всем экранам, студиям и порталам ->
  слепая к коду 9-осевая дизайн-критика как в Figma (с сохранением каждого мелкого дефекта в JSON-леджер) ->
  двухслойное анти-деструктивное исправление (Foundation -> Domain Local) ->
  автоматическая дифф-верификация До/После. Запускается по команде через /goal или /teamwork.
trigger: manual
---

# 🔬 VISUAL AUDIT PIPELINE — ПРОМЫШЛЕННЫЙ КОНВЕЙЕР ТОТАЛЬНОЙ ПОЛИРОВКИ ФРОНТЕНДА

> **Статус:** 🟢 Боевой конвейер активен (обновлён 2027-01-01: `--spawn-servers`, прогрев Vite, свежий `BrowserContext` на кадр, `x-admin-setup-key`, сохранение PNG при `expectedSelectorMissing`, `criticRails` краш-гейты и `dente-editorial-copy`).
> **Цель:** Вычистить ВСЁ визуальное и UX-говно фронтенда за **2–4 итерации**, не сломав ни бизнес-логику, ни типы, ни работающие клинические модули.
> **Рекомендуемая команда запуска (в будущем):** `/goal Запустить Visual Audit Pipeline — Раунд 1` или `/teamwork`
> **ЖЁСТКОЕ ПРАВИЛО ЧТЕНИЯ ДЛЯ ВСЕХ СУБАГЕНТОВ (ЗАПРЕТ СКИММИНГА):** До начала любой фазы (Collector / Critic / Foundation Fixer / Domain Fixer / Verifier) физически прочитай **ЦЕЛИКОМ** (`read_file` чанками до EOF) этот `SKILL.md`, все профильные `references/*.md` (`CRITIQUE_RUBRIC.md`, `SCREEN_REGISTRY.md`, `LEDGER_AND_JSON_SCHEMA.md`, `AGENT_PROMPTS.md`) и каждый документ/файл, указанный в ТЗ или сообщении L1. Нельзя «вспоминать по памяти», опираться на сводку или пропускать файл (если не найден — найди через `batch_search` и укажи явно). В отчёте каждого субагента обязательна строка `Прочитано целиком ДО работы: <пути>` — без неё вердикт/фикс = БРАК и возврат.

---

## 1. ПОЧЕМУ ПРОШЛЫЕ ПОДХОДЫ НЕ РАБОТАЛИ (АНАЛИЗ УРОКОВ DENTE CRM)

Предыдущие попытки навести порядок во фронтенде проваливались по 6 конкретным системным причинам:

1. **«Алиби одного бага» и потеря мелочей:** Агент открывал экран, замечал один явный косяк (например, съехавшую кнопку), чинил только его и гордо рапортовал `[ЧИСТО]`. При этом на том же экране оставались ещё 10 мелких дефектов: наезд лупы на placeholder, слово капсом, кнопка `38px` рядом с `32px`, слепящая тень в dark mode, обрезка `...` на табе, двойной дефис.
2. **Провалы передачи контекста между агентами:** Когда критик писал длинный текстовый отзыв, а агрегатор выдирал оттуда 1 строчку регуляркой, фиксер терял точный DOM-селектор, скриншот, контекст зоны и дизайнерское предложение «как должно быть» — в итоге фиксер правил наугад.
3. **Деструктивность массовых правок:** Когда несколько фиксеров одновременно лезли в общие стили (`dente-redesign.css`, `canonicalButtons.css`) или удаляли «лишние» кнопки ради красоты, ломались смежные экраны, падал `tsc`, затирались чужие правки в worktree или под нож попадали живые клинические функции (нарушение Мандата `8bj`).
4. **Слепота одного зрения:** Взгляд ИИ по PNG иногда не замечает `2px` горизонтальный скролл, кнопку `41x41px` вместо `44x44px` на мобайле или `scrollWidth > clientWidth`. А одни лишь скрипты без глаз не видят визуального «колхоза», каши, конфетти из бейджей и полых карточек.
5. **Потёмкинская маршрутизация:** Скрипты без знания реального роутера (`routeResolver.ts`, `WorkspaceStudioOverlayHost.tsx`) ходили по вымышленным URL и снимали один и тот же fallback-экран 20 раз под разными именами.
6. **Контекстная усталость критика:** Когда критику скармливали 20–30 скринов за раз, после 10-го скрина его внимание размывалось и начинались штампы «выглядит аккуратно».

**Этот пайплайн решает все 6 проблем архитектурно — на уровне скриптов, схем данных и жёсткого порядка волн.**

---

## 2. АРХИТЕКТУРА КОНВЕЙЕРА (4 ФАЗЫ × 2–4 РАУНДА)

```mermaid
flowchart TD
    P1["ФАЗА 1: СБОР (Collector)<br/>Playwright + реальный API/PG18<br/>PNG + DOM X-Ray .metrics.json + MD5"] --> P2

    P2["ФАЗА 2: КРИТИКА (Critics)<br/>Волны по 4–6 критиков<br/>Строго 3–5 целей (12–20 PNG) на агента<br/>Figma-взгляд + DOM-замеры -> JSON + MD"] --> AGG

    AGG["АГРЕГАТОР (aggregate_verdicts.mjs)<br/>Валидация полноты 9 осей<br/>Склейка в DEFECT_LEDGER.json (VAP-R1-XXXX)<br/>Разделение: FOUNDATION vs DOMAIN_LOCAL"] --> P3A

    P3A["ФАЗА 3A: FOUNDATION FIXER (1 агент)<br/>Общие токены, кнопки, шапки, инпуты<br/>Гейты + commit"] --> P3B

    P3B["ФАЗА 3B: DOMAIN FIXERS (волны <=4)<br/>Изолированные домены (schedule, patients...)<br/>Claim Lock + tsc ДО/ПОСЛЕ + commit"] --> P4

    P4["ФАЗА 4: ВЕРИФИКАЦИЯ (Verifier)<br/>Повторный сбор + verify_round_diff.mjs<br/>Сравнение метрик ДО/ПОСЛЕ + Повторная автопсия"] -->|"P0/P1 > 0 или регрессия"| P2
    P4 -->|"P0=0, P1=0, P2<=5"| DONE["✅ ФИНАЛ: ФРОНТЕНД ЧИСТ"]
```

---

## 3. 6 АНТИ-ДЕСТРУКТИВНЫХ ПРЕДОХРАНИТЕЛЕЙ (КАК СДЕЛАТЬ ПРОДУКТИВНО, А НЕ РАЗРУШИТЕЛЬНО)

1. **Двухслойный ремонт (`FOUNDATION` → `DOMAIN_LOCAL`):**
   - Критик классифицирует каждый дефект: это проблема **общей дизайн-системы** (`FOUNDATION`: токен, `canonicalButtons.css`, `AppTopBar`, глобальный CSS инпутов/модалок) или **локального компонента** (`DOMAIN_LOCAL`).
   - В Фазе 3А работает **строго 1 `Foundation Fixer`** ДО запуска доменных фиксеров. Он чинит корень проблемы в дизайн-системе, чтобы 5 доменных фиксеров не плодили 50 локальных `!important`-костылей и не перезаписывали общие CSS-файлы друг друга.
2. **Двойное зрение критика (PNG + DOM X-Ray `.metrics.json`):**
   - Коллектор для каждого скриншота снимает PNG **и** запускает `dom-xray-probe.mjs` прямо в браузере, сохраняя рядом `.metrics.json` с точными координатами и текстами: `horizontalOverflowPx`, `topChromeHeightPx`, `clippedTexts`, `ellipsisCount` (dedup между `clippedTexts` и `innerEllipsisControls`, с учётом `overflow-x: clip`, 3-дочерних кнопок, не-обрезанных flex-`<span>` и `::placeholder` шрифтов; `runDomXrayProbeInPage()` безопасен без аргументов — **запрещено глотать его ошибки в `.catch()`**!), `containerOverflowControls`, `textCollisions`, `typographyBloat`, `styleBloat`, `undersizedTargets`, `primaryCtaCount`, `allCapsViolations`, `inputIconOverlaps`, `rawMachineLeaks`, `darkModeWhiteBlobs`, `overlappingControls`, `consoleErrors`.
   - Критик обязан проверить **оба источника** — это исключает и галлюцинации, и пропуск «мелочей на 2px».
3. **Атомарная сохранность каждого мелкого дефекта (`DEFECT_LEDGER.json`):**
   - Ни один косяк не теряется в пересказах: каждый дефект имеет стабильный сквозной ID `VAP-R{N}-{XXXX}`, привязку к зоне экрана, DOM-селектор, `[ФАЙЛ:СТРОКА]`, конкретное наблюдение и дизайнерское решение.
   - При переходе на Раунд `N+1` леджер **помнит все прошлые дефекты**: исправленные проверяются на закрытие (`FIXED` → `VERIFIED`), недоделанные или всплывшие снова переводятся в `REOPENED`.
4. **Анти-усталость (Микро-пачки для критиков):**
   - Один субагент-критик за раз проверяет **строго 3–5 целевых компонентов** (12–20 PNG в 4-State).
   - Валидатор `aggregate_verdicts.mjs` жёстко отклоняет (`REJECTED`) любой вердикт, где пропущена хотя бы одна из 9 осей или дефект записан без `observation`, `designerProposal`, `severity` и `scopeType`.
5. **Запрет слома логики и типов (Zero-Breakage Gate):**
   - Фиксер **не имеет права** удалять рабочие клинические кнопки/поля (Мандат `8bj`: 5 столпов клиники неприкосновенны!), ломать пропсы `useAppLogic.tsx` или оставлять ошибки TS.
   - Перед коммитом каждого батча обязателен прогон:
     `npm run check:diff -- --all && npm run check:buttons && npm run check:css-tokens && npm run check:react-hooks && npm run check:doors && npm run typecheck -w @dental/web`
   - Пофайловый `git add <file>` (никакого `git add .`!) и коммит строго в `main`.
6. **Анти-регрессионный контроль (`verify_round_diff.mjs`) и защита `[ЧИСТО]`:**
   - Экраны, получившие `0` дефектов в Раунде 1, попадают в `protectedCleanTargets` — фиксеры их не трогают.
   - В Раунде 2+ скрипт `verify_round_diff.mjs` автоматически сравнивает `.metrics.json` **ДО и ПОСЛЕ**. Если на каком-то экране стало хуже (например, чинили кнопку, а вылез `overflow-x` на мобилке) — скрипт поднимает красный флаг `REGRESSION` с ненулевым Exit Code.

---

## 4. 9 ОСЕЙ КРИТИКИ (ЧТО ИМЕННО ИЩЕТ КРИТИК)

1. **Ось 1 — Вертикальный бюджет шапок:** Суммарная высота верхних полос ≤ 160–180px на ПК (≤ 110px на мобайле). Никаких 3–5 этажей.
2. **Ось 2 — Пространство, воздух, зонирование, клиппинг и перекрытия (ЖЁСТКИЙ ДОЁБ!):** Главная рабочая область занимает ≥ 65% ширины ПК (боковые панели не зажимают сетку!), в модалках 100% видимый футер (`max-h-[88dvh]`, 0 срезанных снизу кнопок!), формы разбиты на 3–4 логические зоны с воздухом (`space-y-5`, 0 слипшихся стен и дублей полей), `gap ≥ 8px`, `padding-left ≥ 38px` у инпутов с иконкой, 0px горизонтального скролла, 0 наезда линий/оверлеев на текст карточек, 0 вылетов кнопок за карточки (`containerOverflowControls`), 0 `...` обрубков и `textCollisions`.
3. **Ось 3 — Сырые утечки и локализация:** Ноль UUID, `undefined`, `NaN`, `[object Object]`, `--` двойных дефисов, `snake_case`, ISO-дат `YYYY-MM-DD`, форматирование денег через `money.ts` (`tabular-nums`).
4. **Ось 4 — Когерентность состояний и 0px шума для нормы:** Никаких фейковых `0 ₽`, дублей аллергий в 3 местах, мёртвых Empty States без действия и спам-плашек «В норме» на каждой строке.
5. **Ось 5 — Иерархия действий (1 Primary CTA):** Ровно 1 акцентная кнопка на видимый экран. Ноль дублей одинаковых кнопок в шапке и футере, ноль светофоров и градиентов, единая матрица высот (`36px` desktop / `44px+` mobile) и скруглений.
6. **Ось 6 — Токенизация тем и световая гигиена:** В Dark Mode — 0 слепящих белых пятен/дропдаунов (`lum > 205`), в Light Mode — контраст текста ≥ 4.5:1, всё через `var(--paper)`, `var(--ink)`, `var(--line)`.
7. **Ось 7 — Сенсорная эргономика (Fitts & Apple HIG):** Тач-таргеты на 390×844 строго ≥ 44×44px, на ПК ≥ 28–32px, Primary CTA на мобайле в нижней трети (thumb zone), Bottom Sheets с drag handle, никаких плавающих FAB поверх таблиц.
8. **Ось 8 — Чистота терминологии и UPPERCASE BAN:** Строго `Sentence case` на кнопках, табах и чипах. Ноль советского канцелярита (`043/у`, `804н` в UI-контролах), ноль дев-сленга (`в 1 клик`, `Мандат 8e`, `Soft Negative Stock`), ноль эмодзи в медкартах и актах.
9. **Ось 9 — Эстетика Figma, сдержанная типографика и бан на «Style Cancer»:** Строго ≤3 ступеней шрифта в карточке (0 микрошрифта `<11px`, 0 гигантских подзаголовков и слипшегося `line-height < 1.15`, ≤9 размеров шрифта на экран), ноль нагромождения стилей (0 вложенных рамок 3+ уровней и радужного конфетти `>=4` ярких плиток в одной карточке), Visual Quiet 80/20 на уровне Linear / Apple / Stripe.

Подробнейшая матрица `[БРАК]` vs `[ЭТАЛОН]` — в [`references/CRITIQUE_RUBRIC.md`](references/CRITIQUE_RUBRIC.md).

---

## 5. ФАЙЛОВАЯ СТРУКТУРА ИНФРАСТРУКТУРЫ

```text
.agents/skills/visual-audit-pipeline/
├── SKILL.md                              ← Главная инструкция пайплайна (этот файл)
├── references/
│   ├── CRITIQUE_RUBRIC.md                ← 9-осевая рубрика Арт-Директора + пороги DOM X-Ray
│   ├── SCREEN_REGISTRY.md                ← Полный каталог 70 целей (Views, Overlays, Modals, Portals, Empty = 276 скринов)
│   ├── LEDGER_AND_JSON_SCHEMA.md         ← Строгая JSON-схема вердиктов и сквозного DEFECT_LEDGER.json
│   └── AGENT_PROMPTS.md                  ← Готовые >=5-абзацные промпты для всех 5 ролей роя
└── scripts/
    ├── screen-targets.mjs                ← SSOT список всех целей и реальных hash-URL приложения
    ├── dom-xray-probe.mjs                ← Браузерный DOM-рентген (оверфлоу, обрезки, размеры, белые пятна)
    ├── capture_full_audit.mjs            ← Playwright-коллектор (живая клиника PG18 + PNG + metrics.json + MD5)
    ├── aggregate_verdicts.mjs            ← Валидатор + компилятор DEFECT_LEDGER.json и батчей по доменам
    └── verify_round_diff.mjs             ← Сравнение раундов До/После и детектор регрессий

artifacts/visual-audit/                   ← В .gitignore! Тяжёлые сырые PNG и .metrics.json каждого раунда
└── round_{N}/
    ├── capture_manifest.json
    ├── shots/                            ← {id}_{domain}_{Component}_{WxH}_{theme}.png + .metrics.json
    └── verdicts/                         ← {id}_{Component}_verdict.json + _verdict.md

docs/audits/visual-pipeline/              ← Отслеживается в git! Документальная память между раундами
├── DEFECT_LEDGER.json                    ← Сквозной реестр всех мелких дефектов (VAP-R1-XXXX)
├── ROUND_{N}_MASTER_REGISTRY.md          ← Человекочитаемый сводный реестр раунда
├── ROUND_{N}_VERIFICATION_DIFF.md        ← Автоотчёт До/После и регрессий
└── batches/round_{N}/                    ← Готовые досье-пакеты: FOUNDATION_batch.md, {domain}_batch.md
```

---

## 6. ПОШАГОВЫЙ ОПЕРАЦИОННЫЙ ПРОТОКОЛ (КОГДА ПРИДЁТ ВРЕМЯ ЗАПУСКА)

### Подготовка (1 раз перед Раундом 1)
1. Проверить, что база PG18 и серверы запущены: `npm run dev` (`127.0.0.1:4100` и `127.0.0.1:5173`).
2. Прогнать сухой просмотр целей:
   ```powershell
   node .agents/skills/visual-audit-pipeline/scripts/capture_full_audit.mjs --dry-run
   ```
3. Прогнать unit-тест самой инфраструктуры:
   ```powershell
   node --test scripts/tests/visual-audit-pipeline.test.mjs
   ```

### Запуск каждого раунда (`N = 1..4`)
1. **Фаза 1 (Сбор по ВСЕМ целям без урезания до 5 экранов):** Полный конвейер охватывает **ВСЕ группы `SCREEN_TARGETS`** (`views` + `overlays` + `modals` + `portals` + `empty` — все ~70 целей / ~280 4-State кадров; дробить при необходимости батчами через `--group views`, `--group overlays`, `--group modals,portals,empty`, а не обрубать список после первых 5–8 экранов!). Проверить `capture_manifest.json` (`blankCount === 0`, `duplicateCount === 0`).
2. **Фаза 2 (Критика):** Оркестратор нарезает цели из `capture_manifest.json` на микро-пачки по **3–5 целей (12–20 PNG + их `.metrics.json`)** и запускает критиков волнами по 4–6 субагентов (`TypeName: "self"`, `Model: "inherit"`). Каждый критик пишет `.json` + `.md` в `artifacts/visual-audit/round_{N}/verdicts/`.
3. **Агрегация:** Оркестратор запускает:
   ```powershell
   node .agents/skills/visual-audit-pipeline/scripts/aggregate_verdicts.mjs --round N
   ```
   Скрипт валидирует качество всех вердиктов и формирует `FOUNDATION_batch.md` + `{domain}_batch.md`.
4. **Фаза 3A (Foundation Fixer):** Сначала 1 субагент закрывает `FOUNDATION_batch.md`, прогоняет машинные гейты и коммитит.
5. **Фаза 3B (Domain Fixers):** Волнами ≤ 4 параллельных субагента разбирают доменные батчи (`schedule`, `patients`, `finance`, `visit`, `odontogram`, `settings`, `documents`, `imaging`, `warehouse`, `portal` и др.) с Claim Lock и замером `tsc` ДО/ПОСЛЕ. После завершения каждого батча — пофайловый коммит и обновление статусов в `DEFECT_LEDGER.json`.
6. **Фаза 4 (Верификация Round 2+ и стык с `F2-C`):** Повторный сбор в `round_{N+1}` (сначала `001..008`, затем расширение на **все ~70 целей `SCREEN_TARGETS`** через `check:ui-xray --all`) + запуск:
   ```powershell
   node .agents/skills/visual-audit-pipeline/scripts/verify_round_diff.mjs --prev N --curr (N+1)
   ```
   + перепроверка критиками всех экранов, где были фиксы или регрессии. Обязательная интеграция с [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md): ни один экран волны `F2-C` (перенос на `components/ui/`) не принимается без свежего `check:ui-xray` и 4-State PNG.
7. **Критерий выхода из цикла:** После финальной приёмки по всем группам `SCREEN_TARGETS` в `DEFECT_LEDGER.json`: `P0 === 0`, `P1 === 0`, `P2 <= 5`, `regressions === 0` по `verify_round_diff.mjs` и `check:ui-xray --all` = `0`.
8. **Точечные UI-волны и Двойная Перепроверка (`Anti-Paper-Done`):** Даже вне полного 70-экранного раунда каждая UI-волна обязана: (а) снимать `Tab-by-Tab` 4-State PNG для каждой затронутой вкладки/режима, (б) проходить собственного независимого `flash`-критика воркера (`Уровень 1`), (в) проходить **второго независимого `flash`-критика L1 (`Уровень 2`)** и Матрицу Трассировки ТЗ перед коммитом (0 бумажных `✅ DONE`, 0 комплиментов).

---

## 7. ЕДИНЫЕ РЕЛЬСЫ ЗАХВАТА И КРИТИКОВ (ЗАПРЕТ НОВЫХ `scratch/capture_*.mjs`)

### Основной ежедневный режим для UI-волн: Targeted Paired-Loop (Фиксер ↔ сосед `Model:"flash"`)
Для обычных точечных UI-волн **не гоняй тяжёлый 70-экранный sweep** — используй быструю парную петлю:
1. UI-фиксер снимает **только свои** затронутые экраны:
   `npm run qa:capture -- --screens <id1,id2,...> --spawn-servers --blind --out scratch/visual_runs/<wave>`
2. Готовит слепой манифест:
   `npm run qa:critic:prepare -- --run-dir scratch/visual_runs/<wave> --profile ui_4state --blind`
3. Отдаёт манифест личному соседу **`Model:"flash"` критику** (`<=4` экрана / `<=16` PNG, без `blind_key.json`, B2B-глаз Linear/Apple + `Текст / dente-editorial-copy: X/10`).
4. Проверяет отчёт:
   `npm run qa:critic:validate -- --manifest scratch/visual_runs/<wave>/critic_manifest.json --report scratch/visual_runs/<wave>/critic_report.json --telemetry scratch/visual_runs/<wave>/telemetry.json`
5. При `REJECT`/`WARN` или расхождениях — тот же «тёплый» фиксер правит и переснимает тем же `--screens` до `ACCEPT >= 9.5/10` (0 расхождений); **70-экранный sweep** (`--preset all`) запускается перед релизом и на глобальных аудитах.

Не создавайте одноразовые скрипты захвата в `scratch/` — используйте единый набор команд (размещён в `.agents/skills/visual-audit-pipeline/scripts/`, бюджет `scripts/` остаётся `205/205`):

```powershell
# 1. Захват 4-State PNG + telemetry.json + попиксельный diff (--dry-run без браузера)
#    --spawn-servers: поднимает :4100 (API, DENTE_BACKUP_MODE=off, DENTE_LOW_SPEC=1, случайный ADMIN_SETUP_KEY)
#                     и :5173 (Vite, VITE_DISABLE_HMR=true, VITE_DISABLE_WATCH=true) с гарантированной очисткой в finally.
#    Прогрев Vite (#shift) и закрытие приветственного онбординга (/api/onboarding/v2/my-progress -> completed) включены по умолчанию;
#    флаги --no-warmup и --keep-welcome отключают их для специальных проверок.
#    При ненайденном waitFor-селекторе (напр. тихий редирект #cashbox -> #finance) PNG и finalHash всё равно сохраняются,
#    а телеметрия помечается блокером EXPECTED_SELECTOR_MISSING.
npm run qa:capture -- --spawn-servers --screens 001,004,032 --states desktop-light,desktop-dark,mobile-light,mobile-dark --blind --out scratch/visual_runs/demo_run

# 2. Подготовка слепого манифеста и задания для критика (ui_4state или cbct_arch_opg)
#    В prompt включаются обязательное чтение CRITIQUE_RUBRIC.md + dente-editorial-copy (`Текст / dente-editorial-copy: X/10`).
npm run qa:critic:prepare -- --run-dir scratch/visual_runs/demo_run --profile ui_4state --blind

# 3. Жёсткая проверка critic_report.json (100% слотов, все оси, DISAGREEMENT при ложном ACCEPT на splash/xOverflow/5xx/pageErrors/consoleCrash/expectedSelectorMissing, журнал critic_ledger.jsonl)
npm run qa:critic:validate -- --manifest scratch/visual_runs/demo_run/critic_manifest.json --report scratch/visual_runs/demo_run/critic_report.json

# 4. Сравнение двух раундов (Δ оценки, новые и закрытые REJECT)
npm run qa:critic:diff -- --before scratch/visual_runs/before/critic_report.json --after scratch/visual_runs/after/critic_report.json

# 5. Инвентаризация старых одноразовых скриптов (только чтение, без удаления)
npm run qa:inventory
```

Карта 700+ старых одноразовых скриптов в `scratch/` и `apps/web/`: [`references/ADHOC_CAPTURE_INVENTORY.md`](references/ADHOC_CAPTURE_INVENTORY.md).

---

> **Документ создан:** 2026-11-27 | **Синхронизирован с:** `THE_HAMMER_MASTER_PROMPT.md`, `DESIGNER_VISUAL_INQUISITION_BIBLE.md`, `MOBILE_DESIGN_APPLE_HIG.md`, `SYSTEMIC_ROT_RATCHET.md`.
