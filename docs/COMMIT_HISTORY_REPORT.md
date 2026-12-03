# DENTE Dental CRM — Полная летопись коммитов
## 8 863 коммита с 28 мая по 3 декабря 2026 года — детальный разбор каждого месяца, недели и дня

> Отчёт сформирован автоматически по Git-истории `marko1olo/dental-crm` (ветка `main`).
> Источник: `git log --numstat`, полные тела сообщений, метаданные авторов.
> Приложение: **docs/COMMITS_FULL_LOG.csv** — таблица ВСЕХ 8 863 коммитов (хеш, дата, автор, файлы, +строк, −строк, subject).

---

## 0. Гигантские цифры проекта

| Метрика | Значение |
|---|---|
| Всего коммитов | **8 863** |
| Период | **2026-05-28 02:06:56 +0400 → 2026-12-03 19:58:04 +0400** (190 календарных дней) |
| Активных дней (с коммитами) | **160 из 190** (84 %) |
| Суммарно затронуто записей «файл × коммит» | **314 009** |
| Суммарные вставки строк | **+22 819 203** |
| Суммарные удаления строк | **−18 740 462** |
| Нетто прирост | **+4 078 741 строк** |
| Средний коммит | 4 689 строк чужеродного churn; **медиана — 281 строка** |
| Коммитов с телом сообщения | **4 197** (47 %) — многие тела на 5–9 тыс. знаков |
| Merge-коммитов | 405 |
| Пустых коммитов (0 файлов) | 506 |
| Текущий трекинг | 38 743 файла, ~708 804 строки текста (ts/tsx/css/md/sql/json…) |
| Репозиторий на GitHub | 10 ★, 5 форков, 736 PR, размер ~4.88 ГБ |
| Единый автор-человек | marko1olo (Петушков А.) — 8 264 коммита из 8 863 (**93 %**) |

**Самый длинный непрерывный рабочий стаж:** 84 дня подряд без единого пропуска — **с 21 августа по 12 ноября 2026**.
**Самый длинный перерыв:** 11 дней — с 9 июня по 20 июня 2026.
**Самая продуктивная неделя:** ISO W31 (27.07–02.08) — **1 567 коммитов** за 7 дней.
**Самый продуктивный день:** **29 июля 2026 — 496 коммитов** (28 июля — 405, 24 июня — 262).

---

## 1. Драм dramatis personae — кто писал историю

| Автор (полное имя / ID) | Коммитов | Файлов затронуто | Вставлено строк | Пик активности |
|---|---|---|---|---|
| **marko1olo** `<marko1olo@users.noreply.github.com>` | 7 687 | 242 826 | 11 065 212 | ночи 00–02 и 21–23 |
| **google-labs-jules[bot]** `<161369871+google-labs-jules[bot]@…>` | 440 | 657 | 74 091 | июнь–июль, вечера 18–19 |
| **Петушков А.** `<96879250+marko1olo@users.noreply.github.com>` | 285 | 312 | 31 145 | 05:00, 20:00 |
| **Antigravity AI** `<antigravity@gemini.ai>` | 175 | 66 392 | 11 251 533 | **почти все в 23:00** (158 из 175!) |
| **Петушков А.** `<ihinib81@gmail.com>` | 151 | 604 | 61 799 | разброс |
| **marko1olo** `<barsukdana@gmail.com>` | 76 | 722 | 273 948 | май–июнь (старт) |
| **marko1olo** `<9.687925e+07+marko1olo@…>` (битый e-mail) | 26 | 2 249 | 1 864 | июль |
| **facebook338435-create** `<facebook338435@gmail.com>` | 10 | 223 | 59 457 | 5–6 июня |
| **dependabot[bot]** | 6 | 15 | 24 | август (bump зависимостей) |
| **marko1olo** `<96879250+marko1olo@…>` | 6 | 8 | 129 | — |
| **Antigravity** `<antigravity@gemini.internal>` | 1 | 1 | 1 | — |

Реально это **один человек (Петушков А. / marko1olo)**, работающий в связке с тремя AI-агентами:
- **Google Jules** — июнь–июль: perf-оптимизации O(N)→Map, тесты, security-фиксы, стилизованная эмодзи-конвенция (🧪 ⚡ 🔒 🧹).
- **Antigravity (Gemini)** — 6–9 июля: гигантский merge-шторм веток и коммит `99bba4e0c4` на 11,1 млн вставленных строк (снапшоты состояния `.data/dental-crm-state-*.json` + артефакты).
- **Архитектурный конвейер ARCHON** — собственные коммиты с префиксом `[ARCHON]` (391 штук): ревью, разведка (recon), стражи (smoke-гейты).

**Второй по активности «человеческий» email** — `barsukdana@gmail.com` (76 коммитов) — это стартовая фаза проекта.

---

## 2. Типология коммитов

| Тип | Кол-во | Комментарий |
|---|---|---|
| feat | 2 730 | ядро функциональности |
| fix | 2 454 | почти столько же, сколько feat! |
| (без conventional-префикса) | 1 252 | эпоха Jules/эмодзи и ранние коммиты |
| refactor | 1 051 | волны декомпозиции монолитов |
| docs | 637 | README, спеки, аудиты, доказательства |
| test | 335 | |
| chore | 235 | |
| perf | 86 | |
| style | 23 | |
| ci / seo / security / merge / revert / i18n… | ~40 | |

**Смысловые маркеры в сообщениях:**
- **«Wave»** — 854 коммита (волны Inquisition/Hammer: Wave 1…Wave 325+)
- **«Mandate»/«Мандат»** — 1 200+ коммитов ссылаются на Мандаты 8b/8e/8i/8n… (конституция THE HAMMER)
- **«4-state» (визуальные доказательства PC/Mobile × Light/Dark)** — 1 156 коммитов
- **`[ARCHON]`** — 391
- **«DEFECT #…»** — 240 (трассеры CDA и др.)

**Топ-области (scopes) за всё время:** web (445), api (341), schedule (303), ui (243), radiology (243), audit (206), finance (193), odontogram (173), clinical (143), sanpin (132), documents (128), lab (127), shared (122), copilot (117), patients (115), treatment-plans (107), visit (102), inventory (96), telephony (93), settings (91).

**Самые измученные файлы (число коммитов, где менялся):**
1. `docs/competitive-audit/FEATURES_REGISTRY.md` — **414**
2. `docs/competitive-audit/BACKLOG.md` — **404**
3. `packages/shared/src/index.ts` — 264
4. `docs/competitive-audit/OUR_CRM_MAP.md` — 255
5. `apps/api/src/services/egiszCdaGenerator.ts` — 243
6. `apps/web/src/VisitView.tsx` — 237
7. `apps/web/src/App.tsx` — 206
8. `apps/web/src/PatientsView.tsx` — 178
9. `apps/web/src/components/visit/VisitEmkTab.tsx` — 176
10. `apps/web/src/useAppLogic.tsx` — 169
11. `apps/web/src/styles/main.css` — 165
12. `apps/web/src/ScheduleView.tsx` — 153
13. `apps/api/src/server.ts` / `db/schema.ts` — по 138
14. `.agents/RED_TEAM_FULL_INQUISITION_REGISTRY.md` — 118
15. `SYSTEMIC_ROT_RATCHET.md` — 115

---

## 3. Распределение размеров коммитов

| Класс churn (ins+del) | Коммитов |
|---|---|
| 0 (мета/пустые) | 557 |
| 1–9 строк | 531 |
| 10–99 | 1 957 |
| 100–999 | **3 393** (мода) |
| 1 000–9 999 | 2 119 |
| 10 000–99 999 | 283 |
| 100 000+ | 23 |

То есть типичный коммит — **сотня-тысяча строк на десятки файлов**, а 23 «цунами» держат почти весь объём истории.

---

## 4. Помесячный разбор — восемь месяцев жизни проекта

### 4.1 Май 2026 — «Импорт базовой линии» (6 коммитов, одна ночь)

| Дата | Коммитов | Файлов | +строк | −строк |
|---|---|---|---|---|
| 2026-05 | 6 | 322 | +130 567 | −57 |

**Все 6 коммитов — одна ночь 28 мая, с 02:06 до 02:47 (+0400), автор `marko1olo <barsukdana@gmail.com>`:**

1. **`57d8a78178` 02:06:56** — `chore: import dental crm baseline` — **308 файлов, +129 989 / −0**. Полный импорт: README, .env.example, drizzle-миграции 0000–0023, `apps/api/src/db/schema.ts` (689 строк), `documents/renderDocument.ts` (3 446 строк), accessGuard, persistentState, pricelist/analyzer, маршруты ai/billing/clinical/communications/dashboard/documents…
2. `b4af16684d` 02:38:26 — `chore: checkpoint dental crm updates` — 8 файлов, +334/−55
3. `26c570b978` 02:44:29 — `chore: capture smart imports update` — 1 файл, +161
4. `68b35ffd5a` 02:45:14 — `chore: capture dental crm follow-up updates` — 3 файла, +78
5. `3d1981d27b` 02:46:03 — `docs: update dental crm migration plan` — 1 файл, +2
6. `c465b0f679` 02:47:40 — `chore: capture smart imports tail` — 1 файл, +3/−2

Репозиторий создан на GitHub **27 мая 2026 21:57 UTC** — импорт ушёл в публичный репо через 4 часа.

---

### 4.2 Июнь 2026 — «Разбудили Jules» (507 коммитов, 12 активных дней)

| Метрика | Значение |
|---|---|
| Коммитов | 507 |
| Файлов-касаний | 1 270 |
| Строки | +271 426 / −123 345 |
| Средний коммит | 535+/243−, 2 файла |
| Авторы | marko1olo 76, **jules[bot] 300**, Петушков А. 121, facebook338435 10 |

**Активные дни:** 05, 06, 09, 20, 21, 22, 23, **24**, 25, 26, 28, 29, 30 июня. Перерыв **9→20 июня (11 дней)** — единственный большой перерыв в истории.

**Хронология:**

- **5 июня** (2 коммита): `d78ae47a3c` от **facebook338435-create** — 199 файлов, +58 112/−8 241 (`chore: checkpoint dental crm updates`); через 4 минуты `a14f491904` marko1olo — 185 файлов, +50 899/−6 025 (`feat: expand dental CRM workbench`). Ночь 20:27–20:31.
- **6 июня** (9 коммитов): серия `feat: improve/expand/parse/recognize/map russian dental …` — **русская диктовка**: словари стоматологической речи, ICD-секции, анатомия зубов, поверхности. Плюс идемпотентность payment retry.
- **9 июня** (9 коммитов): пачка от Jules в 19:00–19:54 UTC — эмодзи-конвенция: `🎨 Palette: Add aria-busy`, `⚡ Optimize Zod array validation`, `🧪 Add test for sendTelegramTextMessage`, **`🔒 Security fix: Prevent command injection in PDF browser path`**, `🧹 Extract telegram webhooks into separate handlers`.
- **20 июня** (18 коммитов): возвращение — MarketingView в shell, RBAC-роутинг, `feat: Neural AI visit draft generation`, **первая волна merge веток Jules** (`Merge origin111/jules-…` — 10+ штук в 18:01–18:02), и начало распила App.tsx: `refactor(web): extract VisitView from monolithic App.tsx`.
- **21 июня** (53 коммита): день гигантских рефакторов:
  - `a4307e648f` 03:41 — `refactor: extract 12000 lines of logic into useAppLogic hook` — 16 файлов, **+29 286 / −11 848**
  - `be1e0423c5` 04:03 — `refactor: successfully decouple 14000-line useAppLogic monolith into 4 domain hooks` — +11 948/−11 441
  - `73b303c853` 18:42 — **`Revert "refactor: successfully decouple 14000-line useAppLogic…"`** — +11 549/−12 056. Откат через 14 часов: попытка распила не выдержала.
  - `3aa5b12eb5` 03:22 — `refactor(core): finish extracting stores from App.tsx` — 86 файлов, +22 651
  - `953f60fc2f` 20.06 20:38 — `extract 5500 lines of helpers from App.tsx to AppHelpers.tsx`
- **22 июня** (36): Jules выносит `registerDocumentRoutes` (1 200+ строк) в каталог `routes/documents/` (create/issue/void/taxXml/auditFacts/pdf/html).
- **24 июня — РЕКОРД ИЮНЯ: 262 коммита за день** (почти все Jules, 17:55–19:34): волна perf-оптимизаций sampleData/Telegram-билдингов O(N·M)→Map с бенчмарками в телах (`~334ms → ~204ms`), тесты, `refactor: Avoid using any type`, security. Отдельно: `19bcbfcfde` — юмористическое «Fix missing-test-file … by replacing **hallucinated strings**».
- **29 июня** (35): `a89032fc12` Петушков А. — `feat(clinical): optimize layout workflow order and implement createPortal clinical context modal` — 144 файла, +5 367/−36 481.
- **30 июня** (56): perf-серия `buildDenteTelegram…` с Map-оптимизациями.

**Недели июня:** W23 (11 коммитов, +110k — продолжение импортного хвоста), W24 (9, тихо), W25 (71 — возвращение), W26 (**325** — пик Jules), W27 (318, уходит в июль).

---

### 4.3 Июль 2026 — «Апокалипсис и возрождение» (2 265 коммитов — ЛУЧШИЙ МЕСЯЦ ПО ОБЪЁМУ)

| Метрика | Значение |
|---|---|
| Коммитов | **2 265** (25,6 % всей истории) |
| Файлов-касаний | **156 042** |
| Строки | **+13 300 368 / −11 431 261** (нетто +1 869 107) |
| Средний коммит | 5 872+/5 046−, **68 файлов** |
| Авторы | marko1olo 1 679, Antigravity AI 175, jules 140, Петушков А. 271 |

**Недели:** W27 (318), **W28 (183, но +11,26 млн строк!)**, W29 (231), W30 (341, −2,12 млн), **W31 (1 567 коммитов — абсолютный рекорд)**.

#### Неделя W28 (6–12 июля): Антигравитация
- 6 июля, 23:34–23:36: **Antigravity сливает ~40 веток Jules** одним залпом (`Merge origin/perf-…`, `Merge origin/test-…`, `Merge origin/jules-…`), каждый с пометкой `Resolved: …:ours/union`.
- 7 июля: `af3e2a01c4` `chore: save today's newly merged PR features and assets` — 625 файлов, +17 957.
- **8 июля 00:50 — САМЫЙ ОГРОМНЫЙ КОММИТ ИСТОРИИ:** `99bba4e0c4` **Antigravity AI** — `chore: final cleanups and script removals` — **65 005 файлов, +11 107 118 / −153 593**. Внутри — тысячи снапшотов `.data/dental-crm-state-20260604T*.json`, DICOM-тесты, скриншоты. 19 коммитов за день дают +11,11 млн строк.
- 9 июля: `b5d5283548` Antigravity — `auto: save local changes` — 370 файлов, +64 759.
- 10 июля: `a44483e055` — `auto: sync project changes` — 217 файлов, +24 549.

#### Неделя W29 (13–19 июля): Большая чистка и русский язык
- **15 июля**: `471fb19eff` `chore: complete phase 5 testing and ui verification` — 2 892 файла, +35 270/**−152 621**; `083559a17b` `chore(architect): global biome formatting, fix api DB schema mismatch, eliminate ts-nocheck from 13k line useAppLogic` — 543 файла, **+233 764 / −171 046**.
- **16 июля** (90 коммитов): `114cf80b2d` — quick-book слоты + ручная запись, 287 файлов, +111 101/−83 344; **`78c2d08faa` `fix: restore Russian language spelling from corrupt automated replacements` — 2 404 файла** (+12 768/−16 668): автоматика переписала русские тексты мусором — откатывали массово. `63392045f7` `feat(messengers): WhatsApp and VK Max` (+34 249). `23a51af311` `fix(db): consolidate migrations into single SQL file` (−69 746).
- **17 июля** (77): раскладка App → `AppRouter` (146 файлов, +15 903), UI-фиксы, GlobalToast вместо алертов CryptoPro (`0a029f89b6` +13 946/−13 881).
- **18–19 июля**: Jules закрывает эпоху — async fs, pbkdf2, security (insecure randomness, hardcoded encryption key), тесты DicomVacuum/CompetitorSchemaRecon.

#### Неделя W30 (20–26 июля): Мерж-поезд и первые жертвы
- 22 июля: `3fb363fe75` `chore: save local changes before merge train [skip ci]` — 973 файла.
- **24 июля**: `e8babe589a` `chore: sync local worktree and PR resolutions` — 475 файлов, +16 231/**−1 987 152** (второй по удалениям коммит истории!); `7a8629c59a` 900 файлов +28 734/−19 034; `8f1c9da6f4` 865 файлов +18 800/−26 615.
- 25 июля: `8364b717a2` `fix(monorepo): eliminate any casts… 100% typecheck pass`.

#### Неделя W31 (27 июля – 2 августа): КАТАСТРОФА node_modules и 496-коммитный день

**День 27 июля (177 коммитов, −8,37 млн строк):**
- 10:15 `4a08728e0e` `fix(tests): последние 8 падений — устаревшие ожидания и разрушительный тест` — 104 файла, −91 338.
- **10:21 `3f19125b46` `fix(repo): снять node_modules с отслеживания — он затирал исходники при checkout`** — **53 771 файл, +0 / −7 295 753**. В теле — блестящее расследование: симлинк `node_modules/@dental/api` → `apps/api` заставлял git отслеживать один файл дважды; при `git reset --hard` правки в `tunnel.ts`, `visits.ts`, `taxPaymentSnapshot.ts` молча исчезали. Дублировалось 7 157 файлов через @dental/*. Проверено: typecheck 0, **563/563 тестов**.
- 12:56 `8bc7a7f38e` — добор workspace-модулей: ещё 6 607 файлов, −964 505.
- Далее — серия русскоязычных ARCHON-коммитов по складу: `5506b853ca` 11:01 `fix(склад): корзина не отвечала, срок годности было негде ввести, дефицит считался строками` (тело: компонент подтверждения не существовал вовсе; миграция 0138 добавила lot_number/expiration_date; просроченный композит = вред пациенту).

**День 28 июля (405 коммитов, +600 531):**
- 05:46 `589d63a4de` `[ARCHON] chore(сборка): apps/api/dist больше не отслеживается — в git лежала уязвимая сборка` — −62 998.
- **21:39 `c086c4adef` `[ARCHON] fix(схема): в репозитории лежал скрипт, дописывающий в schema.ts — запуск сломал бы сборку дублями`** — 136 файлов, **+477 186 / −45** (генератор схемы, накопивший дубли).
- Сотни мелких ARCHON-фиксов: «Охрана денег», telegram-привязки, долг с копейками, воронка планов лечения, «дверь нулей»…

**День 29 июля — РЕКОРД ВСЕЙ ИСТОРИИ: 496 коммитов.** Прошёл в три волны:
1. **00:13–03:46** — 30+ коммитов docs/SEO-эпохи: «deploy PERFECT ULTRA-MEGA README», «epic bilingual README», `ci: GitHub Actions Pages`, `seo: robots/sitemap`, `docs: add root index.html`, бейдж Live Showcase → GitHub Pages (веб-витрина marko1olo.github.io/dental-crm), коммерческий License.
2. **14:09–14:45** — блок `[ARCHON]`-расследований с телами по 6–9 тыс. знаков (см. §7): стражи, CRLF-системный дефект, граница DENTAL_STATE_PERSISTENCE.
3. **прочие fix-ы дня**: смета, долги, аналитика, настройки рабочего места.
- 16:42–16:51: финальные фиксы типов (`f9a3aebe46`).

**30 июля** (149): `87c2fb1e1c` `chore: sync runtime state, audit agent reviews, shared dist` — 5 261 файл, +212 820.
**31 июля** (56): финализация agent workflows.
**1 августа** (106): `44360492cf` `feat(family): complete familyGroupId persistence` — 4 911 файлов, −175 164.
**2 августа** (178): Form 043/у payload Zod-схемы, подготовка к августу.

---

### 4.4 Август 2026 — «Волны, CDA и зачистка» (1 362 коммита)

| Метрика | Значение |
|---|---|
| Коммитов | 1 362 |
| Файлов | 34 061 |
| Строки | +2 838 005 / −2 884 163 (**нетто −46 158** — месяц зачистки!) |
| Средний коммит | 2 083+/2 117−, 25 файлов |
| Авторы | marko1olo 1 311, Петушков А. 44, dependabot 6, Antigravity 1 |

**Активных дней: 30 из 31** (пропущен только 20 августа).

**Ключевые дни:**
- **1 августа**: `44360492cf` (см. выше) — семейство familyGroupId.
- **2 августа** (178): shared Zod-схемы 043/у.
- **3 августа** (74, но +312k/−314k): **день CDA-дефектов**: серия `fix(cda): DEFECT #2444–#2638…` — каждый коммит менял **1 файл** (egiszCdaGenerator) на десятки тысяч строк: `af53af92b3` +29 564, `a7982a6ab0` +41 477, `b19273846a` +39 678, `2801715fe1` +26 312… И **`d414d6f7a8` `refactor(cda): replace 13MB recursive monolith with modular flat CDA generator`** — 8 файлов, +766/**−299 343**.
- **5–8 августа**: волна чисток: `ad8f12499e` (6 авг, 1 482 файла, **+522 529/−387 577** — sweep), `dad058d452` (8 авг, `chore: remove scratch/agent files from repo root` — 1 261 файл, −627 166), `275d99a638` `fix(web): stabilize useEffect dep arrays to eliminate infinite re-render loops` (−57 488).
- **10 августа** — день «приложение не открывалось» (см. §7.2): `40dfeb49aa`, `5a27cd6ee4`, `eba5d2af29`, `1a608a26bf`, `de525d66f4`, `c70e8ff58f`, `08c8fafdd6` — 31 коммит forensic-стиля.
- **11 августа**: `fc2e6584d4` AST-распил useDocumentWorkflowModule (+36 805).
- **13 августа**: `506f11a3b6` `fix(tests): resolve hanging timeouts…` — 363 файла, +59 572.
- **14 августа** (114): `6ff71209ed` `fix(security): untrack generated browser artifacts` — 2 213 файла, −511 846.
- **21–22 августа**: старт 84-дневного стажа; `830518b73b` (22.08, 23:53) `feat(crm): industrial-grade 8-domain swarm enhancement` — 1 024 файла, **+339 767**.
- **25 августа**: `7312830160` `feat(compliance): state integrations, 152-fz logging, chaos resilience` — 1 579 файлов, +82 616.
- **26–28 августа**: dist-сборки (`608ebdedb4` +63 366), волны 17–21 (`267a40f69a` radiology-portal, `03319bc923` CryptoPro UKEP + WhatsApp/Telegram omnichannel + SBP, `08ed3ce28d` treatment-recall wave 19–20, `7bb8497498` billing-payroll wave 13–14).
- **31 августа**: `fb30a9de4f` `fix(sanpin): restore missing closing div for toolbar in AutoclaveRegisterTab` — **253 файла, +4 / −188 795** (гигантский откат битой вёрстки/дублей).

**Недели:** W32 (245), W33 (279), W34 (179), W35 (316), W36 (514 — стык авг/сен).

---

### 4.5 Сентябрь 2026 — «Security, волны и 60-дневный аудит» (2 049 коммитов — 2-й по счёту)

| Метрика | Значение |
|---|---|
| Коммитов | **2 049** |
| Файлов | 19 400 |
| Строки | +1 511 381 / −798 919 (нетто +712 462) |
| Средний коммит | 737+/389−, **9 файлов** — самый «дробный» месяц |
| Авторы | **marko1olo 100 %** (2 049) — боты ушли |

**Активных дней: 30/30.** Недели: W36 (514), **W37 (723 — пик месяца)**, W38 (298), W39 (457).

**Скоупы месяца:** audit (180!), schedule (145), web (126), radiology (97), ui (90), finance (80), clinical (72).

**Хронология:**
- **1 сентября**: `56088c2adc` `feat(core): sber pos, patient curator, fns ndfl xml, cmo audit, ical sync` — 26 Feature-задач разом (SberPOS-драйвер DualConnector/SmartPOS, CP866 принтер чеков, CuratorDashboard с воронкой 5 стадий в копейках, XML КНД 1151156 по EA-7-11/824). `a601721bb8` `feat(anesthesia): SanPiN 3.3686-21 ПКУ-учёт, партии, vitals, жёсткое округление доз вниз` (баг двойного умножения веса у детей!).
- **2 сентября**: **`51a096663f` `feat(security): enforce 152-FZ RBAC payload stripping and clinical audit trail`** — 1 434 файла, +51 782/−8 066. `0de0bed682` — RBAC на diary/xray/anesthesia-эндпоинты с audit-логами.
- **3 сентября** (96): форензик-тесты крипто-подписей (`3b87e0e11b` — CAdES-BES GOST 34.10-2012, атаки на планы лечения → TamperDetected), `bca0464a33` — Prosecutor-аудит 54-ФЗ сплит-оплат (50 000 ₽ = 3 чека), `76a6febb53` — защита WebSocket-диктовки от утечки врачебной тайны (закрытие 4403).
- **4 сентября** (143): хирургический кокпит, 1-клик нормы.
- **6–9 сентября**: волны «doctor autonomy / friction-killer» под Мандатами 8d/8e/8i/8k/8n: `5c39b86a08`, `4fcaf8c397`, `6c41ee42d1`; schedule: StomX/DentalPRO паритет смен, копирование недели.
- **12–14 сентября** (160/111/26): анти-дубликаты: `b5c1227bed` eradикация дублей imaging/clinical/portal (−110k), `904d6304c1` — 17 параллельных дублей-компонентов, `5a745aae5a` — синхронизация barrel-экспортов.
- **15 сентября**: `5a99ed0f34` docs(audit): parity registry 357/357 features (Waves 222–223).
- **17 сентября 00:12**: **`a15a191984` `docs(audit): compile 60-day hourly git timeline and chronology matrix`** — 5 файлов, **+52 170 / −0** — самая большая docs-вставка: почасовая хронология первых 60 дней проекта.
- **18 сентября**: `880ec2ec76` `perf(web): low-spec caching & DOM virtualizer for weak PCs (5400 RPM, 4GB RAM)` — целевая аудитория: тонкие клиники.
- **20–21 сентября**: вычистка дублей drizzle2-миграций, offline storage snapshot.
- **22 сентября**: `b17e4ab2e8` ChairsideCopilotHUD + Omnibar.
- **24 сентября**: `82e72c3d87` patient-cabinet-ui — 4-табовый мобильный PWA-кабинет.
- **25–27 сентября**: волна модуляризации под 800 строк: `d32bfe740a` (Wave 325: waitlist, FEFO, waybills, installments, shift HUD), `4c145145ef` smartImports + SSE streaming, `9dc0cab5f1` renderDocument, `7d7980e2ff` ToothChart/Periodontogram/FiscalReceipt, `a5490c695b` ScheduleGrid, `be9a7adfb6` ghost cmo.
- **28 сентября**: `2d964d76dc` `fix(ui): global buttonface reset, dark theme overrides, 100vw layout bleed` — 462 файла.
- **29 сентября**: `455db2e412` `feat(infra): resilient transactions, pool watchdog, offline outbox, lan mesh sync`.
- **30 сентября**: `0014d2a42c` decompose 4 schedule monoliths (Mandate 8b).

---

### 4.6 Октябрь 2026 — «Декомпозиция до 120 строк» (1 464 коммита)

| Метрика | Значение |
|---|---|
| Коммитов | 1 464 |
| Файлов | 51 771 |
| Строки | +3 027 373 / −1 980 572 (нетто +1 046 801) |
| Средний коммит | 2 067+/1 352−, 35 файлов |
| Авторы | marko1olo 100 % |

**Активных дней: 31/31.** Недели: W40 (274), W41 (224), W42 (244), **W43 (388)**, **W44 (478)**.

**Главная тема месяца — Мандат 8b: жёсткий потолок ≤120 строк на файл** + 4-state visual proofs + «Red Team inquisition».

- **1–5 октября**: гуманизация клинического UI (`c6def75cb3` 02.10, 579 файлов, +42 303 — paper-first consents, 1-клик санпин, zero-mock), «eradicate bird language» (`3ebc4a4f30` 03.10, 531 файл, +44 565 — живой русский вместо канцелярита), **`1d6b4df471` 04.10 `feat(telegram): multi-tenant clinic bot platform` — 546 файлов, +47 593** (webapp, load tests, closer, staff cockpit), `d96ed98a2a` 05.10 `feat(inquisition-complete)` — 762 файла, +42 909, 26 live e2e proofs.
- **7 октября**: **`fb720689bb` `feat(design-system): standardize buttons, segmented controls…` — 1 914 файла, +116 654 / −38 237**.
- **9 октября (84 коммита, +411k/−322k)**: ночная триада 03:39–03:40: `8befac1b68` shared (+25 120/−23 745), **`a5d0c76b6d` refactor(api): decomposed routes, clinical services, domain gateways — 273 файла, +73 588/−66 915**, `25d023554c` refactor(web): modular components, imaging studios — 316 файлов, +52 221/−34 927. Днём — волна decomposer-wave 15–22 (`de809c1bca`, `24a3c2852e`, `f99e628ecb`, `1f2e6d2932`, `30277a7ed2`).
- **10 октября** (81): продолжение decomposer-волн.
- **11 октября**: `f12907079b` sync 857 файлов (+18 600/−29 642).
- **13–16 октября**: telephony (`cc6d28f665` — настоящий серверный lookup звонящего), sanpin (7 модалок → 1-клик закрытие смены), billing (касса без барьера ИНН физлиц, 54-ФЗ), schedule (≤120 строк, 1-клик повтор).
- **17 октября**: `f2ab99379b` odontogram: 10 анатомических монолитов ≤120.
- **18 октября**: `edc94fe8b7` analytics mandate 8b + 4-state proofs.
- **20 октября**: **`4dfa7cb9b0` `feat(monorepo): first principles debureaucratization…` — 2 784 файла, +230 505 / −76 261**. Тело — эталон формата: Why/What/Proof (encoding 15 058 файлов, stub-overrides 139 свойств, dynamic-imports 10 860 файлов / 490 импортов, 4-state PC 1440×900 + Mobile 390×844).
- **21 октября**: `76852dba3a` inquisition: potemkin villages, fake regexes, soviet decree jargon (344 файла); `b126e45e28` schedule supreme red team (тело перечисляет 5 симптомов мобильного брака).
- **22 октября (104 коммита)**: `31299fe46a` sterilization purge micro-simulations (353 файла, +22 786/−23 327); `7cd737e25e` inventory ≤120 + soft negative stock.
- **23 октября**: `d1c6d12b1a` Fastify finance routes: billingRouteHandlers 928→модули, fiscalReceiptService 608→…; `059e196dad` orthodontics: **purge ONNX neural simulators** (1.76M Float32Array мусора); `b71ac8acc7` marketing ROMI (marketingRomi.css 586→…); `2bd483cd33` portal + FDI.
- **25–27 октября**: `321c6f7d76` patient card (PatientSearchAutocomplete 518→…), `c9a3e3d7aa` visiograph ≤120, `98166eb715` **refactor(finance): monoliths ≤120 + live modal proofs с реальными суммами (14 500 ₽, сплит-тендеры)** — 27.10 23:38.
- **28–31 октября**: sector-18 warranty/recalls, implant passport SSOT, orthodontics studio.

---

### 4.7 Ноябрь 2026 — «Red Team, типы и копейки» (1 120 коммитов)

| Метрика | Значение |
|---|---|
| Коммитов | 1 120 |
| Файлов | 43 236 |
| Строки | +1 343 077 / −1 359 243 (нетто −16 166) |
| Средний коммит | 1 199+/1 213−, 38 файлов |
| Авторы | marko1olo 100 % |

**Активных дней: 29/30** (пропущен 13 ноября). Недели: W45 (319), W46 (166), W47 (334), W48 (273).

**Ключевые события:**
- **6–8 ноября**: `ef0a079c32` radiology RVG <50ms chairside capture; `f8e214dd69` marketing purge potemkin clones + **fix hash collision**: `#romi` монтирует две модалки сразу.
- **9 ноября**: `ca2b89091f` treatment-plans: SEV-1 дубли presenter'ов (хардкод 105 000 ₽ и зуб 16 в дефолтах!), `9cc4ce9c36` copilot SSOT purge zombie routes (−48 348).
- **10 ноября**: **`66d44e9123` `feat(scans): vendor offline three.js, fix webgl gpu teardown…` — 18 файлов, +58 773 / −52**.
- **11 ноября**: `ffaec81b53` Wave 3 consolidation — 1 494 файла, +12 232/−36 631.
- **14 ноября**: `fe097fd871` domain-15: purge potemkin opg cluster (−37 864).
- **15 ноября**: `678faedf54` eradicate soviet codes 043 (1 181 файл).
- **16 ноября (94 коммита)**: день демининга: `da8b393276`/`13c6a9c561` `refactor(settings): demining batch 14 — eradicate 85+ any` (Mandate 8bk); `30b0d57164` payroll DEF-PAYROLL-01..06 (RBAC-дыры: врач читал чужие зарплаты `?doctorId=all`); `929d50550b` eradicate legacy doctorPayouts monolith (−5 100 строк); `4805a4eb0a` odontogram: 28 клонов зубных модалок (−3 906).
- **18 ноября**: **`4986639e3d` `fix(documents): purge fake names from FNS XML, resolve TS compiler errors and verify 4-state proof` — 1 319 файлов, +298 231 / −21 301** (20 коммитов за день, +305k строк).
- **20–21 ноября**: `6d8971d00f` purge 5 obsolete express modules; `d6f5a584b1` harden prescriptions/sanpin shift close.
- **22 ноября**: `114bd4d026` `chore: snapshot before md cleanup` — 1 149 файлов, +28 535.
- **23 ноября**: `a9ecb7435a` clinical-implants: скрытые мутации паспорта, фальсификация ISQ (−49 280).
- **24 ноября**: `0118d0e41a` pediatric/surgery/ortho/therapy defects (199 файлов, −65 310); `64f48e42f8` wave8: BOLA/IDOR, копеечные DTO, Idempotency-Key UUIDv7; `1b5cdfa2fd` cashbox 54-ФЗ + ЕГИСЗ РЭМД + СанПиН триада.
- **25 ноября (68 коммитов, −251k)**: **`5b8b3620e2` `fix(check): purge 1685 tracked-ignored files…` — 1 703 файла, +19 / −191 034**; волна Wave 15–16: `d4d3b2cfb8` **Zod .strict() на 38 схемах**; `2e63106340` api type safety/kopecks/idempotency/ACID (377 файлов, +28 761); `93d59d74f1` web refactor 12 доменов; `17a20d594a` api refactor 10 доменов; `27674a6107` docs(hammer): priority queue P0-P3, claim protocol.
- **26 ноября**: `ecfab8d299` Wave 20 (366 файлов, 15 DoD gates green), `3adf220abe` Wave 19 typecheck EXIT 0.
- **27 ноября**: `7c49ceecda` salary_price_kopecks DDL, ROT-015; `1f04159ac6` migrate routes off global onRoute.
- **28 ноября**: `7cdc030711` Wave 10 hardening + visual audit pipeline (651 файл, +19 692).

---

### 4.8 Декабрь 2026 (по 3-е число) — «B2-периметр, облако и финальный рывок» (90 коммитов)

| Метрика | Значение |
|---|---|
| Коммитов | 90 (1–3 декабря) |
| Файлов | 7 907 |
| Строки | +397 006 / −162 902 |
| Средний коммит | 4 411+/1 810−, **87 файлов** — самые крупные средние коммиты истории |
| Авторы | marko1olo 100 % |

**1 декабря** (6): `99ffcaf783` 23:58 `feat(api,b2): B2 auth perimeter, routeFactories Batch 1-4, P0 reply-then deadlock fix, telephony rot=0` — 149 файлов, +16 925; `098fabbc6c` S1-A settings registry, F1-A query layer, F2-B UI kit, F9-A charts.

**2 декабря** (55 коммитов, 4 010 файлов): день «6-слотового конвейера»:
- `b9ac4635c7` 22:34 `docs(workflow,hooks): adapt rules and pre-commit gate for continuous 6-worker conveyor` — тело описывает модель: L1-оркестратор + 6 субагентов, **Single-Git-Writer** против гонок .git/index.lock.
- Батч-коммиты 18:49 одним временем (по директиве «файлы старше 2 часов»): `d460429746` api/security (301 файл), `20c6aff413` web/styles/shell, `22f3ba795a` web/comms (203 компонента), `d55620c3bf` docs/proofs.
- `3559ed56e3` 06:03 `refactor(web,f1-b): unify modal hosts into ModalOrchestrator` — **79 Zustand-селекторов → 0 non-selective, 83 CustomEvent → 0**.
- `14c7076c6a` Wave M2 (16 CRM profiles, FK graph, 3-tier OmniLlmGateway), `ce851989b8` Wave M3 (14 loaders, savepoints, rollback), `b4017ab3a3` docs(rules): бюджет токенов 21 974 → ~18 395.
- `bc2ac17fb0` Visual Round 2: **70-screen X-Ray sweep**.

**3 декабря (29 коммитов, +187 249, 3 389 файлов) — день финального пуша:**
- 01:34 **`848aeece42` `feat(cloud-relay,api,shared): complete B8 DCR1 streaming relay, SAX CommerceML and OpenAPI 3.1 SDK`** — 24 файла, **+102 654 / −294**: новый сервис `apps/cloud-relay` (chunkProtocol, ed25519Auth, relayRegistry), генератор OpenAPI, CommerceML SAX.
- 06:41 `43511159e0` zero global api tsc errors; 07:03 `236a91c06d` **ROT-014 canonical migration squash 0000..0314 → _archive** (311 файлов, +11 123).
- 10:55–10:58 `f4ba35aff5` DDL 0315 DmsClaimsRegistry + Ed25519 LicensingService с 14d grace; 11:38 `7c5c88237a` **remove 211 duplicate api-v1 routes** (−22 746).
- 16:20–16:29 `e05df1ffe4` PEP SMS outbox/PP 659/KND 1151156; `023414aa28` Slice 1/2/4 tests → createRoot; `03fb616faa` Slice 3 UI primitives (613 файлов).
- 17:14 `121953f7fa` `feat(f6,mobile,tablet,api): APK diet, Capacitor v8, tablet chairside, 20/20 QA fixes` — 1 154 файла, +3 789.
- 19:02 `097177414e` `feat(h1,h2,kkt,dicom,electron,sbp): real DICOM C-STORE SCP, KKT framing, hardware bridges, SBP fiscal engine`.
- 19:46 `eba5c6b80c` `feat(r1,autopilot,telegram): close REV-BUG-01..12 revenue autopilot core and staff cockpit`.
- 19:56 `a6141bed2d` `feat(f11a,print): DENTE Swiss Print Kit A4 and hidden iframe engine` — 66 файлов, +3 104.
- **19:58 `6054b4abc8` — ПОСЛЕДНИЙ КОММИТ: `feat(f9b,analytics,charts): wire 6 clinical charts, ROMI and curator funnel`** — 60 файлов, **+2 171 / −57**: ChairOccupancyReport +404 строки, ExecutiveFinancialSummary +424, тесты f9bAnalyticsCharts (377 строк), DenteRechartsImpl, MarketingRomiTable.

---

## 5. Понедельная летопись (все 28 недель)

| ISO-неделя | Даты | Активных дней | Коммитов | Файлов | +строк | −строк | Событие |
|---|---|---|---|---|---|---|---|
| 2026-W22 | 05-25..05-31 | 1 | 6 | 322 | +130 567 | −57 | импорт базовой линии |
| 2026-W23 | 06-01..06-07 | 2 | 11 | 408 | +110 356 | −14 407 | workbench facebook+marko |
| 2026-W24 | 06-08..06-14 | 1 | 9 | 29 | +466 | −80 | Jules-пролог (9 июня) |
| 2026-W25 | 06-15..06-21 | 2 | 71 | 221 | +92 575 | −45 359 | распил App.tsx, revert |
| 2026-W26 | 06-22..06-28 | 6 | 325 | 350 | +47 366 | −21 676 | пик Jules (262 в день) |
| 2026-W27 | 06-29..07-05 | 7 | 318 | 1 072 | +116 793 | −70 656 | ShadowAnalyst, smart parsers |
| 2026-W28 | 07-06..07-12 | 5 | 183 | **66 882** | **+11 260 632** | −175 698 | Antigravity merge-шторм + 99bba4e0c4 |
| 2026-W29 | 07-13..07-19 | 5 | 231 | 12 863 | +726 653 | −602 355 | biome, русский откат, WhatsApp/VK |
| 2026-W30 | 07-20..07-26 | 5 | 341 | 5 602 | +170 163 | **−2 124 371** | merge train, −1,99 млн e8babe589a |
| 2026-W31 | 07-27..08-02 | 7 | **1 567** | 75 405 | +1 075 084 | **−8 682 095** | node_modules, ARCHON, 496-день |
| 2026-W32 | 08-03..08-09 | 7 | 245 | 6 620 | +1 164 897 | −1 635 035 | CDA-дефекты, чистки |
| 2026-W33 | 08-10..08-16 | 7 | 279 | 6 529 | +348 942 | −665 473 | «приложение не открывалось», тесты |
| 2026-W34 | 08-17..08-23 | 6 | 179 | 2 510 | +651 398 | −63 939 | 8-domain swarm (339k) |
| 2026-W35 | 08-24..08-30 | 7 | 316 | 12 220 | +603 679 | −143 698 | compliance 152-ФЗ, waves 13–21 |
| 2026-W36 | 08-31..09-06 | 7 | 514 | 5 144 | +395 731 | −260 118 | СанПиН fix, security RBAC |
| 2026-W37 | 09-07..09-13 | 7 | **723** | 4 728 | +315 610 | −254 772 | autonomy-волны, антидубли |
| 2026-W38 | 09-14..09-20 | 7 | 298 | 2 556 | +147 556 | −142 104 | 60-дневный timeline, perf для слабых ПК |
| 2026-W39 | 09-21..09-27 | 7 | 457 | 5 421 | +498 761 | −274 783 | Wave 325, модуляризация ≤800 |
| 2026-W40 | 09-28..10-04 | 7 | 274 | 6 603 | +600 852 | −150 188 | humanize UI, telegram platform |
| 2026-W41 | 10-05..10-11 | 7 | 224 | 8 544 | +894 193 | −556 035 | design-system, api/web рефакторы |
| 2026-W42 | 10-12..10-18 | 7 | 244 | 6 880 | +408 717 | −275 488 | telephony, sanpin, odontogram ≤120 |
| 2026-W43 | 10-19..10-25 | 7 | 388 | 18 314 | +767 009 | −567 168 | monorepo 4dfa7cb9b0, inquisition |
| 2026-W44 | 10-26..11-01 | 7 | 478 | 14 044 | +589 455 | −514 260 | finance/portal/implants decomposition |
| 2026-W45 | 11-02..11-08 | 7 | 319 | 7 074 | +193 735 | −167 627 | radiology RVG, marketing fixes |
| 2026-W46 | 11-09..11-15 | 6 | 166 | 10 696 | +187 232 | −375 453 | three.js vendor, copilot SSOT |
| 2026-W47 | 11-16..11-22 | 7 | 334 | 12 216 | +526 855 | −230 241 | demining, FNS XML (298k) |
| 2026-W48 | 11-23..11-29 | 6 | 273 | 12 849 | +396 920 | −564 424 | Wave 15–20, purge 1685 файлов |
| 2026-W49 | 11-30..12-06 | 3 | 90 | 7 907 | +397 006 | −162 902 | B2, cloud-relay, финал |

---

## 6. Подневная летопись — все 160 активных дней

Формат: **дата | коммитов | файлов | +строк −строк | главный коммит дня (churn) — subject**


| 2026-05-28 | 6 | 322 | +130567 −57 | `57d8a78178` (129,989) — chore: import dental crm baseline |
| 2026-06-05 | 2 | 384 | +109011 −14266 | `d78ae47a3c` (66,353) — chore: checkpoint dental crm updates |
| 2026-06-06 | 9 | 24 | +1345 −141 | `5de75542b0` (500) — feat: improve russian dental dictation parsing |
| 2026-06-09 | 9 | 29 | +466 −80 | `125540848d` (122) — 🧪 Add test for answerTelegramCallbackQuery |
| 2026-06-20 | 18 | 27 | +9363 −6816 | `953f60fc2f` (11,902) — refactor(web): extract 5500 lines of helpers from App.tsx to AppHelpers.tsx |
| 2026-06-21 | 53 | 194 | +83212 −38543 | `a4307e648f` (41,134) — refactor: extract 12000 lines of logic into useAppLogic hook |
| 2026-06-22 | 36 | 72 | +2184 −1000 | `12cfd18f61` (1,319) — 🧹 Extract document route handlers |
| 2026-06-23 | 1 | 1 | +96 −0 | `9f714e15bd` (96) — test: add tests for releaseSourceSnapshotSha256 hash generation |
| 2026-06-24 | 262 | 261 | +44392 −20598 | `345e2322e0` (9,448) — ⚡ perf(api): Optimize patient lookup in review request loop |
| 2026-06-25 | 12 | 12 | +303 −61 | `3979e74688` (80) — test: add tests for sanitizeProviderErrorMessage |
| 2026-06-26 | 3 | 3 | +387 −14 | `c9cb5d433d` (135) — 🧪 add tests for getPersistentStateIntegrityReport |
| 2026-06-28 | 11 | 1 | +4 −3 | `7e93d810e9` (7) — Fix typechecking errors in persistentState tests after merging security and performance PRs |
| 2026-06-29 | 35 | 188 | +14443 −39215 | `a89032fc12` (41,848) — feat(clinical): optimize layout workflow order and implement createPortal clinical context modal |
| 2026-06-30 | 56 | 74 | +6220 −2608 | `7523a7b71d` (6,467) — perf: optimize nested patient lookups in sampleData with Map |
| 2026-07-01 | 54 | 237 | +11588 −17234 | `ce6fa9ee47` (23,677) — feat: complete refactoring of local smart parsers with fuzzy NLP matching |
| 2026-07-02 | 158 | 259 | +42675 −4771 | `643f57824a` (43,836) — feat: complete ShadowAnalyst integration |
| 2026-07-03 | 4 | 7 | +410 −12 | `06680d6750` (214) — test: Add tests for speech SSH tunnel functionality |
| 2026-07-04 | 10 | 273 | +39605 −6258 | `7f27b020f7` (14,208) — feat: core auth system and schedule decomposition |
| 2026-07-05 | 1 | 34 | +1852 −558 | `273ceffae3` (2,410) — feat: update odontogram layout and shapes to uniform dense layout |
| 2026-07-06 | 158 | 146 | +19514 −1622 | `36a5f9ae7b` (20,256) — chore: save local modifications before merge session |
| 2026-07-07 | 3 | 625 | +25082 −9722 | `af3e2a01c4` (17,957) — chore: save today's newly merged PR features and assets |
| 2026-07-08 | 19 | 65033 | +11110803 −154000 | `99bba4e0c4` (11,260,711) — chore: final cleanups and script removals |
| 2026-07-09 | 1 | 370 | +64759 −2288 | `b5d5283548` (67,047) — auto: save local changes |
| 2026-07-10 | 2 | 708 | +40474 −8066 | `a44483e055` (25,297) — auto: sync project changes |
| 2026-07-15 | 25 | 3867 | +271206 −326927 | `083559a17b` (404,810) — chore(architect): global biome formatting, fix api DB schema mismatch, eliminate ts-nocheck from 13k line useA |
| 2026-07-16 | 90 | 3331 | +253082 −204393 | `114cf80b2d` (194,445) — refactor: integrate quick-book slot selection with manual appointment form and fix type errors |
| 2026-07-17 | 77 | 4025 | +166429 −51966 | `8ad7e659a4` (28,720) — refactor: decompose App routing into AppRouter and fix TS issues |
| 2026-07-18 | 31 | 1620 | +35266 −18842 | `e04eb92d71` (16,116) — perf: use async fs operations in dicom magic header discovery |
| 2026-07-19 | 8 | 20 | +670 −227 | `48279daf5a` (245) — perf(api): use async pbkdf2 for credential hashing |
| 2026-07-22 | 31 | 1127 | +16432 −1199 | `3fb363fe75` (9,690) — chore: save local changes before merge train [skip ci] |
| 2026-07-23 | 147 | 1266 | +54700 −52376 | `1998ce2c8d` (16,784) — fix(web): fix invalid auth imports in schedule widgets and add dashboard fallback |
| 2026-07-24 | 89 | 2487 | +77111 −2042326 | `e8babe589a` (2,003,383) — chore: sync local worktree and PR resolutions |
| 2026-07-25 | 45 | 120 | +4383 −3425 | `8364b717a2` (4,192) — fix(monorepo): eliminate any casts, fix tenant isolation and achieve 100% typecheck pass |
| 2026-07-26 | 29 | 602 | +17537 −25045 | `4ad7b10ec6` (38,079) — chore: sync 328 files |
| 2026-07-27 | 177 | 61329 | +75523 −8368619 | `3f19125b46` (7,295,753) — fix(repo): снять node_modules с отслеживания — он затирал исходники при checkout |
| 2026-07-28 | 405 | 1578 | +600531 −95252 | `c086c4adef` (477,231) — [ARCHON] fix(схема): в репозитории лежал скрипт, дописывающий в schema.ts — запуск сломал бы сборку дублями |
| 2026-07-29 | 496 | 1267 | +130778 −26726 | `0b5d6f9875` (23,005) — feat: finalize and audit workspace modifications |
| 2026-07-30 | 149 | 5482 | +227980 −8544 | `87c2fb1e1c` (214,405) — chore: sync runtime state, audit agent reviews, shared dist |
| 2026-07-31 | 56 | 229 | +11978 −863 | `45c6e13d1c` (1,774) — chore: finalize agent workflows and analytics dashboard UI state |
| 2026-08-01 | 106 | 5208 | +17238 −177670 | `44360492cf` (175,994) — feat(family): complete familyGroupId persistence in patientsQuery and shared schema |
| 2026-08-02 | 178 | 312 | +11056 −4421 | `5b0ed4a736` (4,167) — feat(shared): add Form 043/у payload and structured anamnesis Zod schemas |
| 2026-08-03 | 74 | 90 | +312267 −314209 | `d414d6f7a8` (300,109) — refactor(cda): replace 13MB recursive monolith with modular flat CDA generator |
| 2026-08-04 | 28 | 76 | +1652 −640 | `33e6f83959` (618) — refactor(cda): replace hardcoded fallbacks with dynamic db mapping and correct HL7 nullFlavors |
| 2026-08-05 | 12 | 238 | +11797 −14992 | `01d8f01afd` (7,270) — chore: clean up deleted scratch scripts and sync gitignore |
| 2026-08-06 | 23 | 1832 | +551934 −471640 | `ad8f12499e` (910,106) — chore(sync): sweep outstanding agent and user changes |
| 2026-08-07 | 37 | 1104 | +114612 −65690 | `3f3288113d` (46,712) — chore(sync): sweep outstanding agent and user changes |
| 2026-08-08 | 40 | 2443 | +73620 −761298 | `dad058d452` (627,166) — chore: remove scratch/agent files from repo root |
| 2026-08-09 | 31 | 837 | +99015 −6566 | `949cb248ec` (72,553) — docs: update specifications and active changes |
| 2026-08-10 | 31 | 85 | +20178 −14056 | `f4618c75cb` (12,121) — refactor(docs): split DocumentsInlineForms 5700L into 5 domain files |
| 2026-08-11 | 15 | 145 | +76820 −30288 | `fc2e6584d4` (36,977) — refactor(documents): safely decompose useDocumentWorkflowModule state logic into useDocumentWorkflowState via  |
| 2026-08-12 | 24 | 115 | +74965 −7784 | `331d6f57eb` (21,678) — feat(integrations): implement real Yandex Calendar WebCal sync (Feature 42) |
| 2026-08-13 | 60 | 638 | +74078 −53251 | `506f11a3b6` (71,662) — fix(tests): resolve hanging timeouts, add inbox API routes, fix missing db limits in mocks |
| 2026-08-14 | 114 | 5246 | +41019 −543753 | `6ff71209ed` (511,848) — fix(security): untrack generated browser artifacts |
| 2026-08-15 | 11 | 112 | +7328 −1123 | `f2bedc27f1` (5,016) — feat(testing): add 4-tier e2e verification suite and harden ui design tokens |
| 2026-08-16 | 24 | 188 | +54554 −15218 | `67e329c8e9` (17,990) — feat(arch): modularize drizzle schema, implement clean services and decompose god-hook |
| 2026-08-17 | 31 | 363 | +24208 −25822 | `2db4f8b103` (21,938) — refactor(services): purge synthetic orphan calculation services and restore clean core |
| 2026-08-18 | 11 | 68 | +12052 −594 | `4b35f768db` (9,745) — feat(clinical): implement Dental Lab CAD/CAM, Cephalometric TRG analysis, Waitlist Quick-Fill, and EGISZ REMD  |
| 2026-08-19 | 30 | 183 | +44543 −10560 | `4886dbcd1c` (18,744) — feat(documents): finalize clinical EMR forms 043/u, 037/u, 039/u, 003-V/u and legal consents |
| 2026-08-21 | 26 | 207 | +43025 −4046 | `cd244433a4` (9,206) — feat(crm): enhance schedule collision checks, anesthesia calculator, and periodontal charting |
| 2026-08-22 | 66 | 1558 | +508836 −21482 | `830518b73b` (344,760) — feat(crm): industrial-grade 8-domain swarm enhancement and multi-platform resilience |
| 2026-08-23 | 15 | 131 | +18734 −1435 | `ec42c46e6d` (5,903) — feat(offline): implement industrial offline-first storage and multi-level sync engine |
| 2026-08-24 | 42 | 162 | +21167 −2345 | `aaee3b67e4` (3,247) — feat(portal): add treatment progress hero, warranty obligations, and emergency WhatsApp hotline |
| 2026-08-25 | 55 | 5729 | +153344 −26024 | `7312830160` (99,904) — feat(compliance): state integrations, 152-fz logging, and chaos resilience |
| 2026-08-26 | 41 | 1641 | +89633 −18347 | `067cdc4cb7` (27,283) — refactor(clinical): purge academic simulation bloat, enforce 1-click Form 043/u SOAP presets and quick booking |
| 2026-08-27 | 56 | 1677 | +133964 −61548 | `608ebdedb4` (63,844) — build(shared): update compiled dist artifacts |
| 2026-08-28 | 31 | 1745 | +132598 −17293 | `267a40f69a` (19,220) — feat(radiology-portal): implement wave 17 hot-folder radiology intake & tooth binding, and wave 18 patient mob |
| 2026-08-29 | 26 | 638 | +34601 −7902 | `413d49efdc` (15,391) — feat(wave21): enterprise scaling 5 domains & red team visual remediation |
| 2026-08-30 | 65 | 628 | +38372 −10239 | `264600761c` (9,982) — refactor(ux): remediate visual clutter, typography, CBCT truth, and mobile ergonomics |
| 2026-08-31 | 59 | 662 | +40795 −193927 | `fb30a9de4f` (188,799) — fix(sanpin): restore missing closing div for toolbar in AutoclaveRegisterTab |
| 2026-09-01 | 62 | 580 | +98710 −10614 | `56088c2adc` (14,562) — feat(core): implement sber pos, patient curator, fns ndfl xml, cmo audit and ical sync |
| 2026-09-02 | 48 | 1752 | +85100 −21054 | `51a096663f` (59,848) — feat(security): enforce 152-FZ RBAC payload stripping and clinical audit trail |
| 2026-09-03 | 96 | 637 | +63228 −11553 | `d942706c67` (8,758) — fix(compliance): harden clinical validation, 152-FZ secrecy, and Decree 659 locks |
| 2026-09-04 | 143 | 992 | +64039 −11363 | `582b91c7ee` (3,586) — feat(surgery): surgical cockpit 1-click norms, implant passport without certificate blocks, and warehouse soft |
| 2026-09-05 | 23 | 88 | +6810 −5555 | `13fe5e9a05` (1,903) — refactor(implant): unify surgical passport into utilitarian ImplantPassportModal and purge 1000+ lines procedu |
| 2026-09-06 | 83 | 433 | +37049 −6052 | `5c39b86a08` (7,202) — feat(clinical): doctor autonomy, friction-killer workflows, and 1-click protocols across perio, endo, surgery, |
| 2026-09-07 | 121 | 577 | +49433 −10465 | `88ee4bb067` (3,832) — feat(schedule): StomX and DentalPRO chair shift parity, inline chair addition, and doctor duty auto-population |
| 2026-09-08 | 87 | 348 | +41745 −2798 | `676610972d` (1,800) — feat(odontogram): introduce 1-click full-arch clinical presets and streamlined stamp workflow |
| 2026-09-09 | 94 | 488 | +28274 −8253 | `f8e4f3fdfe` (2,226) — feat(schedule): streamline chair roster, doctor shift binding and 1-click week copy parity (StomX / DentalPRO) |
| 2026-09-10 | 75 | 540 | +53401 −23588 | `fab4f04f2a` (11,616) — refactor(ui): purge standalone dioramas, mount on-demand modal layers, compact schedule toolbar and enforce do |
| 2026-09-11 | 75 | 632 | +27127 −4824 | `bad9463a19` (1,628) — feat(shared,finance): adapt StomX cash expense and receipt types with 54-FZ fiscal classification (Wave 118) |
| 2026-09-12 | 160 | 1201 | +93605 −110707 | `b5c1227bed` (13,916) — refactor(web): eradicate duplicate imaging, clinical and portal components per mandate 8s |
| 2026-09-13 | 111 | 942 | +22025 −94137 | `904d6304c1` (13,924) — refactor(web): eliminate 17 parallel duplicate components, lower shirm ceiling to 56 and rewire SSOT (Wave 198 |
| 2026-09-14 | 26 | 365 | +7546 −45502 | `5a745aae5a` (19,284) — refactor(web): synchronize barrel exports and unit tests with SSOT canonical components |
| 2026-09-15 | 32 | 366 | +6495 −45424 | `5a99ed0f34` (18,559) — docs(audit): sync parity registry and CRM map for Waves 222-223 (357/357 features) per Mandate 8h |
| 2026-09-16 | 50 | 338 | +14853 −6461 | `307922f432` (2,109) — feat(wave226): 1-click nurse carpule write-off, SanPiN header compaction, marketing anti-bloat empty states, a |
| 2026-09-17 | 64 | 321 | +66948 −6251 | `a15a191984` (52,170) — docs(audit): compile 60-day hourly git timeline and chronology matrix |
| 2026-09-18 | 42 | 484 | +21480 −8583 | `880ec2ec76` (5,986) — perf(web): low-spec caching & DOM virtualizer for weak PCs (5400 RPM, 4GB RAM) |
| 2026-09-19 | 17 | 346 | +8741 −2902 | `6d09620e9e` (7,638) — feat(inquisition,ui,perf): mobile viewport adaptation, hdd debounced storage, odontogram render memoization, a |
| 2026-09-20 | 67 | 336 | +21493 −26981 | `2d7250b43b` (20,422) — refactor(bloat): exterminate duplicate drizzle2 migrations and purge hospital 025u reference from banner (Mand |
| 2026-09-21 | 51 | 593 | +32806 −5584 | `3092bf6c53` (4,125) — feat(perf,ux,bloat): low-spec HDD I/O optimization, bloat eradication, offline storage snapshots, and 75-scree |
| 2026-09-22 | 50 | 317 | +15529 −4068 | `b17e4ab2e8` (1,959) — feat(copilot): add ChairsideCopilotHUD and Omnibar integration for autonomous AI copilot at chair |
| 2026-09-23 | 98 | 644 | +29394 −7487 | `bc8790810e` (4,105) — refactor(surgery): eradicate hospital bloat, enforce 1-click norms, SanPiN Class B carpules and soft warehouse |
| 2026-09-24 | 66 | 1158 | +36112 −14307 | `82e72c3d87` (7,139) — feat(patient-cabinet-ui): eradicate nested modals and build sleek 4-tab mobile PWA cabinet per Mandates 8c, 8d |
| 2026-09-25 | 66 | 1291 | +179936 −107685 | `d32bfe740a` (29,636) — feat(web): Wave 325 - waitlist autofill, waybills & FEFO, lab tracker, mixed receipts, installments & shift HU |
| 2026-09-26 | 61 | 782 | +144678 −111247 | `4c145145ef` (37,560) — feat(imports): modularize smartImports and SettingsImportsTab under 800 lines with SSE streaming and 0 dead pr |
| 2026-09-27 | 65 | 636 | +60306 −24405 | `c11829be16` (7,649) — feat(lab): decompose orders hub and workflow engine under Mandate 8b, add 90% CIS restoration catalog and barc |
| 2026-09-28 | 8 | 672 | +58485 −14637 | `2d964d76dc` (34,052) — fix(ui): global buttonface reset, dark theme overrides and 100vw layout bleed eradication |
| 2026-09-29 | 70 | 1077 | +66589 −10168 | `455db2e412` (13,137) — feat(infra): resilient transactions, pool watchdog, offline outbox and lan mesh synchronization |
| 2026-09-30 | 38 | 464 | +69444 −36264 | `0014d2a42c` (21,329) — refactor(schedule): decompose 4 schedule monoliths under Mandate 8b |
| 2026-10-01 | 8 | 275 | +47830 −26176 | `49fde2a1ce` (17,863) — refactor(visit): decompose visit diary and hook logic under Mandate 8b |
| 2026-10-02 | 45 | 1575 | +135151 −29550 | `c6def75cb3` (50,017) — feat(core): humanize clinical UI, implement paper-first consents, 1-click sanpin, and zero-mock integrations |
| 2026-10-03 | 64 | 1515 | +123690 −22637 | `3ebc4a4f30` (49,010) — feat(ui): eradicate bird language in clinical, finance, lab, analytics and settings per mandate 8y |
| 2026-10-04 | 41 | 1025 | +99663 −10756 | `1d6b4df471` (52,318) — feat(telegram): complete multi-tenant clinic bot platform with webapp, load tests, closer, and staff cockpit |
| 2026-10-05 | 19 | 1083 | +85858 −5493 | `d96ed98a2a` (47,003) — feat(inquisition-complete): live bot operator desk, native 804n tab sync, persistent scale presets & 26 live e |
| 2026-10-06 | 3 | 61 | +15372 −7781 | `e48ccc89b7` (13,921) — refactor(orthodontics,telegram): decompose monoliths, eliminate emojis and dev jargon, capture verified screen |
| 2026-10-07 | 9 | 2321 | +137745 −42143 | `fb720689bb` (154,891) — feat(design-system): standardize buttons, segmented controls and clean rotten seeds across CRM domains |
| 2026-10-08 | 6 | 302 | +23177 −3398 | `fe962938a7` (19,624) — feat(inquisition-wave5): treatment plans, warehouse 804n auto-bom, and patient anamnesis isolation |
| 2026-10-09 | 84 | 2587 | +411611 −321805 | `a5d0c76b6d` (140,503) — refactor(api): integrate decomposed routes, clinical services, and domain gateways |
| 2026-10-10 | 81 | 1031 | +171272 −128763 | `de809c1bca` (13,981) — feat(decomposer): decompose sanpinDaemon, deepDemoSeeder, voiceClinicalCommands, aiActionDispatcher, escposGen |
| 2026-10-11 | 22 | 1159 | +49158 −46652 | `f12907079b` (48,242) — chore: sync all tracked source changes (857 files — components, services, styles, tests, scripts, docs screens |
| 2026-10-12 | 3 | 63 | +6402 −3034 | `a53d62dd83` (3,913) — feat(settings): decompose staff commissions, owner 804n price list and piece rate calculator |
| 2026-10-13 | 34 | 625 | +51926 −21095 | `cc6d28f665` (12,127) — feat(telephony): genuine server-side caller lookup, doctor capsule mode, and zero potemkin anchors |
| 2026-10-14 | 36 | 812 | +55855 −19115 | `16a6291099` (11,209) — feat(sanpin): eliminate 7 redundant modals, enforce 1-click shift close, and verify 4-state visual proof |
| 2026-10-15 | 48 | 1223 | +87538 −37452 | `820e7c3f89` (15,594) — feat(billing): consolidate cashier to components/billing, eliminate citizen INN barrier (54-FZ), real SBP poll |
| 2026-10-16 | 22 | 758 | +38458 −32795 | `6e8bdeca84` (19,195) — feat(schedule): decompose schedule monoliths <=120 lines, add 1-click repeat intervals and verify 4-state visu |
| 2026-10-17 | 58 | 2006 | +101156 −93525 | `f2ab99379b` (17,570) — refactor(odontogram): decompose 10 anatomical odontogram monoliths <= 120 lines, verify 4-state visual proof |
| 2026-10-18 | 43 | 1393 | +67382 −68472 | `edc94fe8b7` (21,982) — ﻿feat(analytics): enforce mandate 8b <= 120 lines and generate 4-state visual proofs |
| 2026-10-19 | 37 | 912 | +30529 −9705 | `c66dff498b` (5,879) — feat(lab): decompose monoliths <=120 lines, integrate VITA shades and enforce doctor autonomy |
| 2026-10-20 | 30 | 3421 | +248821 −90147 | `4dfa7cb9b0` (306,766) — feat(monorepo): first principles debureaucratization, chairside autonomy and red team proof sync |
| 2026-10-21 | 76 | 5103 | +121449 −111197 | `76852dba3a` (26,500) — refactor(inquisition): eliminate potemkin villages, fake regexes, soviet decree jargon and double-tap race con |
| 2026-10-22 | 104 | 4204 | +177441 −175060 | `31299fe46a` (46,113) — feat(sterilization): purge micro-simulations, consolidate SSOT presets and lock 1-click batch autonomy |
| 2026-10-23 | 52 | 2082 | +89913 −82631 | `d1c6d12b1a` (21,370) — refactor(api): decompose Fastify financial routes and 54-FZ fiscal services into modular layers <= 120 lines |
| 2026-10-24 | 15 | 161 | +4744 −3439 | `a613ed200e` (2,805) — fix(anesthesia): purge dead dose-calculator endpoint and dead UI twins, keep 1-click chairside logging |
| 2026-10-25 | 74 | 2431 | +94112 −94989 | `42a5aac8ec` (17,862) — refactor(lab): 4 clinical stages, T-51 integer kopecks payroll deduction, anti-jargon and <=120 lines |
| 2026-10-26 | 94 | 3471 | +160592 −161134 | `ac911e15c7` (27,690) — fix(finance): fix fiscalReceipt jsonb property access in family fiscal routes |
| 2026-10-27 | 93 | 3190 | +117298 −106059 | `c514feb729` (17,388) — feat(portal): complete monolith decomposition and Apple HIG touch ergonomics for patient cabinet and webapp |
| 2026-10-28 | 92 | 2840 | +116990 −94002 | `f680e679fb` (14,691) — feat(sector-18): complete Red Team decomposition of Warranty and Patient Recalls |
| 2026-10-29 | 92 | 2132 | +65251 −53704 | `86a936d53d` (11,223) — feat(implants): consolidate implant passport & surgical protocol SSOT, eliminate micro-shredder & verify 4-sta |
| 2026-10-30 | 32 | 790 | +31307 −8271 | `d41ce4f943` (3,743) — feat(orthodontics,agent): modular decomposition, clinical tools SSOT and 4-state visual proofs |
| 2026-10-31 | 47 | 1220 | +59682 −69592 | `df9ee9a3df` (17,849) — feat(orthodontics): canonical orthodontics studio SSOT, 1-click visit activation protocol & 4-state visual pro |
| 2026-11-01 | 28 | 401 | +38335 −21498 | `0d419092cc` (4,537) — refactor(agent): excise physical simulation tools and decompose test monoliths |
| 2026-11-02 | 54 | 759 | +48011 −44885 | `8c62328589` (5,048) — refactor(tests): decompose lowSpecHddOptimizer and chairDoctorRosterParity into sweet-spot suites (Wave 38 Wor |
| 2026-11-03 | 17 | 438 | +8300 −4060 | `d37efb4d73` (2,312) — refactor(api): consolidate periodontogram SSOT architecture and eliminate monolithic code duplication |
| 2026-11-04 | 24 | 447 | +9379 −5705 | `2fafcf8ec6` (3,943) — chore(rules): optimize workspace rules budget and eliminate duplicate text |
| 2026-11-05 | 36 | 980 | +19246 −5575 | `c46bef6143` (2,074) — fix(lab): consolidate dental lab modals, eradicate hardcoded prices, resolve [LAB-01..05] |
| 2026-11-06 | 84 | 1424 | +52975 −13178 | `dae7b75c53` (3,371) — feat(schedule): enhance ScheduleMobileBottomBar with Apple HIG floating bar, safe area insets and thumb-zone C |
| 2026-11-07 | 64 | 1020 | +36971 −7792 | `ec3615e80f` (3,335) — test(orchestration): establish global test architecture, clinical e2e workflows, and fastify concurrency resil |
| 2026-11-08 | 40 | 2006 | +18853 −86432 | `deb829f0e2` (17,984) — refactor(schedule): consolidate ssot booking drawer, decompose mobile agenda and purge duplicate wrappers |
| 2026-11-09 | 34 | 1639 | +18788 −96831 | `9cc4ce9c36` (49,325) — refactor(copilot): consolidate clinical copilot SSOT, purge zombie routes, and wire live voice |
| 2026-11-10 | 36 | 1568 | +76938 −53045 | `66d44e9123` (58,825) — feat(scans): vendor offline three.js, fix webgl gpu teardown, bind patient history 3d viewer, consolidate dsd  |
| 2026-11-11 | 18 | 2346 | +24095 −78432 | `ffaec81b53` (48,863) — fix(clinical): Wave 3 consolidation - Treatment Plans, EMR Diaries, Schedule & CRM Telephony SSOT |
| 2026-11-12 | 5 | 483 | +3711 −18588 | `56962bd343` (11,997) — fix(domain-42): purge decree 659 hallucination, eliminate potemkin stubs, consolidate consent rows and deliver |
| 2026-11-14 | 31 | 2045 | +34227 −76342 | `fe097fd871` (43,389) — fix(domain-15): purge potemkin opg cluster, wire ceph sync channel, cleanse card title and deliver 4-state ort |
| 2026-11-15 | 42 | 2615 | +29473 −52215 | `678faedf54` (27,688) — feat(architecture): eradicate soviet codes 043, eliminate orphan tooth defects, dynamic schedule hours, consol |
| 2026-11-16 | 94 | 2858 | +43445 −65558 | `52852488b2` (8,591) — fix(treatment-plans): resolve SEV-1 and SEV-2 defects in 3-tier plans, PEP signing & stage sync |
| 2026-11-17 | 28 | 1197 | +17116 −9248 | `4ac1636ae7` (3,218) — feat(wave10): complete Red Team inquisition across domains 29-32 (surgery, endodontics, telephony, orthodontic |
| 2026-11-18 | 20 | 1811 | +305121 −28878 | `4986639e3d` (319,532) — fix(documents): purge fake names from FNS XML, resolve TS compiler errors and verify 4-state proof |
| 2026-11-19 | 25 | 856 | +12964 −23464 | `8affd38ff3` (7,676) — feat(ortho-prostho): purge ceph ai simulation, eliminate procedural 3d generator and enforce integer kopecks i |
| 2026-11-20 | 62 | 1753 | +31325 −25066 | `48232886cc` (4,322) — feat(documents,staff,marketing): complete web typecheck zero-errors gate, unify professional A4 document tabs, |
| 2026-11-21 | 63 | 1225 | +40535 −21797 | `8e2f352a8f` (4,520) — fix(insurance): centralize dms split ssot on dmsFranchiseEngine, eliminate float math, enforce idempotency-key |
| 2026-11-22 | 42 | 2516 | +76349 −56230 | `114bd4d026` (38,149) — chore: snapshot before md cleanup |
| 2026-11-23 | 10 | 442 | +12838 −53483 | `a9ecb7435a` (51,232) — fix(clinical-implants): ликвидация скрытых мутаций в паспорте, фальсификации ISQ, копеечный биллинг и гарантии |
| 2026-11-24 | 64 | 2762 | +70705 −105060 | `0118d0e41a` (71,346) — fix(clinical,pediatric,surgery): eliminate architectural defects across pediatric, surgery, orthopedics and th |
| 2026-11-25 | 68 | 3904 | +79837 −250919 | `5b8b3620e2` (191,053) — fix(check): purge 1685 tracked-ignored files, zero budgets, add getDenteAuthHeaders to HEADER_HELPERS, add sco |
| 2026-11-26 | 36 | 1306 | +81991 −52312 | `ecfab8d299` (28,626) — feat(api,web): Wave 20 — schedule time-reservations, expo26 cockpit, doctor-earnings hook, clinic-priced invoi |
| 2026-11-27 | 65 | 2775 | +93380 −61973 | `1f04159ac6` (16,040) — refactor(api): migrate ops, crm, settings, auth and integrations routes off global onRoute wrapper to routeFac |
| 2026-11-28 | 30 | 1660 | +58169 −40677 | `7cdc030711` (29,494) — fix(core,ratchet): land Wave 10 hardening, visual audit pipeline, UI purity gates & 4-state proofs |
| 2026-12-01 | 6 | 508 | +43689 −20639 | `99ffcaf783` (26,068) — feat(api,b2): land B2 auth perimeter, routeFactories Batch 1-4 (non-cashbox), P0 reply-then deadlock fix, and  |
| 2026-12-02 | 55 | 4010 | +166068 −90146 | `96e7e0795c` (23,357) — feat(web,operations): update documents, sanpin, dental lab, and inventory components |
| 2026-12-03 | 29 | 3389 | +187249 −52117 | `848aeece42` (102,948) — feat(cloud-relay,api,shared): complete B8 DCR1 streaming relay, SAX CommerceML and OpenAPI 3.1 SDK |

---

## 7. ГЛАВНЫЕ КОММИТЫ — полные разборы с телами сообщений

### 7.1 `3f19125b46` — Снятие node_modules (27.07.2026, 10:21, marko1olo, 53 771 файл, −7 295 753 строк)

> **Тело (полностью, сжато по цитатам):** «node_modules/ — первая строка .gitignore, но 53 771 файл оттуда лежал в индексе: правило добавили позже, а на уже отслеживаемые файлы .gitignore не действует.
> Это не просто лишний вес. node_modules/@dental/api — симлинк рабочего пространства на apps/api, поэтому git отслеживал ОДИН И ТОТ ЖЕ физический файл по двум путям: `apps/api/src/speech/tunnel.ts` и `node_modules/@dental/api/src/speech/tunnel.ts`. Содержимое у них в индексе разное… При любом checkout/reset/pull git выкладывает оба пути, и запись через симлинк перетирает исходник устаревшей версией. Молча, без конфликтов.
> Обнаружено на себе: после `git reset --hard origin/main` из рабочего дерева исчезли правки в tunnel.ts, visits.ts, taxPaymentSnapshot.ts и gateway.test.ts, хотя все они были в коммитах. Коммиты уцелели, дерево — нет.
> Через симлинки @dental/* дублировалось 7157 файлов рабочих пакетов.
> …Проверено: npm run typecheck exit 0; npm test — 563 теста, 563 pass, 0 fail (shared 80/80, api 483/483).»

Добор в 12:56 — `8bc7a7f38e` (6 607 файлов, −964 505) для воркспейсов.

### 7.2 `40dfeb49aa` — «Рабочее место не открывалось вообще» (10.08.2026, 11:50, marko1olo, 3 файла)

Классический forensic-коммит. Симптом: все 14 разделов — одна заглушка; обход браузером дал 1 уникальный снимок из 14, nav=0. Отказ ТИХИЙ: pageerror=0, ошибок консоли 0, Vite отдаёт 200, typecheck зелёный.
Причина: коммит декомпозиции создал три `useRef` (`authRef`, `loadPersistenceHealthRef`, `refreshSpeechRuntimeRef`) и **ни одну ссылку не присвоил `.current`** — `rg "authRef\.current\s*="` → ноль совпадений.
Правка: три присваивания при отрисовке (не в useEffect — иначе к первому `loadDashboard` ссылки пусты).
Доказательство обратной полярностью: с присваиванием → UNIQUE_SCREENSHOTS=14/14, nav=14, 20–83 кнопки; без → 1/14, nav=0, 161 символ.

### 7.3 `c086c4adef` — [ARCHON] Скрипт в schema.ts (28.07.2026, 21:39, 136 файлов, +477 186)

В репозитории лежал скрипт, дописывающий в `schema.ts` — его запуск сломал бы сборку дублями. Массовая генерация была зафиксирована в индексе до того, как её отключили.

### 7.4 Три гиганта-расследования 29 июля (тела 6 500–8 700 знаков)

1. **`7667de02af` 14:28 — `recon: граница DENTAL_STATE_PERSISTENCE, 9 модулей из 27, а не из 40`** (8 715 знаков): в `apps/api/src/db/**` 40 файлов, из них 7 тестов; 6 не касаются хранилища (schema, client, moneyTypeParsers…); честный знаменатель — 27 модулей, уважают флаг 9, игнорируют 18. Разбор «уважения» как двух разных вещей: пациенты отдают из памяти 5 модулей, pricelist читает, но запись отвергает, staffAuthority при off **отказывает** (throw).
2. **`184068cc94` 14:45 — `guard: граница DENTAL_STATE_PERSISTENCE объявлена и закреплена сторожем`** (7 198 знаков): массовая правка 18 модулей НЕ делалась («это волна, а не задача»); наивный сторож краснел бы на 18 модулях, устроенных ПРАВИЛЬНО; охраняется событие — модуль, игнорирующий флаг, попадает в маршрут от модуля, уважающего.
3. **`a3a0d45d5c` 11:00 — `fix(стражи): два стража требовали вернуть УДАЛЁННЫЕ дефекты, третий падал на переводе строк`** (6 539 знаков): **системный дефект всех 41 стража семейства -source: CRLF**. Замерено: main.css — 17 375 CRLF; App.tsx — 0 CRLF / 5 073 LF. Требование с литералом `\n` проверяло не содержимое, а форму git-развёртки. Плюс два гейта, не могущие быть зелёными одновременно.

Ещё: **`6f157084c5`** — три стража речи: `fail()` делал `process.exit(1)` на первом требовании, из 31/22/30 наружу выходило по одному; ВСЕ forbidIn ниже первого требования не исполнялись с 7 июля. **`36e586681b`** — 36 требований «выполнял» реестр комментариев: 517 строк `// Compliance: <needle>` в useSettingsDerivations.tsx. **`7067b05bfa`** — smoke:schedule судил ScheduleView за чужой код (0 вхождений any в самом файле) и требовал вернуть ложную строку «Админ-доступ активен».

### 7.5 `5506b853ca` — Склад: корзина, срок годности, дефицит (28.07.2026, 11:01)

Компонент подтверждения не существовал вовсе — кладовщик жал корзину и не видел окна. Колонка «Партия/Срок» читала несуществующие колонки («Не указан» в любой клинике). Миграция 0138 добавила `lot_number`, `expiration_date` (тип date). «Просроченный композит — вред пациенту и претензия к клинике».

### 7.6 `d234414de5` (27.07, 18:31) и `56363b60db` (27.07, 19:49) — Движок переноса чужой базы

Тела 8 640 и 7 331 знак:
- **Гибридное сопоставление колонок**: профили систем (IDENT, DentalPRO, «Инфодента», 1С:Медицина — а не Open Dental/Dentrix), правила+словари, определение по содержимому («F3» с 97 % мобильных = телефон), ЛМ — только для остатка.
- **Против галлюцинаций**: модель получает статистический портрет колонки (доли парсеров, маски «99.99.9999»), **ни одного настоящего ФИО** — физически не может выдумать ПДн, врачебная тайна не уезжает провайдеру.
- **Асинхронный конвейер**: тело = байты файла (octet-stream), sha256 на лету, предел 512 МБ по потоку, без base64 (три копии в памяти были убраны), очередь/воркер/возобновление.

### 7.7 `4986639e3d` (18.11, 14:34) — FNS XML без вымышленных имён
1 319 файлов, +298 231. Вычистка фейковых имён из XML ФНС, исправление ошибок компилятора, 4-state proof.

### 7.8 `848aeece42` (03.12, 01:34) — Облачный релеи и OpenAPI SDK
24 файла, +102 654. Полный список: `apps/cloud-relay/{server,index,chunkProtocol,ed25519Auth,relayRegistry,boundedTtlMap,logger}.ts` + тесты, `routes/commerceMl.ts`, `services/cloudRelayClient.ts`, `openapi.generated.json`, `scripts/generate-openapi.mjs`, `packages/shared/src/apiClient/*`.

---

## 8. Статистика ритма работы

### 8.1 Часы суток (локальное время +0400)

| Час | Коммитов | Час | Коммитов | Час | Коммитов | Час | Коммитов |
|---|---|---|---|---|---|---|---|
| 00 | 555 | 06 | 59 | 12 | 493 | 18 | 429 |
| 01 | 437 | 07 | 119 | 13 | 474 | 19 | 467 |
| 02 | 287 | 08 | 101 | 14 | 427 | 20 | 517 |
| 03 | 253 | 09 | 197 | 15 | 417 | 21 | 521 |
| 04 | 130 | 10 | 377 | 16 | 468 | 22 | 520 |
| 05 | 146 | 11 | 436 | 17 | 373 | **23** | **660** |

**Пик — 23:00 (660 коммитов)**, провал — 06:00 (59). Ночная зона 00–03 — 1 532 коммита. Работа идёт буквально круглосуточно: даже в 04–05 утра сотни коммитов.
- marko1olo: пики в 00 (540), 21 (510), 22 (490) — ночной тип.
- Jules[bot]: пики 18–19 (вечер).
- Antigravity: **158 из 175 коммитов в 23:00** — пакетный ночной запуск.
- Петушков А.: 05:00 (78) — раннее утро.

### 8.2 Дни недели

| Пн | Вт | Ср | Чт | Пт | Сб | Вс |
|---|---|---|---|---|---|---|
| 1 194 | 1 195 | **1 720** | 1 392 | 1 213 | 1 076 | 1 073 |

Среда — пик, но **выходные практически не выходные**: 2 149 коммитов за сб+вс (24 %). Перерывов «по календарю» в проекте нет.

### 8.3 Самые напряжённые часовые интервалы

- 2026-07-06 23:00 — **158 коммитов за час** (merge-шторм Antigravity)
- 2026-07-30 05:00 — 79
- 2026-07-29 00:00 — 74; 01:00 — 66; 02:00 — 32… (ночь README)
- 2026-07-02 20:00 — 67
- 2026-06-24 19:00 — 61 (Jules)
- 2026-07-29 14:00 — 31 (ARCHON-блок)

---

## 9. Топ-100 коммитов по объёму (churn = +строки + −строки)


| # | Хеш | Дата | Автор | Файлов | +строк | −строк | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `99bba4e0c4` | 2026-07-08 00:50 | Antigravity AI | 65,005 | +11,107,118 | −153,593 | chore: final cleanups and script removals |
| 2 | `3f19125b46` | 2026-07-27 10:21 | marko1olo | 53,771 | +0 | −7,295,753 | fix(repo): снять node_modules с отслеживания — он затирал исходники при checkout |
| 3 | `e8babe589a` | 2026-07-24 13:23 | marko1olo | 475 | +16,231 | −1,987,152 | chore: sync local worktree and PR resolutions |
| 4 | `8bc7a7f38e` | 2026-07-27 12:56 | marko1olo | 6,607 | +0 | −964,505 | fix(repo): снять с отслеживания node_modules воркспейсов — остались после 3f19125b4 |
| 5 | `ad8f12499e` | 2026-08-06 22:35 | marko1olo | 1,482 | +522,529 | −387,577 | chore(sync): sweep outstanding agent and user changes |
| 6 | `dad058d452` | 2026-08-08 20:28 | marko1olo | 1,261 | +0 | −627,166 | chore: remove scratch/agent files from repo root |
| 7 | `6ff71209ed` | 2026-08-14 12:34 | marko1olo | 2,213 | +2 | −511,846 | fix(security): untrack generated browser artifacts |
| 8 | `c086c4adef` | 2026-07-28 21:39 | marko1olo | 136 | +477,186 | −45 | [ARCHON] fix(схема): в репозитории лежал скрипт, дописывающий в schema.ts — запуск сломал бы сборку дублями |
| 9 | `083559a17b` | 2026-07-15 15:03 | marko1olo | 543 | +233,764 | −171,046 | chore(architect): global biome formatting, fix api DB schema mismatch, eliminate ts-nocheck from 13k line useAppLogic |
| 10 | `830518b73b` | 2026-08-22 23:53 | marko1olo | 1,024 | +339,767 | −4,993 | feat(crm): industrial-grade 8-domain swarm enhancement and multi-platform resilience |
| 11 | `4986639e3d` | 2026-11-18 14:34 | marko1olo | 1,319 | +298,231 | −21,301 | fix(documents): purge fake names from FNS XML, resolve TS compiler errors and verify 4-state proof |
| 12 | `4dfa7cb9b0` | 2026-10-20 10:31 | marko1olo | 2,784 | +230,505 | −76,261 | feat(monorepo): first principles debureaucratization, chairside autonomy and red team proof sync |
| 13 | `d414d6f7a8` | 2026-08-03 17:44 | marko1olo | 8 | +766 | −299,343 | refactor(cda): replace 13MB recursive monolith with modular flat CDA generator |
| 14 | `87c2fb1e1c` | 2026-07-30 04:28 | marko1olo | 5,261 | +212,820 | −1,585 | chore: sync runtime state, audit agent reviews, shared dist |
| 15 | `114cf80b2d` | 2026-07-16 18:13 | marko1olo | 287 | +111,101 | −83,344 | refactor: integrate quick-book slot selection with manual appointment form and fix type errors |
| 16 | `5b8b3620e2` | 2026-11-25 13:36 | marko1olo | 1,703 | +19 | −191,034 | fix(check): purge 1685 tracked-ignored files, zero budgets, add getDenteAuthHeaders to HEADER_HELPERS, add scopeForReport to GUARD_NAMES |
| 17 | `fb30a9de4f` | 2026-08-31 17:20 | marko1olo | 253 | +4 | −188,795 | fix(sanpin): restore missing closing div for toolbar in AutoclaveRegisterTab |
| 18 | `471fb19eff` | 2026-07-15 10:46 | marko1olo | 2,892 | +35,270 | −152,621 | chore: complete phase 5 testing and ui verification |
| 19 | `44360492cf` | 2026-08-01 08:56 | marko1olo | 4,911 | +830 | −175,164 | feat(family): complete familyGroupId persistence in patientsQuery and shared schema |
| 20 | `fb720689bb` | 2026-10-07 18:06 | marko1olo | 1,914 | +116,654 | −38,237 | feat(design-system): standardize buttons, segmented controls and clean rotten seeds across CRM domains |
| 21 | `a5d0c76b6d` | 2026-10-09 03:40 | marko1olo | 273 | +73,588 | −66,915 | refactor(api): integrate decomposed routes, clinical services, and domain gateways |
| 22 | `57d8a78178` | 2026-05-28 02:06 | marko1olo | 308 | +129,989 | −0 | chore: import dental crm baseline |
| 23 | `848aeece42` | 2026-12-03 01:34 | marko1olo | 24 | +102,654 | −294 | feat(cloud-relay,api,shared): complete B8 DCR1 streaming relay, SAX CommerceML and OpenAPI 3.1 SDK |
| 24 | `7312830160` | 2026-08-25 18:05 | marko1olo | 1,579 | +82,616 | −17,288 | feat(compliance): state integrations, 152-fz logging, and chaos resilience |
| 25 | `4a08728e0e` | 2026-07-27 10:15 | marko1olo | 104 | +416 | −91,338 | fix(tests): последние 8 падений — устаревшие ожидания и разрушительный тест |
| 26 | `25d023554c` | 2026-10-09 03:40 | marko1olo | 316 | +52,221 | −34,927 | refactor(web): integrate modular components, imaging studios, and clinical tabs |
| 27 | `23a51af311` | 2026-07-16 23:49 | marko1olo | 65 | +17,026 | −69,746 | fix(db): consolidate migrations into single SQL file and add setup-fresh-db script |
| 28 | `6cc0b11b92` | 2026-08-06 03:00 | marko1olo | 143 | +9,378 | −74,802 | feat(audit): implement append-only audit trigger 0161 and treatment line integrity 0162 |
| 29 | `949cb248ec` | 2026-08-09 14:54 | marko1olo | 502 | +69,163 | −3,390 | docs: update specifications and active changes |
| 30 | `506f11a3b6` | 2026-08-13 15:28 | marko1olo | 363 | +59,572 | −12,090 | fix(tests): resolve hanging timeouts, add inbox API routes, fix missing db limits in mocks |
| 31 | `0118d0e41a` | 2026-11-24 11:08 | marko1olo | 199 | +6,036 | −65,310 | fix(clinical,pediatric,surgery): eliminate architectural defects across pediatric, surgery, orthopedics and therapy domains |
| 32 | `b5d5283548` | 2026-07-09 16:31 | Antigravity AI | 370 | +64,759 | −2,288 | auto: save local changes |
| 33 | `d78ae47a3c` | 2026-06-05 20:27 | facebook338435-create | 199 | +58,112 | −8,241 | chore: checkpoint dental crm updates |
| 34 | `5da9b3a27e` | 2026-08-08 23:51 | marko1olo | 321 | +23,575 | −40,511 | chore(sync): sweep outstanding agent and user changes |
| 35 | `608ebdedb4` | 2026-08-27 11:36 | marko1olo | 256 | +63,366 | −478 | build(shared): update compiled dist artifacts |
| 36 | `589d63a4de` | 2026-07-28 05:46 | marko1olo | 149 | +0 | −62,998 | [ARCHON] chore(сборка): apps/api/dist больше не отслеживается — в git лежала уязвимая сборка |
| 37 | `275d99a638` | 2026-08-08 20:28 | marko1olo | 102 | +3,218 | −57,488 | fix(web): stabilize useEffect dep arrays to eliminate infinite re-render loops |
| 38 | `51a096663f` | 2026-09-02 20:31 | marko1olo | 1,434 | +51,782 | −8,066 | feat(security): enforce 152-FZ RBAC payload stripping and clinical audit trail |
| 39 | `66d44e9123` | 2026-11-10 12:09 | marko1olo | 18 | +58,773 | −52 | feat(scans): vendor offline three.js, fix webgl gpu teardown, bind patient history 3d viewer, consolidate dsd ssot & 4-state visual proofs [SCAN-01..0 |
| 40 | `a14f491904` | 2026-06-05 20:31 | marko1olo | 185 | +50,899 | −6,025 | feat: expand dental CRM workbench |
| 41 | `1d6b4df471` | 2026-10-04 22:27 | marko1olo | 546 | +47,593 | −4,725 | feat(telegram): complete multi-tenant clinic bot platform with webapp, load tests, closer, and staff cockpit |
| 42 | `a15a191984` | 2026-09-17 00:12 | marko1olo | 5 | +52,170 | −0 | docs(audit): compile 60-day hourly git timeline and chronology matrix |
| 43 | `a9ecb7435a` | 2026-11-23 20:18 | marko1olo | 196 | +1,952 | −49,280 | fix(clinical-implants): ликвидация скрытых мутаций в паспорте, фальсификации ISQ, копеечный биллинг и гарантии Домена 46 |
| 44 | `c6def75cb3` | 2026-10-02 16:32 | marko1olo | 579 | +42,303 | −7,714 | feat(core): humanize clinical UI, implement paper-first consents, 1-click sanpin, and zero-mock integrations |
| 45 | `9cc4ce9c36` | 2026-11-09 17:12 | marko1olo | 238 | +977 | −48,348 | refactor(copilot): consolidate clinical copilot SSOT, purge zombie routes, and wire live voice |
| 46 | `3ebc4a4f30` | 2026-10-03 14:48 | marko1olo | 531 | +44,565 | −4,445 | feat(ui): eradicate bird language in clinical, finance, lab, analytics and settings per mandate 8y |
| 47 | `8befac1b68` | 2026-10-09 03:39 | marko1olo | 73 | +25,120 | −23,745 | refactor(shared): synchronize domain modules, prescription forms, and crdt engine |
| 48 | `ffaec81b53` | 2026-11-11 17:03 | marko1olo | 1,494 | +12,232 | −36,631 | fix(clinical): Wave 3 consolidation - Treatment Plans, EMR Diaries, Schedule & CRM Telephony SSOT |
| 49 | `f12907079b` | 2026-10-11 00:23 | marko1olo | 857 | +18,600 | −29,642 | chore: sync all tracked source changes (857 files — components, services, styles, tests, scripts, docs screenshots) |
| 50 | `7a8629c59a` | 2026-07-24 13:26 | marko1olo | 900 | +28,734 | −19,034 | chore: sync final local updates |
| 51 | `cafdb01f9e` | 2026-08-03 09:15 | marko1olo | 1 | +46,902 | −738 | chore: checkpoint Dental CRM progress |
| 52 | `d96ed98a2a` | 2026-10-05 17:46 | marko1olo | 762 | +42,909 | −4,094 | feat(inquisition-complete): live bot operator desk, native 804n tab sync, persistent scale presets & 26 live e2e proofs |
| 53 | `2e63106340` | 2026-11-25 00:44 | marko1olo | 377 | +28,761 | −18,197 | refactor(api): routes, services, plugins, documents, imaging, crypto — type safety, kopecks, idempotency, ACID |
| 54 | `3f3288113d` | 2026-08-07 23:35 | marko1olo | 94 | +44,028 | −2,684 | chore(sync): sweep outstanding agent and user changes |
| 55 | `31299fe46a` | 2026-10-22 09:16 | marko1olo | 353 | +22,786 | −23,327 | feat(sterilization): purge micro-simulations, consolidate SSOT presets and lock 1-click batch autonomy |
| 56 | `8f1c9da6f4` | 2026-07-24 13:27 | marko1olo | 865 | +18,800 | −26,615 | chore: sync final working tree changes |
| 57 | `643f57824a` | 2026-07-02 19:38 | Петушков А. | 206 | +39,942 | −3,894 | feat: complete ShadowAnalyst integration |
| 58 | `fe097fd871` | 2026-11-14 01:22 | marko1olo | 639 | +5,525 | −37,864 | fix(domain-15): purge potemkin opg cluster, wire ceph sync channel, cleanse card title and deliver 4-state ortho proofs |
| 59 | `a7982a6ab0` | 2026-08-03 15:05 | marko1olo | 1 | +41,477 | −459 | fix(cda): DEFECT #2628-#2630 reference externalDoc/Act + remaining scopingOrg AOP NI shells |
| 60 | `a89032fc12` | 2026-06-29 02:40 | Петушков А. | 144 | +5,367 | −36,481 | feat(clinical): optimize layout workflow order and implement createPortal clinical context modal |
| 61 | `a4307e648f` | 2026-06-21 03:41 | marko1olo | 16 | +29,286 | −11,848 | refactor: extract 12000 lines of logic into useAppLogic hook |
| 62 | `b19273846a` | 2026-08-03 16:27 | marko1olo | 1 | +39,678 | −0 | fix(cda): DEFECT #2635-#2638 person role shells asEmployee/asLicensedEntity/asMember/asAffiliate NI |
| 63 | `40cd519867` | 2026-08-13 13:25 | marko1olo | 81 | +2,693 | −36,805 | chore(tests): eradicate db mocks, migrate to robust pg fixture testing |
| 64 | `114bd4d026` | 2026-11-22 22:57 | marko1olo | 1,149 | +28,535 | −9,614 | chore: snapshot before md cleanup |
| 65 | `4ad7b10ec6` | 2026-07-26 21:05 | marko1olo | 327 | +14,969 | −23,110 | chore: sync 328 files |
| 66 | `4c145145ef` | 2026-09-26 13:49 | marko1olo | 52 | +18,527 | −19,033 | feat(imports): modularize smartImports and SettingsImportsTab under 800 lines with SSE streaming and 0 dead props |
| 67 | `fc2e6584d4` | 2026-08-11 17:01 | marko1olo | 61 | +36,805 | −172 | refactor(documents): safely decompose useDocumentWorkflowModule state logic into useDocumentWorkflowState via AST extraction |
| 68 | `cad8a16230` | 2026-11-24 02:40 | marko1olo | 523 | +20,105 | −14,590 | feat(api): enforce tenant isolation, transactional outbox, and single-door Fastify route schemas |
| 69 | `63392045f7` | 2026-07-16 11:11 | marko1olo | 36 | +34,249 | −7 | feat(messengers): implement WhatsApp and VK Max integrations and decouple Telegram logic |
| 70 | `2d964d76dc` | 2026-09-28 21:32 | marko1olo | 462 | +23,277 | −10,775 | fix(ui): global buttonface reset, dark theme overrides and 100vw layout bleed eradication |
| 71 | `7cd737e25e` | 2026-10-22 13:21 | marko1olo | 282 | +15,792 | −16,913 | feat(inventory): complete warehouse decomposition <=120 lines, soft negative stock & 4-state visual proof |
| 72 | `af53af92b3` | 2026-08-03 12:26 | marko1olo | 1 | +29,564 | −1,442 | fix(cda): DEFECT #2557-#2578 mfrOrg/place/reference/AOP/group/affiliate/person desc NI shells |
| 73 | `7c5c88237a` | 2026-12-03 11:38 | marko1olo | 26 | +7,602 | −22,746 | refactor(api,b8): remove 211 duplicate api-v1 routes, sync OpenAPI 3.1 SDK & fix ROT-015 insurance tests |
| 74 | `9dc0cab5f1` | 2026-09-26 14:27 | marko1olo | 45 | +15,334 | −14,890 | feat(documents): modularize renderDocument, DocumentsView and workflow hooks under 800 lines |
| 75 | `d32bfe740a` | 2026-09-25 17:44 | marko1olo | 35 | +19,545 | −10,091 | feat(web): Wave 325 - waitlist autofill, waybills & FEFO, lab tracker, mixed receipts, installments & shift HUD |
| 76 | `7cdc030711` | 2026-11-28 20:06 | marko1olo | 651 | +19,692 | −9,802 | fix(core,ratchet): land Wave 10 hardening, visual audit pipeline, UI purity gates & 4-state proofs |
| 77 | `78c2d08faa` | 2026-07-16 11:02 | marko1olo | 2,404 | +12,768 | −16,668 | fix: restore Russian language spelling from corrupt automated replacements |
| 78 | `7df284b07f` | 2026-10-02 01:46 | marko1olo | 299 | +27,378 | −2,026 | feat(clinical): universal auth glassmorphism, visit diary isolation, fast booking cito, and monorepo typecheck exit 0 |
| 79 | `2801715fe1` | 2026-08-03 15:46 | marko1olo | 1 | +26,312 | −2,992 | fix(cda): DEFECT #2631-#2634 asMember scopingOrg, maintainingPerson shells, device asMaintained NI |
| 80 | `7d7980e2ff` | 2026-09-26 14:31 | marko1olo | 60 | +17,667 | −11,341 | feat(ergonomics): modularize ToothChart, PeriodontogramChart and FiscalReceipt54FzModal under 800 lines |
| 81 | `8ad7e659a4` | 2026-07-17 23:48 | marko1olo | 146 | +15,903 | −12,817 | refactor: decompose App routing into AppRouter and fix TS issues |
| 82 | `ecfab8d299` | 2026-11-26 19:30 | marko1olo | 366 | +16,826 | −11,800 | feat(api,web): Wave 20 — schedule time-reservations, expo26 cockpit, doctor-earnings hook, clinic-priced invoices, 3-tier plan sharing; decompose staf |
| 83 | `0a029f89b6` | 2026-07-17 10:14 | marko1olo | 6 | +13,946 | −13,881 | feat(core): Remove mock CryptoPro logic, install crypto-pro, and replace UI alerts with robust GlobalToast |
| 84 | `ac911e15c7` | 2026-10-26 10:37 | marko1olo | 247 | +12,598 | −15,092 | fix(finance): fix fiscalReceipt jsonb property access in family fiscal routes |
| 85 | `678faedf54` | 2026-11-15 02:06 | marko1olo | 1,181 | +13,709 | −13,979 | feat(architecture): eradicate soviet codes 043, eliminate orphan tooth defects, dynamic schedule hours, consolidate speech gateway and type demining |
| 86 | `067cdc4cb7` | 2026-08-26 20:52 | marko1olo | 224 | +13,260 | −14,023 | refactor(clinical): purge academic simulation bloat, enforce 1-click Form 043/u SOAP presets and quick booking reliability |
| 87 | `76852dba3a` | 2026-10-21 13:47 | marko1olo | 344 | +14,929 | −11,571 | refactor(inquisition): eliminate potemkin villages, fake regexes, soviet decree jargon and double-tap race conditions |
| 88 | `99ffcaf783` | 2026-12-01 23:58 | marko1olo | 149 | +16,925 | −9,143 | feat(api,b2): land B2 auth perimeter, routeFactories Batch 1-4 (non-cashbox), P0 reply-then deadlock fix, and telephony rot=0 |
| 89 | `b14de2d0a6` | 2026-07-17 11:27 | marko1olo | 149 | +25,696 | −69 | fix(ui): resolve tsconfig errors and repair bad dialog syntax |
| 90 | `a44483e055` | 2026-07-10 15:35 | marko1olo | 217 | +24,549 | −748 | auto: sync project changes |
| 91 | `f7beecb298` | 2026-10-26 10:29 | marko1olo | 156 | +9,181 | −15,721 | refactor(radiology): decompose 14 CBCT & MPR monoliths into <=120 line modules with 4-state visual proof |
| 92 | `4231bc82c6` | 2026-08-09 12:34 | marko1olo | 258 | +24,198 | −409 | fix(audit): biome clean pass + drizzle schema sync (migration 0040) |
| 93 | `a569cd8d05` | 2026-10-21 20:12 | marko1olo | 173 | +10,494 | −13,775 | feat(inventory): supreme red team inquisition, monolith decomposition to <=120 lines and soft overdraft autonomy |
| 94 | `84f14ccf36` | 2026-08-07 21:21 | marko1olo | 275 | +18 | −23,924 | fix(web): resolve accessibility lint errors across core UI components |
| 95 | `ce6fa9ee47` | 2026-07-01 14:41 | Петушков А. | 150 | +7,655 | −16,022 | feat: complete refactoring of local smart parsers with fuzzy NLP matching |
| 96 | `2ea43c451d` | 2026-08-27 11:35 | marko1olo | 67 | +1,591 | −22,020 | refactor(web): prune 8.9k lines of SanPiN duplicate studios and document customizers, wire 1C export and 4-stage plans |
| 97 | `73b303c853` | 2026-06-21 18:42 | marko1olo | 5 | +11,549 | −12,056 | Revert "refactor: successfully decouple 14000-line useAppLogic monolith into 4 domain hooks (imaging, document, visit, finance)" |
| 98 | `1ae6796715` | 2026-10-22 00:10 | marko1olo | 254 | +12,783 | −10,732 | feat(treatment-plans): complete architectural decomposition <= 120 lines and Red Team inquisition |
| 99 | `be1e0423c5` | 2026-06-21 04:03 | marko1olo | 5 | +11,948 | −11,441 | refactor: successfully decouple 14000-line useAppLogic monolith into 4 domain hooks (imaging, document, visit, finance) |
| 100 | `674fd259ba` | 2026-08-14 17:12 | marko1olo | 74 | +444 | −22,934 | feat(domain): deploy bespoke interactive features and telemetry suites |

---

## 10. Топ-10 каждого месяца (по churn)


### 2026-05
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `57d8a78178` | 05-28 02:06 | marko1olo | 308 | +129,989 | −0 | chore: import dental crm baseline |
| 2 | `b4af16684d` | 05-28 02:38 | marko1olo | 8 | +334 | −55 | chore: checkpoint dental crm updates |
| 3 | `26c570b978` | 05-28 02:44 | marko1olo | 1 | +161 | −0 | chore: capture smart imports update |
| 4 | `68b35ffd5a` | 05-28 02:45 | marko1olo | 3 | +78 | −0 | chore: capture dental crm follow-up updates |
| 5 | `c465b0f679` | 05-28 02:47 | marko1olo | 1 | +3 | −2 | chore: capture smart imports tail |
| 6 | `3d1981d27b` | 05-28 02:46 | marko1olo | 1 | +2 | −0 | docs: update dental crm migration plan |

### 2026-06
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `d78ae47a3c` | 06-05 20:27 | facebook338435-create | 199 | +58,112 | −8,241 | chore: checkpoint dental crm updates |
| 2 | `a14f491904` | 06-05 20:31 | marko1olo | 185 | +50,899 | −6,025 | feat: expand dental CRM workbench |
| 3 | `a89032fc12` | 06-29 02:40 | Петушков А. | 144 | +5,367 | −36,481 | feat(clinical): optimize layout workflow order and implement createPortal clinical context modal |
| 4 | `a4307e648f` | 06-21 03:41 | marko1olo | 16 | +29,286 | −11,848 | refactor: extract 12000 lines of logic into useAppLogic hook |
| 5 | `73b303c853` | 06-21 18:42 | marko1olo | 5 | +11,549 | −12,056 | Revert "refactor: successfully decouple 14000-line useAppLogic monolith into 4 domain hooks (imaging, document, visit, finance)" |
| 6 | `be1e0423c5` | 06-21 04:03 | marko1olo | 5 | +11,948 | −11,441 | refactor: successfully decouple 14000-line useAppLogic monolith into 4 domain hooks (imaging, document, visit, finance) |
| 7 | `3aa5b12eb5` | 06-21 03:22 | marko1olo | 86 | +22,651 | −217 | refactor(core): finish extracting stores from App.tsx |
| 8 | `953f60fc2f` | 06-20 20:38 | marko1olo | 2 | +6,406 | −5,496 | refactor(web): extract 5500 lines of helpers from App.tsx to AppHelpers.tsx |
| 9 | `345e2322e0` | 06-24 19:25 | google-labs-jules[bot] | 8 | +2 | −9,446 | ⚡ perf(api): Optimize patient lookup in review request loop |
| 10 | `4749dd9fe6` | 06-24 18:49 | google-labs-jules[bot] | 7 | +9,445 | −0 | ⚡ perf(api): Optimize patient lookup in review request loop |

### 2026-07
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `99bba4e0c4` | 07-08 00:50 | Antigravity AI | 65,005 | +11,107,118 | −153,593 | chore: final cleanups and script removals |
| 2 | `3f19125b46` | 07-27 10:21 | marko1olo | 53,771 | +0 | −7,295,753 | fix(repo): снять node_modules с отслеживания — он затирал исходники при checkout |
| 3 | `e8babe589a` | 07-24 13:23 | marko1olo | 475 | +16,231 | −1,987,152 | chore: sync local worktree and PR resolutions |
| 4 | `8bc7a7f38e` | 07-27 12:56 | marko1olo | 6,607 | +0 | −964,505 | fix(repo): снять с отслеживания node_modules воркспейсов — остались после 3f19125b4 |
| 5 | `c086c4adef` | 07-28 21:39 | marko1olo | 136 | +477,186 | −45 | [ARCHON] fix(схема): в репозитории лежал скрипт, дописывающий в schema.ts — запуск сломал бы сборку дублями |
| 6 | `083559a17b` | 07-15 15:03 | marko1olo | 543 | +233,764 | −171,046 | chore(architect): global biome formatting, fix api DB schema mismatch, eliminate ts-nocheck from 13k line useAppLogic |
| 7 | `87c2fb1e1c` | 07-30 04:28 | marko1olo | 5,261 | +212,820 | −1,585 | chore: sync runtime state, audit agent reviews, shared dist |
| 8 | `114cf80b2d` | 07-16 18:13 | marko1olo | 287 | +111,101 | −83,344 | refactor: integrate quick-book slot selection with manual appointment form and fix type errors |
| 9 | `471fb19eff` | 07-15 10:46 | marko1olo | 2,892 | +35,270 | −152,621 | chore: complete phase 5 testing and ui verification |
| 10 | `4a08728e0e` | 07-27 10:15 | marko1olo | 104 | +416 | −91,338 | fix(tests): последние 8 падений — устаревшие ожидания и разрушительный тест |

### 2026-08
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `ad8f12499e` | 08-06 22:35 | marko1olo | 1,482 | +522,529 | −387,577 | chore(sync): sweep outstanding agent and user changes |
| 2 | `dad058d452` | 08-08 20:28 | marko1olo | 1,261 | +0 | −627,166 | chore: remove scratch/agent files from repo root |
| 3 | `6ff71209ed` | 08-14 12:34 | marko1olo | 2,213 | +2 | −511,846 | fix(security): untrack generated browser artifacts |
| 4 | `830518b73b` | 08-22 23:53 | marko1olo | 1,024 | +339,767 | −4,993 | feat(crm): industrial-grade 8-domain swarm enhancement and multi-platform resilience |
| 5 | `d414d6f7a8` | 08-03 17:44 | marko1olo | 8 | +766 | −299,343 | refactor(cda): replace 13MB recursive monolith with modular flat CDA generator |
| 6 | `fb30a9de4f` | 08-31 17:20 | marko1olo | 253 | +4 | −188,795 | fix(sanpin): restore missing closing div for toolbar in AutoclaveRegisterTab |
| 7 | `44360492cf` | 08-01 08:56 | marko1olo | 4,911 | +830 | −175,164 | feat(family): complete familyGroupId persistence in patientsQuery and shared schema |
| 8 | `7312830160` | 08-25 18:05 | marko1olo | 1,579 | +82,616 | −17,288 | feat(compliance): state integrations, 152-fz logging, and chaos resilience |
| 9 | `6cc0b11b92` | 08-06 03:00 | marko1olo | 143 | +9,378 | −74,802 | feat(audit): implement append-only audit trigger 0161 and treatment line integrity 0162 |
| 10 | `949cb248ec` | 08-09 14:54 | marko1olo | 502 | +69,163 | −3,390 | docs: update specifications and active changes |

### 2026-09
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `51a096663f` | 09-02 20:31 | marko1olo | 1,434 | +51,782 | −8,066 | feat(security): enforce 152-FZ RBAC payload stripping and clinical audit trail |
| 2 | `a15a191984` | 09-17 00:12 | marko1olo | 5 | +52,170 | −0 | docs(audit): compile 60-day hourly git timeline and chronology matrix |
| 3 | `4c145145ef` | 09-26 13:49 | marko1olo | 52 | +18,527 | −19,033 | feat(imports): modularize smartImports and SettingsImportsTab under 800 lines with SSE streaming and 0 dead props |
| 4 | `2d964d76dc` | 09-28 21:32 | marko1olo | 462 | +23,277 | −10,775 | fix(ui): global buttonface reset, dark theme overrides and 100vw layout bleed eradication |
| 5 | `9dc0cab5f1` | 09-26 14:27 | marko1olo | 45 | +15,334 | −14,890 | feat(documents): modularize renderDocument, DocumentsView and workflow hooks under 800 lines |
| 6 | `d32bfe740a` | 09-25 17:44 | marko1olo | 35 | +19,545 | −10,091 | feat(web): Wave 325 - waitlist autofill, waybills & FEFO, lab tracker, mixed receipts, installments & shift HUD |
| 7 | `7d7980e2ff` | 09-26 14:31 | marko1olo | 60 | +17,667 | −11,341 | feat(ergonomics): modularize ToothChart, PeriodontogramChart and FiscalReceipt54FzModal under 800 lines |
| 8 | `a5490c695b` | 09-26 13:52 | marko1olo | 39 | +11,390 | −10,027 | feat(schedule): modularize ScheduleGrid, ScheduleView and appointments route under 800 lines with doctor autonomy |
| 9 | `0014d2a42c` | 09-30 22:27 | marko1olo | 36 | +11,500 | −9,829 | refactor(schedule): decompose 4 schedule monoliths under Mandate 8b |
| 10 | `be9a7adfb6` | 09-25 20:32 | marko1olo | 70 | +11,021 | −10,193 | feat(inquisition): eradicate ghost cmo directory, decompose inventory, diagnostics, and analytics under 800 lines |

### 2026-10
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `4dfa7cb9b0` | 10-20 10:31 | marko1olo | 2,784 | +230,505 | −76,261 | feat(monorepo): first principles debureaucratization, chairside autonomy and red team proof sync |
| 2 | `fb720689bb` | 10-07 18:06 | marko1olo | 1,914 | +116,654 | −38,237 | feat(design-system): standardize buttons, segmented controls and clean rotten seeds across CRM domains |
| 3 | `a5d0c76b6d` | 10-09 03:40 | marko1olo | 273 | +73,588 | −66,915 | refactor(api): integrate decomposed routes, clinical services, and domain gateways |
| 4 | `25d023554c` | 10-09 03:40 | marko1olo | 316 | +52,221 | −34,927 | refactor(web): integrate modular components, imaging studios, and clinical tabs |
| 5 | `1d6b4df471` | 10-04 22:27 | marko1olo | 546 | +47,593 | −4,725 | feat(telegram): complete multi-tenant clinic bot platform with webapp, load tests, closer, and staff cockpit |
| 6 | `c6def75cb3` | 10-02 16:32 | marko1olo | 579 | +42,303 | −7,714 | feat(core): humanize clinical UI, implement paper-first consents, 1-click sanpin, and zero-mock integrations |
| 7 | `3ebc4a4f30` | 10-03 14:48 | marko1olo | 531 | +44,565 | −4,445 | feat(ui): eradicate bird language in clinical, finance, lab, analytics and settings per mandate 8y |
| 8 | `8befac1b68` | 10-09 03:39 | marko1olo | 73 | +25,120 | −23,745 | refactor(shared): synchronize domain modules, prescription forms, and crdt engine |
| 9 | `f12907079b` | 10-11 00:23 | marko1olo | 857 | +18,600 | −29,642 | chore: sync all tracked source changes (857 files — components, services, styles, tests, scripts, docs screenshots) |
| 10 | `d96ed98a2a` | 10-05 17:46 | marko1olo | 762 | +42,909 | −4,094 | feat(inquisition-complete): live bot operator desk, native 804n tab sync, persistent scale presets & 26 live e2e proofs |

### 2026-11
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `4986639e3d` | 11-18 14:34 | marko1olo | 1,319 | +298,231 | −21,301 | fix(documents): purge fake names from FNS XML, resolve TS compiler errors and verify 4-state proof |
| 2 | `5b8b3620e2` | 11-25 13:36 | marko1olo | 1,703 | +19 | −191,034 | fix(check): purge 1685 tracked-ignored files, zero budgets, add getDenteAuthHeaders to HEADER_HELPERS, add scopeForReport to GUARD |
| 3 | `0118d0e41a` | 11-24 11:08 | marko1olo | 199 | +6,036 | −65,310 | fix(clinical,pediatric,surgery): eliminate architectural defects across pediatric, surgery, orthopedics and therapy domains |
| 4 | `66d44e9123` | 11-10 12:09 | marko1olo | 18 | +58,773 | −52 | feat(scans): vendor offline three.js, fix webgl gpu teardown, bind patient history 3d viewer, consolidate dsd ssot & 4-state visua |
| 5 | `a9ecb7435a` | 11-23 20:18 | marko1olo | 196 | +1,952 | −49,280 | fix(clinical-implants): ликвидация скрытых мутаций в паспорте, фальсификации ISQ, копеечный биллинг и гарантии Домена 46 |
| 6 | `9cc4ce9c36` | 11-09 17:12 | marko1olo | 238 | +977 | −48,348 | refactor(copilot): consolidate clinical copilot SSOT, purge zombie routes, and wire live voice |
| 7 | `ffaec81b53` | 11-11 17:03 | marko1olo | 1,494 | +12,232 | −36,631 | fix(clinical): Wave 3 consolidation - Treatment Plans, EMR Diaries, Schedule & CRM Telephony SSOT |
| 8 | `2e63106340` | 11-25 00:44 | marko1olo | 377 | +28,761 | −18,197 | refactor(api): routes, services, plugins, documents, imaging, crypto — type safety, kopecks, idempotency, ACID |
| 9 | `fe097fd871` | 11-14 01:22 | marko1olo | 639 | +5,525 | −37,864 | fix(domain-15): purge potemkin opg cluster, wire ceph sync channel, cleanse card title and deliver 4-state ortho proofs |
| 10 | `114bd4d026` | 11-22 22:57 | marko1olo | 1,149 | +28,535 | −9,614 | chore: snapshot before md cleanup |

### 2026-12
| # | Хеш | Время | Автор | Файлов | + | − | Subject |
|---|---|---|---|---|---|---|---|
| 1 | `848aeece42` | 12-03 01:34 | marko1olo | 24 | +102,654 | −294 | feat(cloud-relay,api,shared): complete B8 DCR1 streaming relay, SAX CommerceML and OpenAPI 3.1 SDK |
| 2 | `7c5c88237a` | 12-03 11:38 | marko1olo | 26 | +7,602 | −22,746 | refactor(api,b8): remove 211 duplicate api-v1 routes, sync OpenAPI 3.1 SDK & fix ROT-015 insurance tests |
| 3 | `99ffcaf783` | 12-01 23:58 | marko1olo | 149 | +16,925 | −9,143 | feat(api,b2): land B2 auth perimeter, routeFactories Batch 1-4 (non-cashbox), P0 reply-then deadlock fix, and telephony rot=0 |
| 4 | `96e7e0795c` | 12-02 18:49 | marko1olo | 326 | +12,701 | −10,656 | feat(web,operations): update documents, sanpin, dental lab, and inventory components |
| 5 | `236a91c06d` | 12-03 07:03 | marko1olo | 311 | +11,123 | −6,881 | chore(db): complete ROT-014 v1.0 canonical migration squash (0000..0314 -> _archive) |
| 6 | `bc2ac17fb0` | 12-02 12:43 | marko1olo | 37 | +15,876 | −355 | chore(audit,visual): complete Visual Round 2 diff, 70-screen X-Ray sweep, and fix shell smoke |
| 7 | `54f0d0a2ff` | 12-02 14:27 | marko1olo | 170 | +9,067 | −6,720 | feat(web): migrate Slice 2 tables and buttons onto UI Kit (F2-C) |
| 8 | `d460429746` | 12-02 18:49 | marko1olo | 301 | +7,056 | −7,920 | feat(api,security): update route handlers, auth guards, migration, and bounded cache utilities |
| 9 | `098fabbc6c` | 12-01 23:46 | marko1olo | 62 | +12,644 | −291 | feat(shared,web): land S1-A settings registry, F1-A query layer, F2-B UI kit, F9-A charts, and MDLP ! fix |
| 10 | `6cd0d2da3a` | 12-02 18:49 | marko1olo | 302 | +6,869 | −6,032 | feat(web,clinical): update visit, odontogram, clinical, prescriptions, warranty, and endo components |


---

## 11. Сводка по scope × месяц (топ-12 областей каждого месяца)

| Месяц | Топ-12 scopes |
|---|---|
| 2026-06 | api:24, web:16, types:7, shared:5, ui:4, ai:2, server:1, clinical:1, tests:1, security:1, code-health:1, speech:1 |
| 2026-07 | ui:103, web:86, api:50, settings:31, patients:31, документы:26, приём:22, communications:22, finance:22, schedule:20, снимки:19, clinical:18 |
| 2026-08 | web:105, radiology:90, 043:63, api:56, merge-train:33, ui:32, cda:31, finance:29, services:25, clinical:23, sanpin:22, smoke:21 |
| 2026-09 | audit:180, schedule:145, web:126, radiology:97, ui:90, finance:80, clinical:72, api:69, visit:42, shared:42, inventory:40, documents:33 |
| 2026-10 | odontogram:95, schedule:73, sanpin:61, lab:47, treatment-plans:46, finance:43, visit:42, documents:42, inventory:36, anesthesia:36, patients:35, api:30 |
| 2026-11 | api:84, copilot:75, web:52, schedule:44, lab:43, ratchet:34, treatment-plans:32, shared:31, telephony:30, odontogram:28, documents:28, payroll:27 |
| 2026-12 | web:30, api:28, shared:11, db:6, migration:5, rules:5, ratchet:5, electron:4, 6g:4, tests:3, shell:3, security:3 |

**Наблюдение:** июль говорит по-русски в scope («документы», «приём», «снимки») — авторская эпоха; сентябрь-октябрь — инженерная Англия волн; ноябрь снова русеет (ratchet, demining).

---

## 12. Арка нарратива — семь актов

1. **Акт I (28 мая):** ночной импорт готовой МИС в публичный GitHub — 308 файлов, 130 тыс. строк за 40 минут.
2. **Акт II (июнь):** подключение Google Jules — 300 коммитов perf/тестов/безопасности, первые русские словари диктовки, попытка и откат распила 14 000-строчного useAppLogic, 262-коммитный день 24 июня.
3. **Акт III (июль):** Antigravity сливает десятки веток и приносит 11-миллионный коммит; откатывает русский текст, испорченный автоматикой; обнаруживает и вычищает 53 771 файл node_modules из индекса; разворачивает ARCHON-конвейер расследований; ставит рекорды 405 и 496 коммитов в день; деплоит GitHub Pages витрину.
4. **Акт IV (август):** десятки CDA-дефектов закрываются по одному файлу-генератору; зачистка scratch/артефактов; день, когда приложение не открывалось из-за трёх незаполненных useRef; волны 13–21 (омниканал, ДМС, T-13); старт 84-дневного стажа 21 августа.
5. **Акт V (сентябрь):** 100 % человеческих коммитов; 152-ФЗ RBAC по всем клиническим эндпоинтам; крипто-тесты GOST-подписей; 60-дневная почасовая хронология; волны автономии врача; модуляризация под 800 строк.
6. **Акт VI (октябрь–ноябрь):** тотальный Мандат 8b (≤120 строк), Red Team inquisition против «potemkin villages», ONNX-симуляторов и советского канцелярита; дизайн-система; telegram-платформа; Zod strict на 38 схемах; чистка 1 685 файлов; волновые серии Wave 15–20.
7. **Акт VII (декабрь):** 6-слотовый конвейер субагентов с Single-Git-Writer; B2-auth perimeter; облачный релеи и OpenAPI SDK (+102 тыс. строк в 24 файлах); squash 315 миграций; финальный рывок 3 декабря — 29 коммитов за день, последний в 19:58.

---

## 13. Интересные факты и аномалии

- **23 коммита-цунами** (>100k строк) дают большую часть +22,8 млн вставок; медиана коммита — всего 281 строка.
- **506 пустых коммитов** — в основном «доказательства» и мета-фиксы (docs(proofs), refactor, у которых изменения уже были staged иной природы).
- **`fb30a9de4f`** — +4 строки к −188 795: восстановление одного `</div>` триггернуло вычистку 253 файлов.
- **`d414d6f7a8`** — замена 13-мегабайтного рекурсивного CDA-монолита: −299 343 строк в 8 файлах.
- **Откат `73b303c853`** через 14 часов после `be1e0423c5` — единственная пара «сделал→откатил» гигантского рефакторинга.
- **Битый e-mail** `9.687925e+07+marko1olo@…` — 26 коммитов с scientific notation вместо номера (артефакт настройки git).
- **Ночь 29 июля:** README переписан 10+ раз подряд (00:19→01:06: «epic bilingual», «MASSIVE 25+ paragraph», «PERFECT ULTRA-MEGA») — гонка за идеальную витрину.
- **Скоуп `043`** — 63 коммита: борьба с формой 043/у и «советскими кодами».
- **Среда — любимый день** (1 720), но 24 % всех коммитов приходится на выходные.
- **Первый и последний коммит разделяют 189 дней 17 часов 51 минуту.**

---

*Отчёт подготовлен: полный машинный дамп всех коммитов — docs/COMMITS_FULL_LOG.csv (8 863 строки данных).*
