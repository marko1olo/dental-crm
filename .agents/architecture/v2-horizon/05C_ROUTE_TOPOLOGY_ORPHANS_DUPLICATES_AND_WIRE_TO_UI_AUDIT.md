# 🕸️ Том 05C — Топология Маршрутов, Сироты (`665`), Динамические `fetch(url)` (`314`), Клиентские Дубли (`302`) и `Wire to UI` (`H-57`)

> **Статус:** 🔴 OPEN / `🟡 PARTIAL` (`H-57` Этап А закрыт коммитом `2647f6cbfd`; Этапы **`H-57A..H-57D`** запланированы после закрытия `W11-Radiology` и `W12B2/W12C`).
> **Диспетчер:** [`00_MASTER_EXECUTION_ORDER.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/00_MASTER_EXECUTION_ORDER.md) | [`05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/05B_DEEP_MINES_REMEDIATION_AND_CONTROL_PLANE_BLUEPRINT.md#L239-L261) | Карточка: [`07_HYDROGEN_READY_TASK_CARDS.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/07_HYDROGEN_READY_TASK_CARDS.md) (`H-57`) | Реестр: [`SYSTEMIC_ROT_RATCHET.md`](file:///C:/Clinic_MVP/dental-crm/SYSTEMIC_ROT_RATCHET.md).

---

## 1. Живой машинный срез (`node scripts/check-route-callers.mjs --all`, 2026-12-14)

| Метрика | Значение | Комментарий и первопричина |
|---|---:|---|
| Файлов сервера просмотрено | **1 165** | Сканирование `apps/api/src/routes/**` (`routeRegistrar.ts`) |
| Всего маршрутов `/api/*` (+ вне `/api`) | **1 542** (+ **128**) | Включает префиксы плагинов (`/api/inventory`, `/api/treatment-consumables`, `/api/portal`, `/api/public/booking`, `/api/public-booking`, `/api/telephony`) |
| Файлов клиента просмотрено | **10 004** | **548** прямых `fetch`, **830** упоминаний URL вне `fetch` (`href`, `WebSocket`, `window.open`) |
| Легитимных внешних поверхностей (`classifySurface`) | **91** | `33` webhook, `19` S2S/1C/OpenAPI/ZTL, `11` public widget, `8` Mini App / shortlinks, `7` patient portal, `6` CalDAV/iCal, `3` DICOMweb, `3` OTA mobile, `1` health |
| Внутренних маршрутов без статического вызывающего | **665** | Откат с `643 → 665` (`+22`) после UI-волн `W11/W12A/W12D/H-49P1` (Auth/Staff-Chat/Marketing/EGISZ/Warranty скрылись за wrapper-хелперами!) |
| **`fetch(url)` с неразобранным динамическим адресом** | **314** | Откат с `254 → 314` (`+60`!): централизация инлайн-`fetch("/api/...")` в `*Api.ts` с обёрткой `requestJson(url)` ослепила AST-сканер |
| Маршрутов с несколькими дублями вызова на клиенте | **302** | Отсутствие единого клиентского SDK / `*Api.ts` на старых экранах (одни и те же URL вызываются 5–15 раз из разных компонентов) |
| Вызовов с неразобранным HTTP-методом | **7** (3 с найденным route) | Напр. `documentsApiClient.ts:102,139,195` (передача опций/метода переменной) |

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
| **`H-57A` (Инструментальный сканер `route-topology.mjs`)** | Доучить AST-парсер [`scripts/lib/route-topology.mjs`](file:///C:/Clinic_MVP/dental-crm/scripts/lib/route-topology.mjs): (1) трассировка строковых литералов / template URL в обёртках `*Api.ts` (`requestJson(url)`, `apiFetch(url)`, `buildUrl(path)`), методах `generatedClient` и передаче опций (`documentsApiClient.ts`); (2) включение `electron/**` в клиентское сканирование локальных вызовов | `dynFetchCount` **`314 → <= 20`**, `unparsedMethod` **`7 → 0`**, исчезновение ложных сирот без единой ослабляющей заглушки; юнит-тест в `scripts/tests/` |
| **`H-57B` (Снос 2FP Path-Alias клонов + фикс контракта `studies`)** | После `H-57A` сверить реальный остаток по каждому файлу Top-45 (`studiesRegistration.ts`, `sterilizationRoutes.ts`, `visitPerioRoutes.ts`, `appointmentsMutationRoutes.ts`, `lab/*`, `pricelist/routeHandlers.ts`, `egisz/*`, `receiptRoutes`): переключить редких вызывающих на 1 канонический URL и физически удалить алиасы-близнецы (+ `openapi:generate`!). Отдельно: починить `GET /api/imaging/studies` (`studiesQueryHandler.ts` — поддержать `offset` или перевести `RadiologyModule` на keyset `cursor`) | Канонические 1-URL маршруты, удалены >= **80–120** мёртвых алиасов, `openapi:generate -- --check = 0`, `GET /api/imaging/studies` = `200 OK` без `400` |
| **`H-57C` (Консолидация `302` клиентских дублей)** | Убрать дублирующие прямые `fetch()` в UI, переведя `clinical/804n`, `clinical/icd10`, `emr/templates`, `patients`, `templates`, `imaging/studies`, `documents`, `preferences`, `sanpin/sterilization` в единые `*Api.ts` + `generatedClient` (Strict Type Contract, `staffToken || clinicToken`, UUIDv7 `Idempotency-Key`) | `multiCallRoutesCount` **`302 → <= 30`** (только легитимные SSOT/shared хелперы) |
| **`H-57D` (`Wire to UI` V3/V4 эндпоинтов)** | Подключить к боевому UI реально недоподключённые живые фичи (`supplyEdo`, `whitelabel`, `egisz/outbox`, `dmsAndCorporate`, `aestheticOrthoPerioRoutes`, `financialArmorRoutes`, `calendarSync`, `staff-chat` после `W12B2`) либо при явной неактуальности до следующего эшелона зафиксировать в профильной карте | Оставшиеся внутренние мёртвые роуты: **`665 → <= 40 → 0`**, `KNOWN_DEAD_ROUTES` опустошён, `check:route-callers = EXIT 0` |

---

## 4. Сопутствующий системный инвариант (RBAC-порядок и закрытый `PERMISSIONS`)

Вскрыто в живой проверке при разборе [`signUkep.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/documents/signUkep.ts#L141-L275) и [`logsListRoute.ts`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/routes/anesthesia/logsListRoute.ts#L18):
1. **Порядок `403` ДО криптографии / тяжёлой валидации:** проверка `404` существования документа и `403` RBAC (`evaluateClinicalAccess` / `assertRoutePermission`) обязана выполняться **до** `validateGostCmsPkcs7Signature` / `validateCertificateStatus` / парсинга вложений, чтобы бесправная роль (например, администратор-ресепшионист) не получала `400/422` до отсечения доступом (`403`) и не тратила CPU на подписи. Тяжёлая криптография и вычисления по-прежнему выполняются **вне** транзакции БД (`runReadTx` / `runWriteTx` короткими фазами).
2. **Закрытый enum `PERMISSIONS` (`permissionMatrix.ts`):** `permission` в `defineTenantQuery`/`defineTenantMutation` и ручных проверках обязан строго совпадать с [`PERMISSIONS`](file:///C:/Clinic_MVP/dental-crm/apps/api/src/security/permissionMatrix.ts) — запрещены придуманные строки вроде `"clinical.anesthesia.read"`, дающие расхождение между фабрикой (`"clinical.read"`) и телами обработчиков.
