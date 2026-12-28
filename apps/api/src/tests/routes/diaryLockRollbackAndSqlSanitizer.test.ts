import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantMutation } from "../../core/routeFactories.js";
import { pool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	idempotencyKeys,
	organizations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerDiaryUpsertRoute } from "../../routes/diary/crud/diaryUpsertHandler.js";
import { registerDiarySigningRoutes } from "../../routes/diary/signingRoutes.js";
import { handleDiarySigningError } from "../../routes/diary/signing/handleSigningError.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fallbackApiErrorMessage,
	publicApiErrorMessage,
	registerLifecycleHooks,
} from "../../serverModules/lifecycleHooks.js";
import { DiarySigningError } from "../../services/clinical/DiarySigningCeremonyService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `diaryLockRollbackAndSqlSanitizer-${crypto.randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DOC_A = fixtureUuid(NS, 10);
const SESSION_DOC_A = fixtureUuid(NS, 11);
const DOC_B = fixtureUuid(NS, 12);
const SESSION_DOC_B = fixtureUuid(NS, 13);
const PAT_A = fixtureUuid(NS, 20);
const VISIT_A = fixtureUuid(NS, 30);
const DIARY_A = fixtureUuid(NS, 40);
const DIARY_B = fixtureUuid(NS, 41);

function headers(token: string, key: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		"idempotency-key": key,
	};
}

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

async function withRealPoolFault<T>(
	match: RegExp,
	errorFactory: () => Error,
	fn: () => Promise<T>,
): Promise<{ result: T; triggered: number }> {
	let triggered = 0;
	const origConnect = pool.connect.bind(pool);
	const origQueryByClient = new WeakMap<object, (...args: unknown[]) => unknown>();
	const patched: object[] = [];

	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		const client = await Reflect.apply(origConnect, pool, args);
		if (
			client &&
			typeof client === "object" &&
			"query" in client &&
			typeof Reflect.get(client, "query") === "function" &&
			!origQueryByClient.has(client)
		) {
			const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
			origQueryByClient.set(client, origQuery);
			patched.push(client);
			Reflect.set(client, "query", (...qArgs: unknown[]) => {
				if (triggered === 0 && match.test(extractSqlText(qArgs[0]))) {
					triggered += 1;
					const res = Reflect.apply(origQuery, client, qArgs);
					return Promise.resolve(res).then(() => {
						throw errorFactory();
					});
				}
				return Reflect.apply(origQuery, client, qArgs);
			});
		}
		return client;
	});

	try {
		const result = await fn();
		return { result, triggered };
	} finally {
		for (const client of patched) {
			const origQuery = origQueryByClient.get(client);
			if (origQuery) Reflect.set(client, "query", origQuery);
		}
		Reflect.set(pool, "connect", origConnect);
	}
}

async function countIdempotencyKeys(orgId: string, key: string): Promise<number> {
	return withTenantReadCtx(orgId, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(eq(idempotencyKeys.clinicId, orgId), eq(idempotencyKeys.key, key)),
			);
		return rows.length;
	});
}

describe("diaryLock onHandlerError rollback & SQL error sanitization (PG18)", () => {
	let app: FastifyInstance;
	let tokenA = "";
	let tokenB = "";

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		app = await createIdempotentTenantTestApp();
		registerLifecycleHooks(app);
		registerDiaryUpsertRoute(app);
		await registerDiarySigningRoutes(app);

		// Probe route proving handleDiarySigningError runs AFTER TX rollback on DiarySigningError
		const probeParamsSchema = z.object({ diaryId: z.string().uuid() });
		const probeBodySchema = z.object({
			mode: z.enum(["icd10", "already_locked", "not_saved", "pin_rejected"]),
		});
		const probeDiaryIdByReply = new WeakMap<object, string>();
		defineTenantMutation(app, {
			method: "POST",
			path: "/api/__test__/diary-signing-rollback/:diaryId",
			permission: "clinical.write",
			idempotency: "required_header",
			paramsSchema: probeParamsSchema,
			bodySchema: probeBodySchema,
			onHandlerError: async (err, reply) => {
				const diaryId = probeDiaryIdByReply.get(reply);
				if (!diaryId) return false;
				return handleDiarySigningError(err, diaryId, ORG_A, reply);
			},
			handler: async ({ tx, body, params, reply }) => {
				probeDiaryIdByReply.set(reply, params.diaryId);
				await tx
					.update(visitDiaries)
					.set({ complaint: "НЕ ДОЛЖНО ЗАКОММИТИТЬСЯ" })
					.where(and(eq(visitDiaries.id, params.diaryId), eq(visitDiaries.organizationId, ORG_A)));
				if (body.mode === "icd10") {
					throw new DiarySigningError("Icd10Required", "Укажите код диагноза МКБ-10.");
				}
				if (body.mode === "already_locked") {
					throw new DiarySigningError("AlreadyLocked", "Дневник уже подписан.");
				}
				if (body.mode === "pin_rejected") {
					throw new DiarySigningError("PinRejected", "ПИН-код не принят.");
				}
				throw new DiarySigningError("NotSaved", "Дневник приёма не сохранён.");
			},
		});

		await app.ready();

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Подписи А",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: DOC_A,
				organizationId: ORG_A,
				fullName: "Врач Подпись А",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Подпись А",
				status: "active",
			});
			await tx.insert(visits).values({
				id: VISIT_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "draft",
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_A,
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PAT_A,
				complaint: "Исходная жалоба",
				diagnosisIcd10: "K02.1",
				diagnosisTooth: "16",
				treatmentDescription: "Пломба",
				isLocked: false,
			});
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Чужая Б",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				fullName: "Врач Чужой Б",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
		});

		tokenA = (
			await issueStaffSession({
				sessionId: SESSION_DOC_A,
				organizationId: ORG_A,
				user: {
					id: DOC_A,
					fullName: "Врач Подпись А",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		tokenB = (
			await issueStaffSession({
				sessionId: SESSION_DOC_B,
				organizationId: ORG_B,
				user: {
					id: DOC_B,
					fullName: "Врач Чужой Б",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("publicApiErrorMessage redacts Russian PG errors, SQLSTATE, and Drizzle queries while preserving RU domain messages", () => {
		const ruPgError = Object.assign(
			new Error(
				'UPDATE или DELETE в таблице "clinics" нарушает ограничение RESTRICT внешнего ключа "sync_tombstones_clinic_id_fkey" таблицы "sync_tombstones"',
			),
			{ code: "23001" },
		);
		assert.equal(publicApiErrorMessage(ruPgError, 500), fallbackApiErrorMessage(500));

		const drizzleWrap = new Error(
			'Failed query: delete from "clinics" where "clinics"."organization_id" = $1',
		);
		assert.equal(publicApiErrorMessage(drizzleWrap, 500), fallbackApiErrorMessage(500));

		const ruNoCodePg = new Error(
			'синтаксис ввода для типа uuid: "плохое-значение"',
		);
		assert.equal(publicApiErrorMessage(ruNoCodePg, 500), fallbackApiErrorMessage(500));

		const rawSqlRu = new Error(
			'Ошибка при выполнении SELECT * FROM visit_diaries WHERE id = $1',
		);
		assert.equal(publicApiErrorMessage(rawSqlRu, 500), fallbackApiErrorMessage(500));

		// Error with PG SQLSTATE code even when the message text looks like benign Russian
		const codedWithoutKeyword = Object.assign(
			new Error("Неожиданный сбой внутреннего ресурса базы"),
			{ code: "42P01" },
		);
		assert.equal(publicApiErrorMessage(codedWithoutKeyword, 500), fallbackApiErrorMessage(500));

		const domainRu = new Error("Дневник уже подписан. Обновите карту приёма.");
		assert.equal(publicApiErrorMessage(domainRu, 409), domainRu.message);

		const periodClosedRu = Object.assign(
			new Error("Период закрыт для изменений бухгалтерией."),
			{ code: "AccountingPeriodClosed" },
		);
		assert.equal(publicApiErrorMessage(periodClosedRu, 409), periodClosedRu.message);
	});

	it("rejects unauthenticated (401) and cross-tenant BOLA (404) on POST /api/diaries/:id/lock", async () => {
		const unauth = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_A}/lock`,
			headers: { "idempotency-key": crypto.randomUUID() },
			payload: {},
		});
		assert.equal(unauth.statusCode, 401, unauth.body);

		const bola = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_A}/lock`,
			headers: headers(tokenB, crypto.randomUUID()),
			payload: {},
		});
		assert.equal(bola.statusCode, 404, bola.body);
		assert.equal(bola.json().error, "NotFound");

		const [row] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ isLocked: visitDiaries.isLocked })
				.from(visitDiaries)
				.where(eq(visitDiaries.id, DIARY_A)),
		);
		assert.equal(row?.isLocked, false);
	});

	it("handleDiarySigningError runs post-rollback via onHandlerError for DiarySigningError codes", async () => {
		const cases = [
			{ mode: "icd10", expectedStatus: 422, expectedError: "Icd10Required" },
			{ mode: "already_locked", expectedStatus: 409, expectedError: "AlreadyLocked" },
			{ mode: "pin_rejected", expectedStatus: 403, expectedError: "PinRejected" },
			{ mode: "not_saved", expectedStatus: 500, expectedError: "DiaryNotSaved" },
		] as const;

		for (const c of cases) {
			const res = await app.inject({
				method: "POST",
				url: `/api/__test__/diary-signing-rollback/${DIARY_A}`,
				headers: headers(tokenA, crypto.randomUUID()),
				payload: { mode: c.mode },
			});
			assert.equal(res.statusCode, c.expectedStatus, `${c.mode}: ${res.body}`);
			assert.equal(res.json().error, c.expectedError, `${c.mode}: ${res.body}`);

			const [row] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ complaint: visitDiaries.complaint })
					.from(visitDiaries)
					.where(eq(visitDiaries.id, DIARY_A)),
			);
			assert.equal(
				row?.complaint,
				"Исходная жалоба",
				`${c.mode}: prior UPDATE MUST roll back on DiarySigningError`,
			);
		}
	});

	it("POST /api/diaries/:id/lock rolls back on post-UPDATE PG error, hides SQL from 500, replays cleanly, and returns 409 on repeat lock", async () => {
		const key = crypto.randomUUID();
		const fault = await withRealPoolFault(
			/UPDATE\s+"?visit_diaries"?/i,
			() =>
				Object.assign(
					new Error(
						'UPDATE или DELETE в таблице "visit_diaries" нарушает ограничение RESTRICT внешнего ключа "fk_secret_name"',
					),
					{ code: "23001" },
				),
			() =>
				app.inject({
					method: "POST",
					url: `/api/diaries/${DIARY_A}/lock`,
					headers: headers(tokenA, key),
					payload: {},
				}),
		);

		assert.equal(fault.triggered, 1, "Fault must trigger after UPDATE visit_diaries");
		assert.equal(fault.result.statusCode, 500, fault.result.body);
		assert.equal(fault.result.json().message, fallbackApiErrorMessage(500));
		assert.ok(
			!fault.result.body.includes("visit_diaries") &&
				!fault.result.body.includes("fk_secret_name") &&
				!fault.result.body.includes("23001"),
			`500 response leaked SQL details: ${fault.result.body}`,
		);
		assert.equal(await countIdempotencyKeys(ORG_A, key), 0);

		const [afterRollback] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ isLocked: visitDiaries.isLocked })
				.from(visitDiaries)
				.where(eq(visitDiaries.id, DIARY_A)),
		);
		assert.equal(afterRollback?.isLocked, false, "is_locked MUST remain false after rollback");

		// Replay with the same idempotency key succeeds cleanly
		const ok = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_A}/lock`,
			headers: headers(tokenA, key),
			payload: {},
		});
		assert.equal(ok.statusCode, 200, ok.body);
		assert.equal(ok.json().success, true);
		assert.equal(await countIdempotencyKeys(ORG_A, key), 1);

		// Repeating with a fresh key returns 409 AlreadyLocked with hash & lockedAt
		const lockedAgain = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_A}/lock`,
			headers: headers(tokenA, crypto.randomUUID()),
			payload: {},
		});
		assert.equal(lockedAgain.statusCode, 409, lockedAgain.body);
		assert.equal(lockedAgain.json().error, "AlreadyLocked");
		assert.ok(typeof lockedAgain.json().hash === "string");
		assert.ok(typeof lockedAgain.json().lockedAt === "string");

		// Unknown diary ID -> 404
		const missing = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_B}/lock`,
			headers: headers(tokenA, crypto.randomUUID()),
			payload: {},
		});
		assert.equal(missing.statusCode, 404, missing.body);
	});

	it("POST /api/diaries/:id/lock maps SoapIncomplete thrown from runDiarySigningCeremony via onHandlerError (exercises diaryLockHandler + signingRoutes)", async () => {
		const EMPTY_DIARY_ID = fixtureUuid(NS, 42);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(visitDiaries).values({
				id: EMPTY_DIARY_ID,
				organizationId: ORG_A,
				visitId: VISIT_A,
				patientId: PAT_A,
				complaint: "",
				anamnesis: "",
				statusLocalis: "",
				treatmentDescription: "",
				isLocked: false,
			});
		});

		const key = crypto.randomUUID();
		const res = await app.inject({
			method: "POST",
			url: `/api/diaries/${EMPTY_DIARY_ID}/lock`,
			headers: headers(tokenA, key),
			payload: {},
		});
		assert.equal(res.statusCode, 422, res.body);
		assert.equal(res.json().error, "SoapIncomplete");
		assert.equal(await countIdempotencyKeys(ORG_A, key), 0, "422 SoapIncomplete must not poison idempotency_keys");
	});

	it("POST /api/diaries maps DiarySigningError('NotSaved') to safe 500 DiaryNotSaved (exercises diaryUpsertHandler)", async () => {
		const VISIT_NOT_SAVED = fixtureUuid(NS, 31);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(visits).values({
				id: VISIT_NOT_SAVED,
				organizationId: ORG_A,
				patientId: PAT_A,
				status: "draft",
			});
		});

		const origConnect = pool.connect.bind(pool);
		const origQueryByClient = new WeakMap<object, (...args: unknown[]) => unknown>();
		const patched: object[] = [];
		let triggered = 0;
		Reflect.set(pool, "connect", async (...args: unknown[]) => {
			const client = await Reflect.apply(origConnect, pool, args);
			if (
				client &&
				typeof client === "object" &&
				"query" in client &&
				typeof Reflect.get(client, "query") === "function" &&
				!origQueryByClient.has(client)
			) {
				const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
				origQueryByClient.set(client, origQuery);
				patched.push(client);
				Reflect.set(client, "query", (...qArgs: unknown[]) => {
					const sqlText = extractSqlText(qArgs[0]);
					if (triggered === 0 && /INSERT\s+INTO\s+"?visit_diaries"?/i.test(sqlText)) {
						triggered += 1;
						return Promise.resolve({ rows: [], rowCount: 0 });
					}
					return Reflect.apply(origQuery, client, qArgs);
				});
			}
			return client;
		});

		try {
			const key = crypto.randomUUID();
			const res = await app.inject({
				method: "POST",
				url: "/api/diaries",
				headers: headers(tokenA, key),
				payload: {
					visitId: VISIT_NOT_SAVED,
					patientId: PAT_A,
					diagnosisTooth: "26",
					complaint: "Боль при накусывании",
					status: "draft",
				},
			});
			assert.equal(triggered, 1);
			assert.equal(res.statusCode, 500, res.body);
			assert.equal(res.json().error, "DiaryNotSaved");
			assert.equal(
				res.json().message,
				"Дневник приёма не сохранился на сервере. Набранный текст остаётся на экране — повторите сохранение или подписание.",
			);
			assert.equal(await countIdempotencyKeys(ORG_A, key), 0);
		} finally {
			for (const client of patched) {
				const origQuery = origQueryByClient.get(client);
				if (origQuery) Reflect.set(client, "query", origQuery);
			}
			Reflect.set(pool, "connect", origConnect);
		}
	});
});
