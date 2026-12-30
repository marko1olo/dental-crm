import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import {
	clinics,
	collaborativeChatProcessingStates,
	organizations,
	users,
} from "../../db/schema.js";
import { registerCommunicationRoutes } from "../../routes/communications.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ============================================================================
 * PROSECUTOR 2: ШЕСТАЯ ВОЛНА АТАКИ — CHAT LOCK CONCURRENCY & CROSS-TENANT THEFT
 * ============================================================================
 *
 * 1. 5-поточная параллельная гонка за захват chatId (5 concurrent operators):
 *    - Ровно 1 оператор получает HTTP 200 OK.
 *    - Остальные 4 оператора получают HTTP 409 Conflict (ChatAlreadyLockedError).
 *    - В PostgreSQL в collaborative_chat_processing_states строго 1 запись (0 задвоений).
 *
 * 2. Cross-Tenant Theft Attack (Атака межклинического перехвата):
 *    - Клиника А захватывает chat_id.
 *    - Клиника Б (чужой токен) не может сбросить, перехватить или прочитать чужой операторский контекст.
 *
 * 3. Перехват после истечения таймаута (Expired Lock Steal):
 *    - При наступлении lockExpiresAt второй оператор успешно перехватывает чат без дедлока.
 *    - Попытка старого оператора сделать heartbeat отклоняется кодом 409.
 */

const FIXTURE = "prosecutorWave6";
const TEST_SECRET = "prosecutor-wave6-route-secret-".padEnd(48, "6");

// Клиника А
const ORG_A = fixtureUuid(FIXTURE, 1);
const CLINIC_A = fixtureUuid(FIXTURE, 2);
const DOCTOR_A = fixtureUuid(FIXTURE, 3);
const OPERATOR_OLGA = fixtureUuid(FIXTURE, 25);
const WAVE6_OPERATORS = [
	{ id: fixtureUuid(FIXTURE, 20), fullName: "Оператор 1 (Анна)" },
	{ id: fixtureUuid(FIXTURE, 21), fullName: "Оператор 2 (Борис)" },
	{ id: fixtureUuid(FIXTURE, 22), fullName: "Оператор 3 (Виктор)" },
	{ id: fixtureUuid(FIXTURE, 23), fullName: "Оператор 4 (Дарья)" },
	{ id: fixtureUuid(FIXTURE, 24), fullName: "Оператор 5 (Елена)" },
] as const;

// Клиника Б (чужой тенант)
const ORG_B = fixtureUuid(FIXTURE, 10);
const CLINIC_B = fixtureUuid(FIXTURE, 11);
const DOCTOR_B = fixtureUuid(FIXTURE, 12);

describe("PROSECUTOR 2: ШЕСТАЯ ВОЛНА (CHAT LOCK CONCURRENCY & THEFT)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
	};

	let app: FastifyInstance;
	let headersClinicA: Record<string, string> = {};
	let headersClinicB: Record<string, string> = {};
	let headersOlga: Record<string, string> = {};
	let winnerAgentName = "";
	const headersByOperator = new Map<string, Record<string, string>>();

	const TARGET_CHAT_ID = fixtureUuid(FIXTURE, 100);

	function withIdempotency(headers: Record<string, string>): Record<string, string> {
		return {
			...headers,
			"idempotency-key": generateUuidV7(),
		};
	}

	function withSpoofOrg(
		headers: Record<string, string>,
		spoofOrgId: string,
	): Record<string, string> {
		return {
			...headers,
			[ORGANIZATION_HEADER]: spoofOrgId,
			organizationid: spoofOrgId,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await registerCommunicationRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		const clinicTokenA = signToken(
			{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
			secret,
			3600,
		);
		const clinicTokenB = signToken(
			{ organizationId: ORG_B, clinicId: CLINIC_B, type: "clinic" },
			secret,
			3600,
		);

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		// Посев Клиники А
		await withFixtureTenant(ORG_A, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Клиника 'Альфа-Связь' (Wave 6 Org A)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал Альфа",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values([
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Оператор Главный А.А.",
						role: "admin",
						isActive: true,
					},
					{
						id: OPERATOR_OLGA,
						organizationId: ORG_A,
						fullName: "Оператор Новый (Ольга)",
						role: "admin",
						isActive: true,
					},
					...WAVE6_OPERATORS.map((op) => ({
						id: op.id,
						organizationId: ORG_A,
						fullName: op.fullName,
						role: "admin" as const,
						isActive: true,
					})),
				])
				.onConflictDoNothing();
		});

		// Посев Клиники Б
		await withFixtureTenant(ORG_B, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Клиника 'Бета-Связь' (Wave 6 Org B)",
				})
				.onConflictDoNothing();
			await db
				.insert(clinics)
				.values({
					id: CLINIC_B,
					organizationId: ORG_B,
					name: "Филиал Бета",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_B,
					organizationId: ORG_B,
					fullName: "Оператор Злоумышленник Б.Б.",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const makeHeaders = async (
			orgId: string,
			clinicToken: string,
			userId: string,
			fullName: string,
		): Promise<Record<string, string>> => {
			const issued = await issueStaffSession({
				organizationId: orgId,
				user: { id: userId, fullName, role: "admin" },
			});
			return {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: issued.staffToken,
				"content-type": "application/json",
			};
		};

		headersClinicA = await makeHeaders(
			ORG_A,
			clinicTokenA,
			DOCTOR_A,
			"Оператор Главный А.А.",
		);
		headersClinicB = await makeHeaders(
			ORG_B,
			clinicTokenB,
			DOCTOR_B,
			"Оператор Злоумышленник Б.Б.",
		);
		headersOlga = await makeHeaders(
			ORG_A,
			clinicTokenA,
			OPERATOR_OLGA,
			"Оператор Новый (Ольга)",
		);
		for (const op of WAVE6_OPERATORS) {
			headersByOperator.set(
				op.fullName,
				await makeHeaders(ORG_A, clinicTokenA, op.id, op.fullName),
			);
		}
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(OPERATOR_OLGA, ORG_A);
		invalidateStaffSessionCache(DOCTOR_B, ORG_B);
		for (const op of WAVE6_OPERATORS) {
			invalidateStaffSessionCache(op.id, ORG_A);
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await app?.close();
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = value;
			}
		}
		resetAuthSecretCacheForTests();
	});

	// =========================================================================
	// ТЕСТ 1: 5-ПОТОЧНАЯ ПАРАЛЛЕЛЬНАЯ ГОНКА ЗА ЗАХВАТ ЧАТА
	// =========================================================================

	test("ВЕКТОР 6.1 [RACE CONDITION]: 5 одновременных операторов атакуют один chatId", async () => {
		const operators = WAVE6_OPERATORS.map((op) => op.fullName);

		// Запускаем 5 строго одновременных запросов на блокировку одного и того же чата
		const requests = operators.map((op) => {
			const opHeaders = headersByOperator.get(op);
			assert.ok(opHeaders, `Заголовки оператора ${op} не подготовлены`);
			return app.inject({
				method: "POST",
				url: `/api/communications/chats/${TARGET_CHAT_ID}/lock`,
				headers: withIdempotency(opHeaders),
				payload: {
					agentName: op,
					durationMinutes: 5,
				},
			});
		});

		const responses = await Promise.all(requests);
		const statusCodes = responses.map((r) => r.statusCode);
		console.log(`[5-OPERATOR CONCURRENT LOCK RESPONSES]:`, statusCodes);

		// 1. Проверка кодов ответа: ровно 1 успешный (200), ровно 4 отказа (409)
		const successResponses = responses.filter((r) => r.statusCode === 200);
		const conflictResponses = responses.filter((r) => r.statusCode === 409);

		assert.equal(
			successResponses.length,
			1,
			`КРИТИЧЕСКИЙ БРАК: Ровно 1 оператор обязан получить блокировку, получено: ${successResponses.length}`,
		);
		assert.equal(
			conflictResponses.length,
			4,
			`КРИТИЧЕСКИЙ БРАК: Ровно 4 оператора обязаны получить 409 Conflict, получено: ${conflictResponses.length}`,
		);

		// Победитель гонки
		const winnerResponse = successResponses[0];
		assert.ok(winnerResponse, "Победитель гонки должен существовать");
		const winnerBody = JSON.parse(winnerResponse.body);
		const winnerAgent = String(winnerBody.lockedByAgent);
		winnerAgentName = winnerAgent;
		console.log(`[ПОБЕДИТЕЛЬ ГОНКИ ЗАХВАТА]: ${winnerAgent}`);

		// Все 4 проигравших должны указывать на победителя
		for (const conflictRes of conflictResponses) {
			const body = JSON.parse(conflictRes.body);
			assert.equal(body.error, "ChatAlreadyLockedError");
			assert.equal(
				body.lockedByAgent,
				winnerAgent,
				"В ответе об ошибке должен быть указан агент-победитель",
			);
		}

		// 2. СУДЕБНАЯ ИНСПЕКЦИЯ БАЗЫ ДАННЫХ POSTGRESQL
		const rowsInDb = await withFixtureTenant(ORG_A, async () =>
			db
				.select()
				.from(collaborativeChatProcessingStates)
				.where(
					and(
						eq(collaborativeChatProcessingStates.organizationId, ORG_A),
						eq(collaborativeChatProcessingStates.chatId, TARGET_CHAT_ID),
					),
				),
		);

		console.log(`[INSPECT POSTGRESQL CHAT LOCK ROWS]:`, rowsInDb);

		assert.equal(
			rowsInDb.length,
			1,
			`КАТАСТРОФИЧЕСКИЙ БРАК: В базе обнаружено ${rowsInDb.length} записей вместо строго 1! Задвоение блокировок!`,
		);
		assert.equal(
			rowsInDb[0]?.processingAgent,
			winnerAgent,
			`Агент в БД должен совпадать с победителем гонки`,
		);

		console.log(
			`[ВЕКТОР 6.1 ОТБИТ]: Гонка 5 параллельных операторов заблокирована!\n` +
				`- Статусы: 1 x 200 OK, 4 x 409 Conflict\n` +
				`- Победитель: ${winnerAgent}\n` +
				`- Записей в таблице PostgreSQL: ровно 1 (ноль задвоений).\n`,
		);
	});

	// =========================================================================
	// ТЕСТ 2: CROSS-TENANT THEFT ATTACK (МЕЖКЛИНИЧЕСКИЙ ЗАХВАТ ЧУЖОГО ЧАТА)
	// =========================================================================

	test("ВЕКТОР 6.2 [CROSS-TENANT THEFT]: Клиника Б не может перехватить или сбросить чужой чат", async () => {

		// Клиника Б пытается разблокировать чужой чат Клиники А (включая подмену x-organization-id)
		const unlockAttempt = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/unlock`,
			headers: withSpoofOrg(withIdempotency(headersClinicB), ORG_A),
			payload: {
				agentName: "Хакер из Клиники Б",
				force: true,
			},
		});

		assert.equal(unlockAttempt.statusCode, 200);
		const unlockBody = JSON.parse(unlockAttempt.body);
		// В контексте Клиники Б такой блокировки не существует, поэтому released: false
		assert.equal(
			unlockBody.released,
			false,
			"КРИТИЧЕСКАЯ УЯЗВИМОСТЬ: Клиника Б смогла снять блокировку чата Клиники А!",
		);

		// Клиника Б пытается продлить чужой чат (подмена x-organization-id)
		const foreignHeartbeat = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/heartbeat`,
			headers: withSpoofOrg(withIdempotency(headersClinicB), ORG_A),
			payload: {
				agentName: winnerAgentName,
				durationMinutes: 5,
			},
		});
		assert.equal(foreignHeartbeat.statusCode, 409, foreignHeartbeat.body);

		// Проверяем, что в Клинике А блокировка осталась нетронутой!
		const statusInClinicA = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock-status`,
			headers: headersClinicA,
		});
		assert.equal(statusInClinicA.statusCode, 200);
		const statusBodyA = JSON.parse(statusInClinicA.body);
		assert.equal(
			statusBodyA.isLocked,
			true,
			"КРИТИЧЕСКАЯ УЯЗВИМОСТЬ: Блокировка в Клинике А была повреждена действием Клиники Б!",
		);
		assert.ok(statusBodyA.lockedByAgent);

		// Проверяем, видит ли Клиника Б чужого оператора в статусе блокировки (с подменой x-organization-id)
		const statusInClinicB = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock-status`,
			headers: withSpoofOrg(headersClinicB, ORG_A),
		});
		assert.equal(statusInClinicB.statusCode, 200);
		const statusBodyB = JSON.parse(statusInClinicB.body);
		assert.equal(
			statusBodyB.isLocked,
			false,
			"КРИТИЧЕСКАЯ УТЕЧКА: Клиника Б видит статус чужой блокировки Клиники А!",
		);
		assert.equal(
			statusBodyB.lockedByAgent,
			null,
			"КРИТИЧЕСКАЯ УТЕЧКА PHI: Имя оператора Клиники А утекло в Клинику Б!",
		);

		console.log(
			`[ВЕКТОР 6.2 ОТБИТ]: Межклиническая изоляция блокировок доказана!\n` +
				`- Чужой сброс блокировки не затронул целевую клинику\n` +
				`- Утечка имени оператора между тенантами отсутствует.\n`,
		);
	});

	// =========================================================================
	// ТЕСТ 3: ПЕРЕХВАТ ПОСЛЕ ИСТЕЧЕНИЯ ТАЙМАУТА (EXPIRED LOCK STEAL)
	// =========================================================================

	test("ВЕКТОР 6.3 [EXPIRED LOCK STEAL]: Перехват чата вторым оператором после истечения срока", async () => {

		// 1. Искусственно переводим существующую блокировку в статус "истекла"
		await withFixtureTenant(ORG_A, async () => {
			const pastDate = new Date(Date.now() - 60 * 1000); // 1 минута назад
			await db
				.update(collaborativeChatProcessingStates)
				.set({ lockExpiresAt: pastDate })
				.where(
					and(
						eq(collaborativeChatProcessingStates.organizationId, ORG_A),
						eq(collaborativeChatProcessingStates.chatId, TARGET_CHAT_ID),
					),
				);
		});

		// 2. Старый оператор (фактический победитель гонки) пытается отправить heartbeat — обязан получить 409
		const winnerHeaders = headersByOperator.get(winnerAgentName);
		assert.ok(winnerHeaders, `Заголовки победителя ${winnerAgentName} должны существовать`);
		const heartbeatRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/heartbeat`,
			headers: withIdempotency(winnerHeaders),
			payload: {
				agentName: winnerAgentName,
				durationMinutes: 5,
			},
		});

		assert.equal(
			heartbeatRes.statusCode,
			409,
			`Ожидалось 409 при попытке heartbeat истекшей блокировки, получено: ${heartbeatRes.statusCode}`,
		);
		const hbBody = JSON.parse(heartbeatRes.body);
		assert.equal(hbBody.error, "ChatLockExpiredError");
		assert.match(
			hbBody.message,
			/истекла|другим оператором/i,
			"Должно быть указано, что блокировка истекла",
		);

		// 3. Новый оператор (Ольга) захватывает истекший чат
		const stealRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock`,
			headers: withIdempotency(headersOlga),
			payload: {
				agentName: "Оператор Новый (Ольга)",
				durationMinutes: 10,
			},
		});

		assert.equal(
			stealRes.statusCode,
			200,
			`Новый оператор должен успешно перехватить истекший чат, получено: ${stealRes.statusCode}`,
		);
		const stealBody = JSON.parse(stealRes.body);
		assert.equal(stealBody.lockedByAgent, "Оператор Новый (Ольга)");

		// 4. Проверяем в базе: запись обновилась, а не размножилась
		const rowsAfterSteal = await withFixtureTenant(ORG_A, async () =>
			db
				.select()
				.from(collaborativeChatProcessingStates)
				.where(
					and(
						eq(collaborativeChatProcessingStates.organizationId, ORG_A),
						eq(collaborativeChatProcessingStates.chatId, TARGET_CHAT_ID),
					),
				),
		);

		assert.equal(
			rowsAfterSteal.length,
			1,
			"В базе по-прежнему должна быть строго 1 запись",
		);
		assert.equal(
			rowsAfterSteal[0]?.processingAgent,
			"Оператор Новый (Ольга)",
		);

		console.log(
			`[ВЕКТОР 6.3 ОТБИТ]: Истекшая блокировка успешно перехвачена новым оператором!\n` +
				`- Heartbeat старого оператора отвергнут кодом 409\n` +
				`- Новый оператор захватил чат (HTTP 200 OK)\n` +
				`- Запись в БД обновлена на месте без размножения строк.\n`,
		);
	});

	// =========================================================================
	// ТЕСТ 4: ИДЕМПОТЕНТНОЕ ПРОДЛЕНИЕ И ОСВОБОЖДЕНИЕ ТЕМ ЖЕ ОПЕРАТОРОМ
	// =========================================================================

	test("ВЕКТОР 6.4 [IDEMPOTENCY & UNLOCK]: Тот же оператор может повторно продлить и освободить чат", async () => {
		const agentName = "Оператор Новый (Ольга)";

		// 1. Повторный вызов /lock тем же оператором (идемпотентность / обновление)
		const reLockRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock`,
			headers: withIdempotency(headersOlga),
			payload: { agentName, durationMinutes: 15 },
		});
		assert.equal(reLockRes.statusCode, 200);

		// 2. Heartbeat тем же оператором
		const hbRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/heartbeat`,
			headers: withIdempotency(headersOlga),
			payload: { agentName, durationMinutes: 20 },
		});
		assert.equal(hbRes.statusCode, 200);

		// 3. Освобождение чата
		const unlockRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/unlock`,
			headers: withIdempotency(headersOlga),
			payload: { agentName },
		});
		assert.equal(unlockRes.statusCode, 200);
		const unlockBody = JSON.parse(unlockRes.body);
		assert.equal(unlockBody.released, true);

		// 4. Проверка статуса: чат теперь свободен
		const statusRes = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock-status`,
			headers: headersClinicA,
		});
		assert.equal(statusRes.statusCode, 200);
		const statusBody = JSON.parse(statusRes.body);
		assert.equal(statusBody.isLocked, false);
		assert.equal(statusBody.lockedByAgent, null);

		console.log(
			`[ВЕКТОР 6.4 ОТБИТ]: Идемпотентность, heartbeat и корректное освобождение чата верифицированы.\n`,
		);
	});

	// =========================================================================
	// ТЕСТ 5: FORCE RLS И ЗАПРЕТ ПОДМЕНЫ x-organization-id
	// =========================================================================

	test("ВЕКТОР 6.5 [FORCE RLS & AUTH]: unauth 401, чужой тенант изолирован, NOSUPERUSER NOBYPASSRLS", async () => {
		for (const req of [
			{
				method: "GET" as const,
				url: `/api/communications/chats/${TARGET_CHAT_ID}/lock-status`,
			},
			{
				method: "POST" as const,
				url: `/api/communications/chats/${TARGET_CHAT_ID}/lock`,
				payload: { durationMinutes: 5 },
			},
			{
				method: "POST" as const,
				url: `/api/communications/chats/${TARGET_CHAT_ID}/heartbeat`,
				payload: { durationMinutes: 5 },
			},
			{
				method: "POST" as const,
				url: `/api/communications/chats/${TARGET_CHAT_ID}/unlock`,
				payload: { force: true },
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: withSpoofOrg(
					req.method === "POST"
						? { "idempotency-key": generateUuidV7(), "content-type": "application/json" }
						: {},
					ORG_A,
				),
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(
				unauth.statusCode,
				401,
				`${req.method} ${req.url} без токена должен вернуть 401, получено ${unauth.statusCode}: ${unauth.body}`,
			);
		}

		// Захватываем чат в Клинике А, чтобы проверить FORCE RLS на живой строке
		const lockRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock`,
			headers: withIdempotency(headersOlga),
			payload: { durationMinutes: 5 },
		});
		assert.equal(lockRes.statusCode, 200, lockRes.body);

		const foreignStatus = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${TARGET_CHAT_ID}/lock-status`,
			headers: withSpoofOrg(headersClinicB, ORG_A),
		});
		assert.equal(foreignStatus.statusCode, 200, foreignStatus.body);
		const foreignStatusBody = JSON.parse(foreignStatus.body);
		assert.equal(foreignStatusBody.isLocked, false);
		assert.equal(foreignStatusBody.lockedByAgent, null);

		const tables = ["collaborative_chat_processing_states"];
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				const rows = await tx
					.select({ id: collaborativeChatProcessingStates.id })
					.from(collaborativeChatProcessingStates)
					.where(eq(collaborativeChatProcessingStates.organizationId, ORG_A));
				assert.equal(rows.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables },
			async (tx) => {
				const rows = await tx
					.select({ id: collaborativeChatProcessingStates.id })
					.from(collaborativeChatProcessingStates)
					.where(eq(collaborativeChatProcessingStates.organizationId, ORG_A));
				assert.equal(rows.length, 1);
			},
		);
	});
});
