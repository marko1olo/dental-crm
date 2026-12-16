# S67 — Досье скаута: apps/api/src/services/ + непокрытые корневые домены API

- **Задача:** todo_sPDPWDQf (закрывает дыру скоупа, зафиксированную S54)
- **Компьютер/репо:** cmp_FsWkXzW4, `marko1olo/dental-crm`, база `origin/main` @ `45d8aca4`
- **Ветка:** `task/s67-apps-api-src-services-api-s54-sPDPWDQf` (создана по назначению координатора, хотя мандат 8an/BRANCH-BAN говорит «только main» — явно перекрыто заданием)
- **Режим:** READ-ONLY (кроме самого досье)
- **Заземление:** GEMINI.md, AGENTS.md, .agents/AGENTS.md прочитаны целиком (47 мандатов, операционный протокол). `PROMT_DOLBEZHKI_VERBATIM.txt` в репо отсутствует (`scratch/swarm/` пуст — промпт живёт на Windows-машине L1, `C:/Users/Admin/Downloads/`); правила роя получены из загруженного файла задания (fl_EnVN58WX) и брифа. Каноны применены из GEMINI.md + брифа.

## Скоуп

- `apps/api/src/services/` — 827 файлов в ~75 подкаталогах (acquiring, aesthetic, backup, biAnalytics, billing, bookingHub, bots, budget, calendar, catalogs, cda, clinicPublicLookupService, clinical, demo, dicom, documents, egisz, finance, imaging, inventory, kkt, medlegal, mdlp, revenue, telegram и др.)
- Корневые каталоги API: `documents/` (45), `ingestion/` (7), `imaging/` (1), `pricelist/` (9), `sampleData/` (32), `telegram/`, `telegramTransportModules/`, `observability/` (4), `money/` (4), `env/` (3), `crypto/` (3), `scripts/` (9), `types/` (2), `text/` (1), `speech/` (47)
- Корневые файлы: `accessGuard.ts`, `audit.ts`, `clinicalAuditService.ts`, `emailTransport.ts`, `maxTransport.ts`, `smsTransport.ts`, `whatsappTransport.ts`, `visitCloseChecklist.ts`, `telegramQr.ts`
- СТОП-ЗОНЫ (аллергии/рецепты/анестезия) не тронуты.

## Метод

Греп-разведка по всем инвариантам канона (`as any`, пустые/тихие catch, `console.log`, NODE_ENV-снифы, setTimeout-симуляции, float-деньги `Number(*Kopecks)`/`/100`/`Math.round` на деньгах, `Math.random`, `x-organization-id`, orgId из body/query, `.catch(() => null/[])`, PII в логах, секреты в коде, демо-гейты), затем пофайловое чтение каждого кандидата с подтверждением контекста. Тесты исключены (домен S34–S37, S63).

## Результат: домен канон-чистый на P0/P1

Ни одного подтверждённого P0/P1 не найдено. Итог по подтверждённым дефектам: **P2: 2, P3: 4**. Ниже — с пруфами.

---

## Подтверждённые дефекты

### P2 — Фабрикация идентичности исследования при отсутствии DICOM UID

- **`apps/api/src/services/dicom/dicomIngestMetadataParser.ts:256-258`**
  ```ts
  const studyInstanceUid = getString("x0020000d") || `generated.study.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const seriesInstanceUid = getString("x0020000e") || `generated.series.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const sopInstanceUid = getString("x00080018") || `generated.sop.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  ```
- **Почему это дефект:** (1) синтезированное значение НЕ конформно формату DICOM UID (только цифры и точки), поэтому оно не может быть выгружено обратно в PACS/КДЦ/ЕГИСЗ и порвёт любую внешнюю сверку; (2) «Study без UID» — это испорченный источник данных: правильное поведение — громкий отказ ингеста с указанием отсутствующего тега, а не выдуманная идентичность (мандаты 8bi «Анти-Враньё I/O», Zero-Buffer: мусор на входе обязан шуметь, а не мимикрировать под валидный). Сейчас три ретрая одного файла получат три разных «UID» и задублируют исследование.
- **Проверка на ложняк:** fallback не помечен ни флагом «восстановлено», ни полем-признаком; используется как обычный UID дальше по пайплайну ингеста.

### P2 — Использование AUTH/JWT-секрета как ключа подписи URL хранилища

- **`apps/api/src/services/labScanDirectUpload.ts:73-79`**
  ```ts
  const configured =
      process.env.AUTH_SECRET ||
      process.env.JWT_SECRET ||
      process.env.STORAGE_SIGNING_SECRET ||
      process.env.LAB_PORTAL_SECRET;
  if (configured) { return configured; }
  ```
- **Почему это дефект:** один секрет используется для двух разных доменов безопасности — аутентификации сессий и подписи прямых upload/download URL лабораторного портала (не тот же ключ в шапке: подделка подписи URL не требует доступа к JWT, но утечка JWT позволяет подделывать подписи хранилища и наоборот; смена одного из секретов незаметно ломает/разлогинивает другой домен). Крипто-гигиена: у каждого протокола свой ключ. Плюс побочный P3: порядок фолбэка означает, что на работающей инсталляции «предназначенный» `STORAGE_SIGNING_SECRET` вообще не будет использован, пока установлен `AUTH_SECRET`.
- **Что хорошо:** в production при отсутствии любого секрета — fail-fast `FATAL_SECURITY_ERROR` (строки 81-86), без моков. Не мок — именно совместное использование.

### P3 — Float-деньги в верификаторе миграции

- **`apps/api/src/scripts/verify-migration-engine.ts:294`** и **`:643`**
  ```ts
  const loadedRubs = loadedPayments.map((p) => Number(p.amountKopecks ?? 0) / 100);
  ```
- **Почему:** `/ 100` float на копейках в скрипте, который сам и есть «проверка корректности миграции денег»: сверка происходит в плавающей точке, то есть верификатор может пропустить расхождение в копейках (ровно тот класс ошибок, против которого мандат 8bm). Это dev-скрипт (не прод-путь), поэтому P3.

### P3 — Числовой тип `amountKopecks` принят как легальный вход в НДФЛ-расчёте

- **`apps/api/src/services/documents/ndflTaxService.ts:350-354`** и **`:527-529`**
  ```ts
  typeof payMeta.amountKopecks === "number"
      ? BigInt(Math.round(payMeta.amountKopecks))
  ```
- **Почему:** union-тип допускает `number`-копейки; при значениях > 2^53 копеек (свыше ~90 млрд ₽ — не достижимо для клиники, поэтому не P2) и для уже «грязных» float-значений происходит тихое `Math.round` вместо громкого отказа (`money/patientDebt.ts` сознательно строит обратное — отвергает нецелые входы). Защитный конверт корректен, но канонически деньги должны приходить только `bigint`.

### P3 — `Math.random` в рабочем суффиксе временных файлов холодного хранилища

- **`apps/api/src/services/imaging/coldMediaOffloadWorker.ts:464`** и **`apps/api/src/services/dicom/DicomStoragePackagingService.ts:86`**: `.hydrate_${Date.now()}_${Math.random()...}.tmp` — энтропия для имени файла, не для тайны; коллизионная надёжность хуже UUIDv7-паттерна, принятого в остальном репо. Косметика.

### P3 (наблюдение, вне моего домена — передать db-скауту/F-потоку)

- **`apps/api/src/db/patientsQueryModules/patientSearchCore.ts:30-32`** (и ещё минимум в `db/settings/types.ts:9`, `db/appointmentsQueryModules/emergencyBookingCheck.ts:6`):
  ```ts
  export function useInMemory(): boolean {
      return process.env.DENTAL_STATE_PERSISTENCE === "off";
  }
  ```
  ~57 вызовов `useInMemory()` переключают прод-слои чтения/записи пациентов на in-memory `sampleData` (fixture-пациенты «Иванова Марина Сергеевна», телефоны `+7 927 111-22-33` — `sampleData/patients.ts:48-87`). Переключатель — не `isDemoShowcaseMode()`, а отдельная env-переменная без проверки на production; при ошибочно заданной переменной в бою основной экран пациентов молча читает fixture. Домен db/ закрыт другим скаутом — не дублирую, фиксирую координацию.

---

## Проверено и признано чистым (ложные срабатывания — чтобы не пережигали)

1. **`as any` / `as unknown as` / `: any`** — 0 вхождений во всём домене (827 файлов services + корневые каталоги). Проверено прямым грепом.
2. **Пустые catch / `.catch(() => null|[])`** — 0. Все 9 найденных `} catch {` (mediaVaultService.ts:174, coldMediaOffloadWorker.ts:221, rfPublicHolidays.ts:35, d4wParser.ts:308, infodentParser.ts:612, ssrfGuard.ts:142, syncConflictResolver.ts:216, callIntelligenceAnalyzer.ts:204, missedCallRescueEngine.ts:52, aiParser.ts:146) прочитаны — каждый содержит явный fallback-выход (return false / throw типизированной ошибки / резервный парсер), т.е. это не класс «тихий catch без лога/throw».
3. **`console.log`** — 2 вхождения, оба не код: комментарий-история (services/clinical/ClinicalRouter.ts:17) и строка справки в env-инструкции (env/requiredEnv.ts:306).
4. **NODE_ENV-снифы** — все вхождения просмотрены: `labScanDirectUpload.ts:83` — fail-fast throw в prod (правильный паттерн); `mdlpOutboxDaemon.ts:84` — двойной гейт (`NODE_ENV !== "production"` И `MDLP_ALLOW_UNSIGNED_SANDBOX=1`) с громким warn перед unsigned-отправкой в песочницу ЦРПТ (корректно); остальные — docs/env-инфраструктура и генерация Dockerfile-текста (bots/BotSourceExporter.ts:243,260 — строковые литералы).
5. **Выдуманные числа вне демо-гейта** — канонический кандидат `digestFormatters.pure.ts:192` (`m.totalRevenue = 284500;` с полным набором `cashRevenue/cardRevenue/sbpRevenue = 42000/186500/56000`) — **легален**: блок целиком под `if (m.totalRevenue === 0 && m.totalAppointments === 0 && input.demoShowcase)`, а `dbUnavailable && !demoShowcase` даёт честную плашку «База данных временно недоступна» вместо цифр. Мандат 8bi соблюдён.
6. **Деньги** — системная арифметика везде `BigInt`-копейки (`formatKopecksDecimalString`, `kopecksToRubles`, cloudKktTypes.ts:6 прямо документирует «zero float / 100»); `Number(*Kopecks)` в хитах — границы адаптеров ККТ (JSON-протоколы провайдеров требуют числа: lifePayAdapter.ts:192, cloudKassirAdapter.ts:193) и отчётные агрегаты в дайджестах — конверт в рубли для отображения, не расчёт.
7. **Tenant-изоляция** — `x-organization-id` как источник истины выпилен (accessGuard.ts:56-62, комментарий прямо называет исторический IDOR); `clinicPublicLookupService.ts` — публичный поиск клиник с агрессивной PII-скраббер-логикой (`publicLookupSafeQuery`: режет ФИО, телефоны, email, даты рождения, пути DICOM из пользовательского запроса). `relaySecurity.ts:54` включает `x-organization-id` лишь в белый список заголовков cloud-relay (передача, не доверие — проверять надо на принимающей стороне relay, вне моего домена).
8. **PII/PHI в логах** — греп по `log.*(phone|fio|fullName|patientName|passport)` — 0; `observability/logger.ts` имеет `DEFAULT_SENSITIVE_REDACT_PATHS` + `redactInlineUrlSecrets` (строки 12, 224-231, 257, 272); telegram staffCockpit имеет отдельный слой `sanitizers.ts` с красакцией врачебной тайны (152-ФЗ/323-ФЗ, строки 1-15).
9. **setTimeout** — все вхождения в services/daemons/websocketBroker/telephony/kkt/fiscal — таймеры повторов, backoff, abort-контроллеры и reconnect, т.е. легитимная асинхронная инфраструктура, не «симуляции действий». Модули import/streaming прямо документируют запрет fake-таймеров (patientImportStream.ts:9).
10. **Секреты в коде** — 0 (паттерны sk_/AKIA/ghp_ и т.п.).
11. **Idempotency** — acquiring-адаптеры (yookassaV3Adapter.ts:263-468, alfaBankAdapter.ts:479) проводят UUIDv7 idempotence key сквозь все платёжные вызовы; в web-хookах и миграциях — те же ключи. Нарушений не найдено.
12. **Вебхуки Telegram** — TelegramMultiTenantSupervisor.ts:277-280 требует webhook secret в режиме webhook (пустой → не выставит webhook).

## Честные ограничения объёма покрытия

Домен ~900 файлов, метод — греп-разведка по инвариантам + пофайловое чтение всех срабатываний и ключевых поверхностей (acquiring, kkt, money, observability, accessGuard, transports, visitCloseChecklist, clinicPublicLookup, demo/sampleData, telegram staffCockpit, dicom ingest). Построчное чтение всех 827 файлов services не выполнялось: чистые грепы по 12 канонам — основание считать остаток низкорисковым, но не доказательство отсутствия дефектов логики (например, ошибки формул внутри чистых функций такой разведкой не ловятся — это домен мутационных тестов S34–S37/S63).

## Рекомендуемая передача

- P2 DICOM UID → фиксер DICOM/ЕГИСЗ-потока (громкий отказ при отсутствии тегов + валидный UID-генератор по DICOM PS3.5 при необходимости).
- P2 лабораторный signing secret → фиксер security-потока (отдельный `STORAGE_SIGNING_SECRET` обязателен).
- Наблюдение `useInMemory()` → координатору для передачи db-скауту (не дублировать).
- P3 пункты — в бэклог рывка чистоты, без срочности.
