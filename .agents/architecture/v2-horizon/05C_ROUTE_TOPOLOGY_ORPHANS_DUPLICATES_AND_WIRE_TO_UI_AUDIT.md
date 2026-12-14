# 🕸️ Том 05C — Топология Маршрутов, Сироты (`665`), Динамические `fetch(url)` (`314`), Клиентские Дубли (`302`) и `Wire to UI` (`H-57`)

> **Статус:** 🟡 PARTIAL (**`H-57` Этап А `2647f6cbfd` ✅ + `H-57A` & `H-57B` Часть 1 ✅ `fb018d25`**: `dynFetchCount` `314→19`, `unparsedMethod` `7→0`, `uncalledInternal` `665→565`, удалено `37` 2FP-алиасов, починен `400` `?offset=0` в `studiesQueryHandler.ts`**; в работе: финал `H-57B`, `H-57C` и `H-57D`).
> **Диспетчер:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L239-L261) | Карточка: [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-57`) | Реестр: [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md).

---

## 1. Живой машинный срез (`node scripts/check-route-callers.mjs --all`, 2026-12-14)

| Метрика | Значение | Комментарий и первопричина |
|---|---:|---|
| Файлов сервера просмотрено | **1 183** *(было 1 165)* | Сканирование `apps/api/src/routes/**` (`routeRegistrar.ts`) |
| Всего маршрутов `/api/*` (+ вне `/api`) | **1 504** (+ **128**) *(было 1 542)* | `-37` снесённых 2FP path-alias дублей; включает 6 префиксов плагинов |
| Файлов клиента просмотрено | **10 076** *(было 10 004)* | Включён `electron/**`: **1 324** `fetch` (+41 в тестах), **529** вне `fetch` |
| Легитимных внешних поверхностей (`classifySurface`) | **91** | `33` webhook, `19` S2S/1C/OpenAPI/ZTL, `11` public widget, `8` Mini App / shortlinks, `7` patient portal, `6` CalDAV/iCal, `3` DICOMweb, `3` OTA mobile, `1` health |
| Внутренних маршрутов без статического вызывающего | **565** *(было 665, `-100`)* | Честная синхронизация `KNOWN_DEAD_ROUTES` (`-94` закрытых/удалённых, `+16` вскрытых методов), `EXIT=0` |
| **`fetch(url)` с неразобранным динамическим адресом** | **19** *(было 314, `-94%`)* | **✅ `H-57A`:** AST-трассировка `*Api.ts` обёрток, `useClinicMutation`, `useMemo`/`useCallback`, `electron/**`, `RequestInit` |
| Маршрутов с несколькими дублями вызова на клиенте | **313** *(было 302)* | Расширилось после раскрытия 314 скрытых обёрток → цель `H-57C` |
| Вызовов с неразобранным HTTP-методом | **0** *(было 7)* | **✅ `H-57A`:** `SpreadAssignment` / локальный `requestInit` / `documentsApiClient.ts` полностью разобраны |

---

## 2. Корневая анатомия «мёртвых» роутов (Почему это НЕ просто мусор, а 4 разных диагноза)

### Диагноз A. Ложные сироты из-за обёрток `*Api.ts` (`314` слепых `fetch(url)`)
При миграциях UI-волн прямые `fetch("/api/...")` из компонентов переезжали в единые `*Api.ts` с общим помощником `requestJson(url, options)`. Текущий [`scripts/lib/route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs) ищет строковый литерал пути внутри самого `fetch(...)`, поэтому передача `url` аргументом в `requestJson("/api/marketing/promos")` порождает «неизвестный `fetch(url)`» и мгновенно выкидывает живой эндпоинт в список мёртвых (`+22` ложных долга в последнем прогоне).

**Топ-10 папок с неразобранным `fetch(url)` (`314`):**
- `apps/web/src/components/copilot`: **38**
- `apps/web/src/components/radiology`: **10**
- `apps/web/src/components/booking`: **8**
- `apps/web/src/services/ai`: **5**
- `apps/web/src/components/lab`: **4**
- `apps/web/src/services/hardware`: **4**
- `apps/web/src/services/voice`: **4**
- `apps/web/src/components/dicom`: **3**
- `apps/web/src/components/sanpin`: **3**
- Прочие `services/*` + `components/*` (`cashbox`, `inventory`, `shift`, `telephony`, `medlegal`, `billing`, `documents`, `egisz`, `loyalty`, `perio`, `warranty` и др.): **235**

### Диагноз B. Исторические Path-Alias клоны и 2FP дубли маршрутов (реальный мусор сервера)
Один и тот же хендлер исторически регистрировался под 2–5 разными URL-префиксами одновременно вместо одного канонического пути:
1. **`imaging` vs `radiology` (`29` роутов в [`studiesRegistration.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/modules/studiesRegistration.ts#L41-L89)):**
   - `/api/imaging/studies` + `/api/radiology/studies` + `/api/patients/:patientId/studies` + `/api/patients/:patientId/imaging/studies` + `/api/patients/:patientId/radiology/studies` (то же самое для `:id`, `viewer-session`, `measurements`, `bind-patient/tooth/visit`).
   - **Баг контракта, вскрытый W11 (`400 ValidationError` на живой БД):** клиент `RadiologyModule` вызывает `GET /api/imaging/studies?limit=50&offset=0`, тогда как [`studiesQueryHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/modules/studiesQueryHandler.ts#L11-L22) использует `querySchema.strict()` только с `limit` и `cursor` (без `offset` -> HTTP `400`).
2. **Стерилизация / СанПиН (`19` роутов в [`sterilizationRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/sanpin/sterilizationRoutes.ts#L67-L340)):** 4 параллельных семейства (`/api/sanpin/sterilization*`, `/api/sanpin/autoclave/cycles`, `/api/sterilization/*`, `/api/sanpin/sterilization-cycles/*`).
3. **Пародонтограмма (`perio`):** [`visitPerioRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/visits/visitPerioRoutes.ts#L226-L273) дублирует `GET/PUT/POST` (`/api/visits/:visitId/perio` ⇄ `/api/clinical/visits/:visitId/perio`), параллельно существуют `routes/periodontogram/*` (`snapshots`, `draft`, `sites`, `teeth`) и часть `aestheticOrthoPerioRoutes.ts` (`9` без вызывающих).
4. **ЗТЛ / Наряды ([`routes/lab/`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/)):** [`orderItemsRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/orderItemsRoutes.ts) (`8`), [`pipelineRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/pipelineRoutes.ts) (`9`), [`orderStatusPatchRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/lab/orderStatusPatchRoutes.ts) (`6`) + алиасы `/api/lab/orders`, `/api/clinical/lab-orders`, `/api/dental-lab/orders`.
5. **Следующий этап записи ([`appointmentsMutationRoutes.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/appointments/appointmentsMutationRoutes.ts#L863-L876)):** двойная регистрация `POST /api/appointments/:appointmentId/next-stage` и `POST /api/schedule/appointments/:appointmentId/next-stage`.
6. **Прочие крупные скопления в `uncalledByFile` (`Top-15` файлов):** `supplyEdoRoutes.ts` (`12`), `telegramStatusRoutes.ts` (`11`), `fiscal/receiptRoutes/index.ts` (`10`), `pricelist/routeHandlers.ts` (`10`), `egisz/outboxRoutes.ts` (`9`), `whitelabelRoutes.ts` (`9`), `aiModelsSyncRoutes.ts` (`7`), `aggregatorsRoutes.ts` (`7`), `calendarSyncRoutes.ts` (`7`), `omnichannelBots/index.ts` (`7`), `sync/index.ts` (`7`), `dmsAndCorporateRoutes.ts` (`7`).

### Диагноз C. Клиентские дубли вызова одного роута (`302` маршрута)
Без единого SSOT `*Api.ts` / `@dental/shared/apiClient` одни и те же URL вызываются в десятках компонентов напрямую:
- `15×` `GET /api/clinical/804n` | `15×` `GET /api/clinical/icd10` | `14×` `GET /api/emr/templates`
- `12×` `GET /api/patients` | `12×` `GET /api/templates` | `12×` `POST /api/templates`
- `11×` `GET /api/clinical/nomenclature` | `11×` `POST /api/patients`
- `9×` `GET /api/imaging/studies` | `9×` `GET /api/ws/schedule`
- `8×` `POST /api/imaging/studies` | `8×` `POST /api/patients/:param/tooth-states/batch`
- `7×` `POST /api/documents` | `7×` `GET /api/imaging/studies/:param/file`
- `6×` `GET /api/documents`, `GET/PUT /api/settings/preferences`.

### Диагноз D. Реально недоподключённые backend-фичи (`Wire to UI`) & Electron/Android-only клиенты
Серверные ручки, написанные в волнах `V3 / W17 / W18 / W24 / EGIZ / EDO / WhiteLabel`, для которых UI ещё не прикручен или клиент живёт в `electron/**` / `apps/mobile/**` (вне корня `apps/web/src`, либо выносимых в `08M..08P`).

---

## 3. План разборки на 4 волны (`H-57A` → `H-57D`)

| Поднаправление | Цель и точный скоуп | Критерий приёмки (DoD) |
|---|---|---|
| **`H-57A` ✅ DONE (`fb018d25`)** | AST-парсер [`scripts/lib/route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs) доучен (обёртки `*Api.ts`, `electron/**`, `RequestInit` / реэкспорты) + [`route-callers.test.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/tests/route-callers.test.mjs) | `dynFetchCount` **`314 → 19`**, `unparsedMethod` **`7 → 0`**, `7/7` PASS, `check:route-callers --all = EXIT 0` |
| **`H-57B` 🟡 PARTIAL (`Часть 1 ✅ DONE fb018d25`)** | Снесено **`37`** 0-caller 2FP алиасов (`studiesRegistration` `-22`, `sterilizationRoutes` `-11`, `visitPerioRoutes` `-3`, `next-stage` `-1`) + **починен `?offset=0` `400→200`** в [`studiesQueryHandler.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/imaging/modules/studiesQueryHandler.ts); **хвост `Части 2`:** переключить 4 UI-алиаса (`useRadiologyArchiveLogic.ts:93,168` `GET /api/radiology/studies`, `SanPinSterilizationJournal.tsx:136` `POST /api/sanpin/autoclave/cycles`, `useSanPinCyclesFetch.ts:110` `GET /api/sanpin/sterilization/cycles`, `AutoclaveLogImportCard.tsx:126` `POST /api/sterilization/autoclave-import`) + `lab/*`, `pricelist`, `egisz`, `receiptRoutes` | `59/59` PG18 API PASS + `openapi:generate -- --check = 0`; после части 2 — ещё `-40..60` алиасов |
| **`H-57C` (Консолидация `302` клиентских дублей)** | Убрать дублирующие прямые `fetch()` в UI, переведя `clinical/804n`, `clinical/icd10`, `emr/templates`, `patients`, `templates`, `imaging/studies`, `documents`, `preferences`, `sanpin/sterilization` в единые `*Api.ts` + `generatedClient` (Strict Type Contract, `staffToken || clinicToken`, UUIDv7 `Idempotency-Key`) | `multiCallRoutesCount` **`302 → <= 30`** (только легитимные SSOT/shared хелперы) |
| **`H-57D` (`Wire to UI` V3/V4 эндпоинтов)** | Подключить к боевому UI реально недоподключённые живые фичи (`supplyEdo`, `whitelabel`, `egisz/outbox`, `dmsAndCorporate`, `aestheticOrthoPerioRoutes`, `financialArmorRoutes`, `calendarSync`, `staff-chat` после `W12B2`) либо при явной неактуальности до следующего эшелона зафиксировать в профильной карте | Оставшиеся внутренние мёртвые роуты: **`665 → <= 40 → 0`**, `KNOWN_DEAD_ROUTES` опустошён, `check:route-callers = EXIT 0` |

---

## 4. Сопутствующий системный инвариант (RBAC-порядок и закрытый `PERMISSIONS`)

Вскрыто в живой проверке при разборе [`signUkep.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/documents/signUkep.ts#L141-L275) и [`logsListRoute.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/anesthesia/logsListRoute.ts#L18):
1. **Порядок `403` ДО криптографии / тяжёлой валидации:** проверка `404` существования документа и `403` RBAC (`evaluateClinicalAccess` / `assertRoutePermission`) обязана выполняться **до** `validateGostCmsPkcs7Signature` / `validateCertificateStatus` / парсинга вложений, чтобы бесправная роль (например, администратор-ресепшионист) не получала `400/422` до отсечения доступом (`403`) и не тратила CPU на подписи. Тяжёлая криптография и вычисления по-прежнему выполняются **вне** транзакции БД (`runReadTx` / `runWriteTx` короткими фазами).
2. **Закрытый enum `PERMISSIONS` (`permissionMatrix.ts`):** `permission` в `defineTenantQuery`/`defineTenantMutation` и ручных проверках обязан строго совпадать с [`PERMISSIONS`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/security/permissionMatrix.ts) — запрещены придуманные строки вроде `"clinical.anesthesia.read"`, дающие расхождение между фабрикой (`"clinical.read"`) и телами обработчиков.

---

## 5. Жёсткие предохранители против ложной «зелени» (`MINE-44` — обязательный протокол `H-57B ч.2..D`)

Чтобы закрытие `check:route-callers` никогда не превратилось в бумажную иллюзию:
1. **`EXIT 0` ≠ «0 мёртвых роутов» (`KNOWN_DEAD_ROUTES` = `565` строк):** храповик защищает лишь от *нового* мусора; реальная цель в [`H-57B ч.2 / C / D`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) — пошагово опустошить `KNOWN_DEAD_ROUTES` до **`0`** (через реальное удаление 2FP-дублей и `Wire to UI`).
2. **Запрет удаления по одной лишь статике (Capacitor APK + `cloud-relay` + `--live` Fastify):** [`route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs) сканирует только `apps/web/src` и `electron/`. Перед сносом любого роута из `565` агент **ОБЯЗАН**:
   - выполнить `batch_search` по **ВСЕМУ** репозиторию (`apps/`, `packages/`, `electron/`, **`android/`**, **`apps/cloud-relay/`**, `deploy/`);
   - собрать API (`npm run build -w @dental/api`) и прогнать **`node scripts/check-route-callers.mjs --live --all`** (сверка с живой таблицей маршрутов Fastify, чтобы не пропустить динамически собранные пути).
3. **Разбор `313` клиентских дублей (`H-57C`):** прямые повторяющиеся `fetch` одного URL (`15× 804n/icd10`, `14× emr/templates`, `12× patients/templates`) должны быть сведены в 1 SSOT `*Api.ts` / `generatedClient` (`313 → <= 30`), иначе расходится формат ошибок, заголовки и идемпотентность.
4. **Сквозной пост-волновой `tsc` монорепо:** во время параллельных бэкенд-рефакторингов вроде `H-53` локальные коммиты проверяются скоуповым `tsc`, но **финальная приёмка этапа запрещена до полного зелёного `npm run typecheck:raw` (`0` ошибок в `@dental/shared`, `@dental/api` и `@dental/web`)**.
