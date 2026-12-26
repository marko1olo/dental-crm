---
description: "DENTE Doc Radar: full SSOT doc map, skills routing, and high-risk trap cheat-sheet"
trigger: always_on
---
# DENTE DOC RADAR (ЧИТАТЬ ДО ПРАВКИ — НЕ ИГНОРИРОВАТЬ ДОКИ!)
Перед изменением домена открой целевой SSOT-док и активируй skill (`v2-horizon/` = `.agents/architecture/v2-horizon/`; `_archive/` НЕ читать):

Домен / папка | Обязательный SSOT-док (читать ДО кода) | Skill
---|---|---
БД, PG18, миграции, RLS, `routeFactories`, `db/`, `core/` | `.agents/DATABASE.md` + `v2-horizon/08F_*.md` | `dente-db-rls`
Касса, сплиты, возвраты, ЗП IDENT, склад, BOM, ИДС/PDF | `.agents/BILLING_AND_FINANCE.md` + `WAREHOUSE_AND_SUPPLY.md` + `DOCUMENTS_LIFECYCLE.md` + `RUSSIAN_BUREAUCRATIC_DOCUMENTS_STANDARD.md` + `v2-horizon/08M_*.md` | `dente-billing-warehouse-docs`
ЭМК, клинические протоколы, нормы | `.agents/CLINICAL_RULES.md` + `.agents/CLINICAL_PROTOCOLS_REGISTRY.md` | —
Одонтограмма Wheeler 2.5D, SVG, VITA, UI/CSS, КЛКТ Darkroom | `.agents/ODONTOGRAM_CLINICAL_ARTISTRY_BIBLE.md` + `v2-horizon/08K_*.md` + `v2-horizon/08E_*.md` + `UI_STANDARDS.md` | `dente-odontogram-ui`
Авто-подхват КТ/DICOM/Watch Folder, STOW-RS, `clinical_ops_tasks` | `v2-horizon/08P_*.md` + `.agents/rules/MANDATE.md` | `dente-imaging-tasks`
3D-сканеры, визиографы, оборудование, LAN | `.agents/HARDWARE_INTEGRATION_PIPELINE.md` + `UNIVERSAL_SCANNER_INGESTION_SPEC.md` + `NETWORK_TOPOLOGY.md` | —
Телефония, портал пациента, WhatsApp/MAX | `.agents/TELEPHONY_AND_PORTAL.md` + `MESSENGERS.md` + `v2-horizon/08H_*.md` | —
152-ФЗ, безопасность, chaos (`k6`), i18n/экспансия | `08G`, `GLOBAL_I18N_L10N_*` | —
Electron `.exe`, LAN `:4443`, Warm Standby, Omni-Offline | `v2-horizon/08N_*.md` + `v2-horizon/08O_*.md` | —
Роуты API, `*Api.ts`, тесты, `agy-fast`, гейты | `v2-horizon/05C_*.md` + `.agents/API_ROUTES_CATALOG.md` + `.agents/COMMANDS_AND_TESTS.md` | `dente-routes-qa`
ИИ Copilot, диктовка, голос Gemini, eval | `.agents/AI_ASSISTANT_RULES.md` + `.agents/rules/ai_assistant.md` + `v2-horizon/08J_*.md` | —
Мобильный UI `<=768px` / `html.mobile-touch-shell` | `.agents/MOBILE_DESIGN_APPLE_HIG.md` + `.agents/rules/mobile_hig.md` | —
Очередь волн, статусы/баги (8az) | `v2-horizon/00_MASTER_EXECUTION_ORDER.md` + `SYSTEMIC_ROT_RATCHET.md` | —
Тотальный визуальный аудит / DOM X-Ray | `.agents/DESIGNER_VISUAL_INQUISITION_BIBLE.md` | `visual-audit-pipeline`
UI-тексты, онбординг, База знаний с иллюстрациями, SOP, ИДС, SMS, отчёты | `v2-horizon/08T_*.md` + `.agents/skills/dente-editorial-copy/SKILL.md` (`references/`: `ui_microcopy`, `doctor_instructions_and_sop`, `patient_docs_and_comms`, `editing_dictionary_and_qa`) | `dente-editorial-copy`

## Узкие места (где агенты чаще всего ломают код)
1. **БД:** PGlite НЕ стоит, папка `dente-db/` — труп; только нативный PG18 `127.0.0.1:5432` (`npm ci` не ставит бинарники PG!). `onRoute` не снимать до 100% перевода на `routeFactories`. В `tx` передавать `tx` явно; `withSavepoint` оборачивать в `try/catch` строго внутри TX.
2. **Деньги (SSOT `@dental/shared/src/money.ts`):** переиспользуй `formatKopecksToRub`, `rublesToKopecks`, `sumKopecks`, `splitKopecks`, `basisPointsFromPercent`, `allocateGlobalDiscountCents` — НЕ плоди клоны (прецедент `formatKopecksToRub` в 3 файлах!).
3. **Роли и `solo_doctor`:** скрывай физически (0px), а не `disabled`. В `solo_doctor` нет ассистента/координаторов/ЗП/ИНН физлиц; `admin`/`registrar`/`curator` без `analytics.pnl`; 0 хардкода `30%`/`0.4%`.
4. **TS2379 (`exactOptionalPropertyTypes`):** лечить через `prop?: T | undefined;` или `{ ...(b !== undefined ? { b } : {}) }` — никогда `as any`.
5. **UI vs Backend пруф:** правки `apps/api`/`packages/shared`/БД = **Backend Focus** (`[ФАЙЛ:СТРОКА]` + реальные тесты + гейты, PNG не нужны); правки UI/CSS = обязательный **4-State PNG** (`1440x900` + `390x844` Light/Dark, осмотр через `<150k` сам / `>=150k` лёгкий критик). Любая правка *после* PNG обнуляет пруф.
6. **Чужие/пустые зоны:** без `readFileSync` на DICOM/бэкапах; без новых роутов в `KNOWN_DEAD_ROUTES`; не чинить тесты ослаблением порогов и не оставлять молчаливые `catch`; любой найденный косяк вне `🔒`/DDL сразу вносить в `SYSTEMIC_ROT_RATCHET.md`.
7. **Тексты (все жанры Dental CRM):** польза→структура→список→`кто+делает+что`→слово; без канцелярита, слизи, угроз, дев-понтов и пересушивания. Полные справочники (UI, SOP/аварии врачам, ИДС/памятки, словарь/чеклист) — skill `dente-editorial-copy`; гейт — `npm run check:copy-slop`.
8. **Документируй всё:** чат не читают — баги, замеры, прогнозы и схожие классы (сам ищи по репо) сразу пиши в `RATCHET`/`v2-horizon/`.
9. **Критики & Сторожа:** `flash`-критик ставит `/10` за текст (Ильяхов/анти-ИИ-слоп); каждый новый класс дефекта → правило в `scripts/`.
