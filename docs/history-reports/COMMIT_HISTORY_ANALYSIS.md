# [графика] ПОЛНЫЙ АНАЛИЗ ИСТОРИИ КОММИТОВ `marko1olo/dental-crm`

> **Дата анализа:** 2026-12-03  
> **Ветка:** `main` (origin/main, HEAD = `f824d1eb86`)  
> **Период:** 2026-05-28 02:06:56 +0400 -> 2026-12-03 20:17:15 +0400 (≈189 дней)  
> **Источник:** полная распаковка shallow-репозитория (`git fetch --unshallow`), `git log --numstat`, `gh api`, чтение тел коммитов и диффов ключевых событий.

---

## 0. ГЛАВНЫЕ ЦИФРЫ (одним взглядом)

| Метрика | Значение |
|---|---|
| **Всего коммитов на `origin/main`** | **8 865** |
| Строк добавлено (insertions) | **22 825 953** (~22,8 млн) |
| Строк удалено (deletions) | **18 745 144** (~18,7 млн) |
| Чистый прирост (net) | **+4 080 809** (~4,08 млн строк) |
| Событий «файл изменён» (file-change events) | **314 119** |
| Уникальных путей, когда-либо тронутых | **130 192** |
| Файлов отслеживается сейчас (HEAD) | **38 743** |
| Активных дней с коммитами | **160** из 189 календарных |
| Среднее коммитов на активный день | **55,4** |
| Средний размер коммита | **4 689 строк** (медиана **281**) |
| Среднее файлов на коммит | **35,4** |
| PR-ов в репозитории | **736** (367 merged, 732 closed, 4 open) |
| Issues | **0** |
| Stars / Forks | 10 / 5 |
| Язык | TypeScript |
| Создан репозиторий | 2026-05-27T21:57:03Z |
| Последний push | 2026-12-03T16:18:01Z |
| Размер репо (GitHub) | 4 884 947 KB |
| `.git` локально | **7,2 ГБ** (pack 7,14 GiB, 558 658 объектов) |
| Строк кода TS/TSX сейчас | **541 591** |
| Строк Markdown | **204 563** |
| Строк CSS | **138 114** |
| Строк SQL | **30 242** |
| Тест-файлов (`*.test.*` / `*.spec.*`) | **2 602** |
| PNG-скриншотов в дереве | **12 980** |
| `docs/proofs/` (визуальные доказательства) | **8 491** файлов |
| `docs/screenshots/` | **3 315** файлов |

### Распределение размеров коммитов

| Бин | Кол-во | Доля |
|---|---|---|
| < 10 строк | 1 088 | 12,3% |
| < 100 строк | 3 045 | 34,4% |
| медиана | 281 строк | — |
| p75 | 1 169 | — |
| p90 | 3 583 | — |
| p99 | 25 765 | — |
| > 10 000 строк | 306 | 3,5% |
| max | 11 260 711 (коммит `99bba4e0`) | — |

---

## 1. АВТОРЫ: ПОЛНЫЕ ИМЕНА, EMAIL, ОБЪЁМЫ

### 1.1 Сводная таблица

| # | Полное имя | Email(ы) | Коммитов | Строк (ins+del) | Период активности |
|---|---|---|---|---|---|
| 1 | **marko1olo** | `marko1olo@users.noreply.github.com` (7687), `96879250+marko1olo@...` (291), `9.687925e+07+marko1olo@...` (26), `ihinib81@gmail.com` (151), `barsukdana@gmail.com` (76) | **7 795** (сводно ~8 231 с алиасами) | **29 777 554** | 2026-05-28 -> 2026-12-03 |
| 2 | **google-labs-jules[bot]** | `161369871+google-labs-jules[bot]@users.noreply.github.com` | **440** | 121 189 | 2026-06-09 -> 2026-07-23 |
| 3 | **Петушков А.** | `96879250+marko1olo@...` (285), `ihinib81@gmail.com` (151) | **436** | 167 364 | 2026-06-22 -> 2026-08-14 |
| 4 | **Antigravity AI** | `antigravity@gemini.ai` | **175** | 11 425 669 | 2026-07-04 -> 2026-07-09 |
| 5 | **facebook338435-create** | `facebook338435@gmail.com` | **10** | 67 839 | 2026-06-05 -> 2026-06-06 |
| 6 | **dependabot[bot]** | `49699333+dependabot[bot]@...` | **6** | 48 | 2026-08-13 (один день, 6 PR) |
| 7 | **Antigravity** | `antigravity@gemini.internal` | **1** | 2 | 2026-08-04 |

**Co-authored-by в телах коммитов:** marko1olo — 480, google-labs-jules[bot] — 135, dependabot[bot] — 6.

> **Важно:** «Петушков А.» — это тот же человек (те же email `96879250+...` и `ihinib81@gmail.com`, что и у marko1olo), просто другое отображаемое имя в некоторых коммитах. Формально в git это два author-записи, фактически — один разработчик, работавший под двумя именами.

### 1.2 Матрица «автор x месяц»

| Месяц | marko1olo | jules[bot] | Петушков А. | Antigravity AI | facebook... | dependabot |
|---|---:|---:|---:|---:|---:|---:|
| 2026-05 | 6 | — | — | — | — | — |
| 2026-06 | 76 | **300** | 121 | — | 10 | — |
| 2026-07 | **1 679** | 140 | 271 | 175 | — | — |
| 2026-08 | 1 311 | — | 44 | 1 (Antigravity) | — | 6 |
| 2026-09 | **2 049** | — | — | — | — | — |
| 2026-10 | 1 464 | — | — | — | — | — |
| 2026-11 | 1 120 | — | — | — | — | — |
| 2026-12 | 90 | — | — | — | — | — |

**Вывод:** после 14 августа 2026 **все коммиты исключительно от marko1olo** — боты и «второе имя» ушли из истории. Июнь — месяц пилота AI-ассистентов (Jules, 300 коммитов), июль — Antigravity AI (175, включая гигантский `99bba4e0` на 11,1 млн строк), затем — соло-режим.

### 1.3 Типы коммитов (Conventional Commits)

| Префикс | Кол-во | Доля |
|---|---:|---:|
| `feat` | 2 730 | 30,8% |
| `fix` | 2 454 | 27,7% |
| без префикса / прочее | 1 252 | 14,1% |
| `refactor` | 1 051 | 11,9% |
| `docs` | 637 | 7,2% |
| `test` | 335 | 3,8% |
| `chore` | 235 | 2,7% |
| `perf` | 86 | 1,0% |
| `style` | 23 | 0,3% |
| `ci` / `seo` / `security` / проч. | ~60 | ~0,7% |

**Merge-коммиты:** 415 всего  
- `Merge PR #N:` — 168  
- `Merge origin/...` / `Merge branch ...` — 188  
- `Merge pull request #N:` — 39  

**`[skip ci]`:** 2.  
**Тела коммитов непустые:** 4 197 из 8 863 (47,4%).  
**Кириллица в subject:** 1 118 (12,6%), латиница — 7 745.

### 1.4 Топ-скоупы (области изменений)

| Скоуп | Упоминаний | Скоуп | Упоминаний |
|---|---:|---|---:|
| `web` | 436 | `telephony` | 93 |
| `api` | 324 | `settings` | 91 |
| `schedule` | 303 | `portal` | 72 |
| `ui` | 243 | `analytics` | 68 |
| `radiology` | 243 | `043` (форма) | 63 |
| `audit` | 206 | `imaging` | 61 |
| `finance` | 191 | `billing` | 58 |
| `odontogram` | 173 | `emr` | 57 |
| `clinical` | 143 | `payroll` / `anesthesia` | 54 / 54 |
| `sanpin` | 132 | `perio` | 52 |
| `documents` / `lab` | 126 / 126 | `warehouse` | 51 |
| `shared` | 122 | `communications` | 48 |
| `copilot` | 117 | `security` / `marketing` | 42 / 42 |
| `patients` | 115 | `ratchet` | 39 |
| `treatment-plans` | 107 | `insurance` / `pediatric` | 39 / 39 |
| `visit` | 102 | `orthodontics` | 37 |
| `inventory` | 95 | `dicom` | 36 |

### 1.5 Типы файлов (по числу изменений)

| Расширение | Событий | Расширение | Событий |
|---|---:|---|---:|
| `.ts` | 74 283 | `.css` | 5 466 |
| `.js` | 64 283 | `.html` | 2 797 |
| `.tsx` | 45 223 | `.sql` | 810 |
| `.png` | 31 291 | `.dcm` (DICOM) | 662 |
| (без расширения) | 26 651 | `.yml` | 450 |
| `.map` | 22 462 | `.ps1` | 206 |
| `.md` | 10 659 | `.py` | 115 |
| `.json` | 6 770 | `.wasm` | 54 |
| `.mjs` | 6 753 | `.stl` | 48 |

### 1.6 Топ каталогов

| Путь | Событий | Комментарий |
|---|---:|---|
| `apps/` | 129 784 | ядро: web (97 772) + api (31 679) |
| `node_modules/` | 108 632 | **трагедия истории** — см. §4.2 |
| `docs/` | 27 828 | proofs (19 674) + screenshots (6 041) |
| `scratch/` | 9 828 | временные pgdata |
| `.agents/` | 6 417 | конституция агентов, archon |
| `packages/` | 6 074 | shared |
| `artifacts/` | 4 798 | edge-cdp снимки |
| `.local-pg-data/` | 4 716 | локальный PostgreSQL |
| `scripts/` | 4 249 | гейты, чекеры, смоуки |
| корень | 1 960 | README, .env.example, лаунчер |
| `dente-db/` | 1 942 | ещё одна копия PG |

---

## 2. ВРЕМЕННАЯ СТАТИСТИКА: ЧАСЫ, ДНИ, НЕДЕЛИ

### 2.1 Часы суток (локальное время +0400)

| Час | Коммитов | Час | Коммитов |
|---:|---:|---:|---:|
| 00 | 555 | 12 | 493 |
| 01 | 437 | 13 | 474 |
| 02 | 287 | 14 | 427 |
| 03 | 253 | 15 | 417 |
| 04 | 130 | 16 | 468 |
| 05 | 146 | 17 | 373 |
| 06 | 59 | 18 | 429 |
| 07 | 119 | 19 | 467 |
| 08 | 101 | 20 | 517 |
| 09 | 197 | 21 | 521 |
| 10 | 377 | 22 | 520 |
| 11 | 436 | **23** | **660** <- пик |

**Блоки суток:**
- Ночь 00–05: **1 662** (18,8%)
- Раннее утро 06–09: 476 (5,4%)
- День 10–17: **3 465** (39,1%)
- Вечер 18–23: **3 114** (35,1%)

Пик на 23:00 и ночной блок 18,8% — типичный режим «работа до утра». Минимум в 06:00 (59) — «спящий час».

### 2.2 Дни недели

| День | Коммитов |
|---|---:|
| Пн | 1 194 |
| Вт | 1 195 |
| **Ср** | **1 720** <- пик |
| Чт | 1 392 |
| Пт | 1 213 |
| Сб | 1 076 |
| Вс | 1 073 |

Выходные несут ~24% всех коммитов — работа ведётся 7 дней в неделю.

### 2.3 Тепловая карта «месяц x день недели»

```
месяц    Пн   Вт   Ср   Чт   Пт   Сб   Вс
2026-05   0    0    0    6    0    0    0
2026-06  71   66  262   12    5   27   64
2026-07 335  408  625  545  228   86   38
2026-08 237  109  107  139  208  249  313
2026-09 206  301  328  301  326  261  326
2026-10 153  160  213  258  235  265  180
2026-11 192  145  130  102  211  188  152
2026-12   0    6   55   29    0    0    0
```

- **Июль:** жёсткий пик будних (Пн–Чт), выходные почти замерли (86/38) — режим «сдачи phase 5».  
- **Август:** инверсия — пик на выходных (Сб 249, Вс 313), будни провалены (Вт–Ср ~108) — видимо, массовые синхронизации/«sweep» в выходные.  
- **Сентябрь:** почти идеально равномерно все 7 дней по ~300 — режим «волны ежедневно».  
- **Октябрь–ноябрь:** лёгкий спад к выходным, пик Ср–Чт.

### 2.4 Интервалы между коммитами (burstiness)

| Метрика | Значение |
|---|---|
| Медиана паузы | **187 с** (~3 мин) |
| Средняя | 1 429 с |
| p90 | 1 965 с (~33 мин) |
| p99 | 31 965 с (~8,9 ч) |
| Паузы ≤ 60 с | 2 171 (**24,9%**) |
| Паузы ≤ 10 с | 486 (**5,6%**) |

Четверть всех соседних коммитов — в пределах минуты. Это либо пачечная работа (серия мелких коммитов подряд), либо автоматические записи. Рекорд «плотности» — 30-минутные бакеты:

| Бакет | Коммитов |
|---|---:|
| 2026-07-06 23:30 | **156** (merge-сессия Antigravity) |
| 2026-07-30 05:00 | 79 |
| 2026-06-24 19:00 | 59 |
| 2026-07-02 20:00 | 52 |
| 2026-07-27 03:30 | 46 |
| 2026-07-29 00:00 | 45 |

### 2.5 Самые длинные «marathon»-спринты подряд

| Стreak | Дней |
|---|---:|
| **2026-08-21 -> 2026-11-12** | **84 дня подряд** (!) |
| 2026-07-22 -> 2026-08-19 | 29 |
| 2026-11-14 -> 2026-11-28 | 15 |
| 2026-06-28 -> 2026-07-10 | 13 |
| 2026-06-20 -> 2026-06-26 | 7 |
| 2026-07-15 -> 2026-07-19 | 5 |
| 2026-12-01 -> 12-03 | 3 |

**Перерывы ≥ 2 дней (единственные «отпуска» за 189 дней):**

| Пауза | Дней |
|---|---:|
| 2026-05-29 -> 06-04 | 7 |
| 2026-06-10 -> 06-19 | **10** (самая длинная) |
| 2026-07-11 -> 07-14 | 4 |
| 2026-06-07 -> 06-08 | 2 |
| 2026-07-20 -> 07-21 | 2 |
| 2026-11-29 -> 11-30 | 2 |

Три «каникулы» длиннее 3 дней за всё время проекта. 84-дневный непрерывный streak с 21 августа по 12 ноября — экстремальный режим.

---

## 3. ПОМЕСЯЧНЫЙ РАЗБОР (8 месяцев, каждый — детально)

### 3.1 МЕСЯЦ 0: МАЙ 2026 — «Импорт базовой линии»

| | |
|---|---|
| Коммитов | **6** |
| Активных дней | **1** (28 мая) |
| Строки | **+130 567 / −57** |
| Событий файлов | 322 |
| Авторы | marko1olo x6 |

**Хронология (полная, все 6 коммитов):**

| Время | Hash | Субъект | Файлы | +/− |
|---|---|---|---:|---:|
| 02:06:56 | `57d8a7817891a64d03bf18b11eb4ea2f684f5318` | **chore: import dental crm baseline** | 308 | **+129 989 / −0** |
| 02:38:26 | `b4af16684d7ed8ce0e1d7961f4a251cf7ac1d5df` | chore: checkpoint dental crm updates | 8 | +334 / −55 |
| 02:44:29 | `26c570b97885309d09639400bc5ee5e39c42bb68` | chore: capture smart imports update | 1 | +161 / −0 |
| 02:45:14 | `68b35ffd5a358cea6fbca6058494c8e5a276435b` | chore: capture dental crm follow-up updates | 3 | +78 / −0 |
| 02:46:03 | `3d1981d27b5615feba01817f178ac44007d6adcc` | docs: update dental crm migration plan | 1 | +2 / −0 |
| 02:47:40 | `c465b0f679...` | chore: capture smart imports tail | 1 | +3 / −2 |

**Полное имя автора:** `marko1olo <barsukdana@gmail.com>` — первый коммит репозитория.  
**Что внутри базового импорта (`57d8a781`):**  
- `.env.example` (131 строка), `.gitignore`, README (199)  
- `apps/api/drizzle/` — миграции 0000–0023 + meta-снапшоты Drizzle (некоторые снапшоты по 4 000 строк)  
- `apps/api/src/`: `schema.ts` (689), `documents/guards.ts` (784), `renderDocument.ts` (3 446), `routes/imaging.ts` (**4 199**), `routes/smartImports.ts` (**3 751**), `routes/telegram.ts` (2 426), `sampleData.ts` (**9 279**), `speech/gateway.ts` (1 652), `speech/keyPool.ts` (473), `pricelist/analyzer.ts` (815) и др.  
- Весь `apps/web` (React-монолит того времени), `packages/shared`, `scripts`.

Это не «начало с нуля», а **перенос уже существующего дерева** (видимо, из локального Clinic_MVP/dental-crm) в свежий GitHub-репозиторий. 130 строк baseline за 41 минуту.

---

### 3.2 МЕСЯЦ 1: ИЮНЬ 2026 — «Эпоха ботов и первых PR»

| | |
|---|---|
| Коммитов | **507** |
| Активных дней | **13** |
| Строки | **+271 426 / −123 345** |
| Событий файлов | 1 270 |
| Авторы | **jules[bot] 300**, **Петушков А. 121**, marko1olo 76, facebook338435-create 10 |

**Полная хронология дней:**

| День | n | +/− | Кто | Что происходило |
|---|---:|---|---|---|
| 06-05 | 2 | +109 011/−14 266 | facebook..., marko1olo | Первые «чекпоинты» после импорта: `d78ae47a` +58 112/−8 241 (199 файлов), `a14f4919` **feat: expand dental CRM workbench** +50 899/−6 025 (185 файлов) |
| 06-06 | 9 | +1 345/−141 | facebook... | Merge + `feat: parse russian dental icd and plan sections` |
| 06-09 | 9 | +466/−80 | **jules[bot]** | **Дебют Jules:** [палитра] aria-busy, [perf] Zod-оптимизации, [тест] тесты Telegram, [замок] security fix (command injection в PDF path), [очистка] extract telegram webhooks |
| 06-20 | 18 | +9 363/−6 816 | marko1olo | Начало разбора App.tsx: MarketingView, `extract 5500 lines ... AppHelpers.tsx` |
| 06-21 | 53 | +83 212/−38 543 | marko1olo 44, jules 9 | **День декомпозиции монолита:** ShiftView/PatientCockpit lazy, SettingsStore/ImagingStore, `extract 12000 lines into useAppLogic hook` (+29 286/−11 848), попытка `decouple 14000-line useAppLogic into 4 domain hooks` (+11 948/−11 441) — и **REVERT** той же ночью (`73b303c8` +11 549/−12 056) |
| 06-22 | 36 | +2 184/−1 000 | jules 5, marko 13, **Петушков 18** | Дебют «Петушков А.»: серия PR #211–#238 (тесты, рефакторы, блокировки) |
| 06-23 | 1 | +96/−0 | jules | PR #1: `test: add tests for releaseSourceSnapshotSha256` — **самый первый PR в репозитории** (создан 2026-06-23T23:58:45Z) |
| **06-24** | **262** | +44 392/−20 598 | **jules 205, Петушков 57** | **Рекорд дня для ботов.** Jules сыплет мелкие PR-коммиты пачками: perf-оптимизации (DICOM series, patient insights, Zod), security (insecure ID), десятки [тест]-тестов. Петушков мержит PR #43–#142. Отдельно: `4749dd9f` +9 445 и `345e2322` **−9 446** — optimize/revert одной правки в один день |
| 06-25 | 12 | +303/−61 | jules | Тесты taxPaymentYear, server-side timeout для DICOM scan |
| 06-26 | 3 | +387/−14 | jules | Тесты savePersistentState / getPersistentStateMeta |
| 06-28 | 11 | +4/−3 | Петушков | Мержи и фикс typecheck после merge security/perf PR |
| 06-29 | 35 | +14 443/−39 215 | **Петушков 35** | Серия merge PR #178+, `perf: optimize ZIP manifest` |
| 06-30 | 56 | +6 220/−2 608 | jules 56 | Финальный «залп» Jules июня: тесты createTelegramQrSvg, mprSliceFraction и др. |

**Недели июня:**
- **W23 (05–06.06):** 11 коммитов, +110 356/−14 407 — checkpoint'ы facebook-аккаунта + расширение workbench.  
- **W24 (09.06):** 9 коммитов, +466/−80 — пилот Jules (только тесты/perf/security).  
- **W25 (20–21.06):** 71 коммит, +92 575/−45 359 — marko1olo атакует App.tsx (извлечение stores, helpers, useAppLogic; revert декомпозиции).  
- **W26 (22–28.06):** 325 коммитов, +47 366/−21 676 — **доминация ботов**: jules 226, Петушков 86, marko 13. PR-конвейер.  
- **W27 (29.06–05.07):** 318 коммитов, +116 793/−70 656 — Петушков 159 + jules 149 + Antigravity 10. `feat: complete ShadowAnalyst integration` (+39 942/−3 894, 206 файлов), `refactoring of local smart parsers with fuzzy NLP matching` (+7 655/−16 022).

**Ключевые события июня:**  
1. Запуск **google-labs-jules[bot]** (Google AI-агент) — 300 коммитов за 3 недели, преимущественно мелкие тесты/perf/security с emoji-префиксами ([палитра][тест][perf][замок][очистка]).  
2. Появление **«Петушков А.»** — активный мержер PR-ов (#43–#178+).  
3. Начало **великой декомпозиции App.tsx**: 5 500 -> AppHelpers, 12 000 -> useAppLogic, неудачная попытка 4 доменных хуков с быстрым revert.  
4. **Первый PR (#1)** 23 июня. К концу июня PR-ов уже ~200.

---

### 3.3 МЕСЯЦ 2: ИЮЛЬ 2026 — «Взрыв: Antigravity, node_modules, ARCHON, волны parity»

**Самый тяжёлый месяц истории:**

| | |
|---|---|
| Коммитов | **2 265** (25,6% всех) |
| Активных дней | **25** |
| Строки | **+13 300 368 / −11 431 261** |
| Событий файлов | **156 042** (49,7% всех событий!) |
| Авторы | marko1olo 1 679, Петушков 271, **Antigravity AI 175**, jules 140 |

**День за днём:**

| День | n | +/− | Кто | Суть |
|---|---:|---|---|---|
| 07-01 | 54 | +11 588/−17 234 | jules 48, П 6 | Jules: тесты documentPayload, ShadowAnalyst precursors |
| **07-02** | **158** | +42 675/−4 771 | **П 117**, jules 41 | Петушков: масштабная сессия; `feat: complete ShadowAnalyst integration` (в W27) |
| 07-03 | 4 | +410/−12 | jules | Дожим тестов |
| **07-04** | 10 | +39 605/−6 258 | **Antigravity AI 9** | **Дебют Antigravity:** `feat: complete Phase 1 and 2 (Docker, PWA, Postgres Read Queries)` (+4 451/−1 438), Phase 3: patients/visits/schedule mutations -> Postgres, `core auth system`, `registration/login/profile` |
| 07-05 | 1 | +1 852/−558 | Antigravity | odontogram dense layout |
| **07-06** | **158** | +19 514/−1 622 | **Antigravity 158** | **Один день — 158 коммитов!** Merge-сессия: десятки `Merge origin/add-test-...`, `fix/...`, `refactor/...` влиты пачкой (23:18–23:33 — 156 коммитов за 15 минут в бакете 23:30) |
| 07-07 | 3 | +25 082/−9 722 | Antigravity | Крупные merge-правки |
| **07-08** | 19 | **+11 110 803/−154 000** | jules 16, AG 3 | **РЕКОД ВСЕХ ВРЕМЁН.** Коммит `99bba4e0c487caca2583e30cdf04a1d363204811` от **Antigravity AI**, 2026-07-08 00:50:28 +0400: `chore: final cleanups and script removals` — **65 005 файлов, +11 107 118 / −153 593**. Внутри: тысячи `.data/dental-crm-state-*.json` снапшотов, HTML-шлюзов, DICOM-серий `radiology/demo_cbct/I0000000-...dcm` и пр. Фактически — «заливка» runtime-артефактов в индекс |
| 07-09 | 1 | +64 759/−2 288 | Antigravity | `auto: save local changes` (370 файлов) |
| 07-10 | 2 | +40 474/−8 066 | marko1olo | Возврат marko: `auto: sync project changes` |
| *07-11->14* | — | — | — | **Пауза 4 дня** |
| **07-15** | 25 | +271 206/−326 927 | marko | `chore: complete phase 5 testing and ui verification` (2 892 файла, +35 270/−152 621); `chore(architect): global biome formatting, fix api DB schema mismatch, eliminate ts-nocheck from 13k...` (**+233 764/−171 046**, 543 файла); `docs(rules): add .cursorrules and .clauderules for swarm agent guidance` |
| **07-16** | **90** | +253 082/−204 393 | marko 84 | Быстрый-book слоты, диктовка/волна формы, `fix: restore Russian language spelling from corrupt automated replacements` (2 404 файла, +12 768/−16 668 — откат «кракозябр»), mojibake fixes |
| **07-17** | 77 | +166 429/−51 966 | marko 76 | PatientFamilyCard, feature toggles (1 337 файла), completed services checklist, `feat(ui): refine patient docs, status dots, modular tops` (1 954 файла) |
| 07-18 | 31 | +35 266/−18 842 | marko 16, jules 15 | mojibake onboarding, Settings modularity, `perf: use async fs in dicom magic header` (jules) |
| 07-19 | 8 | +670/−227 | jules | Дожим |
| 07-22 | 31 | +16 432/−1 199 | marko | **`docs: add complete 63 feature specification cards for IDENT and DentalPRO parity`** + enrich 13 technical fields — старт программы паритета с конкурентами |
| **07-23** | **147** | +54 700/−52 376 | marko 115, П 31 | **ВОЛНЫ PARITY 6–16 одной рукой:** wave 6 (#17,19,22,30,32) -> wave 7 -> 8 -> 9 -> 10 -> 12 -> 13 -> 14 -> 15 -> 16, каждый «with DDL, Fastify routes, React widgets & 10/10 edge test», потом embed 33 standalone widgets в ShiftView/ScheduleView/PatientsView/VisitView/DocumentsView/FinanceView/PayrollView/CommunicationsView/MarketingView/SettingsView. PR #431. |
| **07-24** | 89 | +77 111/**−2 042 326** | marko | `chore: sync local worktree and PR resolutions` (`e8babe58` −1 987 152, 475 файлов), `sync final local updates` (900 файлов), `sync final working tree changes` (865) — **массовая зачистка мусора/дублей** |
| 07-25 | 45 | +4 383/−3 425 | marko | Мелкие фиксы |
| 07-26 | 29 | +17 537/−25 045 | marko | Типы, UI |
| **07-27** | **177** | +75 523/**−8 368 619** | marko 176 | **САМОЕ КРУПНОЕ УДАЛЕНИЕ В ИСТОРИИ:** `3f19125b46` **fix(repo): снять node_modules с отслеживания — он затирал исходники при checkout** — **53 771 файл, −7 295 753 строк**. Тело коммита (читано полностью): в `.gitignore` node_modules был первым пунктом, но 53 771 файл уже лежал в индексе; симлинк `node_modules/@dental/api` -> `apps/api` заставлял git отслеживать ОДИН физический файл по двум путям с РАЗНЫМ содержимым; при checkout старая копия **перетирала исходники** молча. Обнаружено после `git reset --hard`, когда пропали правки `tunnel.ts`, `visits.ts`, `taxPaymentSnapshot.ts`. Дублировалось 7 157 файлов через @dental/*. Проверено: typecheck 0, 563/563 тестов.  
Тот же день: `8bc7a7f38e` — добор **−964 505** (6 607 файлов остатков воркспейсов), `4a08728e0e` fix(tests) −91 338, `d234414de5` **feat(migration): перенос чужой базы под ключ** (тело 8 546 символов: гибридное сопоставление колонок в 3 слоя, профили IDENT/DentalPRO/Инфодента/1С, карантин, LLM видит только статистический портрет колонок — не значения, чтобы не галлюцинировать ПДн), `56363b60db` async-конвейер миграции (uploadStore, sha256 на лету, 512 МБ, без base64), `c28c9c53` **fix(деньги): касса научилась принимать копейки**, `4b6316ff` docs(agents) — единая конституция, верный движок БД (PGlite-миф vs настоящий PostgreSQL 18 на 5432) |
| **07-28** | **405** | +600 531/−95 252 | marko | **СТАРТ [ARCHON] (00:45).** 405 коммитов за день! Первый: `8c87dcd9` docs(агенты): «закон утверждал, что базы нет на 5432 — агентов уводили от живого движка» (тело 1 413 симв.: PGlite-миф, postmaster.pid с PID -42, настоящий раннер migrate.ts с sha256 в _dente_migrations). Далее — десятки ARCHON-фиксов: вёрстка, склад («1.0000 шт.»), смена, документы (UTC-даты 025/у), доступы (приглашение выдавало права владельца), прайс («номер кабинета оценивал услугу — занижение цены в 12 раз»), ревью MM6/NN6. Плюс `589d63a4` −62 998 (apps/api/dist из индекса — «уязвимая сборка»), `c086c4ad` **+477 186** (скрипт, дописывающий в schema.ts, лежал в репо и сломал бы сборку дублями) |
| **07-29** | **496** <- РЕКОРД ДНЯ | +130 778/−26 726 | marko 493 | **Самый плотный день в истории: 496 коммитов.** Непрерывный поток с 00:01 до 23:59. Каждые ~20-й коммит: 00:01 ARCHON вёрстка «Снимки» в ночной теме; 00:39 склад «1.0000 шт.»; 01:08 средний риск пациента == спокойный; 01:46 дата 025/у по UTC; 02:24 приглашение сотрудника давало права владельца; 06:39 **занижение цены в 12 раз**; 09:02 onConflictDoNothing пустышка; **11:24 `36e586681b` test(стражи): settings/imaging краснели на разобранном монолите, а 36 их требований «выполнял» комментарий** (тело 7 019 симв.); **14:28 `7667de02af` recon: граница DENTAL_STATE_PERSISTENCE, 9 модулей из 27** (тело **8 648 симв.** — самое длинное тело в репо: 40 файлов db/**, 7 test, 33 prod, 6 не касаются хранилища, честный знаменатель 27, уважают 9, игнорируют 18); **14:45 `184068cc94` guard: граница объявлена и закреплена сторожем** (7 128 симв.); 11:07 `7067b05bfa` smoke:schedule-view-source обвинял ScheduleView в чужом коде (7 161 симв.); 14:33 fix(долг) «порог <1 руб. уносил копейки»; 16:42 finalize workspace |
| **07-30** | 149 | +227 980/−8 544 | **П 112**, marko 37 | `87c2fb1e1c` sync runtime state (5 261 файл, +212 820); серия docs: epic README (b86f1895 -> b94f2e82 -> 8d5baf11 -> 360d5522 -> 0830d226 — пять итераций MEGA README с баннерами 16:9); `ci: add automated release notes`; PR #590 (N+1 в campaigns) |
| 07-31 | 56 | +11 978/−863 | marko | clinical phase handoff UI, agent workflows |

**Июльские недели:**
- **W28 (06–10.07):** 183 коммита, **+11 260 632/−175 698**, 66 882 события — неделя гигантского `99bba4e0`. Antigravity 165, jules 16.  
- **W29 (15–19.07):** 231, +726 653/−602 355 — marko 201: biome formatting, phase 5, quick-book, русский язык.  
- **W30 (22–26.07):** 341, +170 163/**−2 124 371** — волны parity + sync-зачистки.  
- **W31 (27.07–02.08):** **1 567 коммитов**, +1 075 084/**−8 682 095**, 75 405 событий — **самая плотная неделя**: node_modules purge, ARCHON-день 496, CDA DEFECT #125+ (начало).

**Направления июля:** (1) Antigravity-миграция на Postgres/Docker/PWA/auth; (2) взрыв PR-конвейера и merge-сессий; (3) программа **63 feature parity** с IDENT/DentalPRO волна за волной; (4) **[ARCHON]** — агент-инквизитор, разбирающий каждый дефект с замерами и русскими манифестами; (5) катастрофа node_modules и её лечение; (6) движок миграции чужих баз; (7) эпическая чистка README.

---

### 3.4 МЕСЯЦ 3: АВГУСТ 2026 — «CDA-дефекты, чистка артефактов, compliance»

| | |
|---|---|
| Коммитов | **1 362** |
| Активных дней | **30** |
| Строки | **+2 838 005 / −2 884 163** (почти в ноль) |
| Событий файлов | 34 061 |
| Авторы | marko1olo 1 311, Петушков 44, dependabot 6, Antigravity 1 |

**Дней 30 из 31 (нет только 08-20).** Полный список дней (n, +/−):

```
08-01 106 +17238/-177670   08-02 178 +11056/-4421     08-03 74  +312267/-314209
08-04 28  +1652/-640       08-05 12  +11797/-14992    08-06 23  +551934/-471640
08-07 37  +114612/-65690   08-08 40  +73620/-761298   08-09 31  +99015/-6566
08-10 31  +20178/-14056    08-11 15  +76820/-30288    08-12 24  +74965/-7784
08-13 60  +74078/-53251    08-14 114 +41019/-543753   08-15 11  +7328/-1123
08-16 24  +54554/-15218    08-17 31  +24208/-25822    08-18 11  +12052/-594
08-19 30  +44543/-10560    08-21 26  +43025/-4046     08-22 66  +508836/-21482
08-23 15  +18734/-1435     08-24 42  +21167/-2345     08-25 55  +153344/-26024
08-26 41  +89633/-18347    08-27 56  +133964/-61548   08-28 31  +132598/-17293
08-29 26  +34601/-7902     08-30 65  +38372/-10239    08-31 59  +40795/-193927
```

**Ключевые события:**

1. **Волна DEFECT #73 -> #2638 (CDA / ЕГИСЗ РЭМД)** — 217 коммитов с `DEFECT #...`, все 02–03 августа. Формальные дефекты CDA R2: nullFlavor вместо фейковых дат рождения 19000101, assignedAuthor id, TOCTOU на FOR UPDATE в Form 043/у, realmCode RU, custodian OID, specimen entryRelationship и т.д. до #2638. Масштаб: от #73 до #2638 — «инквизитор» нашёл и закрыл **тысячи** пронумерованных дефектов.

2. **`ad8f12499e` chore(sync)** 06.08: **+522 529/−387 577**, 1 482 файла — sweep outstanding agent and user changes.

3. **`5a27cd6ee483` fix(web)** 08.08: «приложение не загружалось вообще — разорвана цепочка ре-экспорта» (тело 2 735 симв.): белый экран из-за отсутствия экспорта `collectDicomWorkstationClientFacts` (и ещё 2 символов) из AppHelpers; tsc зелёный, а Vite/браузер — нет; добавлен `smoke:browser-boot`; обнаружен «храповик по смоукам» — continue-on-error + set +e + exit 0 = 126 смоуков не блокировали ничего.

4. **`dad058d452`** 08.08: −627 166 (scratch/agent файлы из корня, 1 261 файл).

5. **`6ff71209ed` fix(security)** 14.08: −511 846 (2 213 файла generated browser artifacts, ratchet tracked-ignored -> 0).

6. **`830518b73b` feat(crm)** 22.08: **+339 767**, 1 024 файла — «industrial-grade 8-domain swarm»: odontogram 1-click radial menu, WebRTC telephony, 54-FZ split tenders, 804n BOM writeoff, 3-tier plans, SanPiN 257/u, waitlist, FNS XML, Windows EXE / Android APK / PWA outbox.

7. **`d414d6f7a8`** 03.08: −299 343 — replace 13MB recursive CDA monolith with modular flat generator.

8. **`44360492cf` feat(family)** 01.08: 4 911 файлов (+830/−175 164) familyGroupId persistence.

9. **`892a379f32` feat(seo)** 14.08: 2 506 файлов — OpenGraph, JSON-LD, robots, sitemap.

10. **`7312830160` feat(compliance)** 25.08: 1 579 файлов, +82 616 — state integrations, 152-FZ logging, chaos resilience.

11. **Waves 4–24 (28–29.08):** lab orders, WebRTC, 8-role RBAC, CMO 043/y, AES-GCM vault, EGISZ CDA, anesthesia, SanPiN, 54-FZ shift, audit 152-FZ, CryptoPro UKEP, hot-folder radiology, MDLP DataMatrix, 3-tier plans, zero-trust — **20 волн за 2 дня**.

12. **`fb30a9de4f` fix(sanpin)** 31.08: −188 795 — «restore missing closing div» (одна незакрытая div-ка утащила 188k строк?? — на деле, видимо, пересборка/откат).

13. **Dependabot:** 13.08 — 6 коммитов за 32 секунды (14:14:51–14:15:23): socks, fuse.js и др.

14. **Gemini Live STT:** 31.08 23:52 `9eac22c9dd` — интеграция реального Gemini Live Bidi STT + Translation в lab websocket.

**Августские недели:** W32 (+1,16M/−1,64M: sweep + CDA + scratch purge), W33 (+349k/−665k: untrack artifacts, тесты), W34 (+651k/−64k: swarm CRM), W35 (+604k/−144k: compliance, SanPiN, offline PWA mesh + KKT spooler), W36 (514 коммитов, переход в сентябрь).

**Характер месяца:** почти нулевой net при огромной gross-активности — месяц **очистки и комплаенса**: вычищают мусор из git (−1,6M+), закрывают CDA-дефекты, ставят 152-FZ/СанПиН, при этом наращивают фичи (swarm, waves).

---

### 3.5 МЕСЯЦ 4: СЕНТЯБРЬ 2026 — «Режим волн 200+, Mandate 8*, ежедневный марафон»

| | |
|---|---|
| Коммитов | **2 049** |
| Активных дней | **30** (все дни месяца без исключения!) |
| Строки | **+1 511 381 / −798 919** |
| Событий файлов | 19 400 |
| Авторы | **marko1olo x2 049 — 100%** |

**Ни одного дня без коммита. Средняя — 68,3 коммита/день.**

**Недели:**
| Неделя | n | +/− | Большие |
|---|---:|---|---|
| W36 (31.08–06.09) | 514 | +395 731/−260 118 | touch targets Fitts, 152-FZ RBAC (`51a09666` 1 434 файла), Sber POS |
| **W37 (07–13.09)** | **723** | +315 610/−254 772 | **самая плотная неделя сентября**: facade purge, Wave 169–199, modal matryoshka, `docs(audit): document wave 169...` |
| W38 (14–20.09) | 298 | +147 556/−142 104 | Wave 200 (mount 26 components), `a15a1919` docs +52 170 (60-day hourly git timeline!), purge hospital 025u (−20 421) |
| W39 (21–27.09) | 457 | +498 761/−274 783 | smartImports SSE, renderDocument <800 lines, Wave 325, FEFO, Monte Carlo dice audit |

**Day-by-day (все 30 дней, сжато):**

| День | n | +/− | Суть (по scope и first/last) |
|---|---:|---|---|
| 09-01 | 62 | +98 710/−10 614 | wave 25–26, red team remediation, iPad/PWA |
| 09-02 | 48 | +85 100/−21 054 | compliance waves 5–7, **`51a09666` 152-FZ RBAC** |
| 09-03 | 96 | +63 228/−11 553 | crypto cades-bes tamper, tenant isolation Wave 10 |
| 09-04 | 143 | +64 039/−11 363 | competitive-audit sync, doctor autonomy |
| 09-05 | 23 | +6 810/−5 555 | |
| 09-06 | 83 | +37 049/−6 052 | |
| 09-07 | 121 | +49 433/−10 465 | solo doctor lead conversion |
| 09-08 | 87 | +41 745/−2 798 | |
| 09-09 | 94 | +28 274/−8 253 | |
| 09-10 | 75 | +53 401/−23 588 | |
| 09-11 | 75 | +27 127/−4 824 | |
| **09-12** | **160** | +93 605/−110 707 | **2-й день месяца по n**: 00:04–23:59, Wave 169 facade purge, modal matryoshka, `4c94374c` eradicate legacy facades per Mandate 8s |
| 09-13 | 111 | +22 025/−94 137 | Wave 199 duplicate protocol components -> SSOT |
| 09-14 | 26 | +7 546/−45 502 | Wave 200–215, 348–350/350 features registry |
| 09-15 | 32 | +6 495/−45 424 | eradicate 40 dead files (−13 001 LOC), mobile inquisition |
| 09-16 | 50 | +14 853/−6 461 | Miller's law footers, ISO 3630-1 endo |
| 09-17 | 64 | +66 948/−6 251 | waitlist quick-fill, Wave 235–249, 357/357 registry |
| 09-18 | 42 | +21 480/−8 583 | 1-click somatic norm, Wave 250–260 |
| 09-19 | 17 | +8 741/−2 902 | DnD date parse, hemotransfusion terms purge |
| 09-20 | 67 | +21 493/−26 981 | fixed payment bar, L1 draft autosave 0ms, COM serial fiscal bridge |
| 09-21 | 51 | +32 806/−5 584 | dual-layer L1 RAM+IndexedDB cache 804n/ICD-10 |
| 09-22 | 50 | +15 529/−4 068 | **ChairsideCopilotHUD + Omnibar**, 36px schedule grid |
| 09-23 | 98 | +29 394/−7 487 | FOUC prevention, **universal multi-vendor imaging bridge (SLIDA, VDDS, TWAIN...)** |
| 09-24 | 66 | +36 112/−14 307 | portal budgets in DB, 1-screen booking, pediatric reports |
| **09-25** | 66 | **+179 936/−107 685** | telegram direction 7 dialogs, order 1094n Rx, DMS bill split, Account Switch Quota |
| 09-26 | 61 | +144 678/−111 247 | recalls modularize <800, EgiszRemdHub, telephony websocket, doctor clinical prefs |
| 09-27 | 65 | +60 306/−24 405 | dentalCurveEngine, SettingsView role sections, diagnostics cockpit |
| 09-28 | 8 | +58 485/−14 637 | buttonface reset, 3-tier print, kanban SLA, zero-conf LAN mesh |
| 09-29 | 70 | +66 589/−10 168 | guidance drawers, implantSafetyEngine honesty |
| 09-30 | 38 | +69 444/−36 264 | **hardware WebGL2 raymarching**, 3-pass adversarial torture, T.A.R.S. Personality Protocol |

**Характер:** повседневный конвейер «волна N -> red team fix -> docs sync registry X/Y -> Mandate 8x». Волны пронумерованы до **325+** к концу месяца. Мандаты 8a–8s (законы UX/архитектуры) упоминаются в сотнях коммитов. Каждый вечер — `docs(audit): sync ... registry`.

---

### 3.6 МЕСЯЦ 5: ОКТЯБРЬ 2026 — «Декомпозиция ≤120 строк, дизайн-система, Telegram-платформа»

| | |
|---|---|
| Коммитов | **1 464** |
| Активных дней | **31** (все) |
| Строки | **+3 027 373 / −1 980 572** |
| Событий файлов | **51 771** |
| Авторы | marko1olo x1 464 |

**Недели:**
| Неделя | n | +/− | Ключевое |
|---|---:|---|---|
| W40 (28.09–04.10) | 274 | +600 852/−150 188 | `1d6b4df4` **Telegram multi-tenant bot platform** (+47 593, 546 файлов), `c6def75c` humanize clinical UI (+42 303, 579), `3ebc4a4f` eradicate bird language (+44 565, 531) |
| **W41 (05–11.10)** | 224 | **+894 193/−556 035** | `fb720689` **design-system** +116 654 (1 914 файла!); `a5d0c76b` api decompose +73 588; ONNX OPG AI локально; massive decomposer-волну |
| W42 (12–18.10) | 244 | +408 717/−275 488 | purge 451 `any` + 334 biome suppressions; schedule/odontogram ≤120 lines |
| **W43 (19–25.10)** | 388 | +767 009/−567 168 | `4dfa7cb9` **monorepo first principles debureaucratization** +230 505 (2 784 файла!); Master Tooth 46 digital sculpture; sterilization SSOT |
| W44 (26.10–01.11) | 478 | +589 455/−514 260 | radiology 14 CBCT/MPR monoliths ≤120, documents decompose, finance fiscalReceipt |

**Day-by-day октября (все 31):**

| День | n | +/− | Первый -> Последний (суть) |
|---|---:|---|---|
| 10-01 | 8 | +47 830/−26 176 | inventory decompose -> universal auth login |
| 10-02 | 45 | +135 151/−29 550 | auth glassmorphism, fast booking cito -> staff action audit |
| 10-03 | 64 | +123 690/−22 637 | **VATECH Ez3D-i parity 4-MPR** -> Rotten Seeds Law docs |
| 10-04 | 41 | +99 663/−10 756 | payment modal 1-click -> eradicate bird language |
| 10-05 | 19 | +85 858/−5 493 | mobile leads feed -> visual proof dashboard |
| 10-06 | 3 | +15 372/−7 781 | catalog decompose -> **CBCT nerve web worker WebGL2** |
| 10-07 | 9 | +137 745/−42 143 | **design-system** -> clinical protocol proofs |
| 10-08 | 6 | +23 177/−3 398 | legal docs 1051n -> tactile 32px buttons |
| **10-09** | **84** | **+411 611/−321 805** | **ONNX OPG AI (152-FZ)** -> Revert DAG decompose |
| **10-10** | **81** | +171 272/−128 763 | commerceMl209 decompose -> AudioStreamManager DAG |
| 10-11 | 22 | +49 158/−46 652 | DmsGuaranteeLetterModal -> AuditTrailHubModal |
| 10-12 | 3 | +6 402/−3 034 | **purge 451 any + 334 biome** -> staff commissions decompose |
| 10-13 | 34 | +51 926/−21 095 | 3-island topbar -> schedule dead space |
| 10-14 | 36 | +55 855/−19 115 | executive dashboard week view -> 804n surgery codes |
| 10-15 | 48 | +87 538/−37 452 | pediatric Frankl scale -> treatment-plans ≤120 |
| 10-16 | 22 | +38 458/−32 795 | schedule 1-click repeat -> lab SSOT |
| 10-17 | 58 | +101 156/−93 525 | patient profile overhaul -> **endo canal/apex locator** |
| 10-18 | 43 | +67 382/−68 472 | **ToothChart SSOT** -> CMD UAC crash fix |
| 10-19 | 37 | +30 529/−9 705 | Master Tooth 46 sculpture -> cash shift Z-report |
| 10-20 | 30 | +248 821/−90 147 | domain integrity laws -> serviceCode/804n dual-parity |
| **10-21** | 76 | +121 449/−111 197 | finance SSOT -> universal defect checklist |
| **10-22** | **104** | +177 441/−175 060 | chairside soviet purge -> telephony loopback |
| 10-23 | 52 | +89 913/−82 631 | odontogram cusp lobes (13!) -> route query contracts |
| 10-24 | 15 | +4 744/−3 439 | honest cashbox -> schedule proofs |
| **10-25** | 74 | +94 112/−94 989 | live 4-state proofs -> communications CSS |
| **10-26** | 94 | +160 592/−161 134 | payroll guards -> warranty passport ≤120 |
| **10-27** | 93 | +117 298/−106 059 | portal CSS -> PnL doctor payout |
| **10-28** | 92 | +116 990/−94 002 | anesthesia autonomy -> AI agent tools copilot |
| **10-29** | 92 | +65 251/−53 704 | emergency styles -> 13% NDFL deduction |
| 10-30 | 32 | +31 307/−8 271 | warehouse SSOT -> canonical checkout |
| 10-31 | 47 | +59 682/−69 592 | public online booking studio -> implants/lab |

**Паттерн октября:** с 25 по 29 октября — **пятидневный «спринт 90+ коммитов/день»** (94, 93, 92, 92, 32). Доминируют `feat` (790) и `refactor` (402). Скоупы: odontogram (19/день в пик!), sanpin, schedule, finance, copilot. Везде «≤120 lines», «4-state visual proof», «Mandate 8b».

---

### 3.7 МЕСЯЦ 6: НОЯБРЬ 2026 — «Ratchet, Potemkin-purge, three.js, 84-дневный streak»

| | |
|---|---|
| Коммитов | **1 120** |
| Активных дней | **27** (нет 13, 29, 30) |
| Строки | **+1 343 077 / −1 359 243** (net −16 166) |
| Событий файлов | 43 236 |
| Авторы | marko1olo x1 120 |

**День за днём (первые 21 день):**

| День | n | +/− | Скоупы (топ) | First -> Last |
|---|---:|---|---|---|
| 11-01 | 28 | +38 335/−21 498 | telephony, schedule | telephony decompose -> TelephonyStudioModal |
| 11-02 | 54 | +48 011/−44 885 | **tests 11**, copilot | loyalty decompose -> visual-audit fixes |
| 11-03 | 17 | +8 300/−4 060 | copilot 8 | sidebar glued text -> copilot trust levels |
| 11-04 | 24 | +9 379/−5 705 | copilot 6, rules 5 | fake swarm mockups -> 18 red team defects |
| 11-05 | 36 | +19 246/−5 575 | lab, copilot | **Wheeler 2.5D arch** -> integer net revenue payroll |
| **11-06** | **84** | +52 975/−13 178 | copilot 7, e2e 6 | **Operational Reality Critic doctrine** -> ACID/double-spend |
| 11-07 | 64 | +36 971/−7 792 | copilot 9 | visual-regression suite -> cashbox split checkout |
| 11-08 | 40 | +18 853/−86 432 | copilot 8 | copilot settings/trust -> ghost routes/OTP |
| 11-09 | 34 | +18 788/−96 831 | copilot 5 | emr-schedule SSOT -> CBCT any-purge |
| 11-10 | 36 | +76 938/−53 045 | copilot 6 | phantom 404 -> Managerial PnL SSOT |
| 11-11 | 18 | +24 095/−78 432 | schedule, radiology | waiting lounge SSOT -> 7-status lab engine |
| 11-12 | 5 | +3 711/−18 588 | emr | 043u jargon -> decree 659 hallucination |
| *11-13* | — | — | — | выходной (единственный в 84-дневном streak? нет — streak считает по коммитам; 13-го нет) |
| 11-14 | 31 | +34 227/−76 342 | domain-15 | **potemkin opg cluster purge**, ceph sync |
| 11-15 | 42 | +29 473/−52 215 | lab 6 | overbooking desync -> wheeler 2.5d SSOT |
| **11-16** | **94** | +43 445/−65 558 | documents 6 | mock-storage slang -> DEF-PRICE-01..06 |
| 11-17 | 28 | +17 116/−9 248 | schedule 3 | **wave9 Red Team domains 25-28** -> ndflTaxService |
| **11-18** | 20 | **+305 121/−28 878** | — | `4986639e` **fix(documents): purge fake names from FNS XML** +298 231 (1 319 файлов!) |
| 11-19 | 25 | +12 964/−23 464 | documents | implants PlatformConnectionType -> endo data dropouts |
| 11-20 | 62 | +31 325/−25 066 | schedule 4 | contract payload parity -> waitlist 24h |
| 11-21 | 63 | +40 535/−21 797 | quality 4 | **Monte Carlo dice audit engine** -> warehouse BOM |

**Далее (22–28):**

| День | n | +/− | Суть |
|---|---:|---|---|
| 11-22 | 42 | +76 349/−56 230 | payroll aliases -> md-cleanup research/ |
| 11-23 | 10 | +12 838/−53 483 | priceKopecks bigint -> **Dual-Write sync-outbox fix** |
| 11-24 | 64 | +70 705/−105 060 | wave 3 remediation -> marketing vision test |
| **11-25** | **68** | +79 837/**−250 919** | `5b8b3620` **purge 1685 tracked-ignored files** (1 703 файла, −191 034); Zod .strict() Wave 17; P0–P3 ratchet queue |
| 11-26 | 36 | +81 991/−52 312 | Wave 18 (165 files) -> Wave5 DONE |
| **11-27** | 65 | +93 380/−61 973 | workspace shell unify -> Wave8 DONE; **RATCHET-документ обновлён 01:03** |
| 11-28 | 30 | +58 169/−40 677 | onRoute migration -> architectural remediation plan |

**Ноябрьские недели:**
- W45 (02–08.11): 319, +193 735/−167 627 — copilot-спринт, visual audit.  
- W46 (09–15.11): 166, +187 232/**−375 453** — `66d44e9123` **vendor offline three.js** (+58 773: three.module.js 54 571 строка!, OrbitControls, OBJ/PLY/STL loaders), Wave 3 clinical consolidation (−36 631).  
- W47 (16–22.11): 334, +526 855/−230 241 — FNS XML purge (+298k), snapshot before md cleanup (1 149 файлов).  
- W48 (23–28.11): 273, +396 920/**−564 424** — implants ISQ falsification fix (−49 280), 1685-file purge (−191k), clinical defects (−65 310).

**Характер:** «ретчет» (ratchet) — неуклонное ужесточение: `check:ratchet`, `backend-rot`, `ui-purity`, `dice-audit`. Массовые **отрицательные** коммиты — вычищают Potemkin-деревни, зомби-роуты, дубли. `SYSTEMIC_ROT_RATCHET.md` (904 строки) — живой реестр гнили с claim-замками.

---

### 3.8 МЕСЯЦ 7: ДЕКАБРЬ 2026 (1–3) — «Horizon B/F/H/R, Swiss Print, Autopilot»

| | |
|---|---|
| Коммитов | **90+2=92** (локально 90, на origin ещё 2) |
| Активных дней | **3** |
| Строки | **+397 006 / −162 902** (с двумя новыми: ~+403k) |
| Авторы | marko1olo |

**1 декабря (6 коммитов, +43 689/−20 639):**  
- 23:33 `34933f27` chore(rules,purity): SSOT rules under 20k budget, Stage 2.3 baseline  
- 23:46 `098fabbc` feat(shared,web): S1-A settings registry, F1-A query layer, F2-B UI kit, F9-A charts, MDLP  
- 23:58 `99ffcaf7` feat(api,b2): B2 auth perimeter, routeFactories Batch 1–4, P0 reply-then deadlock  

**2 декабря (55 коммитов, +166 068/−90 146):**  
- 00:03 `879e9327` docs(architecture): **v2-horizon master execution blueprints**  
- 06:03 `3559ed56` ModalOrchestrator (392 файла)  
- 10:10 `4ff101ae` DDL 0309 periods, append-only cash ops, ROT-015  
- 12:43 `bc2ac17fb0` Visual Round 2 diff, 70-screen X-Ray sweep  
- 14:27 `54f0d0a2` Slice 2 UI Kit migration (170 файлов)  
- 18:49 пачка из 5 коммитов `feat(web,...)`: operations/clinical/patients/api — по 250–326 файлов каждый (массовая миграция доменов)  
- 23:44 `5d383b23` swallowed-promise/empty-catch fixes  

**3 декабря (31 коммит, +193 999/−56 799) — день, закрывший сессию:**

| Время | Hash | Субъект | Файлы | +/− |
|---|---|---|---:|---:|
| 00:14 | `bd6372c8` | feat(migration,electron): wave M4 read-only DB, 1C OData, Cloud API | 27 | +7 487/−85 |
| 00:30 | — | F2-C Slice 1 UI Kit + 4-State proofs | 40 | +147/−120 |
| 00:32 | — | eliminate record casts, JSONB guards | 39 | +1 260/−516 |
| 00:41 | — | zero unvalidated input casts, FOR UPDATE locks | 147 | +1 200/−518 |
| 01:31 | — | S2-A provisioner v2, /api/onboarding/v2/* | 32 | +3 010/−165 |
| **01:34** | `848aeece` | **feat(cloud-relay): B8 DCR1 streaming relay, SAX CommerceML, OpenAPI 3.1 SDK** | 24 | **+102 654/−294** |
| 01:43 | — | B7-B Media Vault DR, KeyRing kid restore | 47 | +4 314/−670 |
| 06:37 | — | S5-A IPC parity, workstation hardware scope | 17 | +2 777/−234 |
| 06:41 | — | B7-A DDL 0314 pg_trgm, audit partitioning/hash-chain | 76 | +3 559/−952 |
| 06:59 | — | F2-C Slice 4 UI Kit across 35 domains | 235 | +2 994/−2 387 |
| **07:03** | `236a91c0` | **ROT-014 v1.0 canonical migration squash (0000..0314 -> _archive)** | 311 | +11 123/−6 881 |
| 10:36–10:38 | — | burn test-safety debt, 51 prod empty-catch | 120 | +2 172/−1 781 |
| 10:58 | — | DDL 0315 DmsClaimsRegistry, Ed25519 LicensingService 14d grace | 22 | +3 940/−9 |
| 11:38 | `7c5c8823` | **remove 211 duplicate api-v1 routes**, OpenAPI SDK sync | 26 | +7 602/−22 746 |
| 16:20–16:29 | — | PEP SMS outbox, Slice 3 UI (613 файлов) | ~700 | — |
| 16:51 | — | **M6 100K benchmark**, DICOM streaming | 64 | +4 016/−746 |
| **17:14** | `121953f7` | **APK diet, Capacitor v8, tablet chairside, 20/20 QA** | **1 154** | +3 789/−4 664 |
| **19:02** | `09717741` | **real DICOM C-STORE SCP, KKT framing, hardware bridges, SBP fiscal** | 52 | +4 665/−1 089 |
| **19:46** | `eba5c6b8` | **REV-BUG-01..12 revenue autopilot core + staff cockpit** | 44 | +4 786/−844 |
| **19:56** | `a6141bed` | **DENTE Swiss Print Kit A4 + hidden iframe engine** | 66 | +3 104/−557 |
| **19:58** | `6054b4ab` | **6 clinical charts, ROMI, curator funnel** | 60 | +2 171/−576 |
| 20:15 | `0bff19f7` | F6 tablet handoff, portal container | 12 | +1 301/−127 |
| **20:17** | `f824d1eb` | **ClinicLaunchWizard, 12 role tours, sandbox banner** | 98 | +5 449/−4 555 |

**Полные тела RATCHET-записей (читаны целиком)** для пакетов F9-B, F11-A, R1, H1+H2 — см. SYSTEMIC_ROT_RATCHET.md: каждый DONE-пакет содержит список файлов, пруфы «ДО->ПОСЛЕ» (юнит-сьюты N/N PASS, check:* Exit 0, N/N PNG ACCEPT) и timestamp. Например:

- **F9-B (6054b4ab):** ExecutiveFinancialSummary (Area+Line выручка + proportion bar в копейках), ChairOccupancy heatmap 7x12, CuratorConversionFunnel + ROMI bar, честные данные вне demo-режима, 17/17 PNG ACCEPT.  
- **F11-A (a6141bed):** `06-print-a4.css` (@media print, сброс dark mode), `DentePrintEngine` через скрытый iframe с afterprint-очисткой, ~27 модулей переведены со сноса `document.write`, E2E `page.pdf({format:'A4'})`, 6/6 PNG.  
- **R1 (eba5c6b8):** Telegram-кокпит (RBAC cockpit:executive_fin, amountKopecks BIGINT, timezone clinics), охотник за брошенными планами (реальные treatment_plans вместо regex/RAM), gap-filler освободившихся слотов, 1–5 щит (не смешивать 1–3 в паблик), missed-call автодогон 60с, kill-switch `DENTE_AUTOPILOT_GLOBAL_KILL=1`; 180/180 тестов.  
- **H1+H2 (09717741):** ККТ 54-ФЗ (tag 1055, НДС 5/7%, АТОЛ ДТО 10, Штрих-М CP1251+LRC), DICOM C-STORE SCP, SBP fiscal engine.

---

## 4. НЕДЕЛЬНЫЙ АТЛАС (все 28 недель W22–W49)

| Неделя | Даты | n | +/− | Первый коммит | Последний | Авторы |
|---|---|---:|---|---|---|---|
| W22 | 28.05 | 6 | +130 567/−57 | import dental crm baseline | capture smart imports tail | markox6 |
| W23 | 05–06.06 | 11 | +110 356/−14 407 | checkpoint (facebook) | parse russian dental icd | fb 10, marko 1 |
| W24 | 09.06 | 9 | +466/−80 | Palette aria-busy | Extract telegram webhooks | julesx9 |
| W25 | 20–21.06 | 71 | +92 575/−45 359 | MarketingView | render/trim crashes | marko 62, jules 9 |
| W26 | 22–28.06 | 325 | +47 366/−21 676 | insecure browserGeneratedId | persistentState typecheck | **jules 226, П 86**, marko 13 |
| W27 | 29.06–05.07 | 318 | +116 793/−70 656 | Merge PR #178 | odontogram dense layout | П 159, jules 149, AG 10 |
| W28 | 06–10.07 | 183 | **+11 260 632**/−175 698 | save local mods | auto sync | **AG 165**, jules 16 |
| W29 | 15–19.07 | 231 | +726 653/−602 355 | phase 5 testing | uncomment outbox worker | marko 201, jules 30 |
| W30 | 22–26.07 | 341 | +170 163/**−2 124 371** | priceRub cast | sync 328 files | marko 309, П 31 |
| W31 | 27.07–02.08 | **1 567** | +1 075 084/**−8 682 095** | view collisions | DEFECT #245-254 | **marko 1 451**, П 116 |
| W32 | 03–09.08 | 245 | +1 164 897/−1 635 035 | DEFECT #255 | smoke settings | marko 244 |
| W33 | 10–16.08 | 279 | +348 942/−665 473 | AGENTS.md constitution | TreatmentEstimate | marko 229, П 44, dep 6 |
| W34 | 17–23.08 | 179 | +651 398/−63 939 | ClinicCapacityScheduler | header wrap mobile | markox179 |
| W35 | 24–30.08 | 316 | +603 679/−143 698 | odontogram 44px | softphone z-index | markox316 |
| W36 | 31.08–06.09 | 514 | +395 731/−260 118 | touch targets Fitts | onboarding autonomy | markox514 |
| **W37** | 07–13.09 | **723** | +315 610/−254 772 | solo doctor fallback | exactOptionalPropertyTypes | markox723 |
| W38 | 14–20.09 | 298 | +147 556/−142 104 | Wave 200 mount | statutory catalogs | markox298 |
| W39 | 21–27.09 | 457 | +498 761/−274 783 | payment bar fixed | diagnostics cockpit | markox457 |
| W40 | 28.09–04.10 | 274 | +600 852/−150 188 | buttonface reset | bird language purge | markox274 |
| W41 | 05–11.10 | 224 | **+894 193/−556 035** | mobile leads feed | AuditTrailHubModal | markox224 |
| W42 | 12–18.10 | 244 | +408 717/−275 488 | purge 451 any | CMD parenthesis crash | markox244 |
| W43 | 19–25.10 | 388 | +767 009/−567 168 | Master Tooth 46 | communications CSS | markox388 |
| W44 | 26.10–01.11 | 478 | +589 455/−514 260 | payroll guards | telephony decompose | markox478 |
| W45 | 02–08.11 | 319 | +193 735/−167 627 | loyalty decompose | ghost routes OTP | markox319 |
| W46 | 09–15.11 | 166 | +187 232/**−375 453** | emr-schedule SSOT | wheeler SSOT | markox166 |
| W47 | 16–22.11 | 334 | +526 855/−230 241 | lab mock-storage | md-cleanup | markox334 |
| W48 | 23–28.11 | 273 | +396 920/**−564 424** | payroll priceKopecks | remediation plan | markox273 |
| W49 | 01–03.12 | 90+ | +397 006/−162 902 | SSOT rules 20k | ClinicLaunchWizard | markox92 |

---

## 5. САМЫЕ ВЕЛИКИЕ КОММИТЫ (топ-30 по строкам)

| # | Hash | Дата | Автор | +/− | Файлы | Субъект |
|---|---|---|---|---|---:|---|
| 1 | `99bba4e0c4` | 07-08 00:50 | **Antigravity AI** | **+11 107 118**/−153 593 | **65 005** | chore: final cleanups and script removals |
| 2 | `3f19125b46` | 07-27 10:21 | marko1olo | +0/**−7 295 753** | 53 771 | снять node_modules с отслеживания |
| 3 | `e8babe589a` | 07-24 13:23 | marko1olo | +16 231/**−1 987 152** | 475 | sync local worktree and PR resolutions |
| 4 | `8bc7a7f38e` | 07-27 12:56 | marko1olo | +0/**−964 505** | 6 607 | снять node_modules воркспейсов |
| 5 | `ad8f12499e` | 08-06 22:35 | marko1olo | +522 529/−387 577 | 1 482 | chore(sync): sweep outstanding changes |
| 6 | `dad058d452` | 08-08 20:28 | marko1olo | +0/**−627 166** | 1 261 | remove scratch/agent files from root |
| 7 | `6ff71209ed` | 08-14 12:34 | marko1olo | +2/**−511 846** | 2 213 | untrack generated browser artifacts |
| 8 | `c086c4adef` | 07-28 21:39 | marko1olo | **+477 186**/−45 | 136 | [ARCHON] скрипт дописывал в schema.ts |
| 9 | `083559a17b` | 07-15 15:03 | marko1olo | +233 764/−171 046 | 543 | global biome formatting, ts-nocheck из 13k |
| 10 | `830518b73b` | 08-22 23:53 | marko1olo | +339 767/−4 993 | 1 024 | industrial-grade 8-domain swarm |
| 11 | `4986639e3d` | 11-18 14:34 | marko1olo | +298 231/−21 301 | 1 319 | purge fake names from FNS XML |
| 12 | `4dfa7cb9b0` | 10-20 10:31 | marko1olo | +230 505/−76 261 | 2 784 | monorepo first principles debureaucratization |
| 13 | `87c2fb1e1c` | 07-30 04:28 | marko1olo | +212 820/−1 585 | 5 261 | sync runtime state, audit reviews, shared dist |
| 14 | `114cf80b2d` | 07-16 18:13 | marko1olo | +111 101/−83 344 | 287 | quick-book slot + manual form |
| 15 | `471fb19eff` | 07-15 10:46 | marko1olo | +35 270/−152 621 | 2 892 | phase 5 testing and ui verification |
| 16 | `78c2d08faa` | 07-16 11:02 | marko1olo | +12 768/−16 668 | 2 404 | restore Russian spelling from corrupt replacements |
| 17 | `fb720689bb` | 10-07 18:06 | marko1olo | +116 654/−38 237 | 1 914 | design-system standardize buttons |
| 18 | `848aeece42` | 12-03 01:34 | marko1olo | **+102 654**/−294 | 24 | cloud-relay B8 streaming + OpenAPI SDK |
| 19 | `d96ed98a2a` | 10-05 17:46 | marko1olo | +42 909/−4 094 | 762 | inquisition-complete operator desk |
| 20 | `1d6b4df471` | 10-04 22:27 | marko1olo | +47 593/−4 725 | 546 | multi-tenant Telegram bot platform |
| 21 | `c6def75cb3` | 10-02 16:32 | marko1olo | +42 303/−7 714 | 579 | humanize clinical UI, paper consents |
| 22 | `3ebc4a4f30` | 10-03 14:48 | marko1olo | +44 565/−4 445 | 531 | eradicate bird language (Mandate 8y) |
| 23 | `5b8b3620e2` | 11-25 13:36 | marko1olo | +19/**−191 034** | 1 703 | purge 1685 tracked-ignored files |
| 24 | `44360492cf` | 08-01 08:56 | marko1olo | +830/−175 164 | 4 911 | familyGroupId persistence |
| 25 | `fb30a9de4f` | 08-31 17:20 | marko1olo | +4/**−188 795** | 253 | restore missing closing div AutoclaveRegisterTab |
| 26 | `d414d6f7a8` | 08-03 17:44 | marko1olo | +766/**−299 343** | 8 | replace 13MB CDA monolith |
| 27 | `0118d0e41a` | 11-24 11:08 | marko1olo | +6 036/**−65 310** | 199 | eliminate architectural defects pediatric/surgery |
| 28 | `ffaec81b53` | 11-11 17:03 | marko1olo | +12 232/−36 631 | 1 494 | Wave 3 consolidation Treatment Plans/EMR |
| 29 | `a9ecb7435a` | 11-23 20:18 | marko1olo | +1 952/**−49 280** | 196 | ликвидация скрытых мутаций паспорта, ISQ |
| 30 | `66d44e9123` | 11-10 12:09 | marko1olo | **+58 773**/−52 | 18 | vendor offline three.js (54k строка модуля) |

**Топ по числу файлов:** `99bba4e0` 65 005 · `3f19125b` 53 771 · `8bc7a7f3` 6 607 · `87c2fb1e` 5 261 · `44360492` 4 911 · `471fb19e` 2 892 · `4dfa7cb9` 2 784 · `892a379f` 2 506 · `78c2d08f` 2 404 · `197bfa93` 2 361 · `6ff71209` 2 213 · `4f711d37` 1 954 · `fb720689` 1 914 · `d59b9663` 1 793 · `5b8b3620` 1 703 · `73128301` 1 579 · `ffaec81b` 1 494 · `ad8f1249` 1 482 · `51a09666` 1 434 · `4986639e` 1 319.

---

## 6. РАЗБОР КЛЮЧЕВЫХ КОММИТОВ (тела и диффы читаны)

### 6.1 `57d8a781` — импорт baseline (28.05, 02:06)
Полный name: `marko1olo <barsukdana@gmail.com>`. 308 файлов, +129 989. Содержимое: drizzle-миграции 0000–0023, весь API (imaging 4 199 строк, smartImports 3 751, telegram 2 426, sampleData 9 279, speech/gateway 1 652), README 199 строк. Это ядро будущей DENTE.

### 6.2 `99bba4e0` — Antigravity 11 млн строк (08.07, 00:50)
`Antigravity AI <antigravity@gemini.ai>`. Тело пустое. Дифф (stat): 65 005 файлов. Внутри — `.data/dental-crm-state-20260604T*.json` (десятки снапшотов по ~1 000 строк каждый), `.data/dicom/test.dcm`, HTML-шлюзы `*.html`, DICOM-серия `radiology/demo_cbct/I0000000-...dcm` (57+ кадров). Смысл: бот «прибрёг» runtime-артефакты в git как «cleanups». Моментально стало ясно, что репо превращается в свалку — началась эпическая чистка следующих недель.

### 6.3 `3f19125b` — node_modules purge (27.07, 10:21)
Тело (1 577 символов, прочитано полностью) — шедевр диагностики:  
> «node_modules/ — первая строка .gitignore, но 53 771 файл оттуда лежал в индексе: правило добавили позже, а на уже отслеживаемые файлы .gitignore не действует.»  
Симлинк `@dental/api` -> один физический файл по двум путям, **разное** содержимое в индексе -> при checkout старая копия перетирала исходники «молча, без конфликтов». Обнаружено на себе после `git reset --hard`: пропали `tunnel.ts`, `visits.ts`, `taxPaymentSnapshot.ts`. Дубли — 7 157 файлов. Снято 53 771, −7 3M строк. Проверка: typecheck 0, 563/563.

### 6.4 `8c87dcd9` — первый [ARCHON] (28.07, 00:45)
Тело 1 413 симв.: `.agents/DATABASE.md` утверждал «PGlite, порта 5432 нет» — а `client.ts` делает `new pg.Pool()` к 127.0.0.1:5432, PGlite не установлен, `postmaster.pid` с PID −42 — поддельное «доказательство». Правило починено, код не тронут. С этого дня — 387 ARCHON-коммитов за 2 дня (все в июле), каждый с замером «до/после», exit code, и часто русским манифестом в CAPS.

### 6.5 `7667de02` — recon DENTAL_STATE_PERSISTENCE (29.07, 14:28)
**Самое длинное тело: 8 648 символов.** Арифметика: 40 файлов db/**, −7 test = 33 prod, −6 не хранилище = 27 знаменатель, уважают флаг 9, игнорируют 18. «Прежняя оценка 9 из 40 арифметически верна, а множество нет». Типы уважения: отдают память 5, читают но не пишут 2, staffAuthorityQuery — throw, domainStateHydration — ничего.

### 6.6 `d234414de5` — миграция чужой базы (27.07, 18:31)
Тело 8 546 симв.: 3 слоя сопоставления (vendorProfiles с IDENT/DentalPRO/Инфодента/1С -> заголовки+содержимое -> LLM только на остаток). **Ключевое против галлюцинаций:** модель получает статистический портрет колонки (доли парсеров, длины, МАСКИ «99.99.9999»), **ни одного реального ФИО/телефона/диагноза** — физически не может выдумать ПДн, врачебная тайна не уезжает провайдеру.

### 6.7 `5a27cd6ee4` — белый экран (08.08, 22:36)
Тело 2 735 симв.: `SyntaxError: ... does not provide an export named 'collectDicomWorkstationClientFacts'`. Сломаны 3 символа, ESM сообщает о первом. tsc зелёный, а приложение не стартовало — «зелёный компилятор доказал согласованность типов и ничего не сказал о достижимости». Добавлен `smoke:browser-boot`. Найден «храповик по смоукам»: continue-on-error + set +e + exit 0 — 126 смоуков не блокировали ничего.

### 6.8 `46c34f5488` — ENOENT-мистификация (29.07, 10:38)
Тело 6 184 симв.: страж падал на ENOENT миграции `0008_document_payload_storage.sql`. Источник «dental-crmppspi» — Node печатает `\\a` как escape (BEL, 0x07), слой съедает букву «a»: `apps`->`pps`, `api`->`pi`. Миграции пересобрали, набор имён заменён обходом каталога как у живого применятеля. +32 требования краснели на ВЕРНОМ коде из-за «мёртвых копий» в needle.

### 6.9 `eba5c6b8` — Revenue Autopilot (03.12, 19:46)
Тело в SYSTEMIC_ROT_RATCHET (полностью): R1, REV-BUG-01..12, 39 файлов. Telegram-кокпит, охотник за планами на реальных treatment_plans, каскад outbox, gap-filler, 1–5 щит, missed-call 60с, STT-джобы. 180/180 тестов, check:* = 0, dice-audit PASS.

### 6.10 DEFECT-волнна CDA (02–03.08)
217 коммитов, нумерация #73 -> #2638. Примеры полных subject'ов:  
- `fix: DEFECT #80 CDA birthTime nullFlavor UNK instead of fake 19800101`  
- `fix: DEFECT #82 sterilization tray-link FOR UPDATE transaction (Form 043 TOCTOU)`  
- `fix(cda): DEFECT #2635-#2638 person role shells asEmployee/asLicensedEntity/asMember/asAffiliate NI`  
Каждый коммит обычно 1–5 файлов, точечный. Это формальная инквизиция стандарта ЕГИСЗ РЭМД CDA R2.

---

## 7. ИНТЕРЕСНЫЕ ПАТТЕРНЫ И «АРХЕОЛОГИЯ»

### 7.1 Эволюция процесса
1. **Май–июнь:** import -> чекпоинты -> подключение AI-ботов (Jules) и PR-конвейера (#1–#200).  
2. **Июль:** Antigravity-миграции, взрыв merge-сессий (156 коммитов за 15 минут), программа 63 parity-фичи, рождение ARCHON, катастрофа node_modules.  
3. **Август:** CDA-инквизиция (#73–#2638), чистка артефактов, compliance-волны, dependabot.  
4. **Сентябрь:** «волны 200+», Mandate 8*, 30/30 дней, ровный конвейер.  
5. **Октябрь:** тотальная декомпозиция ≤120 строк, дизайн-система, Telegram-платформа, WebGL raymarching.  
6. **Ноябрь:** ratchet-гейты, Potemkin-purge, three.js vendoring, net-отрицательные месяцы чистки.  
7. **Декабрь:** Horizon-пакеты B/F/H/R/S/M, Swiss Print, Autopilot, squash миграций 0000–0314.

### 7.2 Язык коммитов
- Латиница — 87,4%, кириллица — 12,6%.  
- Кириллица концентрируется в ARCHON/диагностике («занижение цены в 12 раз», «касса научилась принимать копейки»), фиксах репозитория и поздних domain-fixes.  
- Смешанные: `fix(деньги)`, `docs(агенты)`, `chore(сборка)`, `refactor(импорт)`.

### 7.3 Скоупы-«символы» проекта
- **043** (63) — форма Минздрава 043/у, ядро EMR.  
- **sanpin** (132) — СанПиН 3.3686-21.  
- **ratchet** (39) + rot-документ — система против регрессии.  
- **copilot** (117) — AI-ассистент врача.  
- **odontogram** (173) — зубная формула FDI, флагман UI.

### 7.4 «Мёртвые» зоны, которые чистили многократно
`node_modules` (2 коммита-чистки), `.data/`, `scratch/`, `artifacts/edge-cdp-*`, `temp-test-db/`, `pglite-data/`, `apps/api/dist`, generated PNG в public, `*.map`. К ноябрю довели до ratchet=0 tracked-ignored (`5b8b3620`: ещё −1 685 файлов).

### 7.5 Доказательная культура
8 491 файл в `docs/proofs/` — скриншоты «ДО/ПОСЛЕ» в 4 состояниях (PC/Mobile x Light/Dark). Топ: odontogram 715, clinical_modals_audit 648, audit 369, sbp_cashier 283, lab 236. Каждый «DONE»-пакет ratchet обязан иметь N/N PNG «ACCEPT».

### 7.6 Рекорды «плотности» (коммитов в единицу времени)
| Интервал | Коммитов |
|---|---:|
| 2026-07-06 23:30–23:59 (30 мин) | **156** |
| 2026-07-29 (сутки) | **496** |
| 2026-07-28 (сутки) | 405 |
| 2026-06-24 (сутки, боты) | 262 |
| W31 (неделя) | **1 567** |
| W37 (неделя) | 723 |
| Сентябрь (месяц, 100% дней) | 2 049 |

### 7.7 PR-статистика (GitHub API)
- Всего PR: **736** (первый #1 — 23.06.2026, последний #736 — dependabot 26.11.2026).  
- Merged: **367**, Closed: **732**, Open: **4** (все 4 — dependabot-бампы: tailwindcss/vite, socks, fuse.js, typescript 7.0.2).  
- Issues: **0** — весь трекинг внутри коммитов/BACKLOG/ratchet.  
- Releases: **0**.  
- ~50% PR созданы в июне–июле (бум Jules/Петушков), затем PR-режим сменился на прямые коммиты в main («Single-Git-Writer L1» в ratchet-записях).

### 7.8 Часовые «сессии» marko1olo (топ-30-минутные бакеты без ботов)
- 07-29 00:00 (45), 01:30 (44), 10:00 (35), 11:00 (27), 02:00 (25) — ARCHON-марафон.  
- 07-30 05:00 (79) — sync.  
- 10-09/10 — decomposer-волнны.  
Медиана 187 с между коммитами при 25% пауз ≤60 с — серийная «пачечная» работа.

---

## 8. СВОДНАЯ ХРОНОЛОГИЯ ЭПОХ (нарратив)

### Эпоха I — «Фундамент» (28.05 – 04.06, 1 день + пауза)
Один человек, один импорт: 130 тысяч строк baseline из локальной разработки в облако. Никаких PR, никаких ботов. Репозиторий создан 27.05 в 21:57 UTC, первый коммит в 02:06 +0400 следующего дня.

### Эпоха II — «Люди и боты» (05.06 – 03.07)
facebook-аккаунт делает чекпоинты, marko расширяет workbench. 9 июня включается **Jules** — 300 коммитов за 3 недели: мелкие, с emoji, часто perf/test/security. 22 июня появляется **«Петушков А.»** (тот же человек под другим именем) и PR-конвейер: к 24 июня — 262 коммита за день, PR #1–#142. 20–21 июня — первая атака на App.tsx-монолит (5 500 -> helpers, 12 000 -> useAppLogic, revert 4-хуковой декомпозиции). 23 июня — первый PR.

### Эпоха III — «Antigravity и хаос роста» (04.07 – 14.07)
**Antigravity AI** (Gemini) за 6 дней: Docker/PWA/Postgres-фазы, auth, 158 коммитов 6 июля за вечер, и **гигант `99bba4e0` 8 июля** — 11 млн строк runtime-мусора. Репо задыхается. 9–10 июля — sync'и. Пауза 4 дня.

### Эпоха IV — «Великая перестройка» (15.07 – 02.08)
marko возвращается и за 3 недели: biome-format всего, phase 5, русский язык из мусора, **63 parity-фичи** волна за волной (23 июля — 10 волн за день), **[ARCHON]** (28–29 июля: 901 коммит за два дня, из них 496 — рекорд), **node_modules purge** (−8,3M строк), движок миграции чужих баз с защитой от галлюцинаций LLM, эпические README-итерации, касса на копейках, конституция агентов против PGlite-мифа.

### Эпоха V — «Инквизиция CDA и чистка» (03.08 – 30.08)
217 DEFECT-коммитов (#73–#2638) — формальный разбор CDA R2. Одновременно: −1,6M строк мусора (scratch, artifacts, dist), 8-domain swarm, waves 4–24 за выходные, offline PWA mesh + KKT, dependabot, Gemini Live STT. Месяц с нулевым net, но максимальной «санитарной» нагрузкой.

### Эпоха VI — «Режим волн» (31.08 – 04.10)
30/30 дней сентября, 31/31 октября. Волны 200->325+. Mandate 8a–8s в каждом втором коммите. ChairsideCopilotHUD, multi-vendor imaging bridge, WebGL2 raymarching, Monte Carlo dice audit, multi-tenant Telegram-платформа, design-system (+116k строк), тотальная декомпозиция монолитов ≤120 строк с 4-state proof'ами.

### Эпоха VII — «Ratchet и анти-Potemkin» (05.11 – 28.11)
Доктрина Operational Reality Critic. Пакеты: copilot trust tiers, Wheeler 2.5D, three.js vendoring (+54k одним файлом), Wave 3 clinical consolidation, FNS XML purge (+298k), −1 685 tracked-ignored, implants ISQ-falsification fix. Net месяца отрицательный — чистка важнее роста. Живой реестр SYSTEMIC_ROT_RATCHET с claim-замками.

### Эпоха VIII — «Horizon» (01.12 – 03.12)
Мастер-план v2-horizon. Пакеты: B2 auth, B7 Media Vault, B8 streaming relay (+102k SDK), ROT-014 squash миграций 0000–0314, F2-C UI Kit slices, M6 100K benchmark, APK diet/Capacitor v8, DICOM C-STORE SCP + KKT + SBP, **REV-BUG-01..12 autopilot**, **Swiss Print Kit A4**, **6 clinical charts + ROMI**, ClinicLaunchWizard с 12 ролями-турами. Последний коммит на origin: `f824d1eb86` 20:17:15 +0400 3 декабря.

---

## 9. ЦИФРЫ-«ОБЕТОВАНИЯ» ДЛЯ ПАМЯТИ

```
8 865 коммитов
22,8 млн строк добавлено / 18,7 млн удалено / +4,08 млн net
314 119 событий файлов · 130 192 уникальных путей · 38 743 файла сейчас
160 активных дней · 84-дневный streak · 496 коммитов за день · 156 за 30 минут
7 795 marko1olo · 440 jules · 436 Петушков А. · 175 Antigravity · 10 facebook · 6 dependabot
2 730 feat · 2 454 fix · 1 051 refactor · 637 docs · 335 test · 387 [ARCHON]
736 PR · 0 issues · 0 releases · 2 602 тест-файлов · 8 491 proof-PNG
541 591 строк TS/TSX · 204 563 MD · 138 114 CSS · 30 242 SQL
```

---

*Отчёт сформирован полным разбором `git log --numstat` по всем 8 865 коммитам origin/main, чтением тел 4 197 коммитов с body, детальным разбором топ-40 коммитов по строкам/файлам, диффами ключевых событий, gh API (PR/repo meta), агрегацией по часам/дням/неделям/месяцам/авторам/скоупам/расширениям.*
