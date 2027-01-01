/**
 * scripts/lib/backend-rot-rules.mjs
 *
 * Реальный TypeScript Compiler AST-инквизитор системной гнили бэкенда (`apps/api/src`, `packages/shared/src`).
 * Ловит глубокие баги, к которым слепы регулярки и `tsc`:
 *   - `tx` функция дёргает глобальный `db.*` (self-deadlock узкого пула PG18),
 *   - внешний `fetch()` / `readFileSync()` внутри открытой PG-транзакции,
 *   - `SET session_replication_role = 'replica'` (`42501` в бою на PG18),
 *   - `FOR UPDATE` без `ORDER BY` (дедлоки `40P01`),
 *   - `.toISOString().slice(0, 10)` в роутах/сервисах (сдвиг дат на сутки из-за UTC),
 *   - `NODE_ENV === "test"` обходы авторизации/токенов в боевом коде,
 *   - неограниченные `select().from(...)` на массовых таблицах в роутах (OOM на 4 ГБ ОЗУ),
 *   - `sql.raw(...)` / `query(...)` с интерполяцией `${...}` или `+` (SQLi / краш),
 *   - внешний `fetch()` в API/демонах без `signal:` (таймаута AbortSignal),
 *   - `setInterval()` без `.unref()` (зависание graceful shutdown и тестов),
 *   - float-умножения/деления `* 100` / `/ 100` / `* 0.01` на деньгах вне `money.ts`,
 *   - `.innerJoin(visits/appointments)` в деньгах/ЗП (теряет авансы и возвраты без визита),
 *   - модульные `new Map()` / `new Set()` без `BoundedTtlMap` (утечка RAM на 4 ГБ ОЗУ),
 *   - `try { await db.transaction(...) } catch { return { ok: true } }` (ложный 200 после ROLLBACK),
 *   - [NEW] WS/SMS/Telegram/ККТ сайд-эффекты внутри открытой TX до `onTenantTxCommit`,
 *   - [NEW] прямое чтение `x-organization-id` / `x-clinic-id` / `x-dente-org` из `request.headers` (BOLA),
 *   - [NEW] подозрительный `.limit(1)` подбора пациента/услуги/врача без ID/кода/сортировки,
 *   - [NEW] незапечатанные Zod-схемы `Body`/`Query`/`Payload` без `.strict()`,
 *   - [NEW] `Math.max(0, ...)` на балансах/долгах/выплатах (скрывает отрицательный перенос долга).
 */

import ts from "typescript";
import { scanUnsupportedClinicTzFormat } from "./code-health-ast.mjs";

export const BACKEND_ROT_BASE_RULE_KEYS = [
	"tx_calls_global_db",
	"network_or_sync_io_inside_tx",
	"replica_session_role",
	"for_update_without_order",
	"utc_date_slice_shift",
	"node_env_test_bypass_in_prod",
	"unbounded_select_in_route",
	"raw_sql_string_interpolation",
	"missing_fetch_timeout_abort_signal",
	"set_interval_without_unref",
	"floating_point_money_in_domain",
	"inner_join_drops_optional_visit",
	"unbounded_memory_cache",
	"unhandled_tx_savepoint_fake_200",
	"cascade_delete_in_protected_schema",
	"text_date_column_in_schema",
	"duplicate_format_kopecks_clone",
	"one_arg_evaluate_clinical_access",
	"env_role_or_auth_bypass_in_route",
	"get_route_mutates_state_or_hardware",
	"fetch_manual_content_length_without_duplex",
	"duplicate_escape_like_pattern_clone",
	"crpt_mdlp_bearer_auth",
	"unsupported_clinic_tz_format",
];

/**
 * Новые правила глубокого аудита (Ratchet: не растут вверх, монотонно зачищаются до 0).
 */
export const BACKEND_ROT_MIGRATION_RULE_KEYS = [
	"post_commit_side_effect_inside_tx",
	"unvalidated_org_header_in_prod",
	"silent_limit_one_entity_fallback",
	"unsealed_mutation_zod_schema",
	"zero_clamp_hides_negative_balance",
	"unvalidated_req_input_cast",
	"drizzle_for_update_without_order",
	"savepoint_catch_returns_ok",
	"parent_table_for_update_without_delete",
	"cyrillic_ascii_word_boundary",
	"cyrillic_followed_by_ascii_word_class",
	"hardcoded_fiscal_owner_or_tax_system",
];

export const BACKEND_ROT_RULE_KEYS = [
	...BACKEND_ROT_BASE_RULE_KEYS,
	...BACKEND_ROT_MIGRATION_RULE_KEYS,
];

export const BACKEND_ROT_GUIDANCE = {
	tx_calls_global_db:
		"[ЧТО НАРУШЕНО] Внутри функции/транзакции с параметром `tx` вызван глобальный `db.*`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] На узком пуле PG18 (5-10 коннектов под 5400 RPM HDD) открытие второго соединения внутри удерживаемой TX гарантирует self-deadlock и зависание всей клиники. -> " +
		"[КАК ЧИНИТЬ] Передавай и используй строго локальный хендл `tx.*` во всех вызовах внутри транзакции.",
	network_or_sync_io_inside_tx:
		"[ЧТО НАРУШЕНО] Внутри открытой PG-транзакции (`db.transaction`/`withTenantWriteCtx`/`withTenantReadCtx`) выполняется внешний `fetch()` или синхронный `readFileSync()`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] При задержке LLM/ОФД/Telegram коннект PG18 висит открытым и удерживает строчные блокировки, выедая весь пул (5 слотов) и роняя кассу с расписанием. -> " +
		"[КАК ЧИНИТЬ] Переведи маршрут на `defineStreamRoute` с короткими `runReadTx()` / `runWriteTx()` строго ДО и ПОСЛЕ сетевого/файлового I/O.",
	replica_session_role:
		"[ЧТО НАРУШЕНО] В SQL-строке используется `SET session_replication_role = 'replica'`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В боевой PG18 роль приложения не является `SUPERUSER`, поэтому команда мгновенно падает с `42501 permission denied`, срывая DR-восстановление клиники. -> " +
		"[КАК ЧИНИТЬ] Используй топологический порядок таблиц из `schemaBackupRegistry.ts` и 2-проходные `deferredNullableColumns`.",
	for_update_without_order:
		"[ЧТО НАРУШЕНО] Блокировка `SELECT ... FOR UPDATE` написана без `ORDER BY`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] При одновременной записи/оплате из двух кабинетов строки блокируются в разном порядке, вызывая `40P01 deadlock detected` и откат чека/записи. -> " +
		"[КАК ЧИНИТЬ] Добавь детерминированный `ORDER BY id ASC` строго перед `FOR UPDATE`.",
	utc_date_slice_shift:
		"[ЧТО НАРУШЕНО] Использование `.toISOString().slice(0, 10)` или `.split('T')[0]` в роуте/сервисе. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В часовых поясах РФ (+03..+12, например Владивосток +10) ночные/утренние записи, смены кассы и Z-отчёты сдвигаются на прошлые сутки по UTC! -> " +
		"[КАК ЧИНИТЬ] Форматируй календарные ключи строго в `clinics.timezone` через `formatDateIsoInTimeZone` из `@dental/shared`.",
	node_env_test_bypass_in_prod:
		"[ЧТО НАРУШЕНО] Боевой роут/сервис/демон проверяет `process.env.NODE_ENV === 'test'` для обхода проверки токена, подписи или BOLA. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Смешивает тестовый бэкдор с продакшен-кодом; малейший сбой env или сборки открывает неаутентифицированный доступ к медкартам и кассе. -> " +
		"[КАК ЧИНИТЬ] Удали `NODE_ENV === 'test'` из боевого кода и внедряй тестовые транспорты/секреты строго через явный DI при регистрации роута.",
	unbounded_select_in_route:
		"[ЧТО НАРУШЕНО] В роуте массовая таблица (patients/appointments/invoices/payments/visits/...) выбирается без `.where(...)` и без `.limit(...)`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] За 1-5 лет работы клиники таблица вырастает до 150 000+ строк; выборка без лимита вызывает OOM на 4 ГБ ОЗУ и убивает процесс Node.js. -> " +
		"[КАК ЧИНИТЬ] Обязательно фильтруй по тенанту (`.where`) и добавляй keyset-пагинацию + `.limit(...)`.",
	raw_sql_string_interpolation:
		"[ЧТО НАРУШЕНО] Динамическая интерполяция `${...}` или конкатенация `+` внутри `sql.raw()` / `pool.query()` / `client.query()`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Прямая дыра SQL-инъекции (утечка базы ПДн по 152-ФЗ, уничтожение таблиц) или падение синтаксиса на кавычках в ФИО пациента. -> " +
		"[КАК ЧИНИТЬ] Используй строго параметризованный `sql` тег Drizzle или позиционные параметры `$1, $2`.",
	missing_fetch_timeout_abort_signal:
		"[ЧТО НАРУШЕНО] Внешний вызов `fetch(...)` без `signal` (`AbortSignal.timeout(...)` или `controller.signal`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] При падении или «зависании» внешнего шлюза (ЕГИСЗ, МДЛП, Сбер, Telegram, LLM) обработчик Fastify зависает навечно и исчерпывает сокеты/память. -> " +
		"[КАК ЧИНИТЬ] Передавай `{ signal: AbortSignal.timeout(10_000) }` (или явный `AbortController` с очисткой в `finally`).",
	set_interval_without_unref:
		"[ЧТО НАРУШЕНО] Фоновый `setInterval(...)` не вызывает `.unref()`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Активный таймер удерживает Node.js event loop, из-за чего ломается graceful shutdown сервера и зависают автотесты до убийства по SIGKILL. -> " +
		"[КАК ЧИНИТЬ] Сохрани handle таймера и вызови `timer.unref()` (плюс `clearInterval` при остановке).",
	floating_point_money_in_domain:
		"[ЧТО НАРУШЕНО] Ручная IEEE-754 float-арифметика денег (`* 100` / `/ 100` / `* 0.01`) в финансовом домене. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Погрешность float (0.1 + 0.2 !== 0.3) рвёт баланс кассы, даёт копеечные расхождения в чеках 54-ФЗ и актах 1С/ДМС. -> " +
		"[КАК ЧИНИТЬ] Храни и считай всё в целочисленных `*Kopecks` (`BIGINT`) через функции `@dental/shared/src/money.ts` (`rublesToKopecks`, `kopecksToNumericString`, `percentageOfKopecks`).",
	inner_join_drops_optional_visit:
		"[ЧТО НАРУШЕНО] В финансовом/зарплатном расчёте стоит `.innerJoin(visits)` или `.innerJoin(appointments)`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Авансы, возвраты без визита или прямые чеки теряют связь при `INNER JOIN` и молча выпадают из расчёта зарплаты врача и отчёта P&L. -> " +
		"[КАК ЧИНИТЬ] Замени `.innerJoin(...)` на `.leftJoin(...)` с корректной обработкой `null`.",
	unbounded_memory_cache:
		"[ЧТО НАРУШЕНО] Модульный `new Map()` / `new Set()` на уровне файла без ограничения размера и TTL (`BoundedTtlMap`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] На локальном ПК с 4 ГБ ОЗУ за недели аптайма кэш бесконтрольно раздувает V8 heap и роняет сервер клиники по OOM. -> " +
		"[КАК ЧИНИТЬ] Замени на `new BoundedTtlMap({ maxEntries, ttlMs })` из `apps/api/src/lib/boundedTtlMap.ts`.",
	unhandled_tx_savepoint_fake_200:
		"[ЧТО НАРУШЕНО] Перехват ошибки снаружи `db.transaction()` / `withTenantWriteCtx()` с возвратом `{ ok: true }` или `reply.send()`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] PostgreSQL уже откатил транзакцию! Возврат 200 OK обманывает врача/кассира, что оплата или протокол сохранены, хотя в БД данных нет. -> " +
		"[КАК ЧИНИТЬ] Оборачивай опциональные подшаги строго в `withSavepoint(tx, ...)` ВНУТРИ родительской транзакции; внешнюю ошибку TX отдавай как `4xx/5xx`.",
	cascade_delete_in_protected_schema:
		"[ЧТО НАРУШЕНО] В Drizzle-схеме (`apps/api/src/db/schema/**`) объявлен неаннотированный `onDelete: \"cascade\"` либо `cascade` в защищённой финансовой/клинической/юридической таблице (402-ФЗ/54-ФЗ/323-ФЗ/63-ФЗ/152-ФЗ). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Физическое удаление родителя каскадно уничтожает чеки ККТ, платежи, протоколы ЭМК, рецепты, электронные подписи, аудит-логи или аллергии пациента — невосстановимое нарушение закона. -> " +
		"[КАК ЧИНИТЬ] Используй `{ onDelete: \"restrict\" }` (или `\"set null\"` для опциональных audit-ссылок) и мягкую архивацию (`archivedAt`). Для чисто эфемерных сессий/кэшей/токенов явно документируй `// SAFE CASCADE: <причина>`.",
	text_date_column_in_schema:
		"[ЧТО НАРУШЕНО] В Drizzle-схеме БД колонка даты/момента времени (`*_date`, `birth_date`, `date_iso`, `*_issued_at`) объявлена через `text(...)` вместо нативного PG `date(..., { mode: \"string\" })` или `timestamp(..., { withTimezone: true })`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Текстовые даты ломают диапазонные индексы, лексикографическую сортировку (`15.04.2024` vs `2025-01-15`) и пропускают невалидные даты вроде `2026-02-31`. -> " +
		"[КАК ЧИНИТЬ] Для календарных дат используй `date(\"col\", { mode: \"string\" })`, для моментов времени — `timestamp(\"col\", { withTimezone: true })`.",
	duplicate_format_kopecks_clone:
		"[ЧТО НАРУШЕНО] Объявление `(export )?(function|const) formatKopecks*` вне канонического SSOT (`packages/shared/src/money.ts`, `apps/api/src/lib/moneyBigint.ts`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Дубли форматтеров денег расходится по семантике, протаскивают IEEE-754 float `/ 100` (`Number(bigint)`) с потерей копеек на больших суммах и зануляют отрицательные балансы (MINE-45 / Мандаты 8bf, 8bm). -> " +
		"[КАК ЧИНИТЬ] Удали клон и используй прямой импорт или чистый ES-реэкспорт `export { ... } from \"@dental/shared\"` / `\"../../lib/moneyBigint.js\"`.",
	one_arg_evaluate_clinical_access:
		"[ЧТО НАРУШЕНО] Вызов `evaluateClinicalAccess(...)` с 1 аргументом (без 2-го контекста/действия/организации) в `apps/api/src/routes/`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Неполный вызов RBAC-гарда обходит проверку прав по роли/действию и открывает BOLA/эскалацию привилегий. -> " +
		"[КАК ЧИНИТЬ] Передавай оба обязательных аргумента (`principal`/`role` и `action`/`context`) либо используй `permission` в `routeFactories.ts`.",
	env_role_or_auth_bypass_in_route:
		"[ЧТО НАРУШЕНО] Подмена клинической роли или флага верификации через `process.env.*` внутри боевого роута (`apps/api/src/routes/`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Любой env-флаг вроде `DENTAL_STATE_PERSISTENCE === 'off' ? 'doctor'` превращает прод-роут в бэкдор без авторизации. -> " +
		"[КАК ЧИНИТЬ] Удали env-подмену роли из боевого роута; передавай тестовые политики строго через явный DI.",
	get_route_mutates_state_or_hardware:
		"[ЧТО НАРУШЕНО] `GET`-маршрут (`defineTenantQuery` / `app.get`) вызывает мутацию БД (`tx/db.insert|update|delete`) или аппаратный/внешний сайд-эффект (`printXReport`, `printZReport`, `printFiscalReceipt`, `openCashDrawer`, `sendSms`, `sendTelegram*`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Повторный GET, префетч браузера или ретрай прокси печатает лишние фискальные чеки, открывает денежный ящик, шлёт дубли SMS или ломает read-only транзакцию PG18. -> " +
		"[КАК ЧИНИТЬ] Перенеси мутирующее или аппаратное действие в `POST`-маршрут на `defineTenantMutation` с `Idempotency-Key`.",

	post_commit_side_effect_inside_tx:
		"[ЧТО НАРУШЕНО] Вызов WebSocket broadcast (`wsBroker.*`), SMS (`sendSms*`), Telegram (`sendTelegram*`) или печати чека ККТ (`printFiscalReceipt`) прямо внутри открытой транзакции PG (`db.transaction`, `withTenantWriteCtx`, `defineTenantMutation`, функции с `tx`) без обёртки `onTenantTxCommit`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Если транзакция откатится на следующем шаге или пойдёт на retry при `40P01`/`40001`, клиенты получат фантомный WebSocket-сигнал, пациенту улетит ложная SMS/Telegram, а ККТ пробьёт призрачный фискальный чек при пустой БД! Плюс внешний сетевой вызов держит коннект PG18 на HDD. -> " +
		"[КАК ЧИНИТЬ] Шаг 1: оберни WS/инвалидацию строго в `onTenantTxCommit(() => { ... })` из `db/rls.ts`. Шаг 2: сетевые вызовы SMS/Telegram/ККТ вынеси полностью наружу ПОСЛЕ завершения `withTenantWriteCtx()` / `runWriteTx()`.",

	unvalidated_org_header_in_prod:
		"[ЧТО НАРУШЕНО] Прямое чтение недоверенного HTTP-заголовка `request.headers['x-organization-id']` / `'x-clinic-id'` / `'x-dente-org'` в боевом роуте/сервисе мимо подписанного токена (`unifiedAuthPerimeter` / `identity.ts`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Классическая BOLA/IDOR-дыра: злоумышленник подставляет чужой UUID в заголовок `x-organization-id` и читает/меняет медкарты, финансы и настройки чужой клиники в обход токена и 152-ФЗ! -> " +
		"[КАК ЧИНИТЬ] Шаг 1: удали чтение `request.headers['x-organization-id'/'x-clinic-id'/'x-dente-org']` из роута/сервиса. Шаг 2: бери `organizationId` строго из `principal.organizationId` (`defineTenantQuery`/`defineTenantMutation`) или `requireVerifiedPrincipal`, а филиал `clinicId` сверяй в БД по `organizationId`.",

	silent_limit_one_entity_fallback:
		"[ЧТО НАРУШЕНО] Подозрительный запрос `.from(patients | users | serviceCatalogItems | services)...limit(1)` без явного фильтра по ID/коду/телефону/логину (и без `orderBy` для выбора единственной записи). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Тихий автоподбор `.limit(1)` при отсутствующем ID молча привязывает CITO-тревогу, рецепт, приём или платёж к ПЕРВОМУ ПОПАВШЕМУСЯ пациенту, врачу или услуге в клинике! Это прямая клиническая и финансовая катастрофа. -> " +
		"[КАК ЧИНИТЬ] Шаг 1: убери слепой `.limit(1)` без идентификатора. Шаг 2: требуй явный `patientId`/`doctorId`/`serviceId` или возвращай честный `404` / `null` / Empty State (а для дефолта соло-врача фиксируй детерминированный `orderBy(asc(...))` и явный доменный профиль).",

	unsealed_mutation_zod_schema:
		"[ЧТО НАРУШЕНО] Zod-схема запроса/мутации (`*BodySchema`, `*QuerySchema`, `*PayloadSchema`, `bodySchema`, `querySchema`) объявлена через `z.object({...})` без `.strict()`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Без `.strict()` Zod по умолчанию тихо отбрасывает лишние поля или пропускает их при смене режима: клиент может слать `organizationId`, `isAdmin`, `priceKopecks: 1`, `role: 'owner'` или опечатанные ключи (`amountKop` вместо `amountKopecks`) и получать `200 OK`, маскируя рассинхрон контракта! -> " +
		"[КАК ЧИНИТЬ] Шаг 1: добавь `.strict()` в конец цепочки `z.object({...}).strict()`. Шаг 2: для легитимных внешних вебхуков с произвольным payload явно задокументируй `.passthrough()` или перечисли точный белый список полей с `.strict()`.",

	zero_clamp_hides_negative_balance:
		"[ЧТО НАРУШЕНО] В финансовом/зарплатном/балансовом модуле используется `Math.max(0, ...)` поверх вычисляемого баланса, выплаты, долга или переноса (`balance`, `payout`, `debt`, `carryOver`, `netKop`) без учёта отрицательного остатка. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] При возврате оплаты в следующем периоде у врача возникает отрицательный баланс (долг клинике). `Math.max(0, payout)` молча превращает минус в `0 ₽` и прощает долг, разрушая леджер ЗП IDENT и баланс семьи/депозита! -> " +
		"[КАК ЧИНИТЬ] Шаг 1: убери слепой `Math.max(0, ...)` и храни честный знаковый `signedBalanceKopecks` / `priorDebtCarryOverKop`. Шаг 2: для выплаты «на руки» явно разделяй `mainPayoutKop = Math.max(0, signed)` и `negativeCarryOverKop = signed < 0 ? -signed : 0`, либо бросай ошибку недостаточности средств до обновления баланса.",

	unvalidated_req_input_cast:
		"[ЧТО НАРУШЕНО] Слепое приведение типа `request.body as T` / `request.params as T` / `request.query as T` или `JSON.parse(...) as T` на невалидированной границе HTTP/файлового ввода без Zod-парсера (Мандат 8be / 8bo). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Клиент или злоумышленник может передать в `params`/`query`/`body` массив вместо строки, `undefined`, отрицательную сумму, NaN или чужие поля, и TypeScript `as T` молча пропустит их в SQL/деньги с падением `500` или порчей данных в PG18! -> " +
		"[КАК ЧИНИТЬ] Шаг 1: опиши строгую `.strict()` Zod-схему (`bodySchema`/`querySchema`/`paramsSchema`) в контракте маршрута (`defineTenantQuery`/`defineTenantMutation`) или вызови `Schema.safeParse(...)`. Шаг 2: используй исключительно провалидированные данные `.data`, а при ошибке возвращай `400/422`.",

	drizzle_for_update_without_order:
		"[ЧТО НАРУШЕНО] Блокировка Drizzle `.for('update')` / `.for('no key update')` вызвана без `.orderBy(...)` в цепочке запроса. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] При многострочной блокировке (`inArray`, выборка смен/очереди/позиций) два параллельных запроса в клинике берут строки в разном порядке и мгновенно ловят взаимную блокировку PG `40P01 deadlock detected` с откатом чека или списания. -> " +
		"[КАК ЧИНИТЬ] Добавь детерминированный `.orderBy(asc(table.id))` перед `.for('update')`.",

	savepoint_catch_returns_ok:
		"[ЧТО НАРУШЕНО] `try { await withSavepoint(...) } catch { return reply.code(2xx).send({ ok: true }) }` возвращает успешный HTTP 2xx после ошибки/отката DB-подтранзакции (часто подменяя БД временным in-memory фолбэком). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] После рестарта или на другом воркере данные исчезают (амнезия медкарт/диалогов), а врач видит зелёный `200/201 OK` при потерянной записи в PG18! -> " +
		"[КАК ЧИНИТЬ] Не подменяй упавшую БД in-memory фантомами с 2xx; сохраняй в PG18 внутри транзакции либо честно возвращай `500/503` и кнопку повтора.",

	parent_table_for_update_without_delete:
		"[ЧТО НАРУШЕНО] На родительской таблице (`organizations`/`users`/`patients`/`chairs`) вызван `.for('update')` без `DELETE` этой же таблицы в текущей функции/TX. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Строгий `FOR UPDATE` конфликтует с `FOR KEY SHARE`, который PG18 автоматически берёт на FK-ссылках (`audit_events`, `appointments`, `visits`), вызывая `40P01 deadlock detected` (прецедент `appointmentValidationHelpers.ts` и `c2aea104f6`). -> " +
		"[КАК ЧИНИТЬ] Если ключ строки не меняется и DELETE не выполняется, замени `.for('update')` на `.for('no key update')`. В ветках с реальным `DELETE` оставь `.for('update')`!",

	cyrillic_ascii_word_boundary:
		"[ЧТО НАРУШЕНО] В JS-регулярном выражении рядом с кириллицей используется ASCII-граница слова `\\b` (`/\\b[А-Яа-яЁё]/` или `/[А-Яа-яЁё]\\b/`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В JavaScript `\\b` считает словом только ASCII `[A-Za-z0-9_]` — для кириллицы оно МОЛЧА НЕ РАБОТАЕТ! Из-за этого прод-правила маскирования 152-ФЗ (`aiPrivacyFirewall.ts`), врачебной тайны (`ВИЧ`/`СПИД`/`МКБ`), паспортов и детекторов красных флагов пропускают совпадения! -> " +
		"[КАК ЧИНИТЬ] Замени `\\b` на Unicode-границы `(?<![А-Яа-яЁёA-Za-z0-9_])` и `(?![А-Яа-яЁёA-Za-z0-9_])` (или `(?<![\\p{L}\\p{N}_])` с флагом `u`).",
	cyrillic_followed_by_ascii_word_class:
		"[ЧТО НАРУШЕНО] В JS-регулярном выражении сразу после кириллицы используется ASCII-класс `\\w` или `\\W` (например `/чувствительн\\w+/`, `/сним\\w*/`, `/аллергическ\\w*/`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В JavaScript `\\w` соответствует ТОЛЬКО `[A-Za-z0-9_]` (даже с флагом `/u`!) и НЕ матчит кириллические окончания! Из-за этого правила 152-ФЗ (`webPushService.ts:25` — `сним\\w*`, `удалени\\w*`), прайс-парсера (`textNormalizers.ts`), авто-сопоставления протоколов и парсера аллергий молча пропускают русские словоформы! -> " +
		"[КАК ЧИНИТЬ] Замени `\\w` на `\\p{L}` (или `[А-Яа-яЁё]`) и обязательно добавь флаг `/u`.",
	fetch_manual_content_length_without_duplex:
		"[ЧТО НАРУШЕНО] В вызове `fetch(...)` / `globalThis.fetch(...)` / `withFetchTimeout(...)` вручную задаётся заголовок `Content-Length` (`content-length`) без `duplex: \"half\"`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В Node 24 / `undici@8.5.0` ручной `Content-Length` внутри `fetch()` с `Buffer`/`Uint8Array`/строковым телом падает с `UND_ERR_INVALID_ARG` (\"invalid content-length header\"), а моки `globalThis.fetch` в юнит-тестах это скрывают (прод-баг `fb14f040c3`: `s3VaultAdapter.ts`, `webPushService.ts`)! -> " +
		"[КАК ЧИНИТЬ] Удали ручной `Content-Length` для `Buffer`/`Uint8Array`/строки (undici вычислит его сам), либо для потокового `ReadableStream` явно задай `duplex: \"half\"`.",
	duplicate_escape_like_pattern_clone:
		"[ЧТО НАРУШЕНО] Объявление локальной копии `function escapeLikePattern` / `const escapeLikePattern = ...` вне канонического SSOT (`apps/api/src/lib/sqlLike.ts`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Дубли экранирования LIKE/ILIKE разъезжаются по обработке `\\`, `%`, `_`, открывая wildcard-DoS или битый поиск пациентов/услуг (Мандат 8bf). -> " +
		"[КАК ЧИНИТЬ] Удали локальную копию и импортируй `escapeLikePattern` из `apps/api/src/lib/sqlLike.ts`.",
	hardcoded_fiscal_owner_or_tax_system:
		"[ЧТО НАРУШЕНО] В прод-роуте/сервисе (`apps/api/src/routes/**`, `apps/api/src/services/**`) захардкожено `fiscalizationOwner: \"local_kkt\"` или `taxSystem: \"usn_income\"`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Клиники на ОСНО, УСН «Доходы-Расходы» или облачной ККТ эквайера получают неверный фискальный режим и налоговую систему в чеке. -> " +
		"[КАК ЧИНИТЬ] Получай оба параметра из настроек организации через `resolveAcquiringFiscalTaxationInTx(...)` (`fiscalTaxation.ts`), а не литералом в коде.",
	vault_secret_key_split_brain:
		"[ЧТО НАРУШЕНО] Ключ секрета сейфа (`secretKey` в UI или литеральный `resolveOperationalVaultSecret(orgId, \"...\")` в API) не имеет читателя в API или не объявлен в `SETTINGS_REGISTRY` (`packages/shared/src/settings/domains/`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Форма настроек сохраняет секрет под одним ключом, а бэкенд/тестер читает другой (прецедент DaData split-brain) — интеграция молча остаётся сломанной. -> " +
		"[КАК ЧИНИТЬ] Объяви канонический ключ в `packages/shared/src/settings/domains/` и используй один и тот же ключ в UI, тестере и боевом читателе API.",
	crpt_mdlp_bearer_auth:
		"[ЧТО НАРУШЕНО] В облачном запросе ЦРПТ МДЛП (`api.mdlp.crpt.ru` / `mdlp*`) отправляется заголовок `Authorization: Bearer ...`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Облачный шлюз ЦРПТ «Честный Знак» требует схему `Authorization: token <token>` — при `Bearer` все выбытия Схемы 531/10531 падают с `401 Unauthorized` (прецедент `mdlpOutboxDaemon.ts:184`, исправлен в `2e066974ac`). -> " +
		"[КАК ЧИНИТЬ] Замени `Authorization: \\`Bearer ${token}\\`` на `Authorization: \\`token ${token}\\`` (локальный LAN РВ `mdlp_lan_rv` не затрагивается).",
	unsupported_clinic_tz_format:
		"[ЧТО НАРУШЕНО] В `formatInClinicTz(instant, tz, pattern)` передан литеральный 3-й аргумент вне `ClinicDateFormatPattern`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] `switch (pattern)` в `packages/shared/src/time/clinicTime.ts` не содержит `default:` и молча возвращает `undefined` (например `\"DD.MM HH:mm\"` → `\"Начат undefined\"`). -> " +
		"[КАК ЧИНИТЬ] Используй один из 7 форматов (`YYYY-MM-DD`, `DD.MM.YYYY`, `HH:mm`, `HH:mm:ss`, `DD.MM.YYYY HH:mm`, `YYYY-MM-DD HH:mm`, `ISO_LOCAL`) или `getClinicWallClockParts`.",
	acquiring_amount_silent_zero_fallback:
		"[ЧТО НАРУШЕНО] В адаптере эквайринга (`apps/api/src/services/acquiring/*.ts`) результат `readBigIntProp(..., \"amount\"|\"amountTiyn\"|\"amount_received\"|\"amount_total\"|\"Amount\")` или `readYookassaAmountKopecks(..., \"amount\")` молча подменяется `?? 0n`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Битый или неполный ответ/вебхук банка превращается в нулевой платёж `0n` вместо честного fail-closed `ACQUIRING_INVALID_RESPONSE` / `ACQUIRING_AMOUNT_MISMATCH` (ловили вручную в 6+1 адаптерах!). -> " +
		"[КАК ЧИНИТЬ] Проверь `parsed === undefined || parsed < 0n` (и `=== 0n` для оплаченных/возвращённых статусов) и бросай `AcquiringGatewayError` / `AcquiringWebhookVerificationError`.",
	eq_uuid_col_unvalidated_non_uuid:
		"[ЧТО НАРУШЕНО] В Drizzle `eq(<table.uuidCol>, <expr>)` передаётся не-UUID литерал, интерполяция/конкатенация строк, fallback `?? \"\"`/`|| \"...\"` либо невалидированный ID из каталога/сида (`DEFAULT_*`, `*SEEDS`, `*LINKS`, `link.*`, `seed.*`, `mat.*`) без проверки `UUID_REGEX.test(...)` / `isUuid(...)`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] PostgreSQL 18 мгновенно падает с `22P02 invalid input syntax for type uuid` (живой прод-краш в `procedureBomDefaultFallback.ts:80-90` на `\"mat-rvg-sensor-sleeve\"`), роняя списание/приём/поиск! -> " +
		"[КАК ЧИНИТЬ] Перед `eq(table.id, val)` проверь `UUID_REGEX.test(val)` (и если `false` — ищи по имени/коду или пропускай условие) либо сужай переменную локальным `if (!id) continue;` вместо `id ?? \"\"`.",
	tenant_mutation_returns_4xx_or_catches:
		"[ЧТО НАРУШЕНО] Внутри `defineTenantMutation` (`handler`/`execute`, не `onHandlerError`) перехвачен `catch` с `reply.code/status(4xx|5xx)` либо прямой `return reply.code/status(400|404|422)`. -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] Возврат ответа вместо `throw` фиксирует (`COMMIT`) все частичные записи `tx` до ошибки, а `idempotencyStorageEngine.ts:44-53` НЕ выселяет `400/404/422` и навсегда кэширует отравленный ответ в `idempotency_keys`! -> " +
		"[КАК ЧИНИТЬ] Выбрасывай доменную ошибку из `handler`/`execute` и отвечай клиенту строго в `spec.onHandlerError` (вызывается ПОСЛЕ `ROLLBACK` и очистки кэша). Для редкой намеренной фиксации статуса ошибки (напр. `yandexCalendar.ts`) добавь `// dente-allow-tx-reply: <причина>`.",
	one_chair_conflated_with_solo_doctor:
		"[ЧТО НАРУШЕНО] Условие прав/логики приравнивает масштаб `one_chair` (1 кресло, DEFAULT_CLINIC_MODE!) к владельцу-практику `solo_doctor` (`solo_doctor || one_chair`). -> " +
		"[ПОЧЕМУ СМЕРТЕЛЬНО В БОЮ] В клинике на 1 кресло может работать наёмный врач по сменам; приравнивание `one_chair` к `solo_doctor` открывает ему P&L, маркетинг, финансы и настройки владельца (Audit27 P0 RBAC). -> " +
		"[КАК ЧИНИТЬ] Проверяй права строго по `clinicMode === \"solo_doctor\"` / `isSoloDoctor` и `PERMISSIONS`. Для чистых UI-бейджей масштаба добавь `// dente-allow-one-chair-scale: <причина>`.",
};

function hasTxParameter(node) {
	if (!("parameters" in node) || !Array.isArray(node.parameters)) return false;
	return node.parameters.some((p) => {
		if (ts.isIdentifier(p.name) && p.name.text === "tx") return true;
		if (ts.isObjectBindingPattern(p.name)) {
			return p.name.elements.some((el) => ts.isIdentifier(el.name) && el.name.text === "tx");
		}
		return false;
	});
}

function getChainText(expr) {
	return expr.getText ? expr.getText().replace(/\s+/g, " ") : "";
}

function getSqlStringLiteralText(node) {
	if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
		return node.text;
	}
	if (ts.isTemplateExpression(node)) {
		return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(" ${...} ");
	}
	return null;
}

const PARENT_LOCK_TABLES = new Set(["organizations", "users", "patients", "chairs"]);
const MULTI_ROW_TABLES_RE = /\b(?:patients|appointments|invoices|payments|labOrders|dentalLabOrders|visits|auditLogs|smsMessages|telephonyCalls)\b/;
const TX_WRAPPER_NAMES = new Set(["transaction", "withTenantWriteCtx", "withTenantReadCtx", "runReadTx", "runWriteTx"]);
const STRICT_TX_MUTATION_WRAPPERS = new Set(["transaction", "withTenantWriteCtx", "withTenantCtx", "runWriteTx", "withSavepoint", "executeIdempotentMutationTx"]);
const POST_COMMIT_SAFE_NAMES = new Set(["onTenantTxCommit", "runDetachedInTenantCtx"]);
const MONEY_DOMAIN_PATH_RE = /\/(?:billing|payroll|payments|cashbox|invoices|finance|lab)\//i;
const BALANCE_CLAMP_DOMAIN_PATH_RE = /\/(?:payroll|balance|ledger|settlement|wallet|refund|cashbox|finance|billing|money)\//i;
const MONEY_VAR_RE = /(?:rub|kop|kopecks|price|amount|total|pay|sum|balance|fee|salary|cash|cost|advance|refund|revenue|cents)/i;
const ORG_HEADER_AUTH_EXEMPT_RE = /\/security\/(?:identity|unifiedAuthPerimeter|accessGuard|bypass)|(?:^|\/)accessGuard\.ts$|(?:^|\/)corsAndSecurity\.ts$/;
const PROTECTED_RESTRICT_SCHEMA_RE =
	/\/db\/schema\/(?:v3F1F2FiscalAndFleet\.ts|outpatientCore\.ts|documents\.ts|clinical\/documents\/egiszSyncSchema\.ts|clinical\/documents\/prescriptionsAndDrugsSchema\.ts|clinical\/visitsSchema\.ts|clinical\/clinicalRulesModules\/clinicalProtocolsTables\.ts|clinical\/clinicalRulesModules\/clinicalStopFactorsTables\.ts|clinical\/treatmentPlans\/treatmentPlansTable\.ts|clinical\/treatmentPlans\/treatmentPlanItemsTable\.ts|billingModules\/billingPaymentsAndFiscalSchema\.ts|billingModules\/billingInvoicesSchema\.ts|patientsSchema\/loyaltyModules\/loyaltyBonusesTable\.ts|patientsSchema\/loyaltyModules\/referralsAndCertificatesTable\.ts|patientsSchema\/loyaltyModules\/familyGroupsTable\.ts|patientsSchema\/patientMedicalData\.ts|patientsSchema\/patientDuplicateDecisionsTable\.ts|inventory\/inventorySupplierInvoicesTable\.ts|inventory\/inventoryTechCardsTable\.ts|inventory\/inventoryTransactionsTable\.ts|bankStatementsTables\.ts|dmsClaimsRegistry\.ts|commerceMlTables\.ts|communications\/messagesSchema\.ts|warranties\.ts|treatmentConsumables\.ts|periodontogram\.ts|medlegalL2L3\.ts|medlegalL4L6\.ts|supplyEdo\.ts|v3AestheticOrthoPerio\.ts|v3DigitalDentistry3d\.ts|implantsAndOrtho\.ts|labExchange\.ts|imaging\.ts|sanpin\.ts|network\.ts|v3b4AggregatorsAndCis\.ts|r4r5LoyaltyAndCalls\.ts|licensing\.ts|sec6Dlp\.ts|v3b5FleetAndOpenPlatform\.ts)$/;
const SYNC_W21_STOPZONE_EXEMPT_RE = /\/db\/schema\/sync\.ts$/;
const SAFE_CASCADE_COMMENT_RE = /\/\/\s*SAFE\s+CASCADE\s*:\s*\S.{4,}/;
const SCHEMA_DATE_COL_NAME_RE =
	/(?:^|_)(?:birth_date|payer_birth_date|patient_birth_date|dicom_birth_date|study_date|invoice_date|document_date|service_date|issue_date|due_date|expiry_date|expiration_date|appointment_date|spent_today_date|reconciliation_act_date|expected_loading_date|curator_next_contact_date|date_iso|period_start|period_end|valid_from|valid_until|fiscal_receipt_issued_at|medical_license_issued_at)$/;

function insideFn(node) {
	let p = node.parent;
	while (p) {
		if (ts.isFunctionLike(p)) return true;
		p = p.parent;
	}
	return false;
}

function getEnclosingFunctionText(node, sf, outermost = false) {
	let p = node.parent;
	let matched = null;
	while (p) {
		if (ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isArrowFunction(p) || ts.isMethodDeclaration(p)) {
			matched = p;
			if (!outermost) break;
		}
		p = p.parent;
	}
	return matched ? matched.getText(sf) : sf.getText();
}

/**
 * Inspects a single backend `.ts` / `.js` file via TypeScript Compiler AST.
 */
export function scanBackendRotAst(filePath, content) {
	const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const normPath = filePath.replace(/\\/g, "/");
	const isRouteOrService = /\/(?:routes|services|daemons|ai|integrations|security)\//.test(normPath);
	const isUtcDatePath = isRouteOrService || /\/db\//.test(normPath);
	const isRouteFile = /\/routes\//.test(normPath);
	const isMoneyDomain = MONEY_DOMAIN_PATH_RE.test(normPath) && !/(?:money|kopecks)[^/]*\.[cm]?[jt]s$/i.test(normPath);
	const isBalanceClampDomain = BALANCE_CLAMP_DOMAIN_PATH_RE.test(normPath) && !/(?:money|kopecks)[^/]*\.[cm]?[jt]s$/i.test(normPath);
	const isOrgHeaderExempt = ORG_HEADER_AUTH_EXEMPT_RE.test(normPath);
	const isDemoSeederFile = /\/services\/demo\/|SeedDb\.ts$/i.test(normPath);
	const isProtectedRestrictSchema = PROTECTED_RESTRICT_SCHEMA_RE.test(normPath);
	const isDbSchemaFile = /\/db\/schema\/.+\.ts$/.test(normPath);
	const isSyncStopZoneExempt = SYNC_W21_STOPZONE_EXEMPT_RE.test(normPath);
	const isMoneyFormatterSsot =
		/(?:^|\/)packages\/shared\/src\/money\.ts$/.test(normPath) ||
		/(?:^|\/)apps\/api\/src\/lib\/moneyBigint\.ts$/.test(normPath);
	const isSqlLikeSsot = /(?:^|\/)apps\/api\/src\/lib\/sqlLike\.ts$/.test(normPath);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);

	const hasSafeCascadeComment = (node) => {
		const checkRanges = (ranges) => {
			if (!Array.isArray(ranges)) return false;
			return ranges.some((r) => SAFE_CASCADE_COMMENT_RE.test(fullFileText.slice(r.pos, r.end)));
		};
		if (
			checkRanges(ts.getLeadingCommentRanges(fullFileText, node.getFullStart())) ||
			checkRanges(ts.getTrailingCommentRanges(fullFileText, node.getEnd()))
		) {
			return true;
		}
		const lineIdx = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
		const currLine = sourceLines[lineIdx] || "";
		const prevLine = lineIdx > 0 ? sourceLines[lineIdx - 1] || "" : "";
		if (SAFE_CASCADE_COMMENT_RE.test(currLine) || SAFE_CASCADE_COMMENT_RE.test(prevLine)) {
			return true;
		}
		if (lineIdx > 1 && /(?:\.references\s*\(|\{\s*$)/.test(prevLine)) {
			return SAFE_CASCADE_COMMENT_RE.test(sourceLines[lineIdx - 2] || "");
		}
		return false;
	};

	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const push = (rule, pos, snippet, customMsg) => {
		findings.push({
			rule,
			file: normPath,
			line: lineOf(pos),
			snippet: String(snippet).replace(/\s+/g, " ").trim().slice(0, 140),
			message: customMsg || BACKEND_ROT_GUIDANCE[rule] || rule,
		});
	};

	function visit(node, ctx) {
		const isFunctionLike =
			ts.isFunctionDeclaration(node) ||
			ts.isFunctionExpression(node) ||
			ts.isArrowFunction(node) ||
			ts.isMethodDeclaration(node);

		let nextCtx = ctx;
		if (isFunctionLike) {
			const introducesTxParam = hasTxParameter(node);
			const shadowsDb =
				Array.isArray(node.parameters) &&
				node.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === "db");
			nextCtx = {
				...ctx,
				insideTxScope: introducesTxParam || ctx.insideTxScope,
				dbShadowed: shadowsDb ? true : introducesTxParam ? false : ctx.dbShadowed,
				isoStringVars: new Set(ctx.isoStringVars || []),
				constStringVars: new Map(ctx.constStringVars || []),
			};
		}

		// Отслеживаем локальные константы вида `const iso = d.toISOString()` и `const lock = "update"`
		// внутри текущей области видимости, чтобы обход через промежуточную переменную не скрывал rot.
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			const init = node.initializer;
			if (
				ts.isCallExpression(init) &&
				ts.isPropertyAccessExpression(init.expression) &&
				init.expression.name.text === "toISOString"
			) {
				nextCtx.isoStringVars?.add(node.name.text);
			} else if (ts.isStringLiteralLike(init) || ts.isNoSubstitutionTemplateLiteral(init)) {
				nextCtx.constStringVars?.set(node.name.text, init.text);
			}
		}

		if (ts.isCallExpression(node)) {
			const callee = node.expression;
			const methodName = ts.isPropertyAccessExpression(callee)
				? callee.name.text
				: ts.isIdentifier(callee)
					? callee.text
					: "";

			if (POST_COMMIT_SAFE_NAMES.has(methodName)) {
				for (const arg of node.arguments) {
					visit(arg, {
						...nextCtx,
						insideTxScope: false,
						insideTxWrapper: false,
						insideMutationTxWrapper: false,
						insidePostCommitCallback: true,
					});
				}
				visit(callee, nextCtx);
				return;
			}

			if (TX_WRAPPER_NAMES.has(methodName) || STRICT_TX_MUTATION_WRAPPERS.has(methodName)) {
				const isMutationWrapper = STRICT_TX_MUTATION_WRAPPERS.has(methodName);
				for (const arg of node.arguments) {
					if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) {
						visit(arg, {
							...nextCtx,
							insideTxWrapper: true,
							insideMutationTxWrapper: nextCtx.insideMutationTxWrapper || isMutationWrapper,
						});
					} else {
						visit(arg, nextCtx);
					}
				}
				visit(callee, nextCtx);
				return;
			}

			if (methodName === "defineTenantMutation" || methodName === "defineTenantQuery") {
				const isMut = methodName === "defineTenantMutation";
				if (!isMut && isRouteFile) {
					const fullCallTxt = node
						.getText(sf)
						.replace(/\/\*[\s\S]*?\*\//g, " ")
						.replace(/(^|[^:])\/\/.*$/gm, "$1");
					if (!/websocket\s*:\s*true/.test(fullCallTxt)) {
						const hwSideEffect = fullCallTxt.match(
							/\b(printXReport|printZReport|printFiscalReceipt|openCashDrawer|sendSms|sendTelegramTextMessage|sendTelegramDocument)\s*\(/,
						);
						const dbMutSideEffect = fullCallTxt.match(
							/\b(?:tx|db)\.(insert|update|delete)\s*\(\s*(?!\w*audit\w*|systemBackgroundJobs\b)/,
						);
						if (hwSideEffect) {
							push(
								"get_route_mutates_state_or_hardware",
								node.getStart(sf),
								`defineTenantQuery -> ${hwSideEffect[1]}(...)`,
							);
						} else if (dbMutSideEffect) {
							push(
								"get_route_mutates_state_or_hardware",
								node.getStart(sf),
								`defineTenantQuery -> ${dbMutSideEffect[0]}`,
							);
						}
					}
				}
				for (const arg of node.arguments) {
					visit(arg, {
						...nextCtx,
						insideTxWrapper: true,
						insideMutationTxWrapper: nextCtx.insideMutationTxWrapper || isMut,
					});
				}
				visit(callee, nextCtx);
				return;
			}

			// 1. Calling global `db.*` while inside a function/closure holding `tx` OR inside a tenant TX wrapper
			if (
				(nextCtx.insideTxScope || nextCtx.insideTxWrapper) &&
				!nextCtx.dbShadowed &&
				ts.isPropertyAccessExpression(callee) &&
				ts.isIdentifier(callee.expression) &&
				callee.expression.text === "db" &&
				/^(?:select|insert|update|delete|execute|query)$/.test(callee.name.text)
			) {
				push("tx_calls_global_db", node.getStart(sf), getChainText(callee));
			}

			// 1b. [NEW] Post-commit side effects (WS broadcast / SMS / Telegram / KKT print) inside open PG transaction without onTenantTxCommit
			if ((nextCtx.insideTxScope || nextCtx.insideMutationTxWrapper) && !nextCtx.insidePostCommitCallback) {
				const calleeTxt = getChainText(callee);
				if (
					/\bwsBroker\s*\.\s*(?:broadcastToOrganization|broadcastToAll|sendToUser|sendToChannel)\b/.test(calleeTxt) ||
					/^(?:sendSms|sendSmsViaUis|sendTelegramTextMessage|sendTelegramPhotoMessage|printFiscalReceipt)$/.test(methodName) ||
					/\bLanKktDriverService\s*\.\s*printFiscalReceipt\b/.test(calleeTxt)
				) {
					push("post_commit_side_effect_inside_tx", node.getStart(sf), getChainText(node));
				}
			}

			// 2. External network I/O (fetch/http/https/undici/axios) or sync readFileSync() inside open PG transaction wrapper or tx helper scope
			if ((nextCtx.insideTxWrapper || nextCtx.insideTxScope) && !nextCtx.insidePostCommitCallback) {
				const isDirectExtIo =
					ts.isIdentifier(callee) && (callee.text === "fetch" || callee.text === "readFileSync" || callee.text === "axios");
				const isMemberExtIo =
					ts.isPropertyAccessExpression(callee) &&
					ts.isIdentifier(callee.expression) &&
					((callee.expression.text === "fs" && callee.name.text === "readFileSync") ||
						(callee.expression.text === "fsp" && callee.name.text === "readFile") ||
						(callee.expression.text === "globalThis" && callee.name.text === "fetch") ||
						((callee.expression.text === "http" || callee.expression.text === "https") &&
							(callee.name.text === "request" || callee.name.text === "get")) ||
						(callee.expression.text === "undici" &&
							(callee.name.text === "request" || callee.name.text === "fetch")) ||
						(callee.expression.text === "axios" &&
							/^(?:get|post|put|patch|delete|request|head|options)$/.test(callee.name.text)));
				const isFsPromisesRead =
					ts.isPropertyAccessExpression(callee) &&
					callee.name.text === "readFile" &&
					ts.isPropertyAccessExpression(callee.expression) &&
					ts.isIdentifier(callee.expression.expression) &&
					callee.expression.expression.text === "fs" &&
					callee.expression.name.text === "promises";
				if (isDirectExtIo || isMemberExtIo || isFsPromisesRead) {
					push("network_or_sync_io_inside_tx", node.getStart(sf), getChainText(node));
				}
			}

			// 2b. External fetch() / globalThis.fetch() in routes/services/ai/integrations without AbortSignal / signal option
			const isGlobalFetch =
				(ts.isIdentifier(callee) && callee.text === "fetch") ||
				(ts.isPropertyAccessExpression(callee) &&
					ts.isIdentifier(callee.expression) &&
					callee.expression.text === "globalThis" &&
					callee.name.text === "fetch");
			if (isRouteOrService && isGlobalFetch) {
				const initArg = node.arguments[1];
				let hasSignal = false;
				if (initArg) {
					const initTxt = getChainText(initArg);
					hasSignal = /\bsignal\b|\bAbortSignal\b/.test(initTxt);
				}
				if (!hasSignal) {
					push("missing_fetch_timeout_abort_signal", node.getStart(sf), getChainText(node));
				}
			}

			// 2c. setInterval without .unref() anywhere in enclosing block or chained call
			if (ts.isIdentifier(callee) && callee.text === "setInterval") {
				const parentTxt = node.parent ? getChainText(node.parent) : "";
				let hasUnref = /\.\s*unref\s*\(/.test(parentTxt);
				if (!hasUnref && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
					const varName = node.parent.name.text;
					let scope = node.parent;
					while (scope && !ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
					if (scope && new RegExp(`\\b${varName}\\s*(?:\\?\\.)?\\.\\s*unref\\s*\\(`).test(scope.getText(sf))) {
						hasUnref = true;
					}
				}
				if (!hasUnref) {
					push("set_interval_without_unref", node.getStart(sf), getChainText(node));
				}
			}

			// 2d. Raw SQL string interpolation via sql.raw(`...${x}...`) or pool/client.query("..." + x)
			if (
				ts.isPropertyAccessExpression(callee) &&
				((ts.isIdentifier(callee.expression) && callee.expression.text === "sql" && callee.name.text === "raw") ||
					(/(?:pool|client|pg|dbRaw)$/.test(callee.expression.getText(sf)) && callee.name.text === "query"))
			) {
				const firstArg = node.arguments[0];
				if (firstArg && ts.isTemplateExpression(firstArg)) {
					const hasDynamicExpr = firstArg.templateSpans.some(
						(sp) => !(ts.isIdentifier(sp.expression) && /^[A-Z][A-Z0-9_]+$/.test(sp.expression.text)),
					);
					if (hasDynamicExpr) {
						push("raw_sql_string_interpolation", node.getStart(sf), getChainText(node));
					}
				} else if (firstArg && ts.isBinaryExpression(firstArg)) {
					push("raw_sql_string_interpolation", node.getStart(sf), getChainText(node));
				}
			}

			// 3. `.toISOString().slice(0, 10)` / `.substring(0, 10)` / `.substr(0, 10)` / `.slice(0, 7)` / `.split("T")[0]`
			// включая случай, когда `.toISOString()` сохранили в промежуточную переменную (`const iso = new Date().toISOString(); iso.slice(0, 10)`).
			if (isUtcDatePath && ts.isPropertyAccessExpression(callee)) {
				const prop = callee.name.text;
				const innerCall = callee.expression;
				const isDirectIsoCall =
					ts.isCallExpression(innerCall) &&
					ts.isPropertyAccessExpression(innerCall.expression) &&
					innerCall.expression.name.text === "toISOString";
				const isTrackedIsoVar =
					ts.isIdentifier(innerCall) &&
					nextCtx.isoStringVars &&
					nextCtx.isoStringVars.has(innerCall.text);
				if (isDirectIsoCall || isTrackedIsoVar) {
					const fullText = getChainText(node);
					const arg0 = node.arguments[0]?.getText(sf)?.trim();
					const arg1 = node.arguments[1]?.getText(sf)?.trim();
					if (
						((prop === "slice" || prop === "substring" || prop === "substr") &&
							node.arguments.length === 2 &&
							arg0 === "0" &&
							(arg1 === "10" || arg1 === "7")) ||
						(prop === "split" && node.arguments[0]?.getText(sf)?.includes("T"))
					) {
						push("utc_date_slice_shift", node.getStart(sf), fullText);
					}
				}
			}

			// 3b. Drizzle `.for("update")` / `.for('update')` / `.for("no key update")` (включая переменную `const lock = "update"` и многострочные цепочки) без `.orderBy(...)`
			if (
				ts.isPropertyAccessExpression(callee) &&
				callee.name.text === "for" &&
				node.arguments.length >= 1
			) {
				const lockArg = node.arguments[0];
				let lockMode = null;
				if (ts.isStringLiteralLike(lockArg) || ts.isNoSubstitutionTemplateLiteral(lockArg)) {
					lockMode = lockArg.text;
				} else if (ts.isIdentifier(lockArg) && nextCtx.constStringVars?.has(lockArg.text)) {
					lockMode = nextCtx.constStringVars.get(lockArg.text);
				}
				if (lockMode && /\bupdate\b/i.test(lockMode)) {
					let outer = node;
					while (outer.parent && (ts.isPropertyAccessExpression(outer.parent) || ts.isCallExpression(outer.parent))) {
						outer = outer.parent;
					}
					const chainTxt = getChainText(outer);
					if (/\.\s*(?:from|select|selectDistinct)\s*\(/.test(chainTxt) && !/\.\s*orderBy\s*\(/.test(chainTxt)) {
						push("drizzle_for_update_without_order", node.getStart(sf), chainTxt);
					}
					if (lockMode.trim().toLowerCase() === "update") {
						let curChain = callee.expression;
						let lockedTable = null;
						while (curChain) {
							if (ts.isCallExpression(curChain) && ts.isPropertyAccessExpression(curChain.expression)) {
								if (curChain.expression.name.text === "from" && curChain.arguments[0]) {
									const tbl = unwrapExprNode(curChain.arguments[0]);
									if (tbl && ts.isIdentifier(tbl)) lockedTable = tbl.text;
									else if (tbl && ts.isPropertyAccessExpression(tbl)) lockedTable = tbl.name.text;
									break;
								}
								curChain = curChain.expression.expression;
							} else if (ts.isPropertyAccessExpression(curChain)) {
								curChain = curChain.expression;
							} else {
								break;
							}
						}
						if (lockedTable && PARENT_LOCK_TABLES.has(lockedTable)) {
							let fnScope = node.parent;
							while (fnScope && !ts.isFunctionLike(fnScope) && !ts.isSourceFile(fnScope)) {
								fnScope = fnScope.parent;
							}
							const scopeTxt = fnScope ? fnScope.getText(sf) : fullFileText;
							const hasDeleteOnTable = new RegExp(
								`\\.delete\\s*\\(\\s*(?:schema\\.)?${lockedTable}\\b|DELETE\\s+FROM\\s+(?:"?public"?\\.)?"?${lockedTable}\\b`,
								"i",
							).test(scopeTxt);
							if (!hasDeleteOnTable) {
								push("parent_table_for_update_without_delete", node.getStart(sf), `[${lockedTable}] ${chainTxt}`);
							}
						}
					}
				}
			}

			// 4b. `.innerJoin(visits` / `.innerJoin(appointments` inside financial/payroll queries -> drops advances/refunds without visits
			if (isMoneyDomain && ts.isPropertyAccessExpression(callee) && callee.name.text === "innerJoin") {
				const firstArgTxt = node.arguments[0] ? getChainText(node.arguments[0]) : "";
				if (/^(?:visits|appointments|schema\.visits|schema\.appointments)$/.test(firstArgTxt)) {
					push("inner_join_drops_optional_visit", node.getStart(sf), getChainText(node));
				}
			}

			// 4. Unbounded `db.select().from(bigTable)` in routes without `.where(` and without `.limit(`
			if (isRouteFile && ts.isPropertyAccessExpression(callee) && callee.name.text === "from") {
				const rootCall = getChainText(callee.expression);
				const argText = node.arguments[0] ? getChainText(node.arguments[0]) : "";
				if (/^(?:db|tx)\s*\.\s*select/.test(rootCall) && MULTI_ROW_TABLES_RE.test(argText)) {
					let outer = node.parent;
					let fullChain = getChainText(node);
					while (outer && (ts.isPropertyAccessExpression(outer) || ts.isCallExpression(outer))) {
						fullChain = getChainText(outer);
						outer = outer.parent;
					}
					if (!/\.\s*(?:where|limit)\s*\(/.test(fullChain)) {
						push("unbounded_select_in_route", node.getStart(sf), fullChain);
					}
				}
			}

			// 4c. [NEW] Suspicious `.limit(1)` picking random patient/user/service without entity identifier filter
			if (
				/\/(?:routes|services)\//.test(normPath) &&
				!isDemoSeederFile &&
				ts.isPropertyAccessExpression(callee) &&
				callee.name.text === "limit" &&
				node.arguments.length === 1 &&
				node.arguments[0].getText(sf).trim() === "1"
			) {
				const fullChain = getChainText(node);
				const fromMatch = fullChain.match(/\.from\s*\(\s*(patients|users|serviceCatalogItems|services)\s*\)/);
				if (fromMatch) {
					const table = fromMatch[1];
					const hasOrderBy = /\.orderBy\s*\(/.test(fullChain);
					const whereMatch = fullChain.match(/\.where\s*\(([\s\S]*?)\)\s*(?:\.orderBy|\.for|\.limit|$)/);
					const whereTxt = whereMatch ? whereMatch[1] : "";
					const idPattern = /\b(?:id|patientId|userId|doctorId|serviceId|code|phone|email|login|slug|token|externalId|telegramId|chatId|fullName|name|title|article|inn|snils|ilike|like|inArray|sql)\b/i;
					let hasEntityIdentifier = idPattern.test(whereTxt);
					if (!hasEntityIdentifier && whereTxt) {
						const outerFnTxt = getEnclosingFunctionText(node, sf, true);
						const tableFilterRe = new RegExp(
							`\\b(?:eq|ne|ilike|like|inArray)\\s*\\(\\s*${table}\\.(?:id|email|login|phone|code|slug|token|externalId|telegramId|chatId|fullName|name|title|article|inn|snils)\\b`,
							"i",
						);
						if (tableFilterRe.test(outerFnTxt)) {
							hasEntityIdentifier = true;
						}
					}
					if (!hasEntityIdentifier && (!hasOrderBy || table === "patients" || table === "serviceCatalogItems" || table === "services")) {
						push("silent_limit_one_entity_fallback", node.getStart(sf), fullChain);
					}
				}
			}

			// 4d. [NEW] `Math.max(0, balanceOrPayout)` in finance/payroll hiding negative carry-over debt
			if (
				isBalanceClampDomain &&
				ts.isPropertyAccessExpression(callee) &&
				callee.name.text === "max" &&
				ts.isIdentifier(callee.expression) &&
				callee.expression.text === "Math" &&
				node.arguments.length === 2 &&
				node.arguments[0].getText(sf).trim() === "0"
			) {
				const arg2Node = node.arguments[1];
				const arg2 = getChainText(arg2Node);
				const insideMin =
					node.parent &&
					ts.isCallExpression(node.parent) &&
					getChainText(node.parent.expression) === "Math.min";
				const isBalanceOrPayoutExpr = /(?:balance|balKop|debt|payout|carryOver|wallet|netPay|netBalance|signedNet)/i.test(arg2);
				const isNegativeMagnitude = /^\s*-\s*/.test(arg2);
				const isInputClamp = /\?\?/.test(arg2) && /(?:Math\.round|rublesToKopecks|rubToKopecks)/.test(arg2);
				if (!insideMin && isBalanceOrPayoutExpr && !isNegativeMagnitude && !isInputClamp) {
					const fnTxt = getEnclosingFunctionText(node, sf, false);
					const escapedArg = arg2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
					const hasPairedNegativeSplit = new RegExp(`Math\\.max\\(\\s*0\\s*,\\s*-\\s*${escapedArg}\\s*\\)`).test(fullFileText);
					const hasNegativePreservation =
						hasPairedNegativeSplit ||
						/negativeCarryOver|<\s*0\s*\?\s*-/i.test(fnTxt);
					if (!hasNegativePreservation) {
						push("zero_clamp_hides_negative_balance", node.getStart(sf), getChainText(node));
					}
				}
			}
		}

		// 5. SQL template / string invariants (`session_replication_role`, `FOR UPDATE` without `ORDER BY`)
		if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
			const raw = getSqlStringLiteralText(node);
			if (raw) {
				if (/SET\s+(?:LOCAL\s+)?session_replication_role\s*=/i.test(raw)) {
					push("replica_session_role", node.getStart(sf), raw);
				}
				if (/\bFOR\s+(?:NO\s+KEY\s+)?UPDATE\b/i.test(raw) && !/\bORDER\s+BY\b/i.test(raw)) {
					push("for_update_without_order", node.getStart(sf), raw);
				}
			}
			if (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) return;
		}

		// 6. `process.env.NODE_ENV === "test"` inside production routes/services/daemons
		if (isRouteOrService && ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken || node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)) {
			const txt = getChainText(node);
			if (/process\s*\.\s*env\s*\.\s*NODE_ENV/.test(txt) && /["'`]test["'`]/.test(txt)) {
				push("node_env_test_bypass_in_prod", node.getStart(sf), txt);
			}
		}

		// 6b. [NEW] Direct reading of untrusted org/clinic headers in production routes/services (element access + destructuring)
		if (
			isRouteOrService &&
			!isOrgHeaderExempt &&
			ts.isElementAccessExpression(node) &&
			node.argumentExpression &&
			ts.isStringLiteralLike(node.argumentExpression)
		) {
			const hdr = node.argumentExpression.text.toLowerCase();
			const baseTxt = getChainText(node.expression);
			if (
				(hdr === "x-organization-id" || hdr === "x-clinic-id" || hdr === "x-dente-org") &&
				/\.headers\b|^headers$/.test(baseTxt)
			) {
				push("unvalidated_org_header_in_prod", node.getStart(sf), getChainText(node));
			}
		}
		if (
			isRouteOrService &&
			!isOrgHeaderExempt &&
			ts.isVariableDeclaration(node) &&
			ts.isObjectBindingPattern(node.name) &&
			node.initializer &&
			/\.headers\b|^headers$/.test(getChainText(node.initializer))
		) {
			for (const el of node.name.elements) {
				const propName = el.propertyName && ts.isStringLiteralLike(el.propertyName)
					? el.propertyName.text.toLowerCase()
					: "";
				if (propName === "x-organization-id" || propName === "x-clinic-id" || propName === "x-dente-org") {
					push("unvalidated_org_header_in_prod", el.getStart(sf), getChainText(node));
				}
			}
		}

		// 6c. [NEW] Unsealed Zod request schemas (`Body`/`Query`/`Payload` without `.strict()`)
		if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			/(?:Body|Query|Payload|Input)Schema$/i.test(node.name.text) &&
			node.initializer
		) {
			const initTxt = getChainText(node.initializer);
			if (/\bz\.object\s*\(/.test(initTxt) && !/\.\s*(?:strict|passthrough|catchall)\s*\(/.test(initTxt)) {
				push("unsealed_mutation_zod_schema", node.getStart(sf), `${node.name.text} = ${initTxt}`);
			}
		}
		if (
			ts.isPropertyAssignment(node) &&
			ts.isIdentifier(node.name) &&
			/^(?:bodySchema|querySchema)$/.test(node.name.text)
		) {
			const initTxt = getChainText(node.initializer);
			if (/\bz\.object\s*\(/.test(initTxt) && !/\.\s*(?:strict|passthrough|catchall)\s*\(/.test(initTxt)) {
				push("unsealed_mutation_zod_schema", node.getStart(sf), `${node.name.text}: ${initTxt}`);
			}
		}

		// 6d. [NEW] Blind `request.body/params/query as T`, `(await res.json()) as T` or `JSON.parse(...) as T` on I/O boundaries
		if (
			isRouteOrService &&
			(ts.isAsExpression(node) || ts.isTypeAssertionExpression(node))
		) {
			const typeNode = node.type;
			const isConstOrUnknown =
				(ts.isTypeReferenceNode(typeNode) && typeNode.typeName.getText(sf) === "const") ||
				typeNode.kind === ts.SyntaxKind.UnknownKeyword;
			if (!isConstOrUnknown) {
				let innerExpr = node.expression;
				while (innerExpr && ts.isParenthesizedExpression(innerExpr)) {
					innerExpr = innerExpr.expression;
				}
				if (innerExpr && ts.isAwaitExpression(innerExpr)) {
					innerExpr = innerExpr.expression;
				}
				const exprTxt = getChainText(innerExpr);
				if (
					/^(?:request|req)\s*\.\s*(?:body|params|query)(?:\b|$)/.test(exprTxt) ||
					/^JSON\s*\.\s*parse\s*\(/.test(exprTxt) ||
					/^(?:res|response|resp)\s*\.\s*json\s*\(\s*\)$/.test(exprTxt)
				) {
					push("unvalidated_req_input_cast", node.getStart(sf), getChainText(node));
				}
			}
		}

			// 7. Raw float money arithmetic (* 100 / 100 / * 0.01) on financial variables in money domains
		if (
			isMoneyDomain &&
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.AsteriskToken || node.operatorToken.kind === ts.SyntaxKind.SlashToken)
		) {
			const rightTxt = node.right.getText(sf).trim();
			const leftTxt = node.left.getText(sf).trim();
			const unwrapParens = (expr) => {
				let cur = expr;
				while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression;
				return cur;
			};
			const unwrapParentExpr = (expr) => {
				let p = expr?.parent;
				while (p && ts.isParenthesizedExpression(p)) p = p.parent;
				return p;
			};
			const isBigIntScale =
				(node.operatorToken.kind === ts.SyntaxKind.SlashToken && rightTxt === "100n") ||
				(node.operatorToken.kind === ts.SyntaxKind.AsteriskToken && (rightTxt === "100n" || leftTxt === "100n"));
			const isScaleConst =
				(node.operatorToken.kind === ts.SyntaxKind.SlashToken && /^(?:100(?:\.0+)?)$/.test(rightTxt)) ||
				(node.operatorToken.kind === ts.SyntaxKind.AsteriskToken &&
					(/^(?:100(?:\.0+)?|0?\.010*)$/.test(rightTxt) || /^(?:100(?:\.0+)?|0?\.010*)$/.test(leftTxt))) ||
				isBigIntScale;
			if (isScaleConst && MONEY_VAR_RE.test(getChainText(node))) {
				let isPercentageRatio = false;
				if (node.operatorToken.kind === ts.SyntaxKind.SlashToken && (rightTxt === "100" || rightTxt === "100n")) {
					// Math.round((a / b) * 10000) / 100 OR exact BigInt percentage math (kop * 13n + 50n) / 100n / (kop * 20n) / 100n
					const leftUnwrapped = unwrapParens(node.left);
					const leftTxtUnwrapped = leftUnwrapped ? getChainText(leftUnwrapped) : "";
					if (
						leftUnwrapped &&
						(/\/\s*.+\*\s*10000\b|\*\s*10000\b.*\//.test(leftTxtUnwrapped) ||
							(rightTxt === "100n" && ts.isBinaryExpression(leftUnwrapped) && (leftUnwrapped.operatorToken.kind === ts.SyntaxKind.AsteriskToken || leftUnwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken)))
					) {
						isPercentageRatio = true;
					}
				} else if (node.operatorToken.kind === ts.SyntaxKind.AsteriskToken && (rightTxt === "100" || leftTxt === "100" || rightTxt === "100n" || leftTxt === "100n")) {
					const otherSide = rightTxt === "100" ? unwrapParens(node.left) : unwrapParens(node.right);
					const outerParent = unwrapParentExpr(node);
					if (
						(otherSide && ts.isBinaryExpression(otherSide) && otherSide.operatorToken.kind === ts.SyntaxKind.SlashToken) ||
						(outerParent && ts.isBinaryExpression(outerParent) && outerParent.operatorToken.kind === ts.SyntaxKind.SlashToken)
					) {
						isPercentageRatio = true;
					}
				}
				if (!isPercentageRatio) {
					push("floating_point_money_in_domain", node.getStart(sf), getChainText(node));
				}
			}
		}

		// 8. Top-level empty mutable `new Map()` / `new Set()` in services/security/ai/routes -> memory leak on 4GB RAM
		if (
			isRouteOrService &&
			!insideFn(node) &&
			ts.isNewExpression(node) &&
			ts.isIdentifier(node.expression) &&
			(node.expression.text === "Map" || node.expression.text === "Set") &&
			(!node.arguments || node.arguments.length === 0)
		) {
			const varName =
				node.parent && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
					? node.parent.name.text
					: "";
			const isUpperConst = Boolean(varName) && /^[A-Z0-9_]+$/.test(varName);
			const isCacheLikeUpper = isUpperConst && /(?:CACHE|STORE|STATE|SESSIONS|BUCKETS|LIMITER|PENDING|QUEUE|REGISTRY|LOCKS)/.test(varName);
			if (!isUpperConst || isCacheLikeUpper) {
				push("unbounded_memory_cache", node.getStart(sf), getChainText(node.parent || node));
			}
		}

		// 9. `try { await db.transaction(...) } catch { reply.send({ ok: true }) }` — fake success after PG rollback
		if (ts.isTryStatement(node) && node.catchClause) {
			const tryTxt = getChainText(node.tryBlock);
			const catchTxt = getChainText(node.catchClause.block);
			const isFakeSuccessCatch =
				/(?:reply(?:\.(?:code|status)\(\s*2\d\d\s*\))?\.send\s*\(\s*\{\s*(?:ok|success)\s*:\s*true|return\s+\{\s*(?:ok|success)\s*:\s*true)/.test(
					catchTxt,
				);
			if (isFakeSuccessCatch) {
				if (/\b(?:db\.transaction|withTenantWriteCtx|runWriteTx)\s*\(/.test(tryTxt)) {
					push("unhandled_tx_savepoint_fake_200", node.catchClause.getStart(sf), catchTxt);
				} else if (/\bwithSavepoint\s*\(/.test(tryTxt)) {
					push("savepoint_catch_returns_ok", node.catchClause.getStart(sf), catchTxt);
				}
			}
		}

		// 10. [W15 / H-54] Forbidden unannotated `onDelete: "cascade"` in schemas, and any cascade in protected schemas
		if (
			isDbSchemaFile &&
			!isSyncStopZoneExempt &&
			ts.isPropertyAssignment(node) &&
			((ts.isIdentifier(node.name) && node.name.text === "onDelete") ||
				(ts.isStringLiteralLike(node.name) && node.name.text === "onDelete")) &&
			ts.isStringLiteralLike(node.initializer) &&
			node.initializer.text.toLowerCase() === "cascade"
		) {
			if (isProtectedRestrictSchema || !hasSafeCascadeComment(node)) {
				push("cascade_delete_in_protected_schema", node.getStart(sf), getChainText(node));
			}
		}

		// 11. [W16] Forbidden `text("<date_or_timestamp_col>")` inside Drizzle schemas
		if (
			isDbSchemaFile &&
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === "text" &&
			node.arguments.length >= 1 &&
			ts.isStringLiteralLike(node.arguments[0]) &&
			SCHEMA_DATE_COL_NAME_RE.test(node.arguments[0].text)
		) {
			push("text_date_column_in_schema", node.getStart(sf), getChainText(node));
		}

		// 12. [H-63 / MINE-45] Forbidden `formatKopecks*` declarations outside canonical money SSOT files
		if (!isMoneyFormatterSsot) {
			if (ts.isFunctionDeclaration(node) && node.name && /^formatKopecks/.test(node.name.text)) {
				push("duplicate_format_kopecks_clone", node.getStart(sf), `function ${node.name.text}(...)`);
			} else if (
				ts.isVariableDeclaration(node) &&
				ts.isIdentifier(node.name) &&
				/^formatKopecks/.test(node.name.text)
			) {
				push("duplicate_format_kopecks_clone", node.getStart(sf), `const ${node.name.text} = ...`);
			}
		}

		// 12b. [Guard-Hardener V10] Forbidden local `escapeLikePattern` clones outside SSOT `apps/api/src/lib/sqlLike.ts`
		if (!isSqlLikeSsot) {
			if (ts.isFunctionDeclaration(node) && node.name && node.name.text === "escapeLikePattern") {
				push("duplicate_escape_like_pattern_clone", node.getStart(sf), "function escapeLikePattern(...)");
			} else if (
				ts.isVariableDeclaration(node) &&
				ts.isIdentifier(node.name) &&
				node.name.text === "escapeLikePattern"
			) {
				push("duplicate_escape_like_pattern_clone", node.getStart(sf), "const escapeLikePattern = ...");
			}
		}

		// 13. [Gates Inquisition C] 1-arg `evaluateClinicalAccess(role)` missing 2nd permission/context arg in routes
		if (
			isRouteFile &&
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === "evaluateClinicalAccess" &&
			node.arguments.length < 2
		) {
			push("one_arg_evaluate_clinical_access", node.getStart(sf), getChainText(node));
		}

		// 14. [Gates Inquisition D] `process.env.*` role or auth-bypass substitution in prod routes
		if (isRouteFile && ts.isConditionalExpression(node)) {
			const condTxt = getChainText(node.condition);
			const branchTxt = `${getChainText(node.whenTrue)} ${getChainText(node.whenFalse)}`;
			if (
				/\bprocess\.env\.[A-Z0-9_]+\b/.test(condTxt) &&
				/["'`](?:doctor|admin|owner|registrar|senior_admin|head_doctor|accountant|curator|assistant|senior_nurse|call_center|marketer)["'`]|\bverified\s*:\s*true\b/.test(
					branchTxt,
				)
			) {
				push("env_role_or_auth_bypass_in_route", node.getStart(sf), getChainText(node));
			}
		}

		// 15. [Gates Inquisition F] GET route (`defineTenantQuery` / `*.get(...)`) executing DB mutation or hardware/external side-effect
		if (isRouteFile && ts.isCallExpression(node)) {
			const calleeTxt = node.expression.getText(sf).trim();
			const isGetRouteCall =
				calleeTxt === "defineTenantQuery" ||
				(ts.isPropertyAccessExpression(node.expression) &&
					node.expression.name.text === "get" &&
					/^(?:app|fastify|server|instance|router)$/i.test(node.expression.expression.getText(sf).trim()));
			if (isGetRouteCall) {
				const fullCallTxt = node
					.getText(sf)
					.replace(/\/\*[\s\S]*?\*\//g, " ")
					.replace(/(^|[^:])\/\/.*$/gm, "$1");
				const isWebSocketGet = /websocket\s*:\s*true/.test(fullCallTxt);
				if (!isWebSocketGet) {
					const hwSideEffect = fullCallTxt.match(
						/\b(printXReport|printZReport|printFiscalReceipt|openCashDrawer|sendSms|sendTelegramTextMessage|sendTelegramDocument)\s*\(/,
					);
					const dbMutSideEffect = fullCallTxt.match(
						/\b(?:tx|db)\.(insert|update|delete)\s*\(\s*(?!\w*audit\w*|systemBackgroundJobs\b)/,
					);
					if (hwSideEffect) {
						push(
							"get_route_mutates_state_or_hardware",
							node.getStart(sf),
							`${calleeTxt} -> ${hwSideEffect[1]}(...)`,
						);
					} else if (dbMutSideEffect) {
						push(
							"get_route_mutates_state_or_hardware",
							node.getStart(sf),
							`${calleeTxt} -> ${dbMutSideEffect[0]}`,
						);
					}
				}
			}
		}

		ts.forEachChild(node, (child) => visit(child, nextCtx));
	}

	visit(sf, {
		insideTxScope: false,
		insideTxWrapper: false,
		insideMutationTxWrapper: false,
		insidePostCommitCallback: false,
		dbShadowed: false,
		isoStringVars: new Set(),
		constStringVars: new Map(),
	});
	findings.push(...scanCyrillicAsciiWordBoundary(normPath, content));
	findings.push(...scanCyrillicFollowedByAsciiWordClass(normPath, content));
	findings.push(...scanFetchManualContentLengthWithoutDuplex(normPath, content));
	findings.push(...scanHardcodedFiscalOwnerOrTaxSystem(normPath, content));
	findings.push(...scanCrptMdlpBearerAuth(normPath, content));
	findings.push(...scanUnsupportedClinicTzFormat(normPath, content));
	return findings;
}

const API_RAW_MONEY_ID_RE =
	/(?:kopeck|kop$|rub\b|rub$|price|amount|cost|balance|debt|salary|fee\b|paid|discount|revenue|turnover|refund|payout|bonus|total(?:Price|Amount|Cost|Kop|Kopecks|Rub|Paid|Sum|Balance|Debt|Revenue|Salary|Fee|Refund|Payout|Discount|Cash|Card|Sbp|Deposit|Net|Gross))/i;
const API_NON_MONEY_PCT_RE =
	/(?:bps$|percent|pct|rate|ratio|share|margin|width|height|score|progress|ms$|px$|dpi|hu$|opacity|alpha|weight|scale|zoom|angle|degree|factor|prob|confidence|index|taxRate|vatRate|commissionRate|discountPct|discountPercent|bonusPercent|limitPercent|pixels|count|rows|items|qty|quantity|days|hours|minutes|seconds)/i;

function unwrapExprNode(expr) {
	let cur = expr;
	while (cur && (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isAsExpression(cur))) {
		cur = cur.expression;
	}
	return cur;
}

function containsBinaryOperator(node, kind) {
	let found = false;
	const walk = (n) => {
		if (found) return;
		if (ts.isBinaryExpression(n) && n.operatorToken.kind === kind) {
			found = true;
			return;
		}
		ts.forEachChild(n, walk);
	};
	walk(node);
	return found;
}

function isInsideEnclosingDivision(node) {
	let cur = node.parent;
	for (let depth = 0; depth < 6 && cur; depth++) {
		if (ts.isFunctionLike(cur) || ts.isBlock(cur)) return false;
		if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.SlashToken) {
			return true;
		}
		cur = cur.parent;
	}
	return false;
}

/**
 * ROT-058 AST guard (`api-raw-money-div100`):
 * Catches `/ 100`, `* 100`, `* 0.01`, `/ 100n`, `* 100n` on monetary identifiers across ALL of
 * `apps/api/src/**` and `packages/shared/src/**` (not just `/billing/`), excluding SSOT `money.ts`,
 * `moneyBigint.ts`, `*.test.*`, demo seeders, basis points (`*Bps / 100n`), and percentage ratios.
 */
export function scanApiRawMoneyDiv100(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/")) ||
		/(?:^|\/)packages\/shared\/src\/money\.ts$/.test(norm) ||
		/(?:^|\/)apps\/api\/src\/lib\/moneyBigint\.ts$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		!/(?:100|0?\.01)/.test(content)
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			if (op === ts.SyntaxKind.SlashToken || op === ts.SyntaxKind.AsteriskToken) {
				const leftTxt = node.left.getText(sf).trim();
				const rightTxt = node.right.getText(sf).trim();
				const isDiv100 = op === ts.SyntaxKind.SlashToken && /^(?:100(?:\.0+)?|100n)$/.test(rightTxt);
				const rightIsMulScale = /^(?:100(?:\.0+)?|100n|0?\.010*)$/.test(rightTxt);
				const leftIsMulScale = /^(?:100(?:\.0+)?|100n|0?\.010*)$/.test(leftTxt);
				const isMulScale = op === ts.SyntaxKind.AsteriskToken && (rightIsMulScale || leftIsMulScale);

				if (isDiv100 || isMulScale) {
					const scaleTxt = isDiv100 ? rightTxt : rightIsMulScale ? rightTxt : leftTxt;
					const otherNode = unwrapExprNode(isDiv100 ? node.left : rightIsMulScale ? node.left : node.right);
					if (otherNode) {
						const otherTxt = otherNode.getText(sf);
						let isPercentMath = false;

						if (op === ts.SyntaxKind.AsteriskToken && /^(?:100(?:\.0+)?|100n)$/.test(scaleTxt)) {
							// (a / b) * 100, (1 - a / b) * 100, (BigInt(a) * 100n + b / 2n) / b
							if (containsBinaryOperator(otherNode, ts.SyntaxKind.SlashToken) || isInsideEnclosingDivision(node)) {
								isPercentMath = true;
							}
						}
						if (isDiv100) {
							// Math.round((a / b) * 10000) / 100 or exact BigInt percentage (kop * pct + 50n) / 100n
							if (/\/\s*.+\*\s*10000\b|\*\s*10000\b.*\//.test(otherTxt)) {
								isPercentMath = true;
							} else if (
								ts.isBinaryExpression(otherNode) &&
								(otherNode.operatorToken.kind === ts.SyntaxKind.AsteriskToken ||
									otherNode.operatorToken.kind === ts.SyntaxKind.PlusToken) &&
								(API_NON_MONEY_PCT_RE.test(otherTxt) || rightTxt === "100n")
							) {
								isPercentMath = true;
							}
						}

						if (!isPercentMath) {
							const ids = [];
							const collectIds = (c) => {
								if (ts.isIdentifier(c)) ids.push(c.text);
								ts.forEachChild(c, collectIds);
							};
							collectIds(otherNode);
							const hasNonMoneyPctId = ids.some((id) => API_NON_MONEY_PCT_RE.test(id));
							const hasMoneyId = ids.some((id) => API_RAW_MONEY_ID_RE.test(id));
							if (hasMoneyId && !hasNonMoneyPctId) {
								findings.push({
									rule: "api_raw_money_div100",
									file: norm,
									line: lineOf(node.getStart(sf)),
									snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
									message:
										"Ручная конвертация денег `/ 100` / `* 100` / `* 0.01` / `/ 100n` вне `@dental/shared/src/money.ts` (прецедент `reorderSuggestionService.ts:203`)! Используй `kopecksToRubles`, `rublesToKopecks`, `formatKopecksToRub` из `@dental/shared`.",
								});
							}
						}
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const HOT_UNBOUNDED_TABLES = new Set([
	"inventoryTransactions",
	"auditLogs",
	"communicationEvents",
	"payments",
	"visits",
	"appointments",
	"patientInvoices",
	"patients",
	"clinicalOpsTasks",
	"copilotEventLog",
	"inventoryMovements",
]);

/**
 * ROT-058 AST guard (`unbounded-hot-table-select`):
 * Catches `tx.select(...).from(<hotTable>)` / `db.select(...).from(<hotTable>)` without
 * `.limit(...)`, `.groupBy(...)`, SQL aggregate in `select({...})`, or primary-key `eq(table.id, ...)`.
 */
export function scanUnboundedHotTableSelect(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|migrations|demo|seeds|sampleData)\//.test(norm) ||
		!/\.from\s*\(/.test(content)
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "from" &&
			node.arguments.length >= 1
		) {
			const tableArg = unwrapExprNode(node.arguments[0]);
			const tableName = tableArg
				? ts.isIdentifier(tableArg)
					? tableArg.text
					: ts.isPropertyAccessExpression(tableArg)
						? tableArg.name.text
						: ""
				: "";
			if (HOT_UNBOUNDED_TABLES.has(tableName)) {
				const selectTxt = node.expression.expression.getText(sf);
				if (/\b(?:tx|db)\s*\.\s*select(?:Distinct)?\s*\(/.test(selectTxt)) {
					const hasSqlAggregate =
						/\b(?:count|sum|avg|min|max)\s*\(/i.test(selectTxt) ||
						/\b(?:COUNT|SUM|AVG|MIN|MAX|COALESCE)\s*\(/i.test(selectTxt);
					if (!hasSqlAggregate) {
						let outer = node;
						while (
							outer.parent &&
							(ts.isPropertyAccessExpression(outer.parent) || ts.isCallExpression(outer.parent))
						) {
							outer = outer.parent;
						}
						const fullChain = outer.getText(sf);
						const hasBoundOrGroup = /\.\s*(?:limit|groupBy)\s*\(/.test(fullChain);
						const pkEqRe = new RegExp(`\\beq\\s*\\(\\s*(?:schema\\.)?${tableName}\\.id\\b`);
						if (!hasBoundOrGroup && !pkEqRe.test(fullChain)) {
							findings.push({
								rule: "unbounded_hot_table_select",
								file: norm,
								line: lineOf(node.getStart(sf)),
								endLine: lineOf(outer.getEnd()),
								snippet: `${tableName}: ${fullChain.replace(/\s+/g, " ").trim().slice(0, 120)}`,
								message:
									`Неограниченный SELECT из горячей таблицы \`${tableName}\` без \`.limit(...)\`, \`.groupBy(...)\`, SQL-агрегата или \`eq(${tableName}.id, ...)\` — риск OOM на хостах 4 ГБ ОЗУ / HDD (прецедент \`reorderSuggestionService.ts:94\`)!`,
							});
						}
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const STRICT_RFC4122_UUID_FRAGMENT_RE = /\[1-[58]\]\[0-9a-f\]\{3\}-\[89ab\]\[0-9a-f\]\{3\}/i;

/**
 * ROT-058 Bonus Rule (`strict-rfc4122-uuid-regex`):
 * Blocks strict RFC4122 version/variant regexes (`[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}`) in API/shared code
 * because PG18 accepts any canonical 8-4-4-4-12 hex UUID including deterministic seed UUIDs (`01a00000-...`)
 * — strict RFC4122 regexes caused 404 on `/api/agent/sessions/:id/events`.
 */
export function scanStrictRfc4122UuidRegex(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/")) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|demo|sampleData)\//.test(norm) ||
		!STRICT_RFC4122_UUID_FRAGMENT_RE.test(content)
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node) => {
		if (ts.isRegularExpressionLiteral(node) || ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
			const raw = ts.isRegularExpressionLiteral(node) ? node.getText(sf) : node.text;
			if (STRICT_RFC4122_UUID_FRAGMENT_RE.test(raw)) {
				findings.push({
					rule: "strict_rfc4122_uuid_regex",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: raw.replace(/\s+/g, " ").trim().slice(0, 120),
					message:
						"Строгий RFC4122 UUID-регекс `[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}` роняет детерминированные сид-UUID PG18 (`01a00000-...`) с 400/404 (прецедент `/api/agent/sessions/:id/events`)! Используй PG-совместимый `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i` или `z.string().regex(...)`.",
				});
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/* ----------------------------------------------------- ROT-062 V4 Backend AST Guards */

function camelToSnakeCase(name) {
	return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

const NON_TABLE_SQL_INTERP_ROOTS = new Set([
	"sql",
	"req",
	"request",
	"reply",
	"ctx",
	"context",
	"opts",
	"options",
	"params",
	"query",
	"body",
	"input",
	"filter",
	"filters",
	"row",
	"item",
	"cfg",
	"config",
	"env",
	"process",
	"Math",
	"Date",
	"JSON",
	"Number",
	"String",
	"Array",
	"Object",
	"principal",
	"parsed",
	"dto",
	"range",
	"bounds",
	"window",
	"period",
	"args",
	"payload",
]);

/**
 * ROT-062 P0 Backend AST Guard (`drizzle-unaliased-correlated-subquery`):
 * Catches Drizzle ORM single-table correlated subquery prefix-stripping disaster (proven live in PG18
 * on `executiveDoctorsQuery.ts` where `0 !== 50`!):
 * Even when `const a1 = alias(appointments, "a1"); tx.select(...).from(a1)` is used, in a single-table
 * `.from(a1)` query (without JOIN), Drizzle STILL strips `"a1".` and renders `${a1.id}` or `${appointments.id}`
 * as bare `"id"`, which PostgreSQL resolves to the INNER subquery table (`a2.id <> a2.id` = ALWAYS `false`!).
 *
 * Detects ANY `${<tableOrAlias>.<col>}` inside `sql\`...\`` OR `sql<T>\`...\`` containing `FROM <tbl> <innerAlias>`
 * / `JOIN <tbl> <innerAlias>` when:
 *  (a) `<tbl>` matches the outer table (direct snake_case OR via `const a1 = alias(<tbl>, ...)`), OR
 *  (b) `<outerVar>` is a schema table/alias and `<innerAlias>.<colSnake>` appears in the same subquery (cross-table column shadowing, e.g. `gd.organization_id = ${payments.organizationId}`).
 *
 * The ONLY safe pattern: `const a1 = alias(table, "a1")` + `.from(a1)` + literal SQL `"a1"."id"` (never `${a1.id}`).
 */
export function scanDrizzleUnaliasedCorrelatedSubquery(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|migrations)\//.test(norm) ||
		!content.includes("sql")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	// Collect schema-imported table identifiers and `const a1 = alias(tableVar, "a1")` declarations
	const schemaTableVars = new Map(); // localIdent -> snakeTableName
	const aliasTableMap = new Map(); // aliasVar -> snakeTableName
	const collectTables = (n) => {
		if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
			const spec = n.moduleSpecifier.text;
			if (/schema/i.test(spec) && n.importClause?.namedBindings && ts.isNamedImports(n.importClause.namedBindings)) {
				for (const el of n.importClause.namedBindings.elements) {
					const orig = el.propertyName ? el.propertyName.text : el.name.text;
					schemaTableVars.set(el.name.text, camelToSnakeCase(orig));
				}
			}
		} else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			const init = unwrapExprNode(n.initializer);
			if (init && ts.isCallExpression(init)) {
				const callee = unwrapExprNode(init.expression);
				const calleeName =
					callee && ts.isIdentifier(callee)
						? callee.text
						: callee && ts.isPropertyAccessExpression(callee)
							? callee.name.text
							: "";
				if (calleeName === "alias" && init.arguments.length >= 1) {
					const target = unwrapExprNode(init.arguments[0]);
					const targetName =
						target && ts.isIdentifier(target)
							? target.text
							: target && ts.isPropertyAccessExpression(target)
								? target.name.text
								: "";
					if (targetName) {
						aliasTableMap.set(n.name.text, schemaTableVars.get(targetName) ?? camelToSnakeCase(targetName));
					}
				}
			}
		}
		ts.forEachChild(n, collectTables);
	};
	collectTables(sf);

	const SUBQUERY_TABLE_RE =
		/\b(?:from|join)\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s+(?:as\s+)?([a-z_][a-z0-9_]*)\b/gi;
	const SQL_STOP_KEYWORDS = new Set([
		"where",
		"on",
		"set",
		"inner",
		"left",
		"right",
		"full",
		"cross",
		"join",
		"group",
		"order",
		"limit",
		"offset",
		"union",
		"having",
		"values",
		"select",
		"and",
		"or",
		"as",
		"using",
		"returning",
	]);

	const UNIVERSAL_SHADOW_COLS = new Set(["id", "organization_id", "created_at", "updated_at"]);

	const enclosingQueryHasJoin = (sqlNode) => {
		let cur = sqlNode.parent;
		for (let d = 0; d < 16 && cur; d++) {
			if (ts.isFunctionLike(cur)) return false;
			if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
				const m = cur.expression.name.text;
				if (m === "where" || m === "from" || m === "select" || m === "selectDistinct") {
					let outer = cur;
					while (outer.parent && (ts.isPropertyAccessExpression(outer.parent) || ts.isCallExpression(outer.parent))) {
						outer = outer.parent;
					}
					return /\.\s*(?:innerJoin|leftJoin|rightJoin|fullJoin)\s*\(/.test(outer.getText(sf));
				}
			}
			cur = cur.parent;
		}
		return false;
	};

	// Find balanced `(select ... from <tbl> <alias> ...)` subquery spans inside concatenated SQL string
	const extractSubqueryScopes = (rawSql) => {
		const scopes = [];
		const selectRe = /\bselect\b/gi;
		let sm;
		while ((sm = selectRe.exec(rawSql)) !== null) {
			// Walk backwards to enclosing '(' if present
			let openParenIdx = -1;
			let depthBack = 0;
			for (let i = sm.index - 1; i >= 0; i--) {
				const ch = rawSql[i];
				if (ch === ")") depthBack++;
				else if (ch === "(") {
					if (depthBack === 0) {
						openParenIdx = i;
						break;
					}
					depthBack--;
				}
			}
			// Walk forwards from openParenIdx (or sm.index) to matching ')' (or end of SQL)
			let endIdx = rawSql.length;
			if (openParenIdx >= 0) {
				let depth = 0;
				for (let i = openParenIdx; i < rawSql.length; i++) {
					if (rawSql[i] === "(") depth++;
					else if (rawSql[i] === ")") {
						depth--;
						if (depth === 0) {
							endIdx = i;
							break;
						}
					}
				}
			}
			const scopeStart = openParenIdx >= 0 ? openParenIdx : sm.index;
			const subSql = rawSql.slice(scopeStart, endIdx);
			const tables = [];
			SUBQUERY_TABLE_RE.lastIndex = 0;
			let tm;
			while ((tm = SUBQUERY_TABLE_RE.exec(subSql)) !== null) {
				const tbl = tm[1].toLowerCase();
				const aliasName = tm[2].toLowerCase();
				if (SQL_STOP_KEYWORDS.has(aliasName)) continue;
				tables.push({ table: tbl, alias: aliasName, fromOffset: scopeStart + tm.index });
			}
			if (tables.length > 0) {
				scopes.push({ start: scopeStart, end: endIdx, subSql, tables });
			}
		}
		return scopes;
	};

	const walk = (node) => {
		if (
			ts.isTaggedTemplateExpression(node) &&
			ts.isIdentifier(node.tag) &&
			node.tag.text === "sql" &&
			ts.isTemplateExpression(node.template)
		) {
			// Build raw SQL string while recording exact character offset of every template span expression
			let rawSql = node.template.head.text;
			const spanOffsets = [];
			for (const sp of node.template.templateSpans) {
				const offset = rawSql.length;
				spanOffsets.push({ sp, offset });
				rawSql += ` __EXPR__ ${sp.literal.text}`;
			}

			const scopes = extractSubqueryScopes(rawSql);
			const hasJoin = scopes.length > 0 && enclosingQueryHasJoin(node);
			if (scopes.length > 0 && !hasJoin) {
				const seenLines = new Set();
				for (const { sp, offset } of spanOffsets) {
					const expr = unwrapExprNode(sp.expression);
					if (!expr || !ts.isPropertyAccessExpression(expr)) continue;
					const colProp = expr.name.text;
					const colSnake = camelToSnakeCase(colProp);
					const obj = unwrapExprNode(expr.expression);
					let rootIdent = "";
					if (obj && ts.isIdentifier(obj)) {
						rootIdent = obj.text;
					} else if (obj && ts.isPropertyAccessExpression(obj)) {
						rootIdent = obj.name.text;
					}
					if (!rootIdent || NON_TABLE_SQL_INTERP_ROOTS.has(rootIdent)) continue;

					// Only consider subquery scopes that ACTUALLY enclose this interpolation (after FROM <tbl> <alias>)
					const enclosingScopes = scopes.filter(
						(sc) => offset >= sc.start && offset <= sc.end && sc.tables.some((t) => offset >= t.fromOffset),
					);
					if (enclosingScopes.length === 0) continue;

					const resolvedTable =
						aliasTableMap.get(rootIdent) ??
						schemaTableVars.get(rootIdent) ??
						camelToSnakeCase(rootIdent);
					const isKnownSchemaOrAlias = aliasTableMap.has(rootIdent) || schemaTableVars.has(rootIdent);

					let hit = null;
					let isSelf = false;
					for (const sc of enclosingScopes) {
						const selfMatch = sc.tables.find((t) => t.table === resolvedTable);
						if (selfMatch) {
							hit = selfMatch;
							isSelf = true;
							break;
						}
						if (!hasJoin && isKnownSchemaOrAlias) {
							const shadowMatch = sc.tables.find(
								(t) =>
									UNIVERSAL_SHADOW_COLS.has(colSnake) ||
									new RegExp(`\\b${t.alias}\\."?${colSnake}"?\\b`, "i").test(sc.subSql),
							);
							if (shadowMatch) {
								hit = shadowMatch;
								isSelf = false;
								break;
							}
						}
					}

					if (hit) {
						const ln = lineOf(expr.getStart(sf));
						if (seenLines.has(ln)) continue;
						seenLines.add(ln);
						const reason = isSelf
							? `само-корреляция \`${hit.table} ${hit.alias}\` с \`\${${rootIdent}.${colProp}}\``
							: `теневая колонка \`${hit.alias}.${colSnake}\` на таблице \`${hit.table}\` с \`\${${rootIdent}.${colProp}}\``;
						findings.push({
							rule: "drizzle_unaliased_correlated_subquery",
							file: norm,
							line: ln,
							snippet: `${rootIdent}.${colProp} inside FROM ${hit.table} ${hit.alias}`,
							message:
								`P0 баг Drizzle ORM (${reason}): в однотабличном \`.from(...)\` (ДАЖЕ с \`alias(table, "a1")\`!) Drizzle опускает префикс таблицы и рендерит голую \`"${colSnake}"\`, которую PG18 привязывает к внутренней таблице \`${hit.alias}\` (прецедент \`executiveDoctorsQuery.ts\` -> фейковые \`0%\`)! Используй \`const a1 = alias(${resolvedTable}, "a1")\` + \`.from(a1)\` и явно квалифицируй внешние колонки литералом \`"a1"."${colSnake}"\` в SQL.`,
						});
					}
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const TX_QUERY_METHODS = new Set([
	"select",
	"selectDistinct",
	"selectDistinctOn",
	"insert",
	"update",
	"delete",
	"execute",
	"query",
]);
const TX_PARAM_NAME_RE = /^(?:tx|trx|tenantTx|readTx|writeTx|pgTx|dbTx|txDb|scopedTx|executor)$/i;
const TX_WRAPPER_NAME_RE =
	/^(?:transaction|runReadTx|runWriteTx|withTenantTx|withTenantTransaction|withTenantReadCtx|withTenantWriteCtx|withTenantReportScope|withReadTx|withWriteTx|withSavepoint)$/;
const NON_DB_HELPER_ROOT_RE = /^(?:console|logger|request|req|fastify|reply|JSON|Math|Object|Array|Promise|Map|Set|WeakMap|WeakSet)$/;

/**
 * ROT-062 Rule #6 / V5 (`pg-tx-concurrent-promise-all`):
 * Catches `Promise.all([...])` and `Promise.allSettled([...])` that execute `>= 2` operations on the
 * SAME Drizzle/pg transaction object (`tx.select/insert/update/delete/execute`, positional helper arg
 * `revenueTimeline(scope, "day", scopedTx)`, object property arg `{ tx }`, or 1-hop local closure
 * capturing `tx`), OR `Promise.all(arr.map(... tx.*))`.
 * Concurrent queries on one PG connection trigger `pg` v9 deprecation & transaction race conditions.
 */
export function scanPgTxConcurrentPromiseAll(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		!content.includes("Promise.")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const isTxWrapperCall = (callNode) => {
		const callee = unwrapExprNode(callNode.expression);
		const name =
			callee && ts.isIdentifier(callee)
				? callee.text
				: callee && ts.isPropertyAccessExpression(callee)
					? callee.name.text
					: "";
		return TX_WRAPPER_NAME_RE.test(name);
	};

	const isTxIdentifier = (node, activeTxNames) => {
		const e = unwrapExprNode(node);
		return Boolean(e && ts.isIdentifier(e) && (activeTxNames.has(e.text) || TX_PARAM_NAME_RE.test(e.text)));
	};

	const isIgnoredHelperCallee = (calleeExpr) => {
		const c = unwrapExprNode(calleeExpr);
		if (!c) return true;
		if (ts.isPropertyAccessExpression(c)) {
			const rootTxt = c.expression.getText(sf);
			if (NON_DB_HELPER_ROOT_RE.test(rootTxt) || /(?:^|\.)log$/.test(rootTxt)) return true;
		}
		if (ts.isIdentifier(c) && /^(?:String|Number|Boolean|Symbol|BigInt|Error|TypeError|RangeError|setTimeout|setInterval|clearTimeout|clearInterval)$/.test(c.text)) {
			return true;
		}
		return false;
	};

	const collectTxCalls = (root, activeTxNames, localTxClosures = null, out = new Set()) => {
		const inspect = (n) => {
			if (n !== root && ts.isCallExpression(n) && isTxWrapperCall(n)) {
				// Independent inner transaction has its own connection/savepoint scope
				return;
			}
			if (ts.isCallExpression(n)) {
				// 1. Direct query method on tx: tx.select(), scopedTx.execute(), txDb.update()
				if (ts.isPropertyAccessExpression(n.expression)) {
					const method = n.expression.name.text;
					if (TX_QUERY_METHODS.has(method)) {
						const recv = unwrapExprNode(n.expression.expression);
						if (recv && ts.isIdentifier(recv) && (activeTxNames.has(recv.text) || TX_PARAM_NAME_RE.test(recv.text))) {
							out.add(recv.text);
						}
					}
				}
				// 2. 1-hop local closure capturing an active tx (e.g. readOptionalSbpSecret("k"))
				const calleeId = unwrapExprNode(n.expression);
				if (localTxClosures && calleeId && ts.isIdentifier(calleeId)) {
					const captured = localTxClosures.get(calleeId.text);
					if (captured) {
						for (const txName of captured) out.add(txName);
					}
				}
				// 3. Helper call passing active tx positionally or inside an object literal ({ tx }, { db: scopedTx })
				if (!isTxWrapperCall(n) && !isIgnoredHelperCallee(n.expression)) {
					for (const rawArg of n.arguments) {
						const arg = unwrapExprNode(rawArg);
						if (!arg) continue;
						if (isTxIdentifier(arg, activeTxNames)) {
							out.add(arg.text);
						} else if (ts.isObjectLiteralExpression(arg)) {
							for (const prop of arg.properties) {
								if (ts.isShorthandPropertyAssignment(prop)) {
									if (activeTxNames.has(prop.name.text) || TX_PARAM_NAME_RE.test(prop.name.text)) {
										out.add(prop.name.text);
									}
								} else if (ts.isPropertyAssignment(prop)) {
									const val = unwrapExprNode(prop.initializer);
									if (val && isTxIdentifier(val, activeTxNames)) {
										out.add(val.text);
									}
								}
							}
						}
					}
				}
			}
			ts.forEachChild(n, inspect);
		};
		inspect(root);
		return out;
	};

	const collectLocalTxClosures = (bodyNode, activeTxNames, inherited) => {
		const map = new Map(inherited);
		if (!bodyNode || !ts.isBlock(bodyNode)) return map;
		for (const stmt of bodyNode.statements) {
			if (ts.isVariableStatement(stmt)) {
				for (const decl of stmt.declarationList.declarations) {
					if (ts.isIdentifier(decl.name) && decl.initializer) {
						const init = unwrapExprNode(decl.initializer);
						if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
							const used = collectTxCalls(init.body, activeTxNames, map);
							if (used.size > 0) map.set(decl.name.text, used);
						}
					}
				}
			} else if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
				const used = collectTxCalls(stmt.body, activeTxNames, map);
				if (used.size > 0) map.set(stmt.name.text, used);
			}
		}
		return map;
	};

	const walk = (node, activeTxNames, localTxClosures) => {
		let nextTxNames = activeTxNames;
		let nextClosures = localTxClosures;

		if (ts.isCallExpression(node) && isTxWrapperCall(node)) {
			const cb = node.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
			if (cb) {
				const added = new Set(activeTxNames);
				for (let i = 0; i < cb.parameters.length; i++) {
					const param = cb.parameters[i];
					if (ts.isIdentifier(param.name) && (i === 0 || TX_PARAM_NAME_RE.test(param.name.text))) {
						added.add(param.name.text);
					}
				}
				nextTxNames = added;
			}
		} else if (ts.isFunctionLike(node) && node.parameters) {
			let added = null;
			for (const param of node.parameters) {
				if (ts.isIdentifier(param.name) && TX_PARAM_NAME_RE.test(param.name.text)) {
					if (!added) added = new Set(activeTxNames);
					added.add(param.name.text);
				}
			}
			if (added) nextTxNames = added;
		}

		if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) {
			nextClosures = collectLocalTxClosures(node.body, nextTxNames, localTxClosures);
		}

		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			ts.isIdentifier(node.expression.expression) &&
			node.expression.expression.text === "Promise" &&
			(node.expression.name.text === "all" || node.expression.name.text === "allSettled") &&
			node.arguments.length >= 1
		) {
			const arg0 = unwrapExprNode(node.arguments[0]);
			if (arg0 && ts.isArrayLiteralExpression(arg0)) {
				const countsByTx = new Map();
				for (const el of arg0.elements) {
					const used = collectTxCalls(el, nextTxNames, nextClosures);
					for (const txName of used) {
						countsByTx.set(txName, (countsByTx.get(txName) ?? 0) + 1);
					}
				}
				for (const [txName, count] of countsByTx.entries()) {
					if (count >= 2) {
						findings.push({
							rule: "pg_tx_concurrent_promise_all",
							file: norm,
							line: lineOf(node.getStart(sf)),
							snippet: `Promise.${node.expression.name.text}([... ${count}× ${txName} ...])`,
							message:
								`Параллельные запросы (\`${count}× ${txName}\`) внутри \`Promise.${node.expression.name.text}(...)\` на одном соединении PG18 транзакции вызывают гонку и deprecated в pg v9! Выполняй запросы внутри \`tx\` строго последовательно (\`await\`).`,
						});
						break;
					}
				}
			} else if (
				arg0 &&
				ts.isCallExpression(arg0) &&
				ts.isPropertyAccessExpression(arg0.expression) &&
				arg0.expression.name.text === "map" &&
				arg0.arguments.length >= 1
			) {
				const used = collectTxCalls(arg0.arguments[0], nextTxNames, nextClosures);
				if (used.size > 0) {
					const txName = [...used][0];
					findings.push({
						rule: "pg_tx_concurrent_promise_all",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: `Promise.${node.expression.name.text}(items.map(... ${txName} ...))`,
						message:
							`\`Promise.${node.expression.name.text}(...map(... ${txName}))\`: конкурентные запросы на одном соединении PG18 транзакции! Замени на последовательный \`for (const item of items) { await ${txName}... }\` или батч \`INSERT/VALUES\`.`,
					});
				}
			}
		}

		ts.forEachChild(node, (child) => walk(child, nextTxNames, nextClosures));
	};
	walk(sf, new Set(), new Map());
	return findings;
}

/**
 * ROT-062 Rule #7 (`raw-sql-interpolation`):
 * Standalone diff-scoped AST guard catching `sql.raw(\`...${dynamic}...\`)`, `sql.raw("..." + dynamic)`,
 * `sql.raw(interpolatedVar)`, `tx.execute(sql.raw(...))`, and `pool/client/pg.query(...)` with
 * string interpolation or concatenation (SQL injection protection).
 */
export function scanRawSqlInterpolation(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/")) ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests|migrations)\//.test(norm) ||
		!(content.includes("sql.raw") || content.includes(".query("))
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const isSafeSqlInterpAtom = (expr) => {
		const e = unwrapExprNode(expr);
		if (!e) return false;
		if (ts.isIdentifier(e) && /^[A-Z][A-Z0-9_]+$/.test(e.text)) return true;
		if (ts.isCallExpression(e)) {
			const c = unwrapExprNode(e.expression);
			const nm =
				c && ts.isIdentifier(c)
					? c.text
					: c && ts.isPropertyAccessExpression(c)
						? c.name.text
						: "";
			if (/^(?:quoteIdent|quotePgIdentifier|escapeIdentifier|identifier)$/.test(nm)) return true;
		}
		return false;
	};

	const isDynamicSqlExpr = (expr) => {
		const e = unwrapExprNode(expr);
		if (!e) return false;
		if (ts.isTemplateExpression(e)) {
			return e.templateSpans.some((sp) => !isSafeSqlInterpAtom(sp.expression));
		}
		if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
			return isDynamicSqlExpr(e.left) || isDynamicSqlExpr(e.right) || (!ts.isStringLiteralLike(e.left) && !ts.isNoSubstitutionTemplateLiteral(e.left) && !ts.isTemplateExpression(e.left)) || (!ts.isStringLiteralLike(e.right) && !ts.isNoSubstitutionTemplateLiteral(e.right) && !ts.isTemplateExpression(e.right));
		}
		return false;
	};

	const dynamicSqlVars = new Set();
	const collectVars = (n) => {
		if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
			if (isDynamicSqlExpr(n.initializer)) dynamicSqlVars.add(n.name.text);
		}
		ts.forEachChild(n, collectVars);
	};
	collectVars(sf);

	const walk = (node) => {
		if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
			const callee = node.expression;
			const isSqlRaw = ts.isIdentifier(callee.expression) && callee.expression.text === "sql" && callee.name.text === "raw";
			const isClientQuery =
				/(?:pool|client|pg|dbRaw)$/i.test(callee.expression.getText(sf)) && callee.name.text === "query";
			if ((isSqlRaw || isClientQuery) && node.arguments.length >= 1) {
				const arg0 = unwrapExprNode(node.arguments[0]);
				const hasBindParams = isClientQuery && node.arguments.length >= 2;
				const isRisk =
					isDynamicSqlExpr(arg0) ||
					(!hasBindParams && arg0 && ts.isIdentifier(arg0) && dynamicSqlVars.has(arg0.text));
				if (isRisk) {
					findings.push({
						rule: "raw_sql_string_interpolation",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
						message:
							"Динамическая интерполяция/конкатенация строк в `sql.raw(...)` / `.query(...)` — критический риск SQL-инъекции! Используй параметризованный тег `sql\`... \${val}\`` или `sql.identifier(...)`.",
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const ERR_OBJ_NAME_RE = /^(?:err|error|e|ex|cause|pgErr|dbErr)$/i;
const STACK_OR_SQL_INTERNAL_PROPS = new Set(["stack", "detail", "hint", "query", "where", "internalQuery", "routine"]);

/**
 * ROT-062 Rule #8 (`api-error-leak-stack-or-sql`):
 * AST guard in `apps/api/src/routes/**` catching:
 *  a) ANY `reply.send({ ... err.stack / err.detail / err.hint / err.query / err.where ... })` on any HTTP status;
 *  b) `reply.code(5xx).send({ ... err.message / String(err) ... })` leaking raw DB/internal error messages to clients.
 */
export function scanApiErrorLeakStackOrSql(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/routes/") ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		!content.includes("send(")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const extractStatusFromChain = (expr) => {
		let cur = expr;
		while (cur) {
			if (
				ts.isCallExpression(cur) &&
				ts.isPropertyAccessExpression(cur.expression) &&
				(cur.expression.name.text === "code" || cur.expression.name.text === "status") &&
				cur.arguments.length >= 1
			) {
				const arg = unwrapExprNode(cur.arguments[0]);
				if (arg && ts.isNumericLiteral(arg)) return Number(arg.text);
			}
			if (ts.isPropertyAccessExpression(cur)) cur = cur.expression;
			else if (ts.isCallExpression(cur)) cur = cur.expression;
			else break;
		}
		return null;
	};

	const findPrecedingBlockStatus = (sendCallNode) => {
		let stmt = sendCallNode;
		while (stmt && stmt.parent && !ts.isBlock(stmt.parent)) stmt = stmt.parent;
		if (!stmt || !stmt.parent || !ts.isBlock(stmt.parent)) return null;
		const stmts = stmt.parent.statements;
		const idx = stmts.indexOf(stmt);
		for (let i = idx - 1; i >= Math.max(0, idx - 3); i--) {
			const prev = stmts[i];
			if (ts.isExpressionStatement(prev)) {
				const st = extractStatusFromChain(prev.expression);
				if (st !== null) return st;
			}
		}
		return null;
	};

	const inspectPayloadForLeaks = (payloadNode, is5xx) => {
		const leaks = [];
		const visit = (n) => {
			if (ts.isPropertyAccessExpression(n)) {
				const prop = n.name.text;
				const obj = unwrapExprNode(n.expression);
				const objName = obj && ts.isIdentifier(obj) ? obj.text : "";
				if (ERR_OBJ_NAME_RE.test(objName)) {
					if (STACK_OR_SQL_INTERNAL_PROPS.has(prop)) {
						leaks.push({ kind: "stack_or_sql", expr: `${objName}.${prop}`, node: n });
						return;
					}
					if (is5xx && prop === "message") {
						leaks.push({ kind: "5xx_message", expr: `${objName}.message`, node: n });
						return;
					}
				}
			} else if (
				is5xx &&
				ts.isCallExpression(n) &&
				ts.isIdentifier(n.expression) &&
				n.expression.text === "String" &&
				n.arguments.length === 1
			) {
				const arg = unwrapExprNode(n.arguments[0]);
				if (arg && ts.isIdentifier(arg) && ERR_OBJ_NAME_RE.test(arg.text)) {
					leaks.push({ kind: "5xx_message", expr: `String(${arg.text})`, node: n });
					return;
				}
			}
			ts.forEachChild(n, visit);
		};
		visit(payloadNode);
		return leaks;
	};

	const walk = (node) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "send" &&
			node.arguments.length >= 1
		) {
			const recvText = node.expression.expression.getText(sf);
			if (/\breply\b|\bres\b/.test(recvText)) {
				const status = extractStatusFromChain(node.expression.expression) ?? findPrecedingBlockStatus(node);
				const is5xx = status !== null && status >= 500 && status < 600;
				const leaks = inspectPayloadForLeaks(node.arguments[0], is5xx);
				if (leaks.length > 0) {
					const first = leaks[0];
					findings.push({
						rule: "api_error_leak_stack_or_sql",
						file: norm,
						line: lineOf(first.node.getStart(sf)),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120),
						message:
							first.kind === "stack_or_sql"
								? `Утечка внутренностей сервера/БД (\`${first.expr}\`) в ответе клиенту! Логируй детали через \`request.log.error\`, а клиенту возвращай безопасное сообщение.`
								: `Утечка сырого \`${first.expr}\` на HTTP ${status} в \`reply.send(...)\`! Логируй ошибку через \`request.log.error\` и отдай безопасный русский текст клиенту.`,
					});
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * Guard-Hardener V6 (`pg_tx_external_io_inside_transaction`):
 * Standalone diff-scoped wrapper catching external HTTP/network I/O (`fetch`, `globalThis.fetch`,
 * `http.request`, `https.request`, `undici.request`, `axios.*`) or sync `readFileSync` inside an
 * open PG18 transaction (`db.transaction`, `withTenantWriteCtx`, `withTenantReadCtx`, or `tx` scope),
 * preventing `max:10` pool starvation.
 */
export function scanPgTxExternalIo(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/")) ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!/(?:fetch|http\.|https\.|undici|axios|readFileSync|readFile)/.test(content)
	) {
		return [];
	}
	return scanBackendRotAst(norm, content)
		.filter((f) => f.rule === "network_or_sync_io_inside_tx")
		.map((f) => ({
			...f,
			rule: "pg_tx_external_io_inside_transaction",
			message:
				"Внешний сетевой/файловый I/O внутри открытой PG18 транзакции удерживает соединение пула (`max:10`) до таймаута и может положить всю клинику! Вынеси I/O до/после транзакции или в `onTenantTxCommit`.",
		}));
}

/**
 * Guard-Hardener V6 (`unbounded_module_cache`):
 * Standalone diff-scoped wrapper surfacing module-level `new Map()` / `new Set()` leaks in API
 * services/routes on 4 GB RAM machines (use `BoundedTtlMap`).
 */
export function scanUnboundedModuleCache(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!(content.includes("new Map(") || content.includes("new Set("))
	) {
		return [];
	}
	return scanBackendRotAst(norm, content)
		.filter((f) => f.rule === "unbounded_memory_cache")
		.map((f) => ({
			...f,
			rule: "unbounded_module_cache",
			message:
				"Неограниченный модульный `new Map()` / `new Set()` в прод-коде API — утечка памяти на 4 ГБ ОЗУ! Используй `BoundedTtlMap` с жёстким лимитом и TTL.",
		}));
}

/**
 * Guard-Hardener V9 (`cyrillic_ascii_word_boundary`):
 * Detects JS regex literals and `new RegExp("...")` placing ASCII `\b` directly adjacent to
 * Cyrillic letters, positive Cyrillic character classes, or parenthesized groups containing
 * Cyrillic alternatives. In JS, `\b` only recognizes `[A-Za-z0-9_]`, silently breaking 152-FZ
 * PII/secrecy masking (`aiPrivacyFirewall.ts`, `medicalSecrecyWarden.ts`, `webPushService.ts`)
 * and speech/clinical parsers.
 */
function regexBodyHasCyrillicAsciiWordBoundary(pattern) {
	if (!pattern.includes("\\b") || !/[А-Яа-яЁё]/.test(pattern)) return false;
	const tokens = [];
	let i = 0;
	while (i < pattern.length) {
		const ch = pattern[i];
		if (ch === "\\") {
			const next = pattern[i + 1] ?? "";
			if (next === "b") tokens.push({ type: "b", raw: "\\b", cyr: false });
			else tokens.push({ type: "esc", raw: "\\" + next, cyr: false });
			i += 2;
			continue;
		}
		if (ch === "[") {
			let j = i + 1;
			while (j < pattern.length) {
				if (pattern[j] === "\\") {
					j += 2;
					continue;
				}
				if (pattern[j] === "]") {
					j++;
					break;
				}
				j++;
			}
			const cls = pattern.slice(i, j);
			const isNegated = cls.startsWith("[^");
			const hasCyr = !isNegated && (/[А-Яа-яЁё]/.test(cls) || /\\u04[0-9a-f]{2}/i.test(cls));
			tokens.push({ type: "atom", raw: cls, cyr: hasCyr });
			i = j;
			continue;
		}
		if ("()|?*+^${},".includes(ch)) {
			tokens.push({ type: "meta", raw: ch, cyr: false });
			i++;
			continue;
		}
		tokens.push({ type: "atom", raw: ch, cyr: /[А-Яа-яЁё]/.test(ch) });
		i++;
	}

	const isCyrToken = (t) => Boolean(t && t.type === "atom" && t.cyr);
	const groupStack = [];
	const groupRanges = [];
	for (let k = 0; k < tokens.length; k++) {
		if (tokens[k].raw === "(") groupStack.push(k);
		else if (tokens[k].raw === ")" && groupStack.length > 0) {
			groupRanges.push({ start: groupStack.pop(), end: k });
		}
	}

	const groupStartHasCyr = new Map();
	const groupEndHasCyr = new Map();
	for (const { start, end } of groupRanges) {
		const inner = tokens.slice(start + 1, end);
		let firstIdx = 0;
		if (inner[0]?.raw === "?") {
			if (inner[1]?.raw === ":" || inner[1]?.raw === "=" || inner[1]?.raw === "!") firstIdx = 2;
			else if (inner[1]?.raw === "<" && (inner[2]?.raw === "=" || inner[2]?.raw === "!")) firstIdx = 3;
		}
		let startCyr = false;
		let endCyr = false;
		let depth = 0;
		let altStart = true;
		let prevReal = null;
		for (let m = firstIdx; m < inner.length; m++) {
			const tk = inner[m];
			if (tk.raw === "(") {
				depth++;
				if (altStart && groupStartHasCyr.get(start + 1 + m)) startCyr = true;
				altStart = false;
				prevReal = { isGroupEnd: false, absIdx: start + 1 + m };
				continue;
			}
			if (tk.raw === ")") {
				depth--;
				if (depth === 0) prevReal = { isGroupEnd: true, absIdx: start + 1 + m };
				continue;
			}
			if (depth > 0) continue;
			if (tk.raw === "|") {
				if (prevReal) {
					if (prevReal.isGroupEnd && groupEndHasCyr.get(prevReal.absIdx)) endCyr = true;
					else if (!prevReal.isGroupEnd && isCyrToken(tokens[prevReal.absIdx])) endCyr = true;
				}
				altStart = true;
				prevReal = null;
				continue;
			}
			if (tk.type === "atom") {
				if (altStart && tk.cyr) startCyr = true;
				altStart = false;
				prevReal = { isGroupEnd: false, absIdx: start + 1 + m };
			} else if (tk.raw !== "?" && tk.raw !== "*" && tk.raw !== "+") {
				altStart = false;
			}
		}
		if (prevReal) {
			if (prevReal.isGroupEnd && groupEndHasCyr.get(prevReal.absIdx)) endCyr = true;
			else if (!prevReal.isGroupEnd && isCyrToken(tokens[prevReal.absIdx])) endCyr = true;
		}
		groupStartHasCyr.set(start, startCyr);
		groupEndHasCyr.set(end, endCyr);
	}

	// Skip trailing quantifiers (including brace quantifiers like {2,}, {1,30}, {3}) before \b
	for (let k = 0; k < tokens.length; k++) {
		if (tokens[k].type !== "b") continue;
		const next = tokens[k + 1];
		let prevEffIdx = k - 1;
		while (prevEffIdx >= 0) {
			const tk = tokens[prevEffIdx];
			if (tk.raw === "?" || tk.raw === "*" || tk.raw === "+") {
				prevEffIdx--;
				continue;
			}
			if (tk.raw === "}") {
				let braceStart = prevEffIdx - 1;
				while (braceStart >= 0 && tokens[braceStart].raw !== "{") braceStart--;
				if (braceStart >= 0) {
					prevEffIdx = braceStart - 1;
					continue;
				}
			}
			break;
		}
		const prevEff = tokens[prevEffIdx];
		if (next && (isCyrToken(next) || (next.raw === "(" && groupStartHasCyr.get(k + 1)))) return true;
		if (prevEff && (isCyrToken(prevEff) || (prevEff.raw === ")" && groupEndHasCyr.get(prevEffIdx)))) return true;
	}
	return false;
}

const CYRILLIC_BOUNDARY_SCOPE_RE =
	/^(?:apps\/api\/src\/|packages\/shared\/src\/|apps\/web\/src\/|apps\/website\/|apps\/control-plane\/src\/|apps\/cloud-relay\/src\/|electron\/src\/|scripts\/)/;
const CYRILLIC_BOUNDARY_DETECTOR_EXEMPT_RE =
	/^scripts\/(?:check-[^/]+|lib\/(?:backend-rot-rules|ui-purity-rules|code-health-ast))\.mjs$/;

export function scanCyrillicAsciiWordBoundary(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!CYRILLIC_BOUNDARY_SCOPE_RE.test(norm) ||
		CYRILLIC_BOUNDARY_DETECTOR_EXEMPT_RE.test(norm) ||
		!/\.(?:tsx?|jsx?|mjs|js|cjs)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content.includes("\\b") ||
		!/[А-Яа-яЁё]/.test(content)
	) {
		return [];
	}
	const kind = norm.endsWith(".tsx")
		? ts.ScriptKind.TSX
		: norm.endsWith(".jsx")
			? ts.ScriptKind.JSX
			: /\.(?:mjs|cjs|js)$/.test(norm)
				? ts.ScriptKind.JS
				: ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const checkBody = (body, node, display) => {
		if (regexBodyHasCyrillicAsciiWordBoundary(body)) {
			findings.push({
				rule: "cyrillic_ascii_word_boundary",
				file: norm,
				line: lineOf(node.getStart(sf)),
				snippet: String(display).replace(/\s+/g, " ").trim().slice(0, 140),
				message: BACKEND_ROT_GUIDANCE.cyrillic_ascii_word_boundary,
			});
		}
	};
	const walk = (node) => {
		if (ts.isRegularExpressionLiteral(node)) {
			const raw = node.getText(sf);
			const lastSlash = raw.lastIndexOf("/");
			const body = lastSlash > 0 ? raw.slice(1, lastSlash) : raw;
			checkBody(body, node, raw);
		} else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "RegExp" && node.arguments?.[0]) {
			const a0 = unwrapExprNode(node.arguments[0]);
			if (a0 && (ts.isStringLiteralLike(a0) || ts.isNoSubstitutionTemplateLiteral(a0))) {
				checkBody(a0.text, node, `new RegExp(${JSON.stringify(a0.text)})`);
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * Guard-Hardener V10 (`cyrillic_followed_by_ascii_word_class`):
 * Detects JS regex literals and `new RegExp("...")` placing ASCII `\w` or `\W` immediately after
 * Cyrillic letters, positive Cyrillic character classes, or parenthesized groups ending in Cyrillic.
 * In JS (even with `/u`), `\w` only matches `[A-Za-z0-9_]` and silently misses Cyrillic word endings
 * (e.g. `чувствительн\w+`, `сним\w*`, `мин(?:ут\w*)?`). Union classes like `[\wа-яё-]+` are valid
 * and are explicitly excluded.
 */
function regexBodyHasCyrillicAsciiWordClass(pattern) {
	if (!/\\[wW]/.test(pattern) || !/[А-Яа-яЁё]/.test(pattern)) return false;
	const tokens = [];
	let i = 0;
	while (i < pattern.length) {
		const ch = pattern[i];
		if (ch === "\\") {
			const next = pattern[i + 1] ?? "";
			if (next === "w" || next === "W") tokens.push({ type: "w", raw: "\\" + next, cyr: false });
			else tokens.push({ type: "esc", raw: "\\" + next, cyr: false });
			i += 2;
			continue;
		}
		if (ch === "[") {
			let j = i + 1;
			while (j < pattern.length) {
				if (pattern[j] === "\\") {
					j += 2;
					continue;
				}
				if (pattern[j] === "]") {
					j++;
					break;
				}
				j++;
			}
			const cls = pattern.slice(i, j);
			const isNegated = cls.startsWith("[^");
			const hasCyr = !isNegated && (/[А-Яа-яЁё]/.test(cls) || /\\u04[0-9a-f]{2}/i.test(cls));
			// Character class combining [\wа-яё] is an intentional union class, NOT a bug.
			tokens.push({ type: "atom", raw: cls, cyr: hasCyr });
			i = j;
			continue;
		}
		if ("()|?*+^${},".includes(ch)) {
			tokens.push({ type: "meta", raw: ch, cyr: false });
			i++;
			continue;
		}
		tokens.push({ type: "atom", raw: ch, cyr: /[А-Яа-яЁё]/.test(ch) });
		i++;
	}

	const isCyrToken = (t) => Boolean(t && t.type === "atom" && t.cyr);
	const groupStack = [];
	const groupRanges = [];
	for (let k = 0; k < tokens.length; k++) {
		if (tokens[k].raw === "(") groupStack.push(k);
		else if (tokens[k].raw === ")" && groupStack.length > 0) {
			groupRanges.push({ start: groupStack.pop(), end: k });
		}
	}
	const groupEndHasCyr = new Map();
	for (const { start, end } of groupRanges) {
		const inner = tokens.slice(start + 1, end);
		let firstIdx = 0;
		if (inner[0]?.raw === "?") {
			if (inner[1]?.raw === ":" || inner[1]?.raw === "=" || inner[1]?.raw === "!") firstIdx = 2;
			else if (inner[1]?.raw === "<" && (inner[2]?.raw === "=" || inner[2]?.raw === "!")) firstIdx = 3;
		}
		let endCyr = false;
		let depth = 0;
		let prevReal = null;
		for (let m = firstIdx; m < inner.length; m++) {
			const tk = inner[m];
			if (tk.raw === "(") {
				depth++;
				prevReal = { isGroupEnd: false, absIdx: start + 1 + m };
				continue;
			}
			if (tk.raw === ")") {
				depth--;
				if (depth === 0) prevReal = { isGroupEnd: true, absIdx: start + 1 + m };
				continue;
			}
			if (depth > 0) continue;
			if (tk.raw === "|") {
				if (prevReal) {
					if (prevReal.isGroupEnd && groupEndHasCyr.get(prevReal.absIdx)) endCyr = true;
					else if (!prevReal.isGroupEnd && isCyrToken(tokens[prevReal.absIdx])) endCyr = true;
				}
				prevReal = null;
				continue;
			}
			if (tk.type === "atom") {
				prevReal = { isGroupEnd: false, absIdx: start + 1 + m };
			}
		}
		if (prevReal) {
			if (prevReal.isGroupEnd && groupEndHasCyr.get(prevReal.absIdx)) endCyr = true;
			else if (!prevReal.isGroupEnd && isCyrToken(tokens[prevReal.absIdx])) endCyr = true;
		}
		groupEndHasCyr.set(end, endCyr);
	}

	for (let k = 0; k < tokens.length; k++) {
		if (tokens[k].type !== "w") continue;
		let prevEffIdx = k - 1;
		while (prevEffIdx >= 0) {
			const tk = tokens[prevEffIdx];
			if (tk.raw === "?" || tk.raw === "*" || tk.raw === "+") {
				prevEffIdx--;
				continue;
			}
			if (tk.raw === "}") {
				let braceStart = prevEffIdx - 1;
				while (braceStart >= 0 && tokens[braceStart].raw !== "{") braceStart--;
				if (braceStart >= 0) {
					prevEffIdx = braceStart - 1;
					continue;
				}
			}
			break;
		}
		const prevEff = tokens[prevEffIdx];
		if (prevEff && (isCyrToken(prevEff) || (prevEff.raw === ")" && groupEndHasCyr.get(prevEffIdx)))) return true;
	}
	return false;
}

export function scanCyrillicFollowedByAsciiWordClass(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/") || norm.startsWith("apps/web/src/")) ||
		!/\.(?:tsx?|jsx?|mjs|js)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!/\\[wW]/.test(content) ||
		!/[А-Яа-яЁё]/.test(content)
	) {
		return [];
	}
	const kind = norm.endsWith(".tsx") ? ts.ScriptKind.TSX : norm.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const checkBody = (body, node, display) => {
		if (regexBodyHasCyrillicAsciiWordClass(body)) {
			findings.push({
				rule: "cyrillic_followed_by_ascii_word_class",
				file: norm,
				line: lineOf(node.getStart(sf)),
				snippet: String(display).replace(/\s+/g, " ").trim().slice(0, 140),
				message: BACKEND_ROT_GUIDANCE.cyrillic_followed_by_ascii_word_class,
			});
		}
	};
	const walk = (node) => {
		if (ts.isRegularExpressionLiteral(node)) {
			const raw = node.getText(sf);
			const lastSlash = raw.lastIndexOf("/");
			const body = lastSlash > 0 ? raw.slice(1, lastSlash) : raw;
			checkBody(body, node, raw);
		} else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "RegExp" && node.arguments?.[0]) {
			const a0 = unwrapExprNode(node.arguments[0]);
			if (a0 && (ts.isStringLiteralLike(a0) || ts.isNoSubstitutionTemplateLiteral(a0))) {
				checkBody(a0.text, node, `new RegExp(${JSON.stringify(a0.text)})`);
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

/**
 * Guard-Hardener V10 (`fetch_manual_content_length_without_duplex`):
 * Detects manual `Content-Length` / `content-length` headers passed into `fetch(...)`,
 * `globalThis.fetch(...)`, `window.fetch(...)`, `self.fetch(...)`, `undici.fetch(...)`, or
 * `withFetchTimeout(...)` without `duplex: "half"`.
 * Uses lexical block-scoped variable tracking so sibling branches (e.g. `s3VaultAdapter.ts`
 * stream branch with `duplex: "half"` vs Buffer branch without `content-length`) never false-positive,
 * and completely ignores `reply.header(...)`, `headers.get(...)`, `new Response(...)`, and `http.request(...)`.
 */
function getPropertyKeyNameLower(nameNode) {
	if (!nameNode) return "";
	if (ts.isStringLiteralLike(nameNode) || ts.isNoSubstitutionTemplateLiteral(nameNode)) {
		return nameNode.text.toLowerCase();
	}
	if (ts.isIdentifier(nameNode)) return nameNode.text.toLowerCase();
	return "";
}

function objectLiteralHasContentLengthHeader(objExpr, clHeaderVars) {
	const obj = unwrapExprNode(objExpr);
	if (!obj) return false;
	if (ts.isIdentifier(obj)) return clHeaderVars.has(obj.text);
	if (ts.isNewExpression(obj) && ts.isIdentifier(obj.expression) && obj.expression.text === "Headers") {
		const a0 = obj.arguments?.[0];
		if (!a0) return false;
		return objectLiteralHasContentLengthHeader(a0, clHeaderVars);
	}
	if (ts.isArrayLiteralExpression(obj)) {
		for (const el of obj.elements) {
			if (ts.isArrayLiteralExpression(el) && el.elements.length >= 1) {
				const k = unwrapExprNode(el.elements[0]);
				if (k && ts.isStringLiteralLike(k) && k.text.toLowerCase() === "content-length") return true;
			}
		}
		return false;
	}
	if (ts.isObjectLiteralExpression(obj)) {
		for (const prop of obj.properties) {
			if (ts.isPropertyAssignment(prop) && getPropertyKeyNameLower(prop.name) === "content-length") {
				return true;
			}
			if (ts.isSpreadAssignment(prop)) {
				const spreadTarget = unwrapExprNode(prop.expression);
				if (spreadTarget && objectLiteralHasContentLengthHeader(spreadTarget, clHeaderVars)) {
					return true;
				}
			}
		}
	}
	return false;
}

function inspectFetchInitExpr(expr, clHeaderVars, initVars) {
	const e = unwrapExprNode(expr);
	if (!e) return { hasManualCl: false, hasDuplexHalf: false };
	if (ts.isIdentifier(e)) {
		return initVars.get(e.text) ?? { hasManualCl: false, hasDuplexHalf: false };
	}
	if (!ts.isObjectLiteralExpression(e)) {
		return { hasManualCl: false, hasDuplexHalf: false };
	}
	let hasManualCl = false;
	let hasDuplexHalf = false;
	for (const prop of e.properties) {
		if (ts.isSpreadAssignment(prop)) {
			const spread = inspectFetchInitExpr(prop.expression, clHeaderVars, initVars);
			if (spread.hasManualCl) hasManualCl = true;
			if (spread.hasDuplexHalf) hasDuplexHalf = true;
			continue;
		}
		if (ts.isShorthandPropertyAssignment(prop)) {
			if (prop.name.text === "headers" && clHeaderVars.has("headers")) {
				hasManualCl = true;
			}
			continue;
		}
		if (!ts.isPropertyAssignment(prop)) continue;
		const key = getPropertyKeyNameLower(prop.name);
		if (key === "headers") {
			if (objectLiteralHasContentLengthHeader(prop.initializer, clHeaderVars)) {
				hasManualCl = true;
			}
		} else if (key === "duplex") {
			const val = unwrapExprNode(prop.initializer);
			if (val && (ts.isStringLiteralLike(val) || ts.isNoSubstitutionTemplateLiteral(val)) && val.text === "half") {
				hasDuplexHalf = true;
			}
		}
	}
	return { hasManualCl, hasDuplexHalf };
}

export function scanFetchManualContentLengthWithoutDuplex(filePath, content) {
	const norm = filePath.replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/") || norm.startsWith("packages/shared/src/") || norm.startsWith("apps/web/src/")) ||
		!/\.(?:tsx?|jsx?|mjs|js)$/.test(norm) ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!/content-length/i.test(content) ||
		!/(?:\bfetch\b|withFetchTimeout)/i.test(content)
	) {
		return [];
	}
	const kind = norm.endsWith(".tsx") ? ts.ScriptKind.TSX : norm.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const isFetchCall = (callee) => {
		const c = unwrapExprNode(callee);
		if (!c) return false;
		if (ts.isIdentifier(c) && (c.text === "fetch" || c.text === "withFetchTimeout")) return true;
		if (ts.isPropertyAccessExpression(c) && c.name.text === "fetch") {
			const recv = unwrapExprNode(c.expression);
			if (recv && ts.isIdentifier(recv) && /^(?:globalThis|window|self|undici)$/.test(recv.text)) return true;
		}
		return false;
	};

	const walk = (node, clHeaderVars, initVars) => {
		let curHeaders = clHeaderVars;
		let curInits = initVars;
		if (ts.isBlock(node) || ts.isFunctionLike(node)) {
			curHeaders = new Set(clHeaderVars);
			curInits = new Map(initVars);
		}

		// Track variable declarations (shadowing removes stale outer state)
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
			const varName = node.name.text;
			curHeaders.delete(varName);
			curInits.delete(varName);
			if (node.initializer) {
				if (objectLiteralHasContentLengthHeader(node.initializer, curHeaders)) {
					curHeaders.add(varName);
				}
				const initInfo = inspectFetchInitExpr(node.initializer, curHeaders, curInits);
				if (initInfo.hasManualCl || initInfo.hasDuplexHalf) {
					curInits.set(varName, initInfo);
				}
			}
		}

		// Track header mutation: headers["content-length"] = ...
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			ts.isElementAccessExpression(node.left) &&
			node.left.argumentExpression &&
			ts.isStringLiteralLike(node.left.argumentExpression) &&
			node.left.argumentExpression.text.toLowerCase() === "content-length"
		) {
			const target = unwrapExprNode(node.left.expression);
			if (target && ts.isIdentifier(target)) {
				curHeaders.add(target.text);
			}
		}

		// Track header mutation: headers.set("content-length", ...) / headers.append("content-length", ...)
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			(node.expression.name.text === "set" || node.expression.name.text === "append") &&
			node.arguments.length >= 2
		) {
			const keyArg = unwrapExprNode(node.arguments[0]);
			if (keyArg && ts.isStringLiteralLike(keyArg) && keyArg.text.toLowerCase() === "content-length") {
				const target = unwrapExprNode(node.expression.expression);
				if (target && ts.isIdentifier(target)) {
					curHeaders.add(target.text);
				}
			}
		}

		// Inspect fetch(url, init) / withFetchTimeout(url, init, ...)
		if (ts.isCallExpression(node) && isFetchCall(node.expression) && node.arguments.length >= 2) {
			const info = inspectFetchInitExpr(node.arguments[1], curHeaders, curInits);
			if (info.hasManualCl && !info.hasDuplexHalf) {
				findings.push({
					rule: "fetch_manual_content_length_without_duplex",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
					message: BACKEND_ROT_GUIDANCE.fetch_manual_content_length_without_duplex,
				});
			}
		}

		ts.forEachChild(node, (child) => walk(child, curHeaders, curInits));
	};
	walk(sf, new Set(), new Map());
	return findings;
}

const FISCAL_HARDCODE_EXEMPT_PATH_RE = /(?:^|\/)(?:__tests__|tests|migrations|drizzle|seeds?|sampleData)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

/**
 * Guard-Hardener V12 (`hardcoded_fiscal_owner_or_tax_system`):
 * Detects hardcoded `fiscalizationOwner: "local_kkt"` or `taxSystem: "usn_income"`
 * object properties in production `apps/api/src/routes/**` and `apps/api/src/services/**`.
 * Exempts tests, migrations, seeds, and comments (via TypeScript Compiler AST).
 */
export function scanHardcodedFiscalOwnerOrTaxSystem(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/api/src/routes/") || norm.startsWith("apps/api/src/services/")) ||
		!/\.(?:ts|js|mjs)$/.test(norm) ||
		FISCAL_HARDCODE_EXEMPT_PATH_RE.test(norm) ||
		(!content.includes("local_kkt") && !content.includes("usn_income"))
	) {
		return [];
	}
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const walk = (node) => {
		if (ts.isPropertyAssignment(node)) {
			const key = node.name.getText(sf).replace(/['"]/g, "");
			const val = unwrapExprNode(node.initializer);
			if (
				val &&
				(ts.isStringLiteralLike(val) || ts.isNoSubstitutionTemplateLiteral(val)) &&
				((key === "fiscalizationOwner" && val.text === "local_kkt") ||
					(key === "taxSystem" && val.text === "usn_income"))
			) {
				findings.push({
					rule: "hardcoded_fiscal_owner_or_tax_system",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: `${key}: "${val.text}"`,
					message: BACKEND_ROT_GUIDANCE.hardcoded_fiscal_owner_or_tax_system,
				});
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const VAULT_SECRET_KEY_SHAPE_RE = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$|^[a-z][a-z0-9_]*(?:_api_key|_api_token|_token|_secret|_password|_client_id|_private_key)$/i;

/**
 * Guard-Hardener V12 (`vault_secret_key_split_brain`):
 * Cross-checks literal `secretKey` values written in `apps/web/src/**`,
 * literal `resolveOperationalVaultSecret(orgId, "...")` keys read in `apps/api/src/**`,
 * and secret-shaped `settingKey` literals against:
 *   - `registryKeys`: all `key: "..."` entries in `packages/shared/src/settings/domains/*.ts`
 *   - `apiReaderKeys`: all secret-shaped literals read via vault/tester helpers in `apps/api/src/**`
 * Zero silent hiding: open RATCHET tickets remain visible in scanner reports and diff checks only block added lines.
 */
export function scanVaultSecretKeySplitBrain(filePath, content, context = {}) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!(norm.startsWith("apps/web/src/") || norm.startsWith("apps/api/src/")) ||
		!/\.(?:tsx?|jsx?|mjs)$/.test(norm) ||
		FISCAL_HARDCODE_EXEMPT_PATH_RE.test(norm) ||
		(!content.includes("secretKey") && !content.includes("resolveOperationalVaultSecret") && !content.includes("settingKey"))
	) {
		return [];
	}
	const registryKeys = context.registryKeys instanceof Set ? context.registryKeys : null;
	const apiReaderKeys = context.apiReaderKeys instanceof Set ? context.apiReaderKeys : null;
	if (!registryKeys && !apiReaderKeys) return [];

	const kind = norm.endsWith(".tsx") ? ts.ScriptKind.TSX : norm.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const findings = [];
	const seen = new Set();
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const checkKey = (secretKey, node, sourceKind) => {
		const trimmed = secretKey.trim();
		if (!trimmed || !VAULT_SECRET_KEY_SHAPE_RE.test(trimmed)) return;
		const line = lineOf(node.getStart(sf));
		const reasons = [];
		if (sourceKind === "ui_secret_key" && apiReaderKeys && !apiReaderKeys.has(trimmed)) {
			reasons.push("нет читателя в apps/api/src");
		}
		if (registryKeys && !registryKeys.has(trimmed)) {
			reasons.push("не объявлен в SETTINGS_REGISTRY (packages/shared/src/settings/domains/)");
		}
		if (reasons.length === 0) return;
		const dedupKey = `${norm}:${line}:${trimmed}`;
		if (seen.has(dedupKey)) return;
		seen.add(dedupKey);
		findings.push({
			rule: "vault_secret_key_split_brain",
			file: norm,
			line,
			snippet: `${sourceKind}="${trimmed}" (${reasons.join("; ")})`,
			message: BACKEND_ROT_GUIDANCE.vault_secret_key_split_brain,
		});
	};

	const walk = (node) => {
		if (norm.startsWith("apps/web/src/")) {
			if (ts.isPropertyAssignment(node)) {
				const prop = node.name.getText(sf).replace(/['"]/g, "");
				const val = unwrapExprNode(node.initializer);
				if ((prop === "secretKey" || prop === "settingKey") && val && (ts.isStringLiteralLike(val) || ts.isNoSubstitutionTemplateLiteral(val))) {
					if (prop === "secretKey" || /(?:_api_key|_api_token|_token|_secret|_password|_private_key)$/i.test(val.text)) {
						checkKey(val.text, node, prop === "secretKey" ? "ui_secret_key" : "ui_setting_key");
					}
				}
			} else if (ts.isJsxAttribute(node) && node.name.getText(sf) === "secretKey" && node.initializer) {
				let valStr = null;
				if (ts.isStringLiteral(node.initializer)) valStr = node.initializer.text;
				else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
					const inner = unwrapExprNode(node.initializer.expression);
					if (inner && (ts.isStringLiteralLike(inner) || ts.isNoSubstitutionTemplateLiteral(inner))) valStr = inner.text;
				}
				if (valStr) checkKey(valStr, node, "ui_secret_key");
			}
		} else if (norm.startsWith("apps/api/src/")) {
			if (
				ts.isCallExpression(node) &&
				ts.isIdentifier(node.expression) &&
				node.expression.text === "resolveOperationalVaultSecret" &&
				node.arguments.length >= 2
			) {
				const keyArg = unwrapExprNode(node.arguments[1]);
				if (keyArg && (ts.isStringLiteralLike(keyArg) || ts.isNoSubstitutionTemplateLiteral(keyArg))) {
					checkKey(keyArg.text, keyArg, "api_vault_read");
				}
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const MDLP_CRPT_FILE_RE = /(?:^|\/)(?:mdlp|crpt)[^/]*\.(?:[cm]?[jt]s)$|\/mdlp\//i;
const MDLP_CRPT_CLOUD_HINT_RE = /api\.mdlp\.crpt\.ru|CRPT_API_URL|MDLP_API_URL|crptApiUrl|defaultCrptTransport|probeCrptGatewayHttp/i;
const LAN_RV_EXEMPT_RE = /lanRegistrar|mdlp_lan_rv|MDLP_REGISTRAR|registrarUrl|lanRv/i;

function isBearerAuthValueNode(expr) {
	const v = unwrapExprNode(expr);
	if (!v) return false;
	if (ts.isStringLiteralLike(v) || ts.isNoSubstitutionTemplateLiteral(v)) {
		return /^\s*bearer\b/i.test(v.text);
	}
	if (ts.isTemplateExpression(v)) {
		return /^\s*bearer\b/i.test(v.head.text);
	}
	if (ts.isBinaryExpression(v) && v.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		return isBearerAuthValueNode(v.left);
	}
	if (ts.isConditionalExpression(v)) {
		return isBearerAuthValueNode(v.whenTrue) || isBearerAuthValueNode(v.whenFalse);
	}
	return false;
}

function isInsideLanRegistrarBranch(node, sf) {
	let cur = node.parent;
	while (cur) {
		if (ts.isIfStatement(cur)) {
			const condText = cur.expression.getText(sf);
			const inThen = node.getStart(sf) >= cur.thenStatement.getStart(sf) && node.getEnd() <= cur.thenStatement.getEnd();
			if (inThen && LAN_RV_EXEMPT_RE.test(condText) && !MDLP_CRPT_CLOUD_HINT_RE.test(condText)) {
				return true;
			}
		}
		if (ts.isFunctionLike(cur)) {
			const fnName = cur.name?.getText(sf) ?? "";
			if (/lan(?:rv|registrar)|registrar/i.test(fnName)) return true;
			break;
		}
		cur = cur.parent;
	}
	return false;
}

/**
 * Guard-Hardener V17 (`crpt_mdlp_bearer_auth`):
 * Catches `Authorization: Bearer ...` inside CRPT/MDLP cloud production modules
 * (`apps/api/src/**`), because CRPT MDLP requires `Authorization: token <token>`
 * (precedent `mdlpOutboxDaemon.ts:184` 401 bug fixed in `2e066974ac`).
 * Exempts tests, comments, and local LAN hardware Registrar of Disposal (`mdlp_lan_rv` / `lanRegistrarToken`).
 */
export function scanCrptMdlpBearerAuth(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:[cm]?[jt]s)$/.test(norm) ||
		/\.(?:test|spec|d)\.[cm]?[jt]s$/.test(norm) ||
		/\/(?:__tests__|tests)\//.test(norm) ||
		!content ||
		!/bearer/i.test(content) ||
		!/authorization/i.test(content)
	) {
		return [];
	}
	const isMdlpCrptScope = MDLP_CRPT_FILE_RE.test(norm) || /api\.mdlp\.crpt\.ru|CRPT_API_URL|MDLP_API_URL/.test(content);
	if (!isMdlpCrptScope) return [];

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const emit = (node) => {
		if (isInsideLanRegistrarBranch(node, sf)) return;
		const valText = node.getText(sf).replace(/\s+/g, " ").slice(0, 120);
		if (LAN_RV_EXEMPT_RE.test(valText) && !MDLP_CRPT_CLOUD_HINT_RE.test(valText)) return;
		findings.push({
			rule: "crpt_mdlp_bearer_auth",
			file: norm,
			line: lineOf(node.getStart(sf)),
			snippet: valText,
			message: BACKEND_ROT_GUIDANCE.crpt_mdlp_bearer_auth,
		});
	};

	const walk = (node) => {
		if (ts.isPropertyAssignment(node)) {
			const key = getPropertyKeyNameLower(node.name);
			if (key === "authorization" && isBearerAuthValueNode(node.initializer)) {
				emit(node);
			}
		} else if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			isBearerAuthValueNode(node.right)
		) {
			const left = unwrapExprNode(node.left);
			const isPropAuth = left && ts.isPropertyAccessExpression(left) && left.name.text.toLowerCase() === "authorization";
			const isElemAuth =
				left &&
				ts.isElementAccessExpression(left) &&
				left.argumentExpression &&
				ts.isStringLiteralLike(left.argumentExpression) &&
				left.argumentExpression.text.toLowerCase() === "authorization";
			if (isPropAuth || isElemAuth) emit(node);
		} else if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			(node.expression.name.text === "set" || node.expression.name.text === "append") &&
			node.arguments.length >= 2
		) {
			const hName = unwrapExprNode(node.arguments[0]);
			if (
				hName &&
				ts.isStringLiteralLike(hName) &&
				hName.text.toLowerCase() === "authorization" &&
				isBearerAuthValueNode(node.arguments[1])
			) {
				emit(node);
			}
		}
		ts.forEachChild(node, walk);
	};
	walk(sf);
	return findings;
}

const ACQUIRING_AMOUNT_KEYS_RE = /^(?:amount|amounttiyn|amounttiyin|amount_received|amount_total)$/i;
const ACQUIRING_ADAPTER_EXEMPT_RE = /(?:^|\/)(?:__tests__|tests)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]s$|\/acquiringProviderAdapter\.ts$/i;

function isAcquiringAmountReadCall(node) {
	const expr = unwrapExprNode(node);
	if (!expr || !ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression)) return false;
	const fnName = expr.expression.text;
	if (fnName !== "readBigIntProp" && fnName !== "readYookassaAmountKopecks") return false;
	if (expr.arguments.length < 2) return false;
	const keyArg = unwrapExprNode(expr.arguments[1]);
	if (!keyArg || !(ts.isStringLiteralLike(keyArg) || ts.isNoSubstitutionTemplateLiteral(keyArg))) return false;
	if (fnName === "readYookassaAmountKopecks") return keyArg.text.toLowerCase() === "amount";
	return ACQUIRING_AMOUNT_KEYS_RE.test(keyArg.text);
}

function exprContainsAcquiringAmountRead(node) {
	const expr = unwrapExprNode(node);
	if (!expr) return false;
	if (isAcquiringAmountReadCall(expr)) return true;
	if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
		return exprContainsAcquiringAmountRead(expr.left) || exprContainsAcquiringAmountRead(expr.right);
	}
	return false;
}

function isZeroBigIntLiteral(node) {
	const expr = unwrapExprNode(node);
	return Boolean(expr && ts.isBigIntLiteral(expr) && /^0n$/i.test(expr.text));
}

function stmtThrowsOrReturnsEarlyForVar(stmt, varName, sf) {
	if (!ts.isIfStatement(stmt)) return false;
	const condTxt = stmt.expression.getText(sf);
	if (!new RegExp(`\\b${varName}\\b`).test(condTxt)) return false;
	if (!/(?:===\s*undefined|==\s*null|typeof\s+)/.test(condTxt)) return false;
	const thenTxt = stmt.thenStatement.getText(sf);
	return /\b(?:throw|return)\b/.test(thenTxt);
}

function isVarGuardedBeforePos(varName, targetPos, fnScope, sf) {
	let guarded = false;
	const checkStmt = (stmt) => {
		if (guarded || stmt.getStart(sf) >= targetPos) return;
		if (stmtThrowsOrReturnsEarlyForVar(stmt, varName, sf)) {
			guarded = true;
			return;
		}
		if (ts.isIfStatement(stmt) && stmt.elseStatement) {
			checkStmt(stmt.elseStatement);
		}
		if (ts.isBlock(stmt)) {
			for (const inner of stmt.statements) checkStmt(inner);
		}
	};
	if (fnScope && fnScope.body && ts.isBlock(fnScope.body)) {
		for (const stmt of fnScope.body.statements) {
			if (stmt.getStart(sf) >= targetPos) break;
			checkStmt(stmt);
		}
	}
	return guarded;
}

/**
 * Guard-Hardener V18 (`acquiring_amount_silent_zero_fallback`):
 * Catches `readBigIntProp(..., "amount"|"amountTiyn"|"amountTiyin"|"amount_received"|"amount_total"|"Amount") ?? 0n`
 * and `readYookassaAmountKopecks(..., "amount") ?? 0n` (inline, chained `??`, or unguarded local var `?? 0n`)
 * in `apps/api/src/services/acquiring/*.ts`.
 * Exempts tests, comments, `acquiringProviderAdapter.ts`, `reversePayment` (`params.amountKopecks ?? 0n`),
 * and fail-closed variables explicitly validated against `undefined`/`null` with `throw`/`return` beforehand
 * (e.g. Payme `CancelTransaction`/`CheckTransaction` where spec omits `amount`).
 */
export function scanAcquiringAmountSilentZeroFallback(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/services/acquiring/") ||
		!/\.(?:[cm]?[jt]s)$/.test(norm) ||
		ACQUIRING_ADAPTER_EXEMPT_RE.test(norm) ||
		!content ||
		!content.includes("0n") ||
		(!content.includes("readBigIntProp") && !content.includes("readYookassaAmountKopecks"))
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const walk = (node, fnScope, amountVars) => {
		let curFn = fnScope;
		let curVars = amountVars;
		if (ts.isFunctionLike(node)) {
			curFn = node;
			curVars = new Set();
		} else if (ts.isBlock(node)) {
			curVars = new Set(amountVars);
		}

		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
			curVars.delete(node.name.text);
			if (node.initializer && exprContainsAcquiringAmountRead(node.initializer)) {
				const initUnwrapped = unwrapExprNode(node.initializer);
				const isDirectFallback =
					initUnwrapped &&
					ts.isBinaryExpression(initUnwrapped) &&
					initUnwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
					isZeroBigIntLiteral(initUnwrapped.right);
				if (!isDirectFallback) {
					curVars.add(node.name.text);
				}
			}
		}

		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
			isZeroBigIntLiteral(node.right)
		) {
			const left = unwrapExprNode(node.left);
			const isDirectHit = exprContainsAcquiringAmountRead(left);
			const varName = !isDirectHit && left && ts.isIdentifier(left) && curVars.has(left.text) ? left.text : null;
			const isUnguardedVarHit = Boolean(varName && !isVarGuardedBeforePos(varName, node.getStart(sf), curFn, sf));
			if (isDirectHit || isUnguardedVarHit) {
				findings.push({
					rule: "acquiring_amount_silent_zero_fallback",
					file: norm,
					line: lineOf(node.getStart(sf)),
					snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
					message: BACKEND_ROT_GUIDANCE.acquiring_amount_silent_zero_fallback,
				});
			}
		}

		ts.forEachChild(node, (child) => walk(child, curFn, curVars));
	};

	walk(sf, null, new Set());
	return findings;
}

const PG_UUID_LITERAL_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NON_UUID_STRING_ID_COLS = new Set([
	"externalId",
	"sourceId",
	"legacyId",
	"telegramId",
	"chatId",
	"vkId",
	"waId",
	"clientOrderId",
	"providerOrderId",
	"providerPaymentId",
	"providerRefundId",
	"providerId",
	"paymentGatewayId",
	"messageId",
	"threadId",
	"traceId",
	"correlationId",
	"eventId",
	"deviceId",
	"scannerId",
	"serialId",
	"kktId",
	"terminalId",
	"merchantId",
	"skuId",
	"codeId",
	"keyId",
	"fiasId",
	"aoId",
	"vendorId",
	"jobId",
	"remoteId",
	"clientMutationId",
]);
const NON_UUID_STRING_ID_TABLES = new Set([
	"mkbCategories",
]);
const CATALOG_SEED_OBJ_NAME_RE = /^(?:link|seed|preset|proto|mat|bomLink|defaultLink|defaultSeed|catalogSeed|consumableLink|seedItem|catalogItem)$/i;
const CATALOG_SEED_ARRAY_NAME_RE = /(?:^DEFAULT_|_SEEDS$|_LINKS$|_PRESETS$|_CATALOG$)/;
const EQ_UUID_EXEMPT_PATH_RE = /(?:^|\/)(?:__tests__|tests|migrations|drizzle|seeds?|sampleData)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]s$/i;

function isUuidValidatedInScope(node, rhsTxt, fnTxt, sf) {
	const safeRhs = rhsTxt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (new RegExp(`(?:UUID_REGEX|UUID_RE|uuidRegex|uuidRe|PG_UUID_RE)\\.test\\(\\s*${safeRhs}\\s*\\)`).test(fnTxt)) {
		return true;
	}
	if (new RegExp(`\\b(?:isUuid|isValidUuid|parseUuid|assertUuid|isCanonicalUuid|looksLikeUuid)\\s*\\(\\s*${safeRhs}\\b`).test(fnTxt)) {
		return true;
	}
	const flagMatch = fnTxt.match(new RegExp(`(?:const|let)\\s+([A-Za-z0-9_$]+)\\s*=\\s*[^;\\n]*(?:UUID|uuid|Uuid)[^;\\n]*\\.test\\(\\s*${safeRhs}\\s*\\)`));
	if (flagMatch) {
		const flagName = flagMatch[1];
		let cur = node.parent;
		while (cur && !ts.isFunctionLike(cur) && !ts.isSourceFile(cur)) {
			if (ts.isConditionalExpression(cur) && cur.condition.getText(sf).includes(flagName)) return true;
			if (ts.isIfStatement(cur) && cur.expression.getText(sf).includes(flagName)) return true;
			if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && cur.left.getText(sf).includes(flagName)) return true;
			cur = cur.parent;
		}
	}
	return false;
}

/**
 * Guard-Hardener V30 (`eq_uuid_col_unvalidated_non_uuid`):
 * Catches Drizzle `eq(<table.id | table.*Id>, <rhs>)` patterns that crash PG18 with `22P02 invalid input syntax for type uuid`:
 *  1) String literal not matching canonical 8-4-4-4-12 hex UUID (e.g. `"mat-rvg-sensor-sleeve"`, `""`).
 *  2) Template literal interpolation or string `+` concatenation (e.g. `` `mat-${slug}` ``).
 *  3) Nullish/OR fallback to a non-UUID string literal (e.g. `resolvedId ?? ""`).
 *  4) Catalog/seed/link item ID (`link.inventoryItemId`, `seed.*`, or loop variable over `DEFAULT_*`/`*_SEEDS`/`*_LINKS`/`*_PRESETS`)
 *     without an enclosing `UUID_REGEX.test(...)` / `isUuid(...)` guard (live crash in `procedureBomDefaultFallback.ts:80-90`).
 */
export function scanEqUuidColUnvalidatedNonUuid(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:[cm]?[jt]s)$/.test(norm) ||
		EQ_UUID_EXEMPT_PATH_RE.test(norm) ||
		!content ||
		!content.includes("eq(")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const findings = [];
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

	const emit = (node, detail) => {
		findings.push({
			rule: "eq_uuid_col_unvalidated_non_uuid",
			file: norm,
			line: lineOf(node.getStart(sf)),
			snippet: `${node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120)} (${detail})`,
			message: BACKEND_ROT_GUIDANCE.eq_uuid_col_unvalidated_non_uuid,
		});
	};

	const walk = (node, seedLoopVars) => {
		let curSeedVars = seedLoopVars;
		if (ts.isFunctionLike(node) || ts.isBlock(node)) {
			curSeedVars = new Set(seedLoopVars);
		}
		if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
			const exprTxt = node.expression.getText(sf);
			if (CATALOG_SEED_ARRAY_NAME_RE.test(exprTxt)) {
				for (const d of node.initializer.declarations) {
					if (ts.isIdentifier(d.name)) {
						curSeedVars = new Set(curSeedVars);
						curSeedVars.add(d.name.text);
					}
				}
			}
		} else if (
			ts.isVariableDeclaration(node) &&
			ts.isIdentifier(node.name) &&
			node.initializer &&
			/\.find\s*\(/.test(node.initializer.getText(sf)) &&
			CATALOG_SEED_ARRAY_NAME_RE.test(node.initializer.getText(sf))
		) {
			curSeedVars.add(node.name.text);
		}

		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === "eq" &&
			node.arguments.length === 2
		) {
			const a0 = unwrapExprNode(node.arguments[0]);
			const a1 = unwrapExprNode(node.arguments[1]);
			if (a0 && ts.isPropertyAccessExpression(a0) && a1) {
				const tblExpr = unwrapExprNode(a0.expression);
				const tblName = tblExpr
					? ts.isIdentifier(tblExpr)
						? tblExpr.text
						: ts.isPropertyAccessExpression(tblExpr)
							? tblExpr.name.text
							: ""
					: "";
				const col = a0.name.text;
				const isUuidColCandidate =
					(col === "id" || col.endsWith("Id")) &&
					!NON_UUID_STRING_ID_COLS.has(col) &&
					!NON_UUID_STRING_ID_TABLES.has(tblName);
				if (isUuidColCandidate) {
					if (ts.isStringLiteralLike(a1) || ts.isNoSubstitutionTemplateLiteral(a1)) {
						if (!PG_UUID_LITERAL_RE.test(a1.text)) {
							emit(node, `не-UUID литерал ${JSON.stringify(a1.text)}`);
						}
					} else if (
						ts.isTemplateExpression(a1) ||
						(ts.isBinaryExpression(a1) && a1.operatorToken.kind === ts.SyntaxKind.PlusToken)
					) {
						emit(node, "интерполяция/конкатенация строк в UUID-колонке");
					} else if (
						ts.isBinaryExpression(a1) &&
						(a1.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
							a1.operatorToken.kind === ts.SyntaxKind.BarBarToken)
					) {
						const rhs = unwrapExprNode(a1.right);
						if (
							rhs &&
							(ts.isStringLiteralLike(rhs) || ts.isNoSubstitutionTemplateLiteral(rhs)) &&
							!PG_UUID_LITERAL_RE.test(rhs.text)
						) {
							emit(node, `fallback ${JSON.stringify(rhs.text)} в UUID-колонке`);
						}
					} else if (ts.isPropertyAccessExpression(a1)) {
						const objNode = unwrapExprNode(a1.expression);
						const objName = objNode && ts.isIdentifier(objNode) ? objNode.text : "";
						const propName = a1.name.text;
						const isSeedObj =
							(CATALOG_SEED_OBJ_NAME_RE.test(objName) || curSeedVars.has(objName)) &&
							propName !== "organizationId" &&
							(propName === "id" || propName.endsWith("Id"));
						if (isSeedObj) {
							const fnTxt = getEnclosingFunctionText(node, sf, false);
							const rhsTxt = a1.getText(sf).replace(/\s+/g, " ");
							if (!isUuidValidatedInScope(node, rhsTxt, fnTxt, sf)) {
								emit(node, "ID из каталога/сида без UUID_REGEX");
							}
						}
					}
				}
			}
		}

		ts.forEachChild(node, (child) => walk(child, curSeedVars));
	};

	walk(sf, new Set());
	return findings;
}

const ALLOW_TX_REPLY_COMMENT_RE = /(?:\/\/|\/\*)\s*dente-allow-tx-reply\s*:\s*\S.{2,}/i;
const TX_REPLY_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|migrations|drizzle|seeds?|sampleData)(?:\/|$)|\.(?:test|spec|d)\.[cm]?[jt]s$|\/core\/routeFactories\.ts$/i;
const TX_REPLY_CACHED_4XX = new Set([400, 404, 422]);
const OTHER_ROUTE_FACTORY_NAMES = new Set([
	"defineTenantQuery",
	"defineStreamRoute",
	"definePublicRoute",
	"defineWebhookRoute",
]);

function getSpecObjectProp(specObj, propName) {
	for (const prop of specObj.properties) {
		if (ts.isPropertyAssignment(prop)) {
			const name = ts.isIdentifier(prop.name)
				? prop.name.text
				: ts.isStringLiteralLike(prop.name)
					? prop.name.text
					: "";
			if (name === propName) return prop.initializer;
		} else if (ts.isMethodDeclaration(prop)) {
			const name = ts.isIdentifier(prop.name)
				? prop.name.text
				: ts.isStringLiteralLike(prop.name)
					? prop.name.text
					: "";
			if (name === propName) return prop;
		} else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === propName) {
			return prop.name;
		}
	}
	return null;
}

function getStringLiteralValue(expr) {
	const u = unwrapExprNode(expr);
	if (u && (ts.isStringLiteralLike(u) || ts.isNoSubstitutionTemplateLiteral(u))) {
		return u.text;
	}
	return null;
}

function parseNumericStatusArg(arg) {
	const u = unwrapExprNode(arg);
	if (u && ts.isNumericLiteral(u)) {
		const n = Number(u.text);
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

function matchReplyCodeCall(expr, sf) {
	const e = unwrapExprNode(expr);
	if (!e || !ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) {
		return null;
	}
	const method = e.expression.name.text;
	// Pattern 1: reply.code(S).send(...) / reply.status(S).send(...)
	if (method === "send") {
		const recv = unwrapExprNode(e.expression.expression);
		if (
			recv &&
			ts.isCallExpression(recv) &&
			ts.isPropertyAccessExpression(recv.expression) &&
			(recv.expression.name.text === "code" || recv.expression.name.text === "status") &&
			recv.arguments.length >= 1
		) {
			const replyObj = unwrapExprNode(recv.expression.expression);
			if (replyObj && ts.isIdentifier(replyObj) && (replyObj.text === "reply" || replyObj.text === "res")) {
				const arg0 = recv.arguments[0];
				return {
					kind: "code_send",
					replyVar: replyObj.text,
					statusNum: parseNumericStatusArg(arg0),
					statusText: arg0.getText(sf).replace(/\s+/g, " ").trim(),
					node: e,
				};
			}
		}
		// Pattern 2: plain reply.send(...) (paired with preceding reply.code/status statement)
		if (recv && ts.isIdentifier(recv) && (recv.text === "reply" || recv.text === "res")) {
			return {
				kind: "plain_send",
				replyVar: recv.text,
				statusNum: null,
				statusText: "",
				node: e,
			};
		}
		return null;
	}
	// Pattern 3: reply.code(S) / reply.status(S)
	if ((method === "code" || method === "status") && e.arguments.length >= 1) {
		const replyObj = unwrapExprNode(e.expression.expression);
		if (replyObj && ts.isIdentifier(replyObj) && (replyObj.text === "reply" || replyObj.text === "res")) {
			const arg0 = e.arguments[0];
			return {
				kind: "code_only",
				replyVar: replyObj.text,
				statusNum: parseNumericStatusArg(arg0),
				statusText: arg0.getText(sf).replace(/\s+/g, " ").trim(),
				node: e,
			};
		}
	}
	return null;
}

function nodeHasAllowTxReplyComment(node, fullFileText, sourceLines, sf) {
	const checkRanges = (ranges) => {
		if (!Array.isArray(ranges)) return false;
		return ranges.some((r) => ALLOW_TX_REPLY_COMMENT_RE.test(fullFileText.slice(r.pos, r.end)));
	};
	const targets = [node];
	let cur = node.parent;
	while (cur && !ts.isFunctionLike(cur) && !ts.isSourceFile(cur)) {
		if (ts.isReturnStatement(cur) || ts.isExpressionStatement(cur) || ts.isCatchClause(cur)) {
			targets.push(cur);
			if (ts.isCatchClause(cur)) break;
		}
		cur = cur.parent;
	}
	for (const t of targets) {
		if (
			checkRanges(ts.getLeadingCommentRanges(fullFileText, t.getFullStart())) ||
			checkRanges(ts.getTrailingCommentRanges(fullFileText, t.getEnd()))
		) {
			return true;
		}
		const lineIdx = sf.getLineAndCharacterOfPosition(t.getStart(sf)).line;
		const currLine = sourceLines[lineIdx] || "";
		const prevLine = lineIdx > 0 ? sourceLines[lineIdx - 1] || "" : "";
		const prev2Line = lineIdx > 1 ? sourceLines[lineIdx - 2] || "" : "";
		if (ALLOW_TX_REPLY_COMMENT_RE.test(currLine) || ALLOW_TX_REPLY_COMMENT_RE.test(prevLine)) {
			return true;
		}
		// Allow 2 lines above when an inline condition/comment line wraps the reply call.
		if (
			ALLOW_TX_REPLY_COMMENT_RE.test(prev2Line) &&
			(prevLine.trim().startsWith("//") ||
				prevLine.trim().startsWith("/*") ||
				prevLine.trim().endsWith("{") ||
				prevLine.trim().startsWith("return"))
		) {
			return true;
		}
	}
	return false;
}

/**
 * Guard-Hardener V31 (`tenant_mutation_returns_4xx_or_catches`):
 * Catches `defineTenantMutation` `handler`/`execute` bodies (both inline and same-file referenced handlers,
 * skipping `spec.onHandlerError`, `idempotency: "none"`, `method: "GET"|"HEAD"`, `defineStreamRoute`,
 * `definePublicRoute`, `defineWebhookRoute`, `defineTenantQuery`, and `withSavepoint` `catch` blocks without
 * `return reply`/`reply.code(...).send(...)`) that:
 *  (a) catch an error and respond with `reply.code/status(4xx|5xx|dynamic)` instead of throwing for rollback;
 *  (b) directly return/send `reply.code/status(400|404|422)` (poisoned permanently in `idempotency_keys`,
 *      see `idempotencyStorageEngine.ts:44-53`).
 * Honors explicit per-site `// dente-allow-tx-reply: <reason>` comments with zero file allowlists.
 */
export function scanTenantMutationReturns4xxOrCatches(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!norm.startsWith("apps/api/src/") ||
		!/\.(?:[cm]?[jt]s)$/.test(norm) ||
		TX_REPLY_EXEMPT_PATH_RE.test(norm) ||
		!content ||
		!content.includes("defineTenantMutation")
	) {
		return [];
	}

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];
	const reportedStarts = new Set();

	// Index same-file function declarations and function-valued variables so `handler: fnName` resolves too.
	const localFns = new Map();
	const collectFns = (node) => {
		if (ts.isFunctionDeclaration(node) && node.name && node.body) {
			localFns.set(node.name.text, node);
		} else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			const init = unwrapExprNode(node.initializer);
			if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
				localFns.set(node.name.text, init);
			}
		}
		ts.forEachChild(node, collectFns);
	};
	collectFns(sf);

	const emit = (node, detail) => {
		const start = node.getStart(sf);
		if (reportedStarts.has(start)) return;
		reportedStarts.add(start);
		findings.push({
			rule: "tenant_mutation_returns_4xx_or_catches",
			file: norm,
			line: lineOf(start),
			snippet: `${node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 120)} (${detail})`,
			message: BACKEND_ROT_GUIDANCE.tenant_mutation_returns_4xx_or_catches,
		});
	};

	const visitedHandlerNodes = new Set();

	const scanHandlerBody = (fnNode) => {
		if (!fnNode || visitedHandlerNodes.has(fnNode) || !fnNode.body) return;
		visitedHandlerNodes.add(fnNode);

		const walkBody = (node, inCatch, pendingStatusByReply) => {
			// Skip nested route registrations and nested onHandlerError callbacks.
			if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "onHandlerError") {
				return;
			}
			if (ts.isCallExpression(node)) {
				const callee = unwrapExprNode(node.expression);
				const cName =
					callee && ts.isIdentifier(callee)
						? callee.text
						: callee && ts.isPropertyAccessExpression(callee)
							? callee.name.text
							: "";
				if (OTHER_ROUTE_FACTORY_NAMES.has(cName) || cName === "defineTenantMutation") {
					return;
				}
			}
			// Skip nested functions that shadow `reply` / `res` with their own parameter.
			if (node !== fnNode && ts.isFunctionLike(node) && Array.isArray(node.parameters)) {
				const shadowsReply = node.parameters.some(
					(p) => ts.isIdentifier(p.name) && (p.name.text === "reply" || p.name.text === "res"),
				);
				if (shadowsReply) return;
			}

			if (ts.isCatchClause(node)) {
				walkBody(node.block, true, new Map());
				return;
			}

			if (ts.isBlock(node)) {
				const blockStatus = new Map();
				for (const stmt of node.statements) {
					walkBody(stmt, inCatch, blockStatus);
				}
				return;
			}

			if (ts.isExpressionStatement(node)) {
				const matched = matchReplyCodeCall(node.expression, sf);
				if (matched) {
					if (matched.kind === "code_send") {
						const isCatchErr =
							inCatch && (matched.statusNum === null || (matched.statusNum >= 400 && matched.statusNum <= 599));
						const isDirectPoison =
							!inCatch && matched.statusNum !== null && TX_REPLY_CACHED_4XX.has(matched.statusNum);
						if ((isCatchErr || isDirectPoison) && !nodeHasAllowTxReplyComment(matched.node, fullFileText, sourceLines, sf)) {
							emit(
								matched.node,
								isCatchErr
									? `catch -> reply.code(${matched.statusText}) без rollback`
									: `прямой reply.code(${matched.statusNum}) кэшируется в idempotency_keys`,
							);
						}
						pendingStatusByReply?.delete(matched.replyVar);
						return;
					}
					if (matched.kind === "code_only") {
						pendingStatusByReply?.set(matched.replyVar, matched);
						return;
					}
					if (matched.kind === "plain_send") {
						const prev = pendingStatusByReply?.get(matched.replyVar);
						if (prev) {
							const isCatchErr =
								inCatch && (prev.statusNum === null || (prev.statusNum >= 400 && prev.statusNum <= 599));
							const isDirectPoison =
								!inCatch && prev.statusNum !== null && TX_REPLY_CACHED_4XX.has(prev.statusNum);
							if ((isCatchErr || isDirectPoison) && !nodeHasAllowTxReplyComment(matched.node, fullFileText, sourceLines, sf)) {
								emit(
									matched.node,
									isCatchErr
										? `catch -> reply.code(${prev.statusText}) -> send без rollback`
										: `прямой reply.code(${prev.statusNum}) -> send кэшируется в idempotency_keys`,
								);
							}
							pendingStatusByReply?.delete(matched.replyVar);
						}
						return;
					}
				}
			}

			if (ts.isReturnStatement(node) && node.expression) {
				const matched = matchReplyCodeCall(node.expression, sf);
				if (matched) {
					if (matched.kind === "code_send" || matched.kind === "code_only") {
						const isCatchErr =
							inCatch && (matched.statusNum === null || (matched.statusNum >= 400 && matched.statusNum <= 599));
						const isDirectPoison =
							!inCatch && matched.statusNum !== null && TX_REPLY_CACHED_4XX.has(matched.statusNum);
						if ((isCatchErr || isDirectPoison) && !nodeHasAllowTxReplyComment(matched.node, fullFileText, sourceLines, sf)) {
							emit(
								matched.node,
								isCatchErr
									? `catch -> return reply.code(${matched.statusText}) без rollback`
									: `прямой return reply.code(${matched.statusNum}) кэшируется в idempotency_keys`,
							);
						}
						pendingStatusByReply?.delete(matched.replyVar);
						return;
					}
					if (matched.kind === "plain_send") {
						const prev = pendingStatusByReply?.get(matched.replyVar);
						if (prev) {
							const isCatchErr =
								inCatch && (prev.statusNum === null || (prev.statusNum >= 400 && prev.statusNum <= 599));
							const isDirectPoison =
								!inCatch && prev.statusNum !== null && TX_REPLY_CACHED_4XX.has(prev.statusNum);
							if ((isCatchErr || isDirectPoison) && !nodeHasAllowTxReplyComment(matched.node, fullFileText, sourceLines, sf)) {
								emit(
									matched.node,
									isCatchErr
										? `catch -> reply.code(${prev.statusText}) -> return send без rollback`
										: `прямой reply.code(${prev.statusNum}) -> return send кэшируется в idempotency_keys`,
								);
							}
							pendingStatusByReply?.delete(matched.replyVar);
						}
						return;
					}
				}
			}

			if (ts.isThrowStatement(node)) {
				pendingStatusByReply?.clear();
			}

			// Catch implicit-return arrows (`=> reply.code(400).send(...)`) and ternaries (`cond ? reply.code(400).send(...) : ok`).
			if (ts.isCallExpression(node)) {
				const matched = matchReplyCodeCall(node, sf);
				if (matched && matched.kind === "code_send") {
					const isCatchErr =
						inCatch && (matched.statusNum === null || (matched.statusNum >= 400 && matched.statusNum <= 599));
					const isDirectPoison =
						!inCatch && matched.statusNum !== null && TX_REPLY_CACHED_4XX.has(matched.statusNum);
					if ((isCatchErr || isDirectPoison) && !nodeHasAllowTxReplyComment(matched.node, fullFileText, sourceLines, sf)) {
						emit(
							matched.node,
							isCatchErr
								? `catch -> reply.code(${matched.statusText}) без rollback`
								: `прямой reply.code(${matched.statusNum}) кэшируется в idempotency_keys`,
						);
					}
					return;
				}
			}

			ts.forEachChild(node, (child) => walkBody(child, inCatch, pendingStatusByReply));
		};

		walkBody(fnNode.body, false, new Map());
	};

	const walkTop = (node) => {
		if (ts.isCallExpression(node)) {
			const callee = unwrapExprNode(node.expression);
			const isDefineMut =
				(callee && ts.isIdentifier(callee) && callee.text === "defineTenantMutation") ||
				(callee && ts.isPropertyAccessExpression(callee) && callee.name.text === "defineTenantMutation");
			if (isDefineMut && node.arguments.length >= 2) {
				const specArg = unwrapExprNode(node.arguments[1]);
				if (specArg && ts.isObjectLiteralExpression(specArg)) {
					const methodVal = getStringLiteralValue(getSpecObjectProp(specArg, "method"));
					const idemVal = getStringLiteralValue(getSpecObjectProp(specArg, "idempotency"));
					if (methodVal !== "GET" && methodVal !== "HEAD" && idemVal !== "none") {
						for (const propName of ["handler", "execute"]) {
							const propExpr = getSpecObjectProp(specArg, propName);
							if (!propExpr) continue;
							const target = unwrapExprNode(propExpr);
							if (
								target &&
								(ts.isArrowFunction(target) || ts.isFunctionExpression(target) || ts.isMethodDeclaration(target))
							) {
								scanHandlerBody(target);
							} else if (target && ts.isIdentifier(target) && localFns.has(target.text)) {
								scanHandlerBody(localFns.get(target.text));
							}
						}
					}
				}
			}
		}
		ts.forEachChild(node, walkTop);
	};

	walkTop(sf);
	return findings;
}

const ONE_CHAIR_SCALE_ALLOW_RE = /\/\/\s*dente-allow-one-chair-scale:\s*\S.{3,}/;
const ONE_CHAIR_UI_SCALE_EXEMPT_PATH_RE =
	/(?:^|\/)(?:DemoModeBanner\.tsx|SovereignScalePresetsCard\.tsx|ClinicOperatingModeSelector\.tsx|roleOnboardingCatalog\.ts)$|(?:^|\/)__tests__\//;

function exprReferencesSoloDoctor(node, sf) {
	if (!node) return false;
	const inner = unwrapExprNode(node);
	if (!inner) return false;
	if (ts.isIdentifier(inner)) {
		return inner.text === "isSoloDoctor" || inner.text === "isSoloMode";
	}
	if (ts.isBinaryExpression(inner)) {
		const op = inner.operatorToken.kind;
		if (
			op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
			op === ts.SyntaxKind.EqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsToken
		) {
			const text = inner.getText(sf);
			return text.includes('"solo_doctor"') || text.includes("'solo_doctor'");
		}
		return exprReferencesSoloDoctor(inner.left, sf) || exprReferencesSoloDoctor(inner.right, sf);
	}
	return false;
}

function exprReferencesOneChairEq(node, sf) {
	if (!node) return false;
	const inner = unwrapExprNode(node);
	if (!inner) return false;
	if (ts.isBinaryExpression(inner)) {
		const op = inner.operatorToken.kind;
		if (
			op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
			op === ts.SyntaxKind.EqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
			op === ts.SyntaxKind.ExclamationEqualsToken
		) {
			const text = inner.getText(sf);
			return text.includes('"one_chair"') || text.includes("'one_chair'");
		}
		return exprReferencesOneChairEq(inner.left, sf) || exprReferencesOneChairEq(inner.right, sf);
	}
	return false;
}

function hasOneChairScaleComment(node, fullFileText, sourceLines, sf) {
	const checkRanges = (ranges) =>
		Array.isArray(ranges) &&
		ranges.some((r) => ONE_CHAIR_SCALE_ALLOW_RE.test(fullFileText.slice(r.pos, r.end)));
	if (
		checkRanges(ts.getLeadingCommentRanges(fullFileText, node.getFullStart())) ||
		checkRanges(ts.getTrailingCommentRanges(fullFileText, node.getEnd()))
	) {
		return true;
	}
	const lineIdx = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
	const currLine = sourceLines[lineIdx] || "";
	const prevLine = lineIdx > 0 ? sourceLines[lineIdx - 1] || "" : "";
	return ONE_CHAIR_SCALE_ALLOW_RE.test(currLine) || ONE_CHAIR_SCALE_ALLOW_RE.test(prevLine);
}

/**
 * Guard-Hardener TOP-2 (`one_chair_conflated_with_solo_doctor`):
 * Catches RBAC/domain expressions conflating `one_chair` (DEFAULT_CLINIC_MODE!) with `solo_doctor`.
 * Skips tests, pure UI scale badge allowlist, and explicit `// dente-allow-one-chair-scale: <reason>`.
 */
export function scanOneChairConflatedWithSoloDoctor(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (
		!content ||
		!content.includes("one_chair") ||
		/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm) ||
		ONE_CHAIR_UI_SCALE_EXEMPT_PATH_RE.test(norm)
	) {
		return [];
	}

	const kind = norm.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];
	const seenLines = new Set();

	const visit = (node) => {
		if (ts.isBinaryExpression(node)) {
			const op = node.operatorToken.kind;
			const isLogicalPair =
				op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken;
			if (isLogicalPair) {
				const soloLeft = exprReferencesSoloDoctor(node.left, sf);
				const oneRight = exprReferencesOneChairEq(node.right, sf);
				const oneLeft = exprReferencesOneChairEq(node.left, sf);
				const soloRight = exprReferencesSoloDoctor(node.right, sf);
				if ((soloLeft && oneRight) || (oneLeft && soloRight)) {
					const line = lineOf(node.getStart(sf));
					if (!seenLines.has(line) && !hasOneChairScaleComment(node, fullFileText, sourceLines, sf)) {
						seenLines.add(line);
						findings.push({
							rule: "one_chair_conflated_with_solo_doctor",
							file: norm,
							line,
							snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
							message: BACKEND_ROT_GUIDANCE.one_chair_conflated_with_solo_doctor,
						});
					}
				}
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sf);
	return findings;
}

const DOGMA_EXEMPT_PATH_RE =
	/(?:^|\/)(?:__tests__|tests|demo|fixtures)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$|SeedDb\.ts$/i;
const DOGMA_SPEECH_OR_SANITIZER_RE =
	/(?:dentalSpeech|dentalGrammar|humanizeRussianError|speechPostProcessor|speechStyles|(?:clinicTime|clinicTimezone)\.ts$)/i;
const DOGMA_ALLOW_FLOOR_ONE_RE = /\/\/\s*dente-allow-floor-one:\s*\S.{3,}/;
const DOGMA_ALLOW_EXPIRY_RE = /\/\/\s*dente-allow-expiry-default:\s*\S.{3,}/;
const DOGMA_ALLOW_TZ_RE = /\/\/\s*dente-allow-tz-default:\s*\S.{3,}/;
const DOGMA_ALLOW_LEGACY_DTO_RE = /\/\/\s*dente-allow-legacy-dto:\s*\S.{3,}/;
const PHONE_TAIL_ALLOW_RE = /\/\/\s*dente-allow-ru-phone-tail:\s*\S.{3,}/;
const UNIT_SCALE_ALLOW_RE = /\/\/\s*dente-allow-unit-scale:\s*\S.{3,}/;
const DOGMA_CRAFT_PACK_RE = /крафт[- ]пакет/iu;
const DOGMA_INSTAGRAM_RE = /(?<![\p{L}\p{N}_])Инстаграм(?![\p{L}\p{N}_])/iu;

function unwrapDogmaExpr(node) {
	let cur = node;
	while (
		cur &&
		(ts.isParenthesizedExpression(cur) ||
			ts.isAsExpression(cur) ||
			ts.isTypeAssertionExpression(cur) ||
			ts.isSatisfiesExpression(cur) ||
			ts.isNonNullExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function isMoscowTzLiteralNode(node) {
	const inner = unwrapDogmaExpr(node);
	return (
		Boolean(inner) &&
		(ts.isStringLiteralLike(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) &&
		inner.text === "Europe/Moscow"
	);
}

function isOneLiteralNode(node) {
	const inner = unwrapDogmaExpr(node);
	return Boolean(inner) && ts.isNumericLiteral(inner) && inner.text === "1";
}

function isPositiveIntLiteralNode(node) {
	const inner = unwrapDogmaExpr(node);
	return Boolean(inner) && ts.isNumericLiteral(inner) && Number(inner.text) > 0;
}

function exprReferencesIdent(node, identName) {
	let found = false;
	const walkExpr = (n) => {
		if (found || !n) return;
		if (ts.isIdentifier(n) && n.text === identName) {
			found = true;
			return;
		}
		ts.forEachChild(n, walkExpr);
	};
	walkExpr(node);
	return found;
}

function isPositiveIdentCondition(condNode, identName) {
	const inner = unwrapDogmaExpr(condNode);
	if (!inner) return false;
	if (ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken) {
		return false;
	}
	return exprReferencesIdent(inner, identName);
}

function assignTargetMatchesIdent(lhsNode, identName) {
	const inner = unwrapDogmaExpr(lhsNode);
	if (!inner) return false;
	if (ts.isIdentifier(inner)) return inner.text === identName;
	if (ts.isPropertyAccessExpression(inner)) return inner.name.text === identName;
	return false;
}

function isTrueOrIdentExpr(node, identName) {
	const inner = unwrapDogmaExpr(node);
	if (!inner) return false;
	if (inner.kind === ts.SyntaxKind.TrueKeyword) return true;
	return exprReferencesIdent(inner, identName);
}

function branchConflatesAccessFlag(branchNode, sourceIdent, targetIdent) {
	let hit = null;
	const walkBranch = (n) => {
		if (hit || !n) return;
		if (
			ts.isFunctionDeclaration(n) ||
			ts.isFunctionExpression(n) ||
			ts.isArrowFunction(n) ||
			ts.isMethodDeclaration(n)
		) {
			return;
		}
		if (ts.isIfStatement(n) && exprReferencesIdent(n.expression, targetIdent)) {
			return;
		}
		if (
			ts.isBinaryExpression(n) &&
			n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
			assignTargetMatchesIdent(n.left, targetIdent) &&
			isTrueOrIdentExpr(n.right, sourceIdent)
		) {
			hit = n;
			return;
		}
		if (
			ts.isPropertyAssignment(n) &&
			ts.isIdentifier(n.name) &&
			n.name.text === targetIdent &&
			isTrueOrIdentExpr(n.initializer, sourceIdent)
		) {
			hit = n;
			return;
		}
		ts.forEachChild(n, walkBranch);
	};
	walkBranch(branchNode);
	return hit;
}

function inspectTargetRolesProperty(objNode) {
	let hasSpread = false;
	for (const p of objNode.properties) {
		if (ts.isSpreadAssignment(p)) {
			hasSpread = true;
			continue;
		}
		if (
			(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
			ts.isIdentifier(p.name) &&
			p.name.text === "targetRoles"
		) {
			if (ts.isShorthandPropertyAssignment(p)) {
				return { ok: true, reason: "shorthand" };
			}
			const init = unwrapDogmaExpr(p.initializer);
			if (!init) return { ok: false, reason: "empty" };
			if (init.kind === ts.SyntaxKind.NullKeyword) {
				return { ok: false, reason: "null" };
			}
			if (ts.isIdentifier(init) && init.text === "undefined") {
				return { ok: false, reason: "undefined" };
			}
			if (ts.isArrayLiteralExpression(init) && init.elements.length === 0) {
				return { ok: false, reason: "empty_array" };
			}
			return { ok: true, reason: "present" };
		}
	}
	return hasSpread ? { ok: true, reason: "spread" } : { ok: false, reason: "missing" };
}

function inspectAlertObjectTargetRoles(objNode) {
	const direct = inspectTargetRolesProperty(objNode);
	if (direct.reason !== "missing" && direct.reason !== "spread") {
		return direct;
	}
	for (const p of objNode.properties) {
		if (
			(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
			ts.isIdentifier(p.name) &&
			p.name.text === "payloadJson"
		) {
			if (ts.isShorthandPropertyAssignment(p)) {
				return { ok: true, reason: "uninspectable_payload" };
			}
			const init = unwrapDogmaExpr(p.initializer);
			if (!init) return { ok: false, reason: "payload_empty" };
			if (init.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(init) && init.text === "undefined")) {
				return { ok: false, reason: "payload_null" };
			}
			if (ts.isObjectLiteralExpression(init)) {
				return inspectTargetRolesProperty(init);
			}
			return { ok: true, reason: "uninspectable_payload" };
		}
	}
	return direct;
}

function collectAlertObjectCandidates(node) {
	const out = [];
	const pushFromArg = (arg) => {
		const inner = unwrapDogmaExpr(arg);
		if (!inner) return false;
		if (ts.isObjectLiteralExpression(inner)) {
			out.push(inner);
			return true;
		}
		if (ts.isArrayLiteralExpression(inner)) {
			let anyObj = false;
			for (const el of inner.elements) {
				const elInner = unwrapDogmaExpr(el);
				if (elInner && ts.isObjectLiteralExpression(elInner)) {
					out.push(elInner);
					anyObj = true;
				}
			}
			return anyObj;
		}
		return false;
	};
	if (node.arguments.length >= 1 && pushFromArg(node.arguments[0])) {
		return out;
	}
	if (node.arguments.length >= 2) {
		pushFromArg(node.arguments[1]);
	}
	return out;
}

function buildDogmaMessage(rule, why, fix, antiHack) {
	return (
		`[ПРАВИЛО ${rule} | 08U / Часть 22] ` +
		`[ПОЧЕМУ] ${why} ` +
		`[КАК ЧИНИТЬ] ${fix} ` +
		`[НЕ ЛЕЧИТЬ КОСТЫЛЁМ] ${antiHack}`
	);
}

function hasLineOrPrevComment(node, fullFileText, sourceLines, sf, re) {
	const checkRanges = (ranges) =>
		Array.isArray(ranges) && ranges.some((r) => re.test(fullFileText.slice(r.pos, r.end)));
	if (
		checkRanges(ts.getLeadingCommentRanges(fullFileText, node.getFullStart())) ||
		checkRanges(ts.getTrailingCommentRanges(fullFileText, node.getEnd()))
	) {
		return true;
	}
	const lineIdx = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
	return re.test(sourceLines[lineIdx] || "") || (lineIdx > 0 && re.test(sourceLines[lineIdx - 1] || ""));
}

/**
 * Zero Baked-In Dogma Guard (08U / Audit37-RO, diff-scoped in check-staged-safety):
 * Catches swallowed `_confirm*` destructive preset flags, `Math.max(1, *chair/cabinet*)`,
 * baked `+3y` expiry defaults, `isPrimaryPayer <-> canSpendFamilyWallet` conflation,
 * `alert_persist_missing_target_roles`, `services804nCount`, `крафт-пакет`, `Инстаграм`,
 * and raw `||/?? "Europe/Moscow"` fallbacks outside `clinicTime.ts`.
 */
export function scanClinicDogmaAndPresetRot(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (!content || DOGMA_EXEMPT_PATH_RE.test(norm)) return [];
	const isSpeechOrSanitizer = DOGMA_SPEECH_OR_SANITIZER_RE.test(norm);
	const isClinicTimeSsot = /(?:^|\/)(?:clinicTime|clinicTimezone)\.ts$/i.test(norm);

	const kind = norm.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, kind);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];
	const seen = new Set();

	const emit = (rule, node, message) => {
		const start = node.getStart(sf);
		const line = lineOf(start);
		const key = `${rule}:${line}:${start}`;
		if (seen.has(key)) return;
		seen.add(key);
		findings.push({
			rule,
			file: norm,
			line,
			snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
			message,
		});
	};

	const walk = (node) => {
		// 1. Swallowed destructive confirmation param (`_confirmResetExtraChairs`, `{ _confirmDelete* }`, etc.)
		if ((ts.isParameter(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) {
			if (/^_confirm(?:Reset|Delete|Destroy|Overwrite)/i.test(node.name.text)) {
				emit(
					"unused_destructive_confirm_param",
					node,
					buildDogmaMessage(
						"unused_destructive_confirm_param",
						`Параметр подтверждения \`${node.name.text}\` проглочен (не используется) — переключение пресета или разрушающая операция рискует молча скрыть кресла, график или данные клиники!`,
						"Убери префикс `_` и добавь реальный fail-closed guard (`=== true`), иначе возвращай `409 ExtraChairsConfirmRequired` с перечнем затронутых записей (08U §3.1).",
						"Не глуши warning через `_`, `void param`, `as any`, `// eslint-disable` или ослабление теста.",
					),
				);
			}
		}

		// 2. Phantom chair floor `Math.max(1, *chair/cabinet*)` OR `Math.max(*chair/cabinet*, 1)`
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			ts.isIdentifier(node.expression.expression) &&
			node.expression.expression.text === "Math" &&
			node.expression.name.text === "max" &&
			node.arguments.length >= 2
		) {
			const hasOneArg = node.arguments.some((a) => isOneLiteralNode(a));
			const hasChairArg = node.arguments.some(
				(a) => !isOneLiteralNode(a) && /(?:chair|cabinet)/i.test(a.getText(sf)),
			);
			if (hasOneArg && hasChairArg) {
				if (!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_FLOOR_ONE_RE)) {
					emit(
						"phantom_chairs_floor_one",
						node,
						buildDogmaMessage(
							"phantom_chairs_floor_one",
							"`Math.max(1, chairs)` / `Math.max(chairs, 1)` выдумывает 1 рабочее кресло при 0 реальных и искажает загрузку кабинетов на Дне 1!",
							"Возвращай `null` / Empty State при `chairs <= 0`; если единица нужна исключительно как делитель, вынеси `if (chairs <= 0) return null;` (или обоснуй `// dente-allow-floor-one: <реальная причина>`).",
							"Не переставляй аргументы местами, не заменяй на `chairs || 1` / `?? 1` и не ставь фиктивный `dente-allow-floor-one`.",
						),
					);
				}
			}
		}

		// 3. Baked expiry default (`getDefaultExpirationDate(2|3|5|...)`, `getDefaultExpirationDate()`, `.setFullYear/.setUTCFullYear(... + N)`)
		if (ts.isCallExpression(node)) {
			const exprText = node.expression.getText(sf);
			if (/(?:^|\.)getDefaultExpirationDate$/.test(exprText)) {
				const isBakedCall =
					node.arguments.length === 0 || isPositiveIntLiteralNode(node.arguments[0]);
				if (
					isBakedCall &&
					!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_EXPIRY_RE)
				) {
					emit(
						"baked_expiry_default_years",
						node,
						buildDogmaMessage(
							"baked_expiry_default_years",
							"Зашитый срок годности (`getDefaultExpirationDate(2|3|5)`) маскирует отсутствие реальной даты на упаковке и скрывает просрочку на складе!",
							"Используй `expirationUnknown: true` и `resolveUnknownExpirationPlaceholder(timeZone)` из `apps/api/src/services/inventory/fefo/dateUtils.ts` (либо явный `shelfLifeYears` из карточки поставщика; исключение — `// dente-allow-expiry-default: <реальная причина>`).",
							"Не меняй `3` на `2` или `5`, не подставляй `?? 0` и не ослабляй тест.",
						),
					);
				}
			}
			if (
				ts.isPropertyAccessExpression(node.expression) &&
				(node.expression.name.text === "setFullYear" || node.expression.name.text === "setUTCFullYear") &&
				node.arguments.length >= 1 &&
				/\+\s*[1-9]\d*\b/.test(node.arguments[0].getText(sf)) &&
				!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_EXPIRY_RE)
			) {
				emit(
					"baked_expiry_default_years",
					node,
					buildDogmaMessage(
						"baked_expiry_default_years",
						`\`.${node.expression.name.text}(... + N)\` подставляет выдуманную дату окончания вместо неизвестного срока годности!`,
						"Помечай партию `expirationUnknown: true` / `null` (для `NOT NULL` полей — `resolveUnknownExpirationPlaceholder(timeZone)`; исключение — `// dente-allow-expiry-default: <реальная причина>`).",
						"Не меняй `setFullYear` на `setUTCFullYear` и не подставляй другую магическую константу `+2`/`+5`.",
					),
				);
			}

			// 6. Alert persist missing/empty/null `targetRoles` (silent ELSE true leak across roles)
			const isProactiveAlertInsert =
				ts.isPropertyAccessExpression(node.expression) &&
				node.expression.name.text === "values" &&
				/\.insert\s*\(\s*proactiveClinicalAlerts\s*\)/.test(node.expression.expression.getText(sf));
			const isPersistAlertCall =
				/(?:^|\.)(?:persist|upsert)[A-Z]\w*(?:Clinical)?Alert[A-Za-z0-9_]*$/.test(exprText) ||
				isProactiveAlertInsert;
			if (isPersistAlertCall && node.arguments.length >= 1) {
				const candidates = isProactiveAlertInsert
					? collectAlertObjectCandidates(
							{ arguments: [node.arguments[0]] },
						)
					: collectAlertObjectCandidates(node);
				for (const candidate of candidates) {
					const check = inspectAlertObjectTargetRoles(candidate);
					if (!check.ok) {
						const detail =
							check.reason === "empty_array"
								? "`targetRoles: []`"
								: check.reason === "null" || check.reason === "payload_null"
									? "`targetRoles: null`"
									: check.reason === "undefined"
										? "`targetRoles: undefined`"
										: "отсутствует `targetRoles`";
						emit(
							"alert_persist_missing_target_roles",
							candidate,
							buildDogmaMessage(
								"alert_persist_missing_target_roles",
								`Запись проактивной тревоги (${detail}) при fail-open политике \`ELSE true\` сливает жалобы, ФИО (323-ФЗ ст. 13) и финансы чужим ролям!`,
								"Передавай непустой `targetRoles` явно (прямо в `payloadJson.targetRoles` для `upsertProactiveClinicalAlertInTx`/`upsertProactiveClinicalAlerts` или через `resolveDefaultAlertTargetRoles(domain, clinicMode)` из `proactiveAlertsRepository.ts`).",
								"Не оставляй `targetRoles: []`/`null`, не прячь объект в `as any` и не глуши проверку пустым `payloadJson`.",
							),
						);
					}
				}
			}

			// 5b-2. Raw `resolveValidIanaTimeZone(tz, "Europe/Moscow")` outside `clinicTime.ts`
			if (
				!isClinicTimeSsot &&
				/(?:^|\.)resolveValidIanaTimeZone$/.test(exprText) &&
				node.arguments.length >= 2 &&
				isMoscowTzLiteralNode(node.arguments[1]) &&
				!hasLineOrPrevComment(node.arguments[1], fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE) &&
				!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE)
			) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node.arguments[1],
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"2-й аргумент `\"Europe/Moscow\"` в `resolveValidIanaTimeZone(...)` сдвигает сутки, смены и Z-отчёты не-МСК клиник на часовой пояс Москвы!",
						"Опусти 2-й аргумент (SSOT `DEFAULT_CLINIC_TIMEZONE` уже внутри `clinicTime.ts`) или передай `DEFAULT_CLINIC_TIMEZONE` из `@dental/shared` (исключение — `// dente-allow-tz-default: <реальная причина>`).",
						"Не выноси `\"Europe/Moscow\"` в локальную константу `DEFAULT_TZ`, не ставь `?? \"Europe/Moscow\"` и не глуши `eslint-disable`.",
					),
				);
			}
		}

		// 5b-3. `new Intl.DateTimeFormat(..., { timeZone: "Europe/Moscow" })` / `Intl.DateTimeFormat(...)`
		if (
			!isClinicTimeSsot &&
			(ts.isNewExpression(node) || ts.isCallExpression(node)) &&
			node.arguments &&
			node.arguments.length >= 2 &&
			/(?:^|\.)DateTimeFormat$/.test(node.expression.getText(sf))
		) {
			const optsArg = unwrapDogmaExpr(node.arguments[1]);
			if (optsArg && ts.isObjectLiteralExpression(optsArg)) {
				for (const prop of optsArg.properties) {
					if (
						ts.isPropertyAssignment(prop) &&
						ts.isIdentifier(prop.name) &&
						prop.name.text === "timeZone" &&
						isMoscowTzLiteralNode(prop.initializer) &&
						!hasLineOrPrevComment(prop, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE) &&
						!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE)
					) {
						emit(
							"hardcoded_clinic_dogma_or_rf_default",
							prop.initializer,
							buildDogmaMessage(
								"hardcoded_clinic_dogma_or_rf_default",
								"`Intl.DateTimeFormat(..., { timeZone: \"Europe/Moscow\" })` зашивает московский часовой пояс для всех регионов и стран!",
								"Передай `clinicTimezone` (через `resolveValidIanaTimeZone(clinicTimezone)`) или `DEFAULT_CLINIC_TIMEZONE` из `@dental/shared` (исключение — `// dente-allow-tz-default: <реальная причина>`).",
								"Не заменяй на `toLocaleString(\"ru-RU\")` без `timeZone`, не ставь `as any` и не удаляй тест.",
							),
						);
					}
				}
			}
		}

		// 4. `isPrimaryPayer` conflated with `canSpendFamilyWallet` (object prop, assignment, or `if (rel.isPrimaryPayer) ... canSpendFamilyWallet = true`)
		if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
			const k = node.name.text;
			const vTxt = node.initializer.getText(sf);
			if (
				(k === "isPrimaryPayer" && /canSpendFamilyWallet/.test(vTxt)) ||
				(k === "canSpendFamilyWallet" && /isPrimaryPayer/.test(vTxt))
			) {
				emit(
					"family_payer_conflated_with_wallet",
					node,
					buildDogmaMessage(
						"family_payer_conflated_with_wallet",
						"`isPrimaryPayer` приравнен к `canSpendFamilyWallet` — доступ к семейному кошельку НЕ даёт права на налоговые справки КНД 1151156, статус главы семьи и чужие медкарты (wallet != payer)!",
						"Храни и проверяй оба флага раздельно в `patient_relationships` (проверяй родство, совершеннолетие и представительство для `isPrimaryPayer`).",
						"Не скрывай приравнивание за `if (rel.isPrimaryPayer) canSpendFamilyWallet = true`, `as any` или дефолт `?? true`.",
					),
				);
			}
		}
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.EqualsToken
		) {
			const lhsIsPayer = assignTargetMatchesIdent(node.left, "isPrimaryPayer");
			const lhsIsWallet = assignTargetMatchesIdent(node.left, "canSpendFamilyWallet");
			if (
				(lhsIsPayer &&
					exprReferencesIdent(node.right, "canSpendFamilyWallet") &&
					!exprReferencesIdent(node.right, "isPrimaryPayer")) ||
				(lhsIsWallet &&
					exprReferencesIdent(node.right, "isPrimaryPayer") &&
					!exprReferencesIdent(node.right, "canSpendFamilyWallet"))
			) {
				emit(
					"family_payer_conflated_with_wallet",
					node,
					buildDogmaMessage(
						"family_payer_conflated_with_wallet",
						"Присваивание смешивает `isPrimaryPayer` и `canSpendFamilyWallet` (нарушение инварианта `wallet != payer`!).",
						"Передавай каждый флаг из его собственного поля БД/запроса и проверяй права списания и налогового плательщика отдельно.",
						"Не подменяй один флаг другим через промежуточную переменную или `?? true`.",
					),
				);
			}
		}
		if (ts.isIfStatement(node)) {
			const condHasPayer = isPositiveIdentCondition(node.expression, "isPrimaryPayer");
			const condHasWallet = isPositiveIdentCondition(node.expression, "canSpendFamilyWallet");
			if (condHasPayer && !condHasWallet) {
				const badNode = branchConflatesAccessFlag(
					node.thenStatement,
					"isPrimaryPayer",
					"canSpendFamilyWallet",
				);
				if (badNode) {
					emit(
						"family_payer_conflated_with_wallet",
						badNode,
						buildDogmaMessage(
							"family_payer_conflated_with_wallet",
							"Ветка `if (rel.isPrimaryPayer)` автоматически выдаёт `canSpendFamilyWallet = true` — статус плательщика не означает разрешение тратить семейный кошелёк!",
							"Проверяй `canSpendFamilyWallet` как независимое согласие владельца кошелька в `familySpendAuthorization.ts` / `patient_relationships`.",
							"Не маскируй связку через `return { canSpendFamilyWallet: true }`, тернарник или ослабление негативного теста.",
						),
					);
				}
			} else if (condHasWallet && !condHasPayer) {
				const badNode = branchConflatesAccessFlag(
					node.thenStatement,
					"canSpendFamilyWallet",
					"isPrimaryPayer",
				);
				if (badNode) {
					emit(
						"family_payer_conflated_with_wallet",
						badNode,
						buildDogmaMessage(
							"family_payer_conflated_with_wallet",
							"Ветка `if (rel.canSpendFamilyWallet)` автоматически выдаёт `isPrimaryPayer = true` — доступ к трате баланса не делает участника главой семьи или плательщиком КНД 1151156!",
							"Выставляй `isPrimaryPayer` только по явному действию с проверкой родства/представительства.",
							"Не приравнивай флаги через ветвление или `?? true`.",
						),
					);
				}
			}
		}

		// 5a. `services804nCount` legacy bureaucratic DTO identifier
		if (ts.isIdentifier(node) && node.text === "services804nCount") {
			if (!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_LEGACY_DTO_RE)) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"Ведомственное имя поля `services804nCount` привязывает ядро DTO к российскому приказу 804н!",
						"Используй нейтральное имя `servicesCount` (обратная совместимость допускается лишь на границе RU-адаптера с `// dente-allow-legacy-dto: <причина>`).",
						"Не создавай алиас `services804nCount` через `as any` и не глуши проверку пустым комментарием.",
					),
				);
			}
		}

		// 5b. Raw `|| "Europe/Moscow"` / `?? "Europe/Moscow"` outside `clinicTime.ts` / `clinicTimezone.ts`
		if (
			!isClinicTimeSsot &&
			ts.isBinaryExpression(node) &&
			(node.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
				node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
			isMoscowTzLiteralNode(node.right)
		) {
			if (!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE)) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"Сырой fallback `|| / ?? \"Europe/Moscow\"` сдвигает сутки и Z-отчёты не-МСК клиник!",
						"Используй `clinicTimezone` через `resolveValidIanaTimeZone(clinicTimezone)` или `DEFAULT_CLINIC_TIMEZONE` из `@dental/shared` (исключение — `// dente-allow-tz-default: <реальная причина>`).",
						"Не переноси `\"Europe/Moscow\"` во 2-й аргумент `resolveValidIanaTimeZone`, в параметр по умолчанию `tz = \"Europe/Moscow\"` или локальный `DEFAULT_TZ` и не глуши `eslint-disable`.",
					),
				);
			}
		}

		// 5b-4. Default parameter / binding initializer `timeZone = "Europe/Moscow"` or ternary fallback `? ... : "Europe/Moscow"`
		if (
			!isClinicTimeSsot &&
			(ts.isParameter(node) || ts.isBindingElement(node)) &&
			node.initializer &&
			isMoscowTzLiteralNode(node.initializer)
		) {
			if (!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE)) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node.initializer,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"Параметр по умолчанию `= \"Europe/Moscow\"` молча подставляет московский часовой пояс для клиник в UTC+2..+12 и других странах!",
						"Используй `timeZone: string = DEFAULT_CLINIC_TIMEZONE` (импорт из `@dental/shared`) или `resolveValidIanaTimeZone(timeZone)` без 2-го аргумента (исключение — `// dente-allow-tz-default: <реальная причина>`).",
						"Не заменяй `= \"Europe/Moscow\"` на `?? \"Europe/Moscow\"`, тернарник или локальный `DEFAULT_TZ` и не глуши линтер.",
					),
				);
			}
		}
		if (
			!isClinicTimeSsot &&
			ts.isConditionalExpression(node) &&
			(isMoscowTzLiteralNode(node.whenTrue) || isMoscowTzLiteralNode(node.whenFalse))
		) {
			if (!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, DOGMA_ALLOW_TZ_RE)) {
				const litNode = isMoscowTzLiteralNode(node.whenTrue) ? node.whenTrue : node.whenFalse;
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					litNode,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"Тернарный fallback с литералом `\"Europe/Moscow\"` сдвигает даты, смены и Z-отчёты не-МСК клиник!",
						"Возвращай `DEFAULT_CLINIC_TIMEZONE` из `@dental/shared` или `resolveValidIanaTimeZone(tz)` (исключение — `// dente-allow-tz-default: <реальная причина>`).",
						"Не подменяй тернарник на `?? \"Europe/Moscow\"` или `= \"Europe/Moscow\"` и не глуши линтер.",
					),
				);
			}
		}

		// 5c. Hardcoded `крафт-пакет` / `Инстаграм` literals in prod code
		if (!isSpeechOrSanitizer && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
			if (DOGMA_CRAFT_PACK_RE.test(node.text)) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"Жёсткий ярлык «крафт-пакет» в ядре привязывает продукт к поштучному симулятору стерилизации (8aa / 08U)!",
						"Используй нейтральный термин («упаковки для стерилизации» / настраиваемый тип упаковки из настроек клиники).",
						"Не маскируй строку конкатенацией, не добавляй `// eslint-disable` и не ослабляй тест.",
					),
				);
			} else if (DOGMA_INSTAGRAM_RE.test(node.text)) {
				emit(
					"hardcoded_clinic_dogma_or_rf_default",
					node,
					buildDogmaMessage(
						"hardcoded_clinic_dogma_or_rf_default",
						"«Инстаграм» запрещён как вшитый РФ-канал по умолчанию в пустой реальной клинике (08U / Часть 22)!",
						"Держи старт пустым (`[]`), а локальные каналы подключай строго через opt-in `jurisdiction: \"RU\"` или пользовательский ввод.",
						"Не прячь строку в массив-заглушку/fallback при `503` и не глуши линтер.",
					),
				);
			}
		}

		ts.forEachChild(node, walk);
	};

	walk(sf);
	return findings;
}

const PHONE_SLICE_CTX_RE =
	/(?:phone|tel(?:ephone)?|mobile|digits|national\d*|caller|sender|contact|recipient|waDigits|cleanDigits|incoming|subscriber|e164|sms|whatsapp)/i;
const NON_PHONE_SLICE_RECEIVER_RE =
	/(?:^|\.)(?:errors|logs|history|messages|items|events|notes|lines|warnings|alerts|records|entries|chunks|bytes|period|treatmentPeriod|stack|steps|trace)$/i;

function isMinusTenArg(expr) {
	const inner = unwrapDogmaExpr(expr);
	const op = inner && ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.MinusToken
		? unwrapDogmaExpr(inner.operand)
		: null;
	return Boolean(op && ts.isNumericLiteral(op) && op.text === "10");
}

/**
 * Guard-Hardener Batch568 (`phone_slice_last_10_truncation`, diff-scoped in check-staged-safety):
 * Catches `.slice(-10)` truncating phone numbers to 10 national digits (collides countries
 * across E.164 codes, even inside `pg_advisory_xact_lock`, Часть 23.4 #33).
 * Exempts non-phone tails (`this.errors.slice(-10)`, `treatmentPeriod?.slice(-10)`), tests,
 * demo/fixtures, and explicit `// dente-allow-ru-phone-tail: <причина>`.
 */
export function scanPhoneSliceLast10Truncation(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (!content || DOGMA_EXEMPT_PATH_RE.test(norm) || !content.includes("slice(")) return [];
	if (!/\.(?:tsx?|jsx?|mjs)$/.test(norm)) return [];

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, norm.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];

	const walk = (node, phoneAliases) => {
		const isFn = ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);
		const localAliases = isFn ? new Set() : phoneAliases;
		if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
			const initTxt = node.initializer.getText(sf);
			if (PHONE_SLICE_CTX_RE.test(initTxt) && !NON_PHONE_SLICE_RECEIVER_RE.test(initTxt.trim())) {
				localAliases.add(node.name.text);
			}
		}
		if (
			ts.isCallExpression(node) &&
			node.arguments.length === 1 &&
			isMinusTenArg(node.arguments[0]) &&
			ts.isPropertyAccessExpression(node.expression) &&
			node.expression.name.text === "slice"
		) {
			const recvText = node.expression.expression.getText(sf).trim();
			if (!NON_PHONE_SLICE_RECEIVER_RE.test(recvText)) {
				let ctxText = recvText;
				let p = node.parent;
				for (let depth = 0; depth < 3 && p; depth++) {
					if (ts.isVariableDeclaration(p)) {
						ctxText += " " + p.name.getText(sf);
						break;
					}
					if (ts.isBinaryExpression(p)) {
						ctxText += " " + p.left.getText(sf) + " " + p.right.getText(sf);
					} else if (ts.isPropertyAssignment(p)) {
						ctxText += " " + p.name.getText(sf);
						break;
					} else if (ts.isCallExpression(p)) {
						ctxText += " " + p.expression.getText(sf);
					}
					p = p.parent;
				}
				const fnNode = (() => {
					let cur = node.parent;
					while (cur) {
						if (ts.isFunctionDeclaration(cur) || ts.isFunctionExpression(cur) || ts.isArrowFunction(cur) || ts.isMethodDeclaration(cur)) return cur;
						cur = cur.parent;
					}
					return null;
				})();
				const fnNameAndParams = fnNode
					? [
							fnNode.name && ts.isIdentifier(fnNode.name) ? fnNode.name.text : "",
							...fnNode.parameters.map((pr) => pr.name.getText(sf)),
						].join(" ")
					: "";
				if (
					(PHONE_SLICE_CTX_RE.test(ctxText) ||
						localAliases.has(recvText) ||
						(/^\s*(?:digits|clean|raw)\b/i.test(recvText) && PHONE_SLICE_CTX_RE.test(fnNameAndParams))) &&
					!hasLineOrPrevComment(node, fullFileText, sourceLines, sf, PHONE_TAIL_ALLOW_RE)
				) {
					findings.push({
						rule: "phone_slice_last_10_truncation",
						file: norm,
						line: lineOf(node.getStart(sf)),
						snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
						message: buildDogmaMessage(
							"phone_slice_last_10_truncation",
							"`.slice(-10)` обрезает код страны и сталкивает разные страны (+7 / +375 / +998 / +49), ломая поиск пациентов, вход, дубли и `pg_advisory_xact_lock`!",
							"Используй полный E.164 через SSOT `normalizePhone()` / `normalizeInternationalPhoneToE164()` из `@dental/shared` (сопоставление по полному номеру; для строго RU-legacy импорта — явный guard страны + `// dente-allow-ru-phone-tail: <причина>`).",
							"Не меняй `.slice(-10)` на `.substring(len - 10)` / `.slice(digits.length - 10)` и не ослабляй тест.",
						),
					});
				}
			}
		}
		ts.forEachChild(node, (ch) => walk(ch, localAliases));
	};

	walk(sf, new Set());
	return findings;
}

function getTypeofBigintVarName(condNode) {
	const inner = unwrapDogmaExpr(condNode);
	if (!inner || !ts.isBinaryExpression(inner)) return null;
	if (inner.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken && inner.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsToken) {
		return null;
	}
	const isBigintStr = (n) => {
		const u = unwrapDogmaExpr(n);
		return Boolean(u && ts.isStringLiteralLike(u) && u.text === "bigint");
	};
	const extractTypeofVar = (n) => {
		const u = unwrapDogmaExpr(n);
		if (!u || !ts.isTypeOfExpression(u)) return null;
		const op = unwrapDogmaExpr(u.expression);
		return op && ts.isIdentifier(op) ? op.text : null;
	};
	if (isBigintStr(inner.right)) return extractTypeofVar(inner.left);
	if (isBigintStr(inner.left)) return extractTypeofVar(inner.right);
	return null;
}

function isIdentOrBigIntOf(expr, varName) {
	const inner = unwrapDogmaExpr(expr);
	if (!inner) return false;
	if (ts.isIdentifier(inner) && inner.text === varName) return true;
	if (ts.isCallExpression(inner) && ts.isIdentifier(inner.expression) && inner.expression.text === "BigInt" && inner.arguments.length === 1) {
		const arg = unwrapDogmaExpr(inner.arguments[0]);
		return Boolean(arg && ts.isIdentifier(arg) && arg.text === varName);
	}
	return false;
}

function isHundredBigIntLit(expr) {
	const inner = unwrapDogmaExpr(expr);
	return Boolean(inner && ts.isBigIntLiteral(inner) && inner.text === "100n");
}

function findTimes100nOnVar(rootNode, varName, stopAtNestedFn = true) {
	let hit = null;
	const walkSub = (n) => {
		if (hit || !n) return;
		if (stopAtNestedFn && n !== rootNode && (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n))) {
			return;
		}
		if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
			if (
				(isHundredBigIntLit(n.right) && isIdentOrBigIntOf(n.left, varName)) ||
				(isHundredBigIntLit(n.left) && isIdentOrBigIntOf(n.right, varName))
			) {
				hit = n;
				return;
			}
		}
		ts.forEachChild(n, walkSub);
	};
	walkSub(rootNode);
	return hit;
}

/**
 * Guard-Hardener Batch568 (`guessed_bigint_unit_multiplier`, diff-scoped in check-staged-safety):
 * Catches Audit42/44 unit-guess bugs:
 *   (a) `typeof x === "bigint"` guard whose true-branch multiplies `x` (or `BigInt(x)`) by `100n`
 *       (PG18 `bigint` columns in DENTE are ALREADY minor units `*Kopecks`; multiplying by `100n` inflates 100x!).
 *   (b) Percent-vs-bps guess `x <= 100n ? x * 100n : x` (corrupts `50n` = 0.5% bps into `5000n` = 50%!).
 * Zero FP on decimal ruble parsers (`BigInt(whole) * 100n + BigInt(frac)`), tests, and demo files.
 */
export function scanGuessedBigintUnitMultiplier(filePath, content) {
	const norm = String(filePath || "").replace(/\\/g, "/");
	if (!content || DOGMA_EXEMPT_PATH_RE.test(norm) || !content.includes("100n")) return [];
	if (!/\.(?:tsx?|jsx?|mjs)$/.test(norm)) return [];

	const sf = ts.createSourceFile(norm, content, ts.ScriptTarget.Latest, true, norm.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
	const fullFileText = sf.text;
	const sourceLines = fullFileText.split(/\r?\n/);
	const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
	const findings = [];
	const seen = new Set();

	const emit = (node, why, fix) => {
		const line = lineOf(node.getStart(sf));
		if (seen.has(line)) return;
		if (hasLineOrPrevComment(node, fullFileText, sourceLines, sf, UNIT_SCALE_ALLOW_RE)) return;
		seen.add(line);
		findings.push({
			rule: "guessed_bigint_unit_multiplier",
			file: norm,
			line,
			snippet: node.getText(sf).replace(/\s+/g, " ").trim().slice(0, 140),
			message: buildDogmaMessage(
				"guessed_bigint_unit_multiplier",
				why,
				fix,
				"Не заменяй `100n` на `BigInt(100)`, не обходи проверку через промежуточную переменную и не ослабляй тест.",
			),
		});
	};

	const walk = (node) => {
		if (ts.isConditionalExpression(node)) {
			const bigVar = getTypeofBigintVarName(node.condition);
			if (bigVar) {
				const hit = findTimes100nOnVar(node.whenTrue, bigVar);
				if (hit) {
					emit(
						hit,
						`Угадывание единиц \`bigint\`: ветка \`typeof ${bigVar} === "bigint"\` умножает \`${bigVar}\` на \`100n\` — колонки PG18 \`bigint\` в DENTE уже хранятся в копейках (\`*Kopecks\`), это искажает сумму в 100×!`,
						"Явно разделяй контракт `*Kopecks` (`bigint`, без `* 100n`) и `*Rub` (строка/число через `parseStrictDecimalRubToKopecksBigInt` / `rublesToKopecks`); при ожидании рублей бросай `TypeError` на `typeof x === \"bigint\"`.",
					);
				}
			}
			const cond = unwrapDogmaExpr(node.condition);
			if (
				cond &&
				ts.isBinaryExpression(cond) &&
				(cond.operatorToken.kind === ts.SyntaxKind.LessThanEqualsToken || cond.operatorToken.kind === ts.SyntaxKind.LessThanToken) &&
				isHundredBigIntLit(cond.right)
			) {
				const lhs = unwrapDogmaExpr(cond.left);
				const rhsElse = unwrapDogmaExpr(node.whenFalse);
				if (lhs && ts.isIdentifier(lhs) && rhsElse && ts.isIdentifier(rhsElse) && lhs.text === rhsElse.text) {
					const hit = findTimes100nOnVar(node.whenTrue, lhs.text);
					if (hit) {
						emit(
							node,
							`Эвристика \`${lhs.text} <= 100n ? ${lhs.text} * 100n : ${lhs.text}\` угадывает единицы (проценты vs bps) — значение \`50n\` (0.5%) молча превращается в \`5000n\` (50%)!`,
							"Передавай единицы явно (`commissionBps` отдельно от `commissionPercent`, либо `basisPointsFromPercent` из `@dental/shared`); для доказанно не-bps поля добавь `// dente-allow-unit-scale: <причина>`.",
						);
					}
				}
			}
		} else if (ts.isIfStatement(node)) {
			const bigVar = getTypeofBigintVarName(node.expression);
			if (bigVar) {
				const hit = findTimes100nOnVar(node.thenStatement, bigVar);
				if (hit) {
					emit(
						hit,
						`Угадывание единиц \`bigint\`: внутри \`if (typeof ${bigVar} === "bigint")\` значение \`${bigVar}\` умножается на \`100n\` (риск 100× порчи копеек PG18!).`,
						"Явно разделяй `*Kopecks` (`bigint`, без `* 100n`) и `*Rub` (парси через `rublesToKopecks` / `parseStrictDecimalRubToKopecksBigInt`); если парсер ждёт рубли — бросай `TypeError` на `bigint`.",
					);
				}
			}
		}
		ts.forEachChild(node, walk);
	};

	walk(sf);
	return findings;
}
