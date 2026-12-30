import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	collaborativeChatProcessingStates,
	organizations,
	users,
} from "../../db/schema.js";
import { registerCommunicationRoutes } from "../../routes/communications.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const LOCK_NS = "collaborativeChatLock";
const ORG_ID_1 = fixtureUuid(LOCK_NS, 1);
const ORG_ID_2 = fixtureUuid(LOCK_NS, 2);
const USER_ANNA_ID = fixtureUuid(LOCK_NS, 11);
const USER_BORIS_ID = fixtureUuid(LOCK_NS, 12);
const USER_LOW_ID = fixtureUuid(LOCK_NS, 13);
const USER_ORG2_ID = fixtureUuid(LOCK_NS, 14);
const RACE_AGENTS = [
	{ id: fixtureUuid(LOCK_NS, 20), fullName: "Оператор 1 (Алексей)" },
	{ id: fixtureUuid(LOCK_NS, 21), fullName: "Оператор 2 (Дарья)" },
	{ id: fixtureUuid(LOCK_NS, 22), fullName: "Оператор 3 (Елена)" },
	{ id: fixtureUuid(LOCK_NS, 23), fullName: "Оператор 4 (Михаил)" },
	{ id: fixtureUuid(LOCK_NS, 24), fullName: "Оператор 5 (Светлана)" },
] as const;
const TEST_SECRET = "collaborative-chat-lock-rls-secret-".padEnd(48, "c");
let HEADERS_ORG_1: Record<string, string> = {};
let HEADERS_ANNA: Record<string, string> = {};
let HEADERS_BORIS: Record<string, string> = {};
let HEADERS_LOW: Record<string, string> = {};
let HEADERS_ORG_2: Record<string, string> = {};
const RACE_HEADERS = new Map<string, Record<string, string>>();

const CHAT_ID_A = fixtureUuid(LOCK_NS, 31);
const CHAT_ID_RACE = fixtureUuid(LOCK_NS, 32);

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

async function purgeFixtures(): Promise<void> {
	await purgeFixtureOrganizations([ORG_ID_1, ORG_ID_2]);
}

describe("Collaborative Chat Concurrency Locking (PostgreSQL 18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let databaseAvailable = true;
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		const clinicTokenOrg1 = signToken({ organizationId: ORG_ID_1 }, TEST_SECRET, 3600);
		const clinicTokenOrg2 = signToken({ organizationId: ORG_ID_2 }, TEST_SECRET, 3600);
		HEADERS_ORG_1 = {
			[CLINIC_TOKEN_HEADER]: clinicTokenOrg1,
		};
		HEADERS_ORG_2 = {
			[CLINIC_TOKEN_HEADER]: clinicTokenOrg2,
		};

		app = createTenantTestApp();
		await registerCommunicationRoutes(app);

		try {
			await purgeFixtures();

			await withFixtureTenant(ORG_ID_1, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID_1, name: "Клиника Чат-Лок 1" });
				await tx.insert(users).values([
					{ id: USER_ANNA_ID, organizationId: ORG_ID_1, fullName: "Анна Соколова", role: "admin", isActive: true },
					{ id: USER_BORIS_ID, organizationId: ORG_ID_1, fullName: "Борис Иванов", role: "admin", isActive: true },
					{ id: USER_LOW_ID, organizationId: ORG_ID_1, fullName: "Младший ID Оператор", role: "admin", isActive: true },
					...RACE_AGENTS.map((a) => ({
						id: a.id,
						organizationId: ORG_ID_1,
						fullName: a.fullName,
						role: "admin",
						isActive: true,
					})),
				]);
			});

			await withFixtureTenant(ORG_ID_2, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_ID_2, name: "Клиника Чат-Лок 2" });
				await tx.insert(users).values({
					id: USER_ORG2_ID,
					organizationId: ORG_ID_2,
					fullName: "Клиника2 Оператор",
					role: "admin",
					isActive: true,
				});
			});

			const makeHeaders = async (orgId: string, clinicToken: string, userId: string, fullName: string) => {
				const issued = await issueStaffSession({
					organizationId: orgId,
					user: { id: userId, fullName, role: "admin" },
				});
				return {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: issued.staffToken,
				};
			};

			HEADERS_ANNA = await makeHeaders(ORG_ID_1, clinicTokenOrg1, USER_ANNA_ID, "Анна Соколова");
			HEADERS_BORIS = await makeHeaders(ORG_ID_1, clinicTokenOrg1, USER_BORIS_ID, "Борис Иванов");
			HEADERS_LOW = await makeHeaders(ORG_ID_1, clinicTokenOrg1, USER_LOW_ID, "Младший ID Оператор");
			HEADERS_ORG_2 = await makeHeaders(ORG_ID_2, clinicTokenOrg2, USER_ORG2_ID, "Клиника2 Оператор");
			for (const a of RACE_AGENTS) {
				RACE_HEADERS.set(a.fullName, await makeHeaders(ORG_ID_1, clinicTokenOrg1, a.id, a.fullName));
			}
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
		}
	});

	after(async () => {
		invalidateStaffSessionCache(USER_ANNA_ID, ORG_ID_1);
		invalidateStaffSessionCache(USER_BORIS_ID, ORG_ID_1);
		invalidateStaffSessionCache(USER_LOW_ID, ORG_ID_1);
		invalidateStaffSessionCache(USER_ORG2_ID, ORG_ID_2);
		for (const a of RACE_AGENTS) {
			invalidateStaffSessionCache(a.id, ORG_ID_1);
		}
		await app?.close();
		if (databaseAvailable) {
			await purgeFixtures();
		}
		restoreEnv(savedEnv);
		resetAuthSecretCacheForTests();
	});

	test("начальный статус: чат свободен", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${CHAT_ID_A}/lock-status`,
			headers: HEADERS_ORG_1,
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.isLocked, false);
		assert.equal(body.lockedByAgent, null);
		assert.equal(body.remainingSeconds, 0);
	});

	test("оператор успешно захватывает блокировку чата на 5 минут", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/lock`,
			headers: HEADERS_ANNA,
			payload: {
				agentName: "Анна Соколова",
				durationMinutes: 5,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.lockedByAgent, "Анна Соколова");
		assert.ok(body.lockExpiresAt);

		// Проверяем lock-status
		const statusRes = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${CHAT_ID_A}/lock-status`,
			headers: HEADERS_ORG_1,
		});
		const statusBody = JSON.parse(statusRes.body);
		assert.equal(statusBody.isLocked, true);
		assert.equal(statusBody.lockedByAgent, "Анна Соколова");
		assert.ok(statusBody.remainingSeconds > 280);
	});

	test("повторный захват тем же оператором продлевает блокировку (идемпотентность)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/lock`,
			headers: HEADERS_ANNA,
			payload: {
				agentName: "Анна Соколова",
				durationMinutes: 10,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.lockedByAgent, "Анна Соколова");
	});

	test("второй оператор получает 409 Conflict при попытке захвата занятого чата", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/lock`,
			headers: HEADERS_BORIS,
			payload: {
				agentName: "Борис Иванов",
				durationMinutes: 5,
			},
		});

		assert.equal(res.statusCode, 409, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ChatAlreadyLockedError");
		assert.equal(body.lockedByAgent, "Анна Соколова");
		assert.ok(body.expiresAtIso);
		assert.ok(body.message.includes("Анна Соколова"));
	});

	test("heartbeat от активного оператора продлевает блокировку", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/heartbeat`,
			headers: HEADERS_ANNA,
			payload: {
				agentName: "Анна Соколова",
				durationMinutes: 7,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.lockedByAgent, "Анна Соколова");
	});

	test("чужой оператор не может отправить heartbeat на заблокированный чат (409 Conflict)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/heartbeat`,
			headers: HEADERS_BORIS,
			payload: {
				agentName: "Борис Иванов",
			},
		});

		assert.equal(res.statusCode, 409, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ChatLockMismatchError");
	});

	test("чужой оператор без флага force не может освободить чужую блокировку (409 Conflict)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/unlock`,
			headers: HEADERS_BORIS,
			payload: {
				agentName: "Борис Иванов",
				force: false,
			},
		});

		assert.equal(res.statusCode, 409, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.error, "ChatLockMismatchError");
		assert.equal(body.lockedByAgent, "Анна Соколова");
	});

	test("активный оператор успешно освобождает блокировку (unlock)", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/unlock`,
			headers: HEADERS_ANNA,
			payload: {
				agentName: "Анна Соколова",
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.released, true);

		// Проверяем lock-status: чат теперь свободен
		const statusRes = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${CHAT_ID_A}/lock-status`,
			headers: HEADERS_ORG_1,
		});
		const statusBody = JSON.parse(statusRes.body);
		assert.equal(statusBody.isLocked, false);
		assert.equal(statusBody.lockedByAgent, null);
	});

	test("после освобождения второй оператор может захватить чат", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/lock`,
			headers: HEADERS_BORIS,
			payload: {
				agentName: "Борис Иванов",
				durationMinutes: 5,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = JSON.parse(res.body);
		assert.equal(body.success, true);
		assert.equal(body.lockedByAgent, "Борис Иванов");
	});

	test("мультитенантная изоляция: блокировка в клинике 1 не видна и не мешает клинике 2", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		// CHAT_ID_A занят Борисом в клинике 1 (ORG_ID_1).
		// В клинике 2 (ORG_ID_2) тот же самый CHAT_ID_A должен быть свободен:
		const statusResOrg2 = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${CHAT_ID_A}/lock-status`,
			headers: HEADERS_ORG_2,
		});
		assert.equal(statusResOrg2.statusCode, 200);
		const statusBodyOrg2 = JSON.parse(statusResOrg2.body);
		assert.equal(statusBodyOrg2.isLocked, false);

		// Оператор из клиники 2 может свободно захватить этот чат в своей клинике:
		const lockResOrg2 = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${CHAT_ID_A}/lock`,
			headers: HEADERS_ORG_2,
			payload: {
				agentName: "Клиника2 Оператор",
				durationMinutes: 5,
			},
		});
		assert.equal(lockResOrg2.statusCode, 200);
		const lockBodyOrg2 = JSON.parse(lockResOrg2.body);
		assert.equal(lockBodyOrg2.lockedByAgent, "Клиника2 Оператор");

		// А в клинике 1 блокировка Бориса осталась нетронутой:
		const statusResOrg1 = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${CHAT_ID_A}/lock-status`,
			headers: HEADERS_ORG_1,
		});
		const statusBodyOrg1 = JSON.parse(statusResOrg1.body);
		assert.equal(statusBodyOrg1.isLocked, true);
		assert.equal(statusBodyOrg1.lockedByAgent, "Борис Иванов");
	});

	test("СТРЕСС-ТЕСТ RACE CONDITION: 5 параллельных операторов борются за один чат", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const agents = [
			"Оператор 1 (Алексей)",
			"Оператор 2 (Дарья)",
			"Оператор 3 (Елена)",
			"Оператор 4 (Михаил)",
			"Оператор 5 (Светлана)",
		];

		// 5 одновременных запросов на захват одного чата
		const requests = agents.map((agentName) =>
			app.inject({
				method: "POST",
				url: `/api/communications/chats/${CHAT_ID_RACE}/lock`,
				headers: RACE_HEADERS.get(agentName) ?? HEADERS_ORG_1,
				payload: {
					agentName,
					durationMinutes: 5,
				},
			}),
		);

		const responses = await Promise.all(requests);

		const successResponses = responses.filter((r) => r.statusCode === 200);
		const conflictResponses = responses.filter((r) => r.statusCode === 409);

		// РОГО ЗОЛОТОЕ ПРАВИЛО: ровно 1 победитель (HTTP 200) и ровно 4 проигравших (HTTP 409)
		assert.equal(
			successResponses.length,
			1,
			`Ожидался ровно 1 успешный захват (200 OK), получено: ${successResponses.length}`,
		);
		assert.equal(
			conflictResponses.length,
			4,
			`Ожидались 4 отказа с кодом 409 Conflict, получено: ${conflictResponses.length}`,
		);

		const firstSuccess = successResponses[0];
		assert.ok(firstSuccess);
		const winnerBody = JSON.parse(firstSuccess.body);
		const winnerAgent = winnerBody.lockedByAgent;
		assert.ok(agents.includes(winnerAgent));

		// Все 4 проигравших должны указывать на победителя
		for (const conflictRes of conflictResponses) {
			const conflictBody = JSON.parse(conflictRes.body);
			assert.equal(conflictBody.error, "ChatAlreadyLockedError");
			assert.equal(
				conflictBody.lockedByAgent,
				winnerAgent,
				"Ответ 409 должен называть победителя гонки",
			);
		}

		// Физическая проверка в БД: ровно 1 запись в collaborative_chat_processing_states
		const dbRows = await withFixtureTenant(ORG_ID_1, async (tx) =>
			tx
				.select()
				.from(collaborativeChatProcessingStates)
				.where(eq(collaborativeChatProcessingStates.chatId, CHAT_ID_RACE)),
		);

		assert.equal(dbRows.length, 1, "В БД должна быть ровно 1 запись состояния чата");
		const firstRow = dbRows[0];
		assert.ok(firstRow);
		assert.equal(firstRow.processingAgent, winnerAgent);
		assert.ok(firstRow.lockExpiresAt);
	});

	test("детерминированный порядок ORDER BY id ASC: при наличии 2 строк блокировка/статус берут минимальный id", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const dupChatId = "dce70000-0000-4000-8000-0000000009aa";
		const lowId = "00000000-0000-4000-8000-000000000001";
		const highId = "ffffffff-ffff-4000-8000-ffffffffffff";
		const futureExpiry = new Date(Date.now() + 120_000);

		await withFixtureTenant(ORG_ID_1, async (tx) => {
			await tx
				.delete(collaborativeChatProcessingStates)
				.where(eq(collaborativeChatProcessingStates.chatId, dupChatId));
			await tx.insert(collaborativeChatProcessingStates).values([
				{
					id: highId,
					organizationId: ORG_ID_1,
					chatId: dupChatId,
					processingAgent: "Старший ID Оператор",
					lockAcquiredAt: new Date(),
					lockExpiresAt: futureExpiry,
					lastProcessedAt: new Date(),
				},
				{
					id: lowId,
					organizationId: ORG_ID_1,
					chatId: dupChatId,
					processingAgent: "Младший ID Оператор",
					lockAcquiredAt: new Date(),
					lockExpiresAt: futureExpiry,
					lastProcessedAt: new Date(),
				},
			]);
		});

		const statusRes = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${dupChatId}/lock-status`,
			headers: HEADERS_ORG_1,
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		const statusBody = JSON.parse(statusRes.body);
		assert.equal(statusBody.lockedByAgent, "Младший ID Оператор");

		const unlockRes = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${dupChatId}/unlock`,
			headers: HEADERS_LOW,
			payload: { agentName: "Младший ID Оператор" },
		});
		assert.equal(unlockRes.statusCode, 200, unlockRes.body);
		assert.equal(JSON.parse(unlockRes.body).released, true);
	});

	test("подмена x-organization-id не обходит 401/RLS при чтении и захвате блокировок", async () => {
		assert.ok(databaseAvailable, "PostgreSQL 18 недоступен для теста");

		const spoofHeaders = {
			"x-organization-id": ORG_ID_1,
			organizationid: ORG_ID_1,
		};

		for (const req of [
			{ method: "GET" as const, url: `/api/communications/chats/${CHAT_ID_A}/lock-status` },
			{ method: "POST" as const, url: `/api/communications/chats/${CHAT_ID_A}/lock`, payload: { durationMinutes: 5 } },
			{ method: "POST" as const, url: `/api/communications/chats/${CHAT_ID_A}/unlock`, payload: { force: false } },
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: spoofHeaders,
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const isolatedChatId = fixtureUuid(LOCK_NS, 41);
		const org1Lock = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${isolatedChatId}/lock`,
			headers: HEADERS_ANNA,
			payload: { durationMinutes: 5 },
		});
		assert.equal(org1Lock.statusCode, 200, org1Lock.body);

		const spoofStatus = await app.inject({
			method: "GET",
			url: `/api/communications/chats/${isolatedChatId}/lock-status`,
			headers: { ...HEADERS_ORG_2, ...spoofHeaders },
		});
		assert.equal(spoofStatus.statusCode, 200, spoofStatus.body);
		assert.equal(JSON.parse(spoofStatus.body).isLocked, false);

		const spoofLock = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${isolatedChatId}/lock`,
			headers: { ...HEADERS_ORG_2, ...spoofHeaders },
			payload: { durationMinutes: 5 },
		});
		assert.equal(spoofLock.statusCode, 200, spoofLock.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID_2,
				selectTables: ["collaborative_chat_processing_states"],
			},
			async (tx) => {
				const leakedOrg1 = await tx
					.select({ id: collaborativeChatProcessingStates.id })
					.from(collaborativeChatProcessingStates)
					.where(eq(collaborativeChatProcessingStates.organizationId, ORG_ID_1));
				assert.equal(leakedOrg1.length, 0);

				const ownOrg2 = await tx
					.select({
						organizationId: collaborativeChatProcessingStates.organizationId,
						processingAgent: collaborativeChatProcessingStates.processingAgent,
					})
					.from(collaborativeChatProcessingStates)
					.where(eq(collaborativeChatProcessingStates.chatId, isolatedChatId));
				assert.equal(ownOrg2.length, 1);
				assert.equal(ownOrg2[0]?.organizationId, ORG_ID_2);
				assert.equal(ownOrg2[0]?.processingAgent, "Клиника2 Оператор");
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID_1,
				selectTables: ["collaborative_chat_processing_states"],
			},
			async (tx) => {
				const ownOrg1 = await tx
					.select({ processingAgent: collaborativeChatProcessingStates.processingAgent })
					.from(collaborativeChatProcessingStates)
					.where(
						and(
							eq(collaborativeChatProcessingStates.organizationId, ORG_ID_1),
							eq(collaborativeChatProcessingStates.chatId, isolatedChatId),
						),
					);
				assert.equal(ownOrg1.length, 1);
				assert.equal(ownOrg1[0]?.processingAgent, "Анна Соколова");

				const leakedOrg2 = await tx
					.select({ id: collaborativeChatProcessingStates.id })
					.from(collaborativeChatProcessingStates)
					.where(eq(collaborativeChatProcessingStates.organizationId, ORG_ID_2));
				assert.equal(leakedOrg2.length, 0);
			},
		);
	});
});
