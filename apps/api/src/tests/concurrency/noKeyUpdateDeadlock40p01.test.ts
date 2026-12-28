/**
 * Real PostgreSQL 18 concurrency stress test proving `FOR NO KEY UPDATE`
 * eliminates AB-BA deadlocks (SQLSTATE `40P01`) against `FOR KEY SHARE`
 * foreign-key checks (e.g., `audit_events.actor_user_id -> users.id`,
 * `patient_consents.patient_id -> patients.id`, `appointments -> chairs/users/patients`).
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { recordPatientConsentInDb } from "../../db/patientsQueryModules/patientMedicalHistoryQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	organizations,
	patientBonusBalances,
	patientConsents,
	patients,
	users,
} from "../../db/schema.js";
import { grantStaffAuthorityInDb } from "../../db/staffAuthorityQuery.js";
import { executeBonusAccrual } from "../../routes/loyaltyModules/bonusBalanceService.js";
import { executeBonusHold } from "../../routes/loyaltyModules/bonusRedemptionHold.js";
import { executeBookingTransaction } from "../../routes/publicBooking/bookingMutationService.js";
import { registerStaffMemberRoutes } from "../../routes/settings/staff/memberRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "noKeyUpdate40p01";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const CLINIC_ID = fixtureUuid(NAMESPACE, 2);

const USER_A = fixtureUuid(NAMESPACE, 10);
const USER_B = fixtureUuid(NAMESPACE, 11);
const USER_C = fixtureUuid(NAMESPACE, 12);

const CHAIR_1 = fixtureUuid(NAMESPACE, 30);
const CHAIR_2 = fixtureUuid(NAMESPACE, 31);

const PATIENT_1 = fixtureUuid(NAMESPACE, 40);
const PATIENT_2 = fixtureUuid(NAMESPACE, 41);

function extractPgCode(err: unknown): string | null {
	if (!err || typeof err !== "object") return null;
	if ("code" in err && typeof err.code === "string") return err.code;
	if ("cause" in err && err.cause && typeof err.cause === "object" && "code" in err.cause && typeof err.cause.code === "string") {
		return err.cause.code;
	}
	return null;
}

describe("PG18 40P01 Deadlock Elimination (`FOR NO KEY UPDATE` vs `FOR KEY SHARE`)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let tokenA: string;
	let tokenB: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Клиника стресс-теста 40P01" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: CLINIC_ID, organizationId: ORG_ID, name: "Филиал 1" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{ id: USER_A, organizationId: ORG_ID, fullName: "Врач Альфа", role: "owner", isActive: true },
					{ id: USER_B, organizationId: ORG_ID, fullName: "Врач Бета", role: "owner", isActive: true },
					{ id: USER_C, organizationId: ORG_ID, fullName: "Врач Гамма", role: "doctor", isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values([
					{ id: CHAIR_1, organizationId: ORG_ID, clinicId: CLINIC_ID, name: "Кресло 1", isActive: true },
					{ id: CHAIR_2, organizationId: ORG_ID, clinicId: CLINIC_ID, name: "Кресло 2", isActive: true },
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values([
					{ id: PATIENT_1, organizationId: ORG_ID, fullName: "Пациент Первый", phone: "+79990001122", status: "active" },
					{ id: PATIENT_2, organizationId: ORG_ID, fullName: "Пациент Второй", phone: "+79990003344", status: "active" },
				])
				.onConflictDoNothing();
		});

		const sA = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: USER_A, fullName: "Врач Альфа", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		const sB = await issueStaffSession({
			organizationId: ORG_ID,
			user: { id: USER_B, fullName: "Врач Бета", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true },
		});
		tokenA = sA.staffToken;
		tokenB = sB.staffToken;
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = createTenantTestApp();
		registerStaffMemberRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(USER_A, ORG_ID);
		invalidateStaffSessionCache(USER_B, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Контрольный негатив + позитив: FOR UPDATE ловит AB-BA 40P01 с FK audit_events, а FOR NO KEY UPDATE завершается без дедлоков", async () => {
		async function runCrossActorPair(lockMode: "update" | "no key update") {
			let arrived = 0;
			let releaseBarrier!: () => void;
			const barrier = new Promise<void>((resolve) => {
				releaseBarrier = resolve;
			});
			const waitBoth = async () => {
				arrived += 1;
				if (arrived >= 2) releaseBarrier();
				await barrier;
			};

			const runSide = async (lockedUserId: string, fkActorUserId: string, tag: string) => {
				try {
					await withTenantWriteCtx(ORG_ID, async (tx) => {
						await tx
							.select({ id: users.id })
							.from(users)
							.where(and(eq(users.organizationId, ORG_ID), eq(users.id, lockedUserId)))
							.for(lockMode);
						await waitBoth();
						await tx.insert(auditEvents).values({
							organizationId: ORG_ID,
							actorUserId: fkActorUserId,
							entityType: "user",
							entityId: lockedUserId,
							action: `test_${tag}`,
							reason: "40P01 check",
						});
					});
					return { ok: true as const, code: null };
				} catch (err) {
					return { ok: false as const, code: extractPgCode(err) };
				}
			};

			return Promise.all([
				runSide(USER_A, USER_B, `${lockMode}_a`),
				runSide(USER_B, USER_A, `${lockMode}_b`),
			]);
		}

		const updateRes = await runCrossActorPair("update");
		const updateCodes = updateRes.map((r) => r.code).filter(Boolean);
		assert.ok(
			updateCodes.includes("40P01"),
			`Ожидался контрольный дедлок 40P01 на FOR UPDATE, получено: ${JSON.stringify(updateRes)}`,
		);

		const noKeyRes = await runCrossActorPair("no key update");
		assert.deepEqual(
			noKeyRes.map((r) => r.ok),
			[true, true],
			`FOR NO KEY UPDATE не должен конфликтовать с FOR KEY SHARE от audit_events.actor_user_id: ${JSON.stringify(noKeyRes)}`,
		);
	});

	test("2. memberRoutes offboarding/reassign: 10 параллельных раундов с перекрёстными акторами (A и B) -> 0 дедлоков 40P01", async () => {
		for (let round = 0; round < 10; round++) {
			const [res1, res2] = await Promise.all([
				app.inject({
					method: "POST",
					url: `/api/settings/staff/${USER_A}/offboarding/reassign`,
					headers: {
						"content-type": "application/json",
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": tokenB,
						"idempotency-key": generateUuidV7(),
					},
					payload: { targetDoctorId: USER_C },
				}),
				app.inject({
					method: "POST",
					url: `/api/settings/staff/${USER_B}/offboarding/reassign`,
					headers: {
						"content-type": "application/json",
						"x-dente-clinic-token": clinicToken,
						"x-dente-staff-token": tokenA,
						"idempotency-key": generateUuidV7(),
					},
					payload: { targetDoctorId: USER_C },
				}),
			]);

			assert.doesNotMatch(res1.body, /40P01|deadlock/i);
			assert.doesNotMatch(res2.body, /40P01|deadlock/i);
			assert.equal(res1.statusCode, 200, `round ${round} res1: ${res1.body}`);
			assert.equal(res2.statusCode, 200, `round ${round} res2: ${res2.body}`);
		}
	});

	test("3. bookingMutationService + auditEvents: параллельная онлайн-запись и аудит по тем же врачам/пациентам -> 0 дедлоков, 0 двойных записей", async () => {
		const start1 = new Date("2029-05-10T10:00:00.000Z");
		const end1 = new Date("2029-05-10T10:45:00.000Z");

		const results = await Promise.all([
			withTenantWriteCtx(ORG_ID, (tx) =>
				executeBookingTransaction(tx, {
					organizationId: ORG_ID,
					doctorId: USER_C,
					patientId: PATIENT_1,
					patientName: "Пациент Первый",
					patientPhone: "+79990001122",
					startDate: start1,
					endDate: end1,
					hasAgreedToPrivacy: true,
				}),
			),
			withTenantWriteCtx(ORG_ID, (tx) =>
				executeBookingTransaction(tx, {
					organizationId: ORG_ID,
					doctorId: USER_C,
					patientId: PATIENT_2,
					patientName: "Пациент Второй",
					patientPhone: "+79990003344",
					startDate: start1,
					endDate: end1,
					hasAgreedToPrivacy: true,
				}),
			),
			withTenantWriteCtx(ORG_ID, async (tx) => {
				await recordAuditEventInDb(
					ORG_ID,
					{
						entityType: "user",
						entityId: USER_C,
						action: "concurrent_fk_check_user",
						actorUserId: USER_C,
						reason: "stress",
					},
					tx,
				);
				return { kind: "audit" as const };
			}),
			withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx.insert(patientConsents).values({
					organizationId: ORG_ID,
					patientId: PATIENT_1,
					kind: "concurrent_check",
					grantedAt: new Date(),
				});
				return { kind: "consent" as const };
			}),
		]);

		const bookingOutcomes = results.slice(0, 2) as Array<{ conflict: boolean }>;
		const createdCount = bookingOutcomes.filter((r) => !r.conflict).length;
		const conflictCount = bookingOutcomes.filter((r) => r.conflict).length;
		assert.equal(createdCount, 1, "Должна создаться ровно 1 запись на слот");
		assert.equal(conflictCount, 1, "Вторая конкурирующая запись должна получить conflict=true");

		const dbAppts = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: appointments.id })
				.from(appointments)
				.where(and(eq(appointments.organizationId, ORG_ID), eq(appointments.doctorUserId, USER_C))),
		);
		assert.equal(dbAppts.length, 1);
	});

	test("4. staffAuthorityQuery: параллельная выдача прав на A/B и перекрёстные FK audit_events -> 0 дедлоков", async () => {
		const res = await Promise.all([
			grantStaffAuthorityInDb(ORG_ID, USER_C, { canManageImports: true }),
			withTenantWriteCtx(ORG_ID, async (tx) => {
				await recordAuditEventInDb(
					ORG_ID,
					{
						entityType: "user",
						entityId: USER_C,
						action: "authority_concurrent_audit",
						actorUserId: USER_C,
						reason: "stress",
					},
					tx,
				);
			}),
			recordPatientConsentInDb(ORG_ID, PATIENT_1, {
				code: "consent_40p01_test",
				signatureSvg: "<svg></svg>",
				integrityHash: "abc123",
			}),
		]);
		assert.equal(res[0].grants.canManageImports, true);
		assert.equal(res[2]?.success, true);
	});

	test("5. loyalty bonus accrual/hold + patient consent: 0 дедлоков и точная сохранность баланса", async () => {
		await executeBonusAccrual({
			orgId: ORG_ID,
			patientId: PATIENT_2,
			amountPoints: 1000,
			description: "Стартовый баланс",
			txType: "manual_accrual",
		});

		const [accrual, hold, consent] = await Promise.all([
			executeBonusAccrual({
				orgId: ORG_ID,
				patientId: PATIENT_2,
				amountPoints: 500,
				description: "Дополнительное начисление",
				txType: "manual_accrual",
			}),
			executeBonusHold({
				orgId: ORG_ID,
				patientId: PATIENT_2,
				invoiceAmountRub: 2000,
				pointsToHold: 200,
				description: "Резерв на счёт",
			}),
			recordPatientConsentInDb(ORG_ID, PATIENT_2, {
				code: "consent_bonus_concurrent",
				signatureSvg: "<svg></svg>",
				integrityHash: "def456",
			}),
		]);

		assert.equal("success" in accrual && accrual.success, true);
		assert.equal("success" in hold && hold.success, true);
		assert.equal(consent?.success, true);

		const [bal] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({
					activePoints: patientBonusBalances.activePoints,
					pendingPoints: patientBonusBalances.pendingPoints,
				})
				.from(patientBonusBalances)
				.where(
					and(
						eq(patientBonusBalances.organizationId, ORG_ID),
						eq(patientBonusBalances.patientId, PATIENT_2),
					),
				),
		);
		assert.equal(Number(bal?.activePoints ?? 0), 1300);
		assert.equal(Number(bal?.pendingPoints ?? 0), 200);
		// Ensure audit trail really landed in DB (sanity check inside tenant RLS context)
		const [auditCountRow] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ cnt: sql<number>`count(*)::int` })
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), inArray(auditEvents.actorUserId, [USER_A, USER_B, USER_C]))),
		);
		assert.ok((auditCountRow?.cnt ?? 0) >= 20, `Ожидалось >=20 записей аудита, получено ${auditCountRow?.cnt}`);
	});
});
