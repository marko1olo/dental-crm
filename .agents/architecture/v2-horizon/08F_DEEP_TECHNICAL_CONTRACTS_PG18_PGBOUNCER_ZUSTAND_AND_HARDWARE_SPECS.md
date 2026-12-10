# ⚙️ Том 08F — Глубокие Технические Контракты, Низкоуровневые Протоколы, Броня Масштабирования PG18/PgBouncer, Карта Распила Zustand v5 и Железо Клиники 2026/2027

> **Навигация:** [`08_RELEASE_MASTERPLAN_42_WAVES.md`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08_RELEASE_MASTERPLAN_42_WAVES.md) | **Тома:** [`08A`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08A_RELEASE_WAVES_ECHELON_1_2_HYGIENE_AND_UI_KIT.md) · [`08B`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08B_RELEASE_WAVES_ECHELON_3_4_DB_SYNC_MONOLITHS_PERF.md) · [`08C`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08C_RELEASE_WAVES_ECHELON_5_6_DEPLOY_PILOT_AND_V3_ROI.md) · [`08D`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08D_RELEASE_WAVES_ECHELON_7_HORIZON_V4_ECOSYSTEM.md) · [`08E`](file:///C:/Clinic_MVP/dental-crm/.agents/architecture/v2-horizon/08E_UI_UX_SCREEN_BY_SCREEN_DESIGN_BIBLE_AND_SCALING_PLAYBOOK.md) · **08F (Технические Контракты)**
> **Назначение тома:** Готовые эталонные низкоуровневые спецификации (SQL, TypeScript, байтовые протоколы, схемы железа и архитектуры памяти), чтобы субагенты **Hydrogen (`Medium`)** и **Neon (`High`)** не изобретали велосипеды и не наступали на скрытые мины продакшена на 1 000–5 000 клиниках.

---

## ЧАСТЬ 1. БРОНЯ МАСШТАБИРОВАНИЯ: PostgreSQL 18 + PgBouncer (Transaction Pooling) + Drizzle ORM + `FORCE RLS` (`MINE-36`)

Когда облачный кластер DENTE CRM вырастает с 20 до 500–5 000 клиник, перед PostgreSQL 18 неизбежно встаёт **PgBouncer в режиме `pool_mode = transaction`**. В этой связке существуют **4 смертельные архитектурные ловушки**, проверенные на практике в 2026 году:

### 1.1. Ловушка 1 — `SET LOCAL` вне явной транзакции (`Silent Cross-Tenant Leak!`)
- В `pool_mode = transaction` PgBouncer **не выполняет `DISCARD ALL`** между запросами, возвращая физический коннект в пул сразу после `COMMIT`.
- Если код выполнил `SET LOCAL app.current_clinic_id = '...'` вне явного блока `BEGIN ... COMMIT` (в режиме autocommit), PostgreSQL применяет `SET LOCAL` только к самому оператору `SET` и **молча сбрасывает его до следующего `SELECT`**!
- А если кто-то по ошибке написал `SET` вместо `SET LOCAL`, переменная прилипает к бэкенд-соединению, и следующая клиника на этом коннекте получает чужой контекст!
- **Инвариант DENTE:** 100% запросов идут строго через `routeFactories.ts` (`defineTenantQuery` = `BEGIN READ ONLY; SELECT set_config('app.current_clinic_id', $1, true); ...; COMMIT;`; `defineTenantMutation` = `BEGIN READ WRITE; SELECT set_config(..., true); ...; COMMIT;`), плюс `DENTE_STRICT_TENANT_DB_TRAP=1` (уже включено по умолчанию в `2a9fada7bb`!) физически валит любой вызов голого `db.*` вне транзакции!

### 1.2. Ловушка 2 — Prepared Statement Plan Poisoning под PgBouncer + RLS
- PgBouncer v1.21+ поддерживает `max_prepared_statements` в transaction mode, но кэширует планы по тексту SQL-запроса.
- Поскольку `clinic_id` подставляется неявно через `FORCE RLS` (`current_setting(...)`), SQL-строка `SELECT * FROM appointments WHERE starts_at >= $1` **байт-в-байт идентична** для гигантской сети на 500 000 записей и для соло-кабинета на 120 записей!
- Через 5 выполнений PostgreSQL строит общий generic plan на статистике первой клиники, и у других клиник запросы деградируют в **10–30×**!
- **Инвариант DENTE (`deploy/rf-prod/postgres/postgresql.conf` + `apps/api/src/db/client.ts`):**
  1. На кластере с PgBouncer transaction pooling выставлять **`plan_cache_mode = force_custom_plan`** (или `{ prepare: false }` в конфиге драйвера при `PGBOUNCER_TRANSACTION_MODE=1`) — планировщик PG18 строит идеальный план с учётом статистики конкретной клиники за `< 0.2ms`!
  2. Все составные B-tree индексы на мультитенантных таблицах **обязаны начинаться с `clinic_id`** (`(clinic_id, status, starts_at)`, `(clinic_id, created_at DESC)`). Благодаря нативному **PG18 B-tree Skip Scan** один такой индекс обслуживает сразу запросы с фильтром по `status` и без него!
  3. Политики одиночной клиники строго `LEAKPROOF`:
     ```sql
     CREATE POLICY tenant_isolation ON <table_name>
       USING (clinic_id = NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
       WITH CHECK (clinic_id = NULLIF(current_setting('app.current_clinic_id', true), '')::uuid);
     ```
  4. Политики сетевого `HQ` (`W32`) строго через кэшируемый **`initPlan`**:
     ```sql
     CREATE OR REPLACE FUNCTION public.get_current_org_clinic_ids()
     RETURNS SETOF uuid
     LANGUAGE sql
     SECURITY DEFINER
     STABLE
     SET search_path = public
     AS $$
       SELECT id FROM public.clinics
       WHERE organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid;
     $$;

     -- В политике ОБЯЗАТЕЛЬНА обёртка (SELECT ...) — иначе per-row evaluation 100x медленнее!
     CREATE POLICY hq_org_read ON public.appointments
       FOR SELECT
       USING (clinic_id IN (SELECT public.get_current_org_clinic_ids()));
     ```

### 1.3. Нативные Ускорители PostgreSQL 18 (Обязательный Стандарт Новых Миграций `0341+`)
- **Primary Keys append-only таблиц (`ledger_entries`, `audit_logs`, `fiscal_saga_jobs`, `sync_tombstones`, `coordinator_follow_up_tasks`):** строго `id UUID PRIMARY KEY DEFAULT uuidv7()` (встроенная функция PG18! Последовательная вставка по времени без фрагментации B-tree страниц — в 2–3× быстрее `gen_random_uuid()`!).
- **Атомарный аудит без двойного запроса:** `UPDATE payments SET status = $1 WHERE id = $2 RETURNING OLD.status AS prev_status, NEW.status AS next_status, OLD.amount_kop, NEW.amount_kop;` — нативный PG18 `OLD`/`NEW` в `RETURNING`!
- **Дисковый ввод-вывод и защита данных:** `io_method = 'io_uring'` (Linux VPS РФ) / `io_method = 'worker'` (Windows `.exe`) + `initdb --data-checksums` (раннее выявление битого HDD/NVMe до тихой порчи базы!).

---

## ЧАСТЬ 2. КАРТА РАСПИЛА `AppLogicContext` (`128` Свойств / `29` Модулей → `5` Изолированных Zustand v5 Сторов, `W22`)

Сейчас `apps/web/src/hooks/appLogic/index.ts` собирает `128` свойств из `29` модулей в гигантский объект контекста, из-за чего изменение любого поля (например, флага модалки или текста поиска) перерисовывает десятки несвязанных компонентов.

### 2.1. Точное Распределение 5 Доменных Zustand v5 Сторов
1. **`useAuthSessionStore`** (`apps/web/src/stores/useAuthSessionStore.ts`):
   - **Владеет:** `staffSession`, `clinicProfile`, `activeBranchId`, `clinicCapabilities` (`solo_doctor` vs `network_clinic`), `permissionsSet`, `runtimeMode` (`web_browser | desktop_native | android_capacitor`), `currencyCode`, `clinicTimezone`, `toothNotation`.
   - **Действия:** `setSession`, `switchBranch`, `clearSessionForBarrier` (вызывается из `ChairsideSessionBarrier` `ca18003dc8`!).
   - **Частота изменений:** Сверхнизкая (логин / смена смены / смена филиала).
2. **`useActivePatientVisitStore`** (`apps/web/src/stores/useActivePatientVisitStore.ts`):
   - **Владеет:** `activePatientId`, `activeVisitId`, `isVisitDraftDirty`, `activeEmkTab`, `selectedTeethFdi[]`, `voiceDictationState` (`idle | listening | processing | offline_fallback`), `parkedDraftBanner`.
   - **Инвариант:** Сброс всех полей строго при `clearSessionForBarrier()` (BOLA-защита на общем планшете!) и `key={patientId}` на `PatientCardModal`.
3. **`useScheduleViewportStore`** (`apps/web/src/stores/useScheduleViewportStore.ts`):
   - **Владеет:** `selectedDateYmd`, `viewMode` (`day | week | feed`), `selectedDoctorIds[]`, `selectedCabinetIds[]`, `clipboardAppointment`, `freeSlotsModalState` (параметры drill-down с KPI `<65%` из `4df04f2869`!).
   - **Частота изменений:** Высокая на экране расписания — полностью изолирована, чтобы клик по дате в расписании **никогда** не перерисовывал TopBar, Кассу или Ассистента!
4. **`useModalOverlayStackStore`** (`apps/web/src/stores/useModalOverlayStackStore.ts`):
   - **Владеет:** `modalStack: Array<{ id: ModalId; key: string; payload?: unknown; canCloseOnEsc: boolean }>`, `activeStudioOverlay` (`WorkspaceStudioOverlayHost`), `omnibarOpen`, `assistantDrawerOpen`, `toastQueue[]`.
   - **LIFO `Esc` Инвариант (`W25`):** Единственный глобальный `keydown` слушатель (`event.code === 'Escape'`) вызывает `popTopOverlay()`, закрывая **строго верхний** открытый слой (поповер → модалка → шторка), никогда не закрывая два слоя сразу и проверяя `isDirty` черновика!
5. **`useClinicSettingsUiStore`** (`apps/web/src/stores/useClinicSettingsUiStore.ts`):
   - **Владеет:** `themeMode` (`light | dark`), `lowSpecMode`, `workspaceComplexityMode` (`first_day_5_screens | full` из `W13`), `activeSettingsScope` (`clinic | branch | staff | it_admin`), `pendingOfflineOutboxCount`, `lanStandbyHealth`.

### 2.2. Жёсткий Стандарт Селекторов React 19 Compiler + Zustand v5
```ts
// ❌ ЗАПРЕЩЕНО (подписка на весь стор даже с React 19 Compiler!):
const { activePatientId, isVisitDraftDirty } = useActivePatientVisitStore();

// ❌ ЗАПРЕЩЕНО (в Zustand v5 новый массив/объект без useShallow = бесконечный цикл getSnapshot!):
const doctorIds = useScheduleViewportStore((s) => s.selectedDoctorIds.filter(Boolean));

// ✅ КАНОН 1 — примитив (строгое ===):
const selectActivePatientId = (s: ActivePatientVisitState) => s.activePatientId;
const activePatientId = useActivePatientVisitStore(selectActivePatientId);

// ✅ КАНОН 2 — объект/массив строго через useShallow + стабильный EMPTY_ARRAY уровня модуля:
import { useShallow } from "zustand/shallow";
const EMPTY_IDS: readonly string[] = Object.freeze([]);
const { selectedDateYmd, viewMode } = useScheduleViewportStore(
  useShallow((s) => ({ selectedDateYmd: s.selectedDateYmd, viewMode: s.viewMode }))
);
```

---

## ЧАСТЬ 3. ПОБАЙТОВЫЙ ПРОТОКОЛ `DENTETB2` (2-PASS FK-DAG БЕЗ `session_replication_role`) И `SEC-6 DLP` (`W20`)

### 3.1. Бинарный Формат Контейнера `DENTETB2` (Zero OOM на 4 ГБ ПК)
Архив `.dt2` является стандартным потоковым ZIP-контейнером (читается строго через `yauzl` по одной записи, **0 `fs.readFileSync`**!), внутри которого лежат:
1. `manifest.json` (незашифрованный мета-заголовок **без ПДн**, подписанный HMAC/Ed25519): `{ format: "DENTETB2", version: 2, keyId: "kek-2026-01", createdAtUtc, schemaMigrationTop: "0346", tableOrder: [...], totalRows, cipher: "aes-256-gcm", ivHex, authTagHex, sha256OfCiphertext }`.
2. `payload.ndjson.enc` — зашифрованный потоком `crypto.createCipheriv('aes-256-gcm', dek, iv)` NDJSON-файл, где каждая строка имеет вид `{"t":"patients","r":{...}}`.

### 3.2. Алгоритм Безопасного Восстановления (`BackupRestorer` — 2 Прохода без Суперюзера!)
- **Этап 0 (Проверка целостности ДО открытия транзакции БД):** Потоковая прогонка `payload.ndjson.enc` через `Decipheriv` с проверкой `decipher.final()` (`AES-256-GCM AuthTag`) и `SHA-256` во временный зашифрованный/удаляемый поток (или двойной проход `yauzl`). Если побит хоть 1 байт или неверный `keyId` — мгновенный отказ `ERR_BACKUP_INTEGRITY_FAILED` без единого касания рабочей БД!
- **Этап 1 (Топологический FK-DAG сортёр `fkDagTopology.ts`):** Строит граф всех таблиц из `pg_constraint (contype = 'f')`. Все циклические и самоссылающиеся FK (`patients.referred_by_patient_id`, `service_categories.parent_id`, `visits.follow_up_of_visit_id`, `vk_commission_protocols.addendum_of_protocol_id`) автоматически регистрируются в списке `DEFERRED_PASS2_COLUMNS`.
- **Этап 2 (Транзакция PG18, Pass 1 — Корни батчами `<= 250` строк):** Вставляет строки всех таблиц в топологическом порядке батчами `<= 250` строк (гарантированно `< 65 535` bind-параметров PG!), временно выставляя `NULL` в `DEFERRED_PASS2_COLUMNS` и сохраняя пары `(table, id, col, targetVal)` в компактный temp-файл. Оригинальные `password_hash` / `pin_hash` сохраняются 1-в-1!
- **Этап 3 (Pass 2 — Восстановление отложенных FK + `setval()` + `COMMIT`):** Пробегает отложенные ссылки, проставляет реальные UUID, синхронизирует `pg_sequences` через `setval(...)` и делает `COMMIT`. Никакого `SET session_replication_role = 'replica'` (который запрещён в облачном Managed PostgreSQL)!

### 3.3. Матрица Порогов `SEC-6 Anti-Exfiltration DLP Shield`
| Сигнал аномалии | Порог (скользящее окно 5 мин) | Исключения (0 ложных срабатываний!) | Реакция системы |
|---|---|---|---|
| Массовый обход карточек `GET /api/patients/:id` | `> 50` уникальных карточек за 5 мин | `role === 'owner'` при активном экспорте; загрузка дневного расписания (`GET /schedule`) НЕ считается! | `429 DLP_STEP_UP_REQUIRED` + запись в `security_dlp_events` + мгновенный алерт владельцу в Telegram / `IT-Admin` |
| Массовый поиск с лимитом `limit >= 200` подряд | `> 5` пачек за 5 мин | Мигратор / сид / отчёт бухгалтера по явному праву `reports.export` | Блокировка выдачи телефонов + требование 2FA-подтверждения владельца |
| Экспорт CSV/XLSX/PDF базы пациентов | Любой экспорт `> 100` строк | Только с правом `patients.export` | Автоматический невидимый `watermarkAudit` (`staffId + timestamp`) в файле + журнал выгрузки |

---

## ЧАСТЬ 4. ПОЛНАЯ ПРОТОКОЛЬНАЯ СПЕЦИФИКАЦИЯ ЖЕЛЕЗА И РЕГУЛЯТОРИКИ КЛИНИКИ 2026/2027 (`W18 / W24 / W34 / W37`)

### 4.1. Таблица Обязательных Тегов ФФД 1.2 (РФ — 176-ФЗ + Приказ ФНС № ЕД-7-20/1038@)
| Тег | Назначение в чеке стоматологии | Строгое правило DENTE (`kktTlvEncoder.cjs` + `hamiltonAllocator.ts`) |
|---|---|---|
| **`1105` / `1183`** | Сумма расчёта по чеку **Без НДС** | Все лицензированные медуслуги клиники (пп. 2 п. 2 ст. 149 НК РФ) |
| **`1199`** | Ставка НДС конкретной позиции | Сопутствующие товары (щётки/ирригаторы/косметика) на УСН >60 млн: **`5%`**, **`7%`**, расчётные **`5/105`**, **`7/107`** (или `10%`/`20%`) |
| **`1115` / `1119` / `1120`** | Общие суммы НДС чека / по ставке / значение | Рассчитываются строго в `BIGINT` через `hamiltonAllocator.ts`, `SUM(items) === payment.amountKop` до `0n` копеек! |
| **`1215`** | Сумма по чеку предоплатой (зачёт аванса) | Обязательно при закрытии ранее внесённого аванса, семейного депозита (`W36`) или перенесённого из старой МИС аванса (`W43`)! |
| **`10531` перед `701`** | Порядок передачи реквизитов ККТ | Строгая последовательность TLV-фреймов (иначе прошивки АТОЛ/Штрих-М отвергают пакет!) |
| **Смена ФН `24ч`** | Лимит открытой смены (ст. 4.3 54-ФЗ) | Считается строго по `UTC instant` (не локальной дате!): предупреждение в `23h 45m`, мягкий блок/авто-Z в `23h 55m`! |

### 4.2. Разделение Маркировки РФ (2026) и Нормализация USB-Сканера GS1 DataMatrix
- **Лекарства (Анестетики `Артикаин / Ультракаин / Убистезин / Мепивастезин`, антибиотики):** обязательный **МДЛП «Честный ЗНАК»** (ПП РФ № 1556) — штатное выбытие через **Регистратор выбытия по схеме `10531`**; ручной XML **схемы `531`** разрешён строго при поломке/ожидании РВ или освобождённом удалённом кабинете (с записью причины в аудит!).
- **Медизделия (Имплантаты Straumann/Osstem/Nobel/Dentium, костные графты, мембраны):** НЕ идут в МДЛП! Учитываются по **GS1 DataMatrix / UDI** (`(01) GTIN 14 цифр`, `(17) Expiry YYMMDD`, `(10) LOT`, `(21) Serial`) + авто-списание со склада + печать «Паспорта имплантата».
- **Хардкорная реальность клиник Windows — Русская раскладка USB-сканера:** USB-сканер штрихкодов работает как HID-клавиатура. Если у ассистента в Windows включена русская раскладка `RU`, сканер вместо латинских букв в `LOT/Serial` (например `LOT AB12X`) вбивает в инпут **`ФИ12Ч`**! Поэтому `packages/shared/src/inventory/gs1UdiParser.ts` обязан содержать детерминированную таблицу обратной транслитерации QWERTY (`ЙЦУКЕН → QWERTY` по физическому скан-коду символов: `Ф→A`, `И→B`, `С→C`, `В→D`, `У→E`, ..., `Ч→X`) и нормализовывать строку ДО разбора GS1 Application Identifiers!

### 4.3. Мосты к Рентген-Аппаратам и 3D-Сканерам (`electron/src/imaging/**`)
1. **`Vatech EzDent-i / Ez3D-i`:** Приём по `DICOM C-STORE` (C-SCU → локальный приёмник Electron `127.0.0.1` / LAN) + запуск из карты пациента по HL7/VDDS-мосту с передачей `PatientID`.
2. **`Planmeca Romexis` & `Dentsply Sirona Sidexis 4.3+`:** Поддержка нативного `STL/PLY/OBJ` экспорта/импорта + `DICOM` сопоставление.
3. **`Medit Link (App Box)` & `3Shape Dental System` (Watch Folder / Hot Folder):**
   - Фоновый наблюдатель `watchFolderScanner.cjs` мониторит выбранную папку на диске/NAS.
   - **Защита от полузаписанного 300-МБ файла:** аппарат пишет КЛКТ/STL 3–15 секунд. Сканнер **никогда** не читает файл по первому событию `fs.watch` — он ждёт **стабильности `(fileSize, mtimeMs)` в 2 прохода с шагом `400ms`** + проверяет возможность эксклюзивного чтения (`fs.open`), после чего прогоняет `.stl`/`.ply` через `stlHeaderScrubber` (`152-ФЗ`!) перед отправкой в ЗТЛ и привязывает к активному пациенту!

### 4.4. Специфика СНГ (`KZ` + `UZ`)
- **Казахстан (`KZ`):** `WebKassa API v2` (протокол ОФД `2.0.3+`, КГД МФ РК), интеграция `Kaspi QR` (сверка платежей), 12-значный БИН/ИИН (двухпроходный модуль 11), Форма Р-1, ИС ЭСФ, скрытие российских разделов ЕГИСЗ/МДЛП/КНД 1151156 в **`0px`**!
- **Узбекистан (`UZ`):** обязательный **17-значный код ИКПУ (MXIK из `tasnif.soliq.uz`)** + код упаковки в `services.country_fiscal_codes.UZ` для онлайн-ККМ и ЭСФ (без валидного 17-значного ИКПУ у пациентов ломается 1% гос-кешбэк и клинике выписывается штраф!).
