/**
 * mine46BigIntPreSerializationAndPortal5006G.test.ts
 *
 * 6G PG18 Regression & Security Proof for MINE-46 (H-64):
 * 1. Global zero-allocation fast-path Fastify `preSerialization` BigInt hook
 *    (`containsBigInt` + `registerBigIntPreSerializationHook`) without monkey-patching `BigInt.prototype`.
 * 2. Zero conflict with `medicalSecrecyWarden` (`WeakSet<FastifyRequest>` fires strictly once, no onSend double-parse).
 * 3. Full `createDenteApiApp()` + real PostgreSQL 18 + `DENTE_STRICT_TENANT_DB_TRAP=1` proof for:
 *    - `GET /api/portal/me`
 *    - `GET /api/portal/profile`
 *    - `GET /api/portal/treatment-plans`
 *    with safe (`15_000_000n`) and >MAX_SAFE_INTEGER (`9_500_000_000_000_000n`) `bigint` kopecks
 *    and strict 152-FZ / commercial secrecy stripping (`notes`, `curatorNotes`, `commissionAmount`, `commissionKopecks`).
 * 4. Auth dual-header regression proof (`x-dente-clinic-token` + `Authorization: Bearer <staffToken>`).
 */

import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { after, before, describe, mock, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import {
	organizations,
	patientInvoices,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import {
	containsBigInt,
	serializeBigIntsForFastifyPayload,
} from "../../lib/moneyBigint.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
} from "../../security/identity.js";
import {
	type ClinicalSanitizeOptions,
	registerMedicalSecrecyPayloadStripping,
	stripDiagnosisPayload,
} from "../../security/medicalSecrecyWarden.js";
import {
	createDenteApiApp,
	registerBigIntPreSerializationHook,
} from "../../serverModules/index.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { normalizePatientAdministrativeProfile } from "../../utils/patientAdministrativeProfile.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE = "mine46PortalBigInt6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_ID = fixtureUuid(FIXTURE, 3);
const PLAN_SAFE_ID = fixtureUuid(FIXTURE, 4);
const PLAN_HUGE_ID = fixtureUuid(FIXTURE, 5);
const ITEM_SAFE_ID = fixtureUuid(FIXTURE, 6);
const INVOICE_HUGE_ID = fixtureUuid(FIXTURE, 7);

const SAFE_KOPECKS = 15_000_000n;
const HUGE_KOPECKS = 9_500_000_000_000_000n; // > Number.MAX_SAFE_INTEGER (9_007_199_254_740_991)
const SENSITIVE_DOCTOR_NOTE = "Секретная врачебная пометка: пациент конфликтный";
const SENSITIVE_CURATOR_NOTE = "Внутренняя заметка куратора: маржа 42%";

describe("MINE-46 (H-64): Global Zero-Alloc BigInt preSerialization & Portal 500 6G Proof", () => {
	let app: FastifyInstance | null = null;
	let databaseAvailable = true;
	let portalToken = "";
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		process.env.WEB_ORIGIN = process.env.WEB_ORIGIN || "http://127.0.0.1:5173";
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "mine46-test-auth-secret-32-chars!!";
		process.env.DENTE_PROCESS_ROLE = "api";

		try {
			await purgeFixtureOrganizations([ORG_ID]);

			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_ID,
					name: "Клиника MINE-46 BigInt Proof",
				});

				await tx.insert(users).values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Ортопед Тестовый",
					email: "mine46.doctor@dente.local",
					role: "doctor",
					isActive: true,
				});

				await tx.insert(patients).values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Петров Пётр Петрович",
					phone: "+7 999 464-64-64",
					notes: SENSITIVE_DOCTOR_NOTE,
					administrativeProfile: normalizePatientAdministrativeProfile({
						curatorCommissionPercent: 15,
						curatorNotes: SENSITIVE_CURATOR_NOTE,
						dataProcessingBasisNote: "Внутреннее основание ПДн",
						preferredAppointmentNote: "Удобно в будни после 17:00",
					}),
				});

				await tx.insert(treatmentPlans).values([
					{
						id: PLAN_SAFE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						name: "Основной план имплантации",
						title: "План имплантации",
						status: "Active",
						totalPriceKopecks: SAFE_KOPECKS,
						totalPrice: "150000.00",
						curatorNotes: SENSITIVE_CURATOR_NOTE,
					},
					{
						id: PLAN_HUGE_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						name: "Реконструктивный план BigInt > MAX_SAFE_INTEGER",
						title: "Сверхбольшой план",
						status: "Active",
						totalPriceKopecks: HUGE_KOPECKS,
						totalPrice: "9500000000.00",
						curatorNotes: SENSITIVE_CURATOR_NOTE,
					},
				]);

				await tx.insert(treatmentPlanItemsNew).values({
					id: ITEM_SAFE_ID,
					organizationId: ORG_ID,
					planId: PLAN_SAFE_ID,
					toothNumber: 26,
					priceId: "svc-implant::Установка имплантата",
					quantity: 1,
					price: "150000.00",
					discount: "0.00",
					priceKopecks: SAFE_KOPECKS,
					discountKopecks: 0n,
					phase: 1,
					isBundle: false,
					commissionAmount: "30000.00",
					commissionKopecks: 3_000_000n,
				});

				await tx.insert(patientInvoices).values({
					id: INVOICE_HUGE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_HUGE_ID,
					totalPriceKopecks: HUGE_KOPECKS,
					status: "issued",
					issuedAt: new Date("2026-12-01T10:00:00.000Z"),
				});
			});
		} catch (error) {
			if (!isDatabaseUnavailable(error)) throw error;
			databaseAvailable = false;
			return;
		}

		portalToken = signToken(
			{ sub: PATIENT_ID, organizationId: ORG_ID, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);

		app = await createDenteApiApp({
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startDaemonScheduler: false,
			startEgiszWorker: false,
		});
		await app.ready();
	});

	after(async () => {
		if (app) {
			await app.close();
			app = null;
		}
		if (databaseAvailable) {
			await purgeFixtureOrganizations([ORG_ID]);
		}
		process.env = originalEnv;
	});

	test("1. containsBigInt & registerBigIntPreSerializationHook preserve exact === reference on zero-BigInt fast path and never patch BigInt.prototype", async () => {
		assert.equal(
			Object.getOwnPropertyDescriptor(BigInt.prototype, "toJSON"),
			undefined,
			"BigInt.prototype.toJSON must never be monkey-patched",
		);

		// Fast-path exclusions: primitives, null, binary buffers, TypedArrays, Date, RegExp, streams, cycles
		assert.equal(containsBigInt(null), false);
		assert.equal(containsBigInt(undefined), false);
		assert.equal(containsBigInt("plain-string"), false);
		assert.equal(containsBigInt(42), false);
		assert.equal(containsBigInt(new Date()), false);
		assert.equal(containsBigInt(/abc/i), false);
		assert.equal(containsBigInt(Buffer.from("binary")), false);
		assert.equal(containsBigInt(new Uint8Array([1, 2, 3])), false);
		assert.equal(containsBigInt(Readable.from(["chunk"])), false);

		const cyclicNoBigInt: Record<string, unknown> = { ok: true, nested: [{ n: 1 }] };
		cyclicNoBigInt.self = cyclicNoBigInt;
		assert.equal(containsBigInt(cyclicNoBigInt), false);

		const cyclicWithBigInt: Record<string, unknown> = { ok: true, amount: 1n };
		cyclicWithBigInt.self = cyclicWithBigInt;
		assert.equal(containsBigInt(cyclicWithBigInt), true);

		// Shared DAG reference without cycles must serialize cleanly
		const sharedMoney = { priceKopecks: SAFE_KOPECKS, hugeKopecks: HUGE_KOPECKS };
		const dagSerialized = serializeBigIntsForFastifyPayload({
			first: sharedMoney,
			second: sharedMoney,
		});
		assert.deepEqual(dagSerialized, {
			first: { priceKopecks: 15_000_000, hugeKopecks: "9500000000000000" },
			second: { priceKopecks: 15_000_000, hugeKopecks: "9500000000000000" },
		});

		// Zero-allocation fast-path proof inside live Fastify lifecycle
		const probeApp = Fastify({ logger: false });
		registerBigIntPreSerializationHook(probeApp);
		// Idempotent re-registration must be a no-op
		registerBigIntPreSerializationHook(probeApp);

		const originalPlainPayload = {
			status: "ok",
			items: [{ id: "1", count: 5 }],
		};
		let observedPlainPayloadAfterHook: unknown = null;
		let observedBigIntPayloadAfterHook: unknown = null;

		probeApp.addHook("preSerialization", async (request, _reply, payload) => {
			if (request.url === "/probe/plain") {
				observedPlainPayloadAfterHook = payload;
			} else if (request.url === "/probe/bigint") {
				observedBigIntPayloadAfterHook = payload;
			}
			return payload;
		});

		probeApp.get("/probe/plain", async () => originalPlainPayload);
		probeApp.get("/probe/bigint", async () => ({
			safeKopecks: SAFE_KOPECKS,
			hugeKopecks: HUGE_KOPECKS,
		}));

		await probeApp.ready();
		try {
			const plainRes = await probeApp.inject({ method: "GET", url: "/probe/plain" });
			assert.equal(plainRes.statusCode, 200);
			assert.equal(
				observedPlainPayloadAfterHook,
				originalPlainPayload,
				"Zero-BigInt payload must pass through preSerialization with strictly identical === reference (0 allocations)",
			);

			const bigIntRes = await probeApp.inject({ method: "GET", url: "/probe/bigint" });
			assert.equal(bigIntRes.statusCode, 200);
			assert.deepEqual(observedBigIntPayloadAfterHook, {
				safeKopecks: 15_000_000,
				hugeKopecks: "9500000000000000",
			});
			const parsedBigInt = z
				.object({ safeKopecks: z.number(), hugeKopecks: z.string() })
				.parse(bigIntRes.json());
			assert.equal(parsedBigInt.safeKopecks, 15_000_000);
			assert.equal(parsedBigInt.hugeKopecks, "9500000000000000");
		} finally {
			await probeApp.close();
		}
	});

	test("2. medicalSecrecyWarden + registerBigIntPreSerializationHook cooperate cleanly (WeakSet fires 1x, zero 500, zero leaks)", async () => {
		const stripSpy = mock.fn(
			<T>(payload: T, options?: ClinicalSanitizeOptions): T =>
				stripDiagnosisPayload(payload, options),
		);

		const secApp = Fastify({ logger: false });
		registerMedicalSecrecyPayloadStripping(secApp, {
			stripDiagnosisPayload: stripSpy,
		});
		registerBigIntPreSerializationHook(secApp);

		secApp.get("/probe/secrecy-bigint", async () => ({
			patientId: PATIENT_ID,
			diagnosis: "K04.0 Пульпит зуба 26",
			mkb10: "K04.0",
			safeKopecks: SAFE_KOPECKS,
			hugeKopecks: HUGE_KOPECKS,
		}));

		await secApp.ready();
		try {
			const secret = authTokenSecret();
			const res = await secApp.inject({
				method: "GET",
				url: "/probe/secrecy-bigint",
				headers: {
					[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, secret, 3600),
					"x-dente-staff-token": signToken(
						{ organizationId: ORG_ID, userId: "marketer-1", role: "marketer" },
						secret,
						3600,
					),
				},
			});

			assert.equal(res.statusCode, 200);
			assert.equal(
				stripSpy.mock.callCount(),
				1,
				"medicalSecrecyWarden must strip payload strictly ONCE in preSerialization (WeakSet skips onSend double-parse)",
			);
			const body = z
				.object({
					patientId: z.string(),
					safeKopecks: z.number(),
					hugeKopecks: z.string(),
					diagnosis: z.unknown().optional(),
					mkb10: z.unknown().optional(),
				})
				.parse(res.json());
			assert.equal(body.diagnosis, undefined);
			assert.equal(body.mkb10, undefined);
			assert.equal(body.safeKopecks, 15_000_000);
			assert.equal(body.hugeKopecks, "9500000000000000");
		} finally {
			await secApp.close();
			mock.restoreAll();
		}
	});

	test("3. Full createDenteApiApp() + PG18: GET /api/portal/me, /profile & /treatment-plans return 200 OK with exact BigInt sums and 0 clinical/staff leaks", async () => {
		assert.ok(databaseAvailable && app, "PostgreSQL 18 недоступен для 6G теста");

		const meRes = await app.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(meRes.statusCode, 200, `GET /api/portal/me failed: ${meRes.body}`);

		const meBody = z
			.object({
				patient: z.object({
					id: z.string(),
					notes: z.string().nullable(),
					administrativeProfile: z.record(z.string(), z.unknown()).nullable(),
				}),
				plans: z.array(
					z.object({
						id: z.string(),
						totalPriceKopecks: z.union([z.number(), z.string()]),
						curatorNotes: z.unknown().optional(),
					}),
				),
				invoices: z.array(
					z.object({
						id: z.string(),
						totalPriceKopecks: z.union([z.number(), z.string()]),
					}),
				),
			})
			.parse(meRes.json());

		// Zero leaks of doctor/staff notes and curator notes/commissions
		assert.equal(meBody.patient.notes, null);
		assert.equal(meBody.patient.administrativeProfile?.curatorNotes, undefined);
		assert.equal(meBody.patient.administrativeProfile?.curatorCommissionPercent, undefined);
		assert.equal(meRes.body.includes(SENSITIVE_DOCTOR_NOTE), false);
		assert.equal(meRes.body.includes(SENSITIVE_CURATOR_NOTE), false);

		// Exact BigInt values preserved for both safe and >MAX_SAFE_INTEGER plans & invoices
		const safePlan = meBody.plans.find((p) => p.id === PLAN_SAFE_ID);
		const hugePlan = meBody.plans.find((p) => p.id === PLAN_HUGE_ID);
		const hugeInvoice = meBody.invoices.find((inv) => inv.id === INVOICE_HUGE_ID);
		assert.ok(safePlan, "Safe kopecks plan must be present in /api/portal/me");
		assert.ok(hugePlan, "Huge kopecks plan must be present in /api/portal/me");
		assert.ok(hugeInvoice, "Huge kopecks invoice must be present in /api/portal/me");
		assert.equal(safePlan.totalPriceKopecks, 15_000_000);
		assert.equal(hugePlan.totalPriceKopecks, "9500000000000000");
		assert.equal(safePlan.curatorNotes, undefined);
		assert.equal(hugePlan.curatorNotes, undefined);
		assert.equal(hugeInvoice.totalPriceKopecks, "9500000000000000");

		// Alias GET /api/portal/profile must also return 200 OK
		const profileRes = await app.inject({
			method: "GET",
			url: "/api/portal/profile",
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(profileRes.statusCode, 200, `GET /api/portal/profile failed: ${profileRes.body}`);

		// GET /api/portal/treatment-plans must return 200 OK with exact BigInt sums & zero commission leaks
		const plansRes = await app.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(
			plansRes.statusCode,
			200,
			`GET /api/portal/treatment-plans failed: ${plansRes.body}`,
		);

		const plansBody = z
			.object({
				plans: z.array(
					z.object({
						id: z.string(),
						totalPriceKopecks: z.union([z.number(), z.string()]),
						curatorNotes: z.unknown().optional(),
						items: z.array(
							z.object({
								id: z.string(),
								name: z.string().min(1),
								priceKopecks: z.union([z.number(), z.string()]),
								commissionAmount: z.unknown().optional(),
								commissionKopecks: z.unknown().optional(),
							}),
						),
					}),
				),
			})
			.parse(plansRes.json());

		const tpSafe = plansBody.plans.find((p) => p.id === PLAN_SAFE_ID);
		const tpHuge = plansBody.plans.find((p) => p.id === PLAN_HUGE_ID);
		assert.ok(tpSafe, "Safe plan must exist in /api/portal/treatment-plans");
		assert.ok(tpHuge, "Huge plan must exist in /api/portal/treatment-plans");
		assert.equal(tpSafe.totalPriceKopecks, 15_000_000);
		assert.equal(tpHuge.totalPriceKopecks, "9500000000000000");
		assert.equal(tpSafe.curatorNotes, undefined);
		assert.equal(tpHuge.curatorNotes, undefined);
		assert.equal(plansRes.body.includes(SENSITIVE_CURATOR_NOTE), false);

		const tpItem = tpSafe.items.find((it) => it.id === ITEM_SAFE_ID);
		assert.ok(tpItem, "Treatment plan item must exist");
		assert.equal(tpItem.name, "Установка имплантата");
		assert.equal(tpItem.priceKopecks, 15_000_000);
		assert.equal(tpItem.commissionAmount, undefined);
		assert.equal(tpItem.commissionKopecks, undefined);
	});

	test("4. Auth dual-header regression: Authorization Bearer staffToken is NOT dropped when x-dente-clinic-token is also sent", async () => {
		const secret = authTokenSecret();
		const clinicToken = signToken(
			{ organizationId: ORG_ID, role: "owner", scope: "clinic" },
			secret,
			3600,
		);
		const doctorToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" },
			secret,
			3600,
		);

		const idApp = Fastify({ logger: false });
		idApp.get("/probe/identity", async (request) => {
			const id = getRequestIdentity(request);
			return {
				organizationId: id.organizationId,
				userId: id.userId,
				role: id.role,
				verified: id.verified,
			};
		});
		await idApp.ready();
		try {
			const res = await idApp.inject({
				method: "GET",
				url: "/probe/identity",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					authorization: `Bearer ${doctorToken}`,
				},
			});
			assert.equal(res.statusCode, 200);
			const body = z
				.object({
					organizationId: z.string(),
					userId: z.string(),
					role: z.string(),
					verified: z.boolean(),
				})
				.parse(res.json());
			assert.equal(body.organizationId, ORG_ID);
			assert.equal(body.userId, DOCTOR_ID);
			assert.equal(
				body.role,
				"doctor",
				"Bearer doctor token must take precedence over clinicToken owner role (no privilege escalation)",
			);
			assert.equal(body.verified, true);
		} finally {
			await idApp.close();
		}
	});
});
