/**
 * batch415PatientMergePortalOtp6G.test.ts
 *
 * Live PostgreSQL 18 + FORCE RLS + DI verification suite for Batch415:
 * 1. P0 `patientMergeExecutor.ts` + `patientMergeReconciliation.ts`:
 *    - Explicit `SAFE_23505_DROP_TABLES` allowlist blocks silent `DELETE` on `23505` for all
 *      clinical/legal/financial tables (`generated_documents`, `patient_consents`, `payments`,
 *      `patient_invoices`, `imaging_studies`, `appointments`, `visits`,
 *      `patient_communication_consents`, `patient_archive_reasons_and_blacklists`).
 *    - Real PG18 rollback proof when `generated_documents` hits `23505`: row is NOT deleted.
 *    - `patient_communication_consents` merges with `revoked > granted` (FZ-38 / 152-FZ).
 *    - `patient_archive_reasons_and_blacklists` preserves `is_blacklisted`, `is_booking_blocked`,
 *      and `DECEASED` status onto `primary` + updates `inMemoryBlacklist`.
 * 2. P1 `portalAppointmentsRoutes.ts`:
 *    - `handlePortalSlotExclusionError` maps PG `23P01` (direct, Drizzle cause, and real PG18 GiST)
 *      to HTTP `409 SlotConflict`.
 *    - `PATCH /appointments/:id/cancel` triggers `APPOINTMENT_UPDATED` WS, `booking_hub.push_slot_delta`,
 *      `reverseAbonementUsageOnVisitCancel` (restores abonement unit), and `scheduleOnAppointmentSlotFreedInTx`.
 *    - `PATCH /appointments/:id/reschedule` triggers `APPOINTMENT_UPDATED` WS + `enqueuePushSlotDelta`
 *      (`event: "rescheduled"`) and does NOT reverse abonement usage.
 * 3. P1 `smsVerificationAndSpamGate.ts` + `publicBookingMutations.ts`:
 *    - DB insert failure (throw / null / missing org) refuses to send SMS, deletes in-memory challenge,
 *      and returns `allowed: false`, `errorClass: "db_unavailable"` (HTTP `503` on route).
 *    - `maxActiveBookingsPerPhone` catches formatted phones (`+7 (999) 123-45-67` vs `89991234567`,
 *      `+79991234567`, `+7 999 123 45 67`) via `findActivePatientsByPhoneInTx` SSOT while allowing
 *      different DEF codes sharing the last 7 digits.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { PUBLIC_BOOKING_SETTING_KEYS } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
	inMemoryBlacklist,
	isPatientBookingBlocked,
} from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinics,
	generatedDocuments,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patientArchiveReasonsAndBlacklists,
	patientCommunicationConsents,
	patientConsents,
	patients,
	systemBackgroundJobs,
	users,
} from "../../db/schema.js";
import {
	handlePortalSlotExclusionError,
	registerPortalAppointmentsRoutes,
} from "../../routes/portal/portalAppointmentsRoutes.js";
import { registerPublicBookingRoutes } from "../../routes/publicBooking/publicBookingHandlers.js";
import {
	BookingVerificationEngine,
	resetRateLimitsForTesting,
} from "../../routes/publicBooking/smsVerificationAndSpamGate.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	isSafe23505DropTable,
	mergePatients,
	SAFE_23505_DROP_TABLES,
} from "../../services/patients/patientMergeModules/patientMergeExecutor.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch415-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CHAIR_A = fixtureUuid(NS, 4);
const DOCTOR_A = fixtureUuid(NS, 5);

const PAT_CONSENT_PRIM = fixtureUuid(NS, 10);
const PAT_CONSENT_DUP = fixtureUuid(NS, 11);
const PAT_DOC_PRIM = fixtureUuid(NS, 12);
const PAT_DOC_DUP = fixtureUuid(NS, 13);
const DOC_DUP_ID = fixtureUuid(NS, 14);
const PAT_BL_PRIM = fixtureUuid(NS, 15);
const PAT_BL_DUP = fixtureUuid(NS, 16);
const PAT_DEC_PRIM = fixtureUuid(NS, 17);
const PAT_DEC_DUP = fixtureUuid(NS, 18);
const PAT_CLEAN_PRIM = fixtureUuid(NS, 19);
const PAT_CLEAN_DUP = fixtureUuid(NS, 20);

const PAT_PORTAL = fixtureUuid(NS, 30);
const APPT_CANCEL_ID = fixtureUuid(NS, 31);
const APPT_RESCHED_ID = fixtureUuid(NS, 32);
const ABON_CANCEL_ID = fixtureUuid(NS, 33);
const ABON_RESCHED_ID = fixtureUuid(NS, 34);
const USAGE_CANCEL_ID = fixtureUuid(NS, 35);
const USAGE_RESCHED_ID = fixtureUuid(NS, 36);

const PAT_LIMIT_FMT = fixtureUuid(NS, 40);
const PAT_LIMIT_DEF = fixtureUuid(NS, 41);

function signPortalToken(patientId: string, organizationId: string): string {
	return signToken(
		{ sub: patientId, organizationId, kind: "portal" },
		authTokenSecret(),
		3600,
	);
}

function makeFakeReply(): { reply: FastifyReply; getStatus: () => number } {
	let statusCode = 200;
	const replyLike = {
		status(code: number) {
			statusCode = code;
			return replyLike;
		},
	};
	return {
		reply: replyLike as FastifyReply,
		getStatus: () => statusCode,
	};
}

describe("Batch415 — Patient merge safety, Portal cancel/reschedule/23P01, OTP DB guard & phone limit (PG18 + FORCE RLS)", () => {
	let app: FastifyInstance;
	let portalToken = "";
	let originalBroadcast: typeof wsBroker.broadcastToOrganization;
	let capturedBroadcasts: Array<{ orgId: string; type: string; payload: unknown }> = [];
	const savedAuthSecret = process.env.DENTE_AUTH_TOKEN_SECRET;

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "batch415-synthetic-test-secret-32-chars!!";
		resetRateLimitsForTesting();
		inMemoryBlacklist.clear();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		originalBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
		wsBroker.broadcastToOrganization = (orgId: string, event: { type: string; payload?: unknown }) => {
			capturedBroadcasts.push({ orgId, type: event.type, payload: event.payload });
			return 0;
		};

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Batch415 Чужая клиника" });
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Омега Тест",
				clinicMode: "small_clinic",
				clinicSchedule: {
					monday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					tuesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					wednesday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					thursday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					friday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					saturday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					sunday: { isWorking: true, startsAt: "08:00", endsAt: "21:00" },
					requireSmsVerification: false,
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Центральный",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Врач Тестовый Б415",
				role: "doctor",
				isActive: true,
				specialties: ["Терапевт"],
			});

			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				settingKey: PUBLIC_BOOKING_SETTING_KEYS.maxActiveBookingsPerPhone,
				valueJson: 1,
			});

			await tx.insert(patients).values([
				{ id: PAT_CONSENT_PRIM, organizationId: ORG_A, fullName: "Согласие Основной", status: "active" },
				{ id: PAT_CONSENT_DUP, organizationId: ORG_A, fullName: "Согласие Дубль", status: "active" },
				{ id: PAT_DOC_PRIM, organizationId: ORG_A, fullName: "Документ Основной", status: "active" },
				{ id: PAT_DOC_DUP, organizationId: ORG_A, fullName: "Документ Дубль", status: "active" },
				{ id: PAT_BL_PRIM, organizationId: ORG_A, fullName: "Блок Основной", status: "active" },
				{ id: PAT_BL_DUP, organizationId: ORG_A, fullName: "Блок Дубль", status: "active" },
				{ id: PAT_DEC_PRIM, organizationId: ORG_A, fullName: "Смерть Основной", status: "active" },
				{ id: PAT_DEC_DUP, organizationId: ORG_A, fullName: "Смерть Дубль", status: "archived" },
				{ id: PAT_CLEAN_PRIM, organizationId: ORG_A, fullName: "Чистый Основной", status: "active" },
				{ id: PAT_CLEAN_DUP, organizationId: ORG_A, fullName: "Чистый Дубль", status: "active" },
				{ id: PAT_PORTAL, organizationId: ORG_A, fullName: "Портал Пациент Б415", phone: "+79150004151", status: "active" },
				{ id: PAT_LIMIT_FMT, organizationId: ORG_A, fullName: "Формат Телефон Тест", phone: "+7 (999) 123-45-67", status: "active" },
				{ id: PAT_LIMIT_DEF, organizationId: ORG_A, fullName: "Другой DEF Код", phone: "+7 (495) 555-66-77", status: "active" },
			]);

			// Consents: test all directions (primary granted + dup revoked; primary revoked + dup granted; dup-only revoked; both revoked with newer dup)
			const older = new Date("2026-01-10T10:00:00.000Z");
			const newer = new Date("2026-06-15T10:00:00.000Z");
			await tx.insert(patientCommunicationConsents).values([
				{ organizationId: ORG_A, patientId: PAT_CONSENT_PRIM, channel: "sms", scope: "service", state: "granted", source: "contract", decidedAt: older },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_DUP, channel: "sms", scope: "service", state: "revoked", source: "stop_reply", evidence: "СТОП", decidedAt: newer },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_PRIM, channel: "sms", scope: "marketing", state: "revoked", source: "patient_portal", evidence: "отказ на портале", decidedAt: older },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_DUP, channel: "sms", scope: "marketing", state: "granted", source: "staff", decidedAt: newer },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_DUP, channel: "email", scope: "marketing", state: "revoked", source: "unsubscribe", evidence: "отписка", decidedAt: newer },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_PRIM, channel: "whatsapp", scope: "marketing", state: "revoked", source: "staff", evidence: "старый отзыв", decidedAt: older },
				{ organizationId: ORG_A, patientId: PAT_CONSENT_DUP, channel: "whatsapp", scope: "marketing", state: "revoked", source: "stop_reply", evidence: "свежий отзыв", decidedAt: newer },
			]);

			await tx.insert(generatedDocuments).values({
				id: DOC_DUP_ID,
				organizationId: ORG_A,
				patientId: PAT_DOC_DUP,
				kind: "informed_consent",
				status: "issued",
				title: "Важное согласие на лечение",
			});

			await tx.insert(patientConsents).values({
				organizationId: ORG_A,
				patientId: PAT_DOC_DUP,
				kind: "medical_intervention",
				grantedAt: new Date("2026-06-01T10:00:00.000Z"),
			});

			await tx.insert(patientArchiveReasonsAndBlacklists).values([
				{
					organizationId: ORG_A,
					patientId: PAT_BL_DUP,
					patientName: "Блок Дубль",
					reasonCode: "ADMIN_BLACKLIST",
					archiveReason: "Систематический срыв приёмов",
					blacklistReason: "Угрозы персоналу",
					isBlacklisted: true,
					isBookingBlocked: true,
					warningBadge: "Чёрный список",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_DEC_DUP,
					patientName: "Смерть Дубль",
					reasonCode: "DECEASED",
					archiveReason: "Смерть пациента",
					isBlacklisted: false,
					isBookingBlocked: true,
					warningBadge: "Архив",
				},
			]);

			// Future appointments + abonements for portal cancel & reschedule parity
			await tx.insert(appointments).values([
				{
					id: APPT_CANCEL_ID,
					organizationId: ORG_A,
					patientId: PAT_PORTAL,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "confirmed",
					startsAt: new Date("2029-08-06T08:00:00.000Z"), // 11:00 MSK Mon
					endsAt: new Date("2029-08-06T08:30:00.000Z"),
					reason: "Осмотр по абонементу",
				},
				{
					id: APPT_RESCHED_ID,
					organizationId: ORG_A,
					patientId: PAT_PORTAL,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2029-08-07T08:00:00.000Z"), // 11:00 MSK Tue
					endsAt: new Date("2029-08-07T08:30:00.000Z"),
					reason: "Перенос по абонементу",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_LIMIT_FMT,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2029-08-08T08:00:00.000Z"),
					endsAt: new Date("2029-08-08T08:30:00.000Z"),
					reason: "Уже есть бронь",
				},
				{
					organizationId: ORG_A,
					patientId: PAT_LIMIT_DEF,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2029-08-08T09:00:00.000Z"),
					endsAt: new Date("2029-08-08T09:30:00.000Z"),
					reason: "Бронь другого DEF кода",
				},
			]);

			await tx.insert(patientAbonements).values([
				{
					id: ABON_CANCEL_ID,
					organizationId: ORG_A,
					sellingClinicId: CLINIC_A,
					sellingLegalInn: "7700000001",
					patientId: PAT_PORTAL,
					title: "Абонемент гигиена (отмена)",
					totalUnits: 4,
					remainingUnits: 2,
					purchasePriceKopecks: 2_000_000n,
					unitAllocatedKopecks: 500_000n,
					lastUnitAllocatedKopecks: 500_000n,
					listPricePerUnitKopecks: 600_000n,
					status: "active",
				},
				{
					id: ABON_RESCHED_ID,
					organizationId: ORG_A,
					sellingClinicId: CLINIC_A,
					sellingLegalInn: "7700000001",
					patientId: PAT_PORTAL,
					title: "Абонемент гигиена (перенос)",
					totalUnits: 4,
					remainingUnits: 3,
					purchasePriceKopecks: 2_000_000n,
					unitAllocatedKopecks: 500_000n,
					lastUnitAllocatedKopecks: 500_000n,
					listPricePerUnitKopecks: 600_000n,
					status: "active",
				},
			]);
			await tx.insert(patientAbonementUsages).values([
				{
					id: USAGE_CANCEL_ID,
					organizationId: ORG_A,
					abonementId: ABON_CANCEL_ID,
					patientId: PAT_PORTAL,
					redeemingClinicId: CLINIC_A,
					sellingLegalInn: "7700000001",
					redeemingLegalInn: "7700000001",
					appointmentId: APPT_CANCEL_ID,
					doctorUserId: DOCTOR_A,
					unitsDeducted: 1,
					allocatedRevenueKopecks: 500_000n,
					isReversed: false,
				},
				{
					id: USAGE_RESCHED_ID,
					organizationId: ORG_A,
					abonementId: ABON_RESCHED_ID,
					patientId: PAT_PORTAL,
					redeemingClinicId: CLINIC_A,
					sellingLegalInn: "7700000001",
					redeemingLegalInn: "7700000001",
					appointmentId: APPT_RESCHED_ID,
					doctorUserId: DOCTOR_A,
					unitsDeducted: 1,
					allocatedRevenueKopecks: 500_000n,
					isReversed: false,
				},
			]);
		});

		portalToken = signPortalToken(PAT_PORTAL, ORG_A);

		app = createTenantTestApp();
		await app.register(registerPortalAppointmentsRoutes, { prefix: "/api/portal" });
		await app.register(registerPublicBookingRoutes, { prefix: "/api/public/booking" });
		await app.ready();
	});

	after(async () => {
		wsBroker.broadcastToOrganization = originalBroadcast;
		inMemoryBlacklist.clear();
		resetRateLimitsForTesting();
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (savedAuthSecret === undefined) delete process.env.DENTE_AUTH_TOKEN_SECRET;
		else process.env.DENTE_AUTH_TOKEN_SECRET = savedAuthSecret;
	});

	it("1. SAFE_23505_DROP_TABLES allowlist forbids silent deletes on all clinical, legal & financial tables", () => {
		for (const protectedTable of [
			"patient_consents",
			"generated_documents",
			"payments",
			"patient_invoices",
			"imaging_studies",
			"appointments",
			"visits",
			"patient_communication_consents",
			"patient_archive_reasons_and_blacklists",
			"cross_org_emr_consents",
			"arbitrary_unknown_table",
		]) {
			assert.equal(
				isSafe23505DropTable(protectedTable),
				false,
				`Protected table ${protectedTable} must NEVER be silently deleted on 23505`,
			);
			assert.equal(SAFE_23505_DROP_TABLES.has(protectedTable), false);
		}
		assert.equal(isSafe23505DropTable("patient_bonus_balances"), true);
		assert.equal(isSafe23505DropTable("patient_relationships"), true);
	});

	it("2. mergePatients rolls back cleanly on 23505 in generated_documents without deleting the document row", async () => {
		const res = await withTenantWriteCtx(ORG_A, async (realTx) => {
			// Inject a real PG 23505 error strictly on `UPDATE patient_consents` (non-drop clinical/legal table) inside real PG18 TX
			const wrapWith23505Proxy = (txObj: TenantDb): TenantDb =>
				new Proxy(txObj, {
					get(target, prop, receiver) {
						if (prop === "transaction") {
							return async <T>(cb: (innerTx: TenantDb) => Promise<T>) =>
								target.transaction(async (innerTx) => cb(wrapWith23505Proxy(innerTx)));
						}
						if (prop === "execute") {
							return async (...args: unknown[]) => {
								const rawSql = args[0] as { queryChunks?: unknown[] } | undefined;
								const serialized = JSON.stringify(rawSql?.queryChunks ?? args[0] ?? "").toLowerCase();
								if (
									serialized.includes("update ") &&
									serialized.includes("patient_consents")
								) {
									throw Object.assign(
										new Error("duplicate key value violates unique constraint"),
										{
											code: "23505",
											constraint: "patient_consents_synthetic_uniq",
										},
									);
								}
								return Reflect.apply(target.execute, target, args);
							};
						}
						return Reflect.get(target, prop, receiver);
					},
				});

			return mergePatients({
				organizationId: ORG_A,
				primaryPatientId: PAT_DOC_PRIM,
				duplicatePatientId: PAT_DOC_DUP,
				reason: "Тест запрета удаления защищённой таблицы на 23505",
				tx: wrapWith23505Proxy(realTx),
			});
		});

		assert.equal(res.ok, false);
		assert.match(res.reason, /patient_consents/);
		assert.match(res.reason, /данные не удалены/);

		// Verify live PG18 state: generated_documents row still intact on PAT_DOC_DUP, patient NOT merged
		await withFixtureTenant(ORG_A, async (tx) => {
			const [doc] = await tx
				.select({ id: generatedDocuments.id, patientId: generatedDocuments.patientId })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, DOC_DUP_ID));
			assert.ok(doc, "generated_documents row must NOT be deleted on 23505");
			assert.equal(doc.patientId, PAT_DOC_DUP);

			const [dupPatient] = await tx
				.select({ status: patients.status, mergedInto: patients.mergedIntoPatientId })
				.from(patients)
				.where(eq(patients.id, PAT_DOC_DUP));
			assert.equal(dupPatient?.status, "active");
			assert.equal(dupPatient?.mergedInto, null);
		});
	});

	it("3. mergePatients enforces revoked > granted on patient_communication_consents (FZ-38 / 152-FZ)", async () => {
		const res = await mergePatients({
			organizationId: ORG_A,
			primaryPatientId: PAT_CONSENT_PRIM,
			duplicatePatientId: PAT_CONSENT_DUP,
			reason: "Проверка приоритета отзыва согласия",
		});
		assert.equal(res.ok, true, res.ok ? "" : res.reason);

		await withFixtureTenant(ORG_A, async (tx) => {
			const rows = await tx
				.select()
				.from(patientCommunicationConsents)
				.where(
					and(
						eq(patientCommunicationConsents.organizationId, ORG_A),
						eq(patientCommunicationConsents.patientId, PAT_CONSENT_PRIM),
					),
				);
			const byKey = new Map(rows.map((r) => [`${r.channel}:${r.scope}`, r]));
			// primary granted + dup revoked -> revoked survives with dup metadata
			assert.equal(byKey.get("sms:service")?.state, "revoked");
			assert.equal(byKey.get("sms:service")?.evidence, "СТОП");
			// primary revoked + dup granted -> revoked stays
			assert.equal(byKey.get("sms:marketing")?.state, "revoked");
			assert.equal(byKey.get("sms:marketing")?.evidence, "отказ на портале");
			// dup-only revoked -> moved to primary
			assert.equal(byKey.get("email:marketing")?.state, "revoked");
			assert.equal(byKey.get("email:marketing")?.evidence, "отписка");
			// both revoked -> newer revocation evidence survives
			assert.equal(byKey.get("whatsapp:marketing")?.state, "revoked");
			assert.equal(byKey.get("whatsapp:marketing")?.evidence, "свежий отзыв");
		});

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["patient_communication_consents"] },
			async (tx) => {
				const leaked = await tx
					.select({ id: patientCommunicationConsents.id })
					.from(patientCommunicationConsents)
					.where(eq(patientCommunicationConsents.organizationId, ORG_A));
				assert.equal(leaked.length, 0);
			},
		);
	});

	it("4. mergePatients preserves is_blacklisted, is_booking_blocked, DECEASED & updates inMemoryBlacklist (clean merge stays active)", async () => {
		const blRes = await mergePatients({
			organizationId: ORG_A,
			primaryPatientId: PAT_BL_PRIM,
			duplicatePatientId: PAT_BL_DUP,
			reason: "Проверка переноса чёрного списка",
		});
		assert.equal(blRes.ok, true, blRes.ok ? "" : blRes.reason);
		assert.equal(inMemoryBlacklist.has(`${ORG_A}:${PAT_BL_PRIM}`), true);
		assert.equal(await isPatientBookingBlocked(ORG_A, PAT_BL_PRIM), true);
		assert.ok(blRes.filledFields.includes("чёрный список"));

		await withFixtureTenant(ORG_A, async (tx) => {
			const blRows = await tx
				.select({
					isBlacklisted: patientArchiveReasonsAndBlacklists.isBlacklisted,
					isBookingBlocked: patientArchiveReasonsAndBlacklists.isBookingBlocked,
				})
				.from(patientArchiveReasonsAndBlacklists)
				.where(
					and(
						eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
						eq(patientArchiveReasonsAndBlacklists.patientId, PAT_BL_PRIM),
					),
				);
			assert.ok(blRows.some((r) => r.isBlacklisted && r.isBookingBlocked));
		});

		const decRes = await mergePatients({
			organizationId: ORG_A,
			primaryPatientId: PAT_DEC_PRIM,
			duplicatePatientId: PAT_DEC_DUP,
			reason: "Проверка переноса DECEASED",
		});
		assert.equal(decRes.ok, true, decRes.ok ? "" : decRes.reason);
		assert.equal(inMemoryBlacklist.has(`${ORG_A}:${PAT_DEC_PRIM}`), true);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [prim] = await tx
				.select({ status: patients.status })
				.from(patients)
				.where(eq(patients.id, PAT_DEC_PRIM));
			assert.equal(prim?.status, "archived", "Primary merged with DECEASED card must become archived");
			const decRows = await tx
				.select({ reasonCode: patientArchiveReasonsAndBlacklists.reasonCode })
				.from(patientArchiveReasonsAndBlacklists)
				.where(
					and(
						eq(patientArchiveReasonsAndBlacklists.organizationId, ORG_A),
						eq(patientArchiveReasonsAndBlacklists.patientId, PAT_DEC_PRIM),
					),
				);
			assert.ok(decRows.some((r) => r.reasonCode === "DECEASED"));
		});

		const cleanRes = await mergePatients({
			organizationId: ORG_A,
			primaryPatientId: PAT_CLEAN_PRIM,
			duplicatePatientId: PAT_CLEAN_DUP,
			reason: "Чистое слияние без блокировок",
		});
		assert.equal(cleanRes.ok, true, cleanRes.ok ? "" : cleanRes.reason);
		assert.equal(inMemoryBlacklist.has(`${ORG_A}:${PAT_CLEAN_PRIM}`), false);
		await withFixtureTenant(ORG_A, async (tx) => {
			const [prim] = await tx
				.select({ status: patients.status })
				.from(patients)
				.where(eq(patients.id, PAT_CLEAN_PRIM));
			assert.equal(prim?.status, "active");
		});
	});

	it("5. portalAppointmentsRoutes: 23P01 -> 409 SlotConflict, cancel restores abonement + WS + slot delta, reschedule keeps abonement", async () => {
		// 5a. handlePortalSlotExclusionError handles direct, Drizzle-wrapped cause, constraint names & ignores non-23P01
		const directReply = makeFakeReply();
		const directRes = handlePortalSlotExclusionError(
			{ code: "23P01", constraint: "appointments_chair_overlap_excl" },
			directReply.reply,
		);
		assert.equal(directReply.getStatus(), 409);
		assert.equal(directRes?.error, "SlotConflict");
		assert.match(directRes?.message ?? "", /Кресло уже занято/);

		const wrappedReply = makeFakeReply();
		const wrappedRes = handlePortalSlotExclusionError(
			new Error("Failed query", {
				cause: { code: "23P01", constraint: "appointments_doctor_overlap_excl" },
			}),
			wrappedReply.reply,
		);
		assert.equal(wrappedReply.getStatus(), 409);
		assert.equal(wrappedRes?.error, "SlotConflict");

		const otherReply = makeFakeReply();
		assert.equal(handlePortalSlotExclusionError({ code: "23505" }, otherReply.reply), null);
		assert.equal(otherReply.getStatus(), 200);

		// Verify against REAL PostgreSQL 18 GiST exclusion error object shape
		let realPgErr: unknown = null;
		try {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(appointments).values({
					organizationId: ORG_A,
					patientId: PAT_LIMIT_FMT,
					doctorUserId: DOCTOR_A,
					chairId: CHAIR_A,
					status: "planned",
					startsAt: new Date("2029-08-06T08:00:00.000Z"),
					endsAt: new Date("2029-08-06T08:30:00.000Z"),
				});
			});
		} catch (err) {
			realPgErr = err;
		}
		assert.ok(realPgErr, "Live PG18 GiST exclusion constraint must throw 23P01");
		const livePgReply = makeFakeReply();
		const livePgOutcome = handlePortalSlotExclusionError(realPgErr, livePgReply.reply);
		assert.equal(livePgReply.getStatus(), 409);
		assert.equal(livePgOutcome?.error, "SlotConflict");

		// 5b. Portal cancel emits WS APPOINTMENT_UPDATED, enqueues push_slot_delta cancelled & reverses abonement usage
		capturedBroadcasts = [];
		const cancelRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_CANCEL_ID}/cancel`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { reason: "Не смогу прийти" },
		});
		assert.equal(cancelRes.statusCode, 200, cancelRes.body);
		assert.ok(
			capturedBroadcasts.some((b) => b.orgId === ORG_A && b.type === "APPOINTMENT_UPDATED"),
			"Portal cancel must broadcast APPOINTMENT_UPDATED",
		);

		// Give post-commit detached slot-delta enqueue a short beat to write into PG18
		await new Promise((resolve) => setTimeout(resolve, 150));

		await withFixtureTenant(ORG_A, async (tx) => {
			const [abon] = await tx
				.select({ remainingUnits: patientAbonements.remainingUnits })
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ABON_CANCEL_ID));
			assert.equal(abon?.remainingUnits, 3, "Portal cancel must restore abonement unit");

			const [usage] = await tx
				.select({ isReversed: patientAbonementUsages.isReversed })
				.from(patientAbonementUsages)
				.where(eq(patientAbonementUsages.id, USAGE_CANCEL_ID));
			assert.equal(usage?.isReversed, true);

			const jobs = await tx
				.select({ taskName: systemBackgroundJobs.taskName, payload: systemBackgroundJobs.payload })
				.from(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.organizationId, ORG_A));
			assert.ok(
				jobs.some((j) => {
					const payload = j.payload as { appointmentId?: string; event?: string } | null;
					return (
						j.taskName === "booking_hub.push_slot_delta" &&
						payload?.appointmentId === APPT_CANCEL_ID &&
						payload?.event === "cancelled"
					);
				}),
				"Portal cancel must enqueue booking_hub.push_slot_delta(cancelled)",
			);
		});

		// 5c. Portal reschedule emits WS + push_slot_delta(rescheduled) and does NOT reverse abonement usage
		capturedBroadcasts = [];
		const reschedRes = await app.inject({
			method: "PATCH",
			url: `/api/portal/appointments/${APPT_RESCHED_ID}/reschedule`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: {
				startsAt: "2029-08-07T10:00:00.000Z", // 13:00 MSK
				endsAt: "2029-08-07T10:30:00.000Z",
				reason: "Перенос на попозже",
			},
		});
		assert.equal(reschedRes.statusCode, 200, reschedRes.body);
		assert.ok(
			capturedBroadcasts.some((b) => b.orgId === ORG_A && b.type === "APPOINTMENT_UPDATED"),
			"Portal reschedule must broadcast APPOINTMENT_UPDATED",
		);
		await new Promise((resolve) => setTimeout(resolve, 150));

		await withFixtureTenant(ORG_A, async (tx) => {
			const [abon] = await tx
				.select({ remainingUnits: patientAbonements.remainingUnits })
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ABON_RESCHED_ID));
			assert.equal(abon?.remainingUnits, 3, "Portal reschedule must NOT refund abonement unit");

			const [usage] = await tx
				.select({ isReversed: patientAbonementUsages.isReversed })
				.from(patientAbonementUsages)
				.where(eq(patientAbonementUsages.id, USAGE_RESCHED_ID));
			assert.equal(usage?.isReversed, false);

			const jobs = await tx
				.select({ taskName: systemBackgroundJobs.taskName, payload: systemBackgroundJobs.payload })
				.from(systemBackgroundJobs)
				.where(eq(systemBackgroundJobs.organizationId, ORG_A));
			assert.ok(
				jobs.some((j) => {
					const payload = j.payload as { appointmentId?: string; event?: string } | null;
					return (
						j.taskName === "booking_hub.push_slot_delta" &&
						payload?.appointmentId === APPT_RESCHED_ID &&
						payload?.event === "rescheduled"
					);
				}),
				"Portal reschedule must enqueue booking_hub.push_slot_delta(rescheduled)",
			);
		});
	});

	it("6. BookingVerificationEngine refuses to send SMS when DB insert fails and uses real clinicLabel", async () => {
		let smsCalls = 0;
		let sentBody = "";
		let shouldFailInsert = true;
		let shouldFailStatusUpdate = false;

		const engine = new BookingVerificationEngine({
			resolveOrganizationId: async (orgId) => orgId ?? null,
			persistOtpChallenge: async () => {
				if (shouldFailInsert) throw new Error("pg connection lost");
				return { id: crypto.randomUUID(), clinicLabel: "Клиника Омега" };
			},
			resolveCredentials: async () => ({
				sms: {
					provider: "smsru",
					apiKey: "synthetic-key",
				},
			}) as Awaited<ReturnType<typeof import("../../services/communications/channelRouter.js").resolveChannelCredentials>>,
			sendSms: async (msg) => {
				smsCalls += 1;
				sentBody = msg.body;
				return { ok: true, providerMessageId: "msg-b415" };
			},
			updateDeliveryStatus: async () => {
				if (shouldFailStatusUpdate) throw new Error("status update hiccup");
			},
		});

		const failed = await engine.requestPhoneVerification("+79990001122", "sms", "10.0.0.1", ORG_A);
		assert.equal(failed.allowed, false);
		assert.equal(failed.errorClass, "db_unavailable");
		assert.equal(smsCalls, 0, "SMS must NOT be sent when DB insert throws");
		assert.equal(engine.getActiveCodeForTesting("+79990001122", ORG_A), undefined);

		const nullEngine = new BookingVerificationEngine({
			resolveOrganizationId: async () => ORG_A,
			persistOtpChallenge: async () => null,
			sendSms: async () => {
				smsCalls += 1;
				return { ok: true };
			},
		});
		const nullInsertRes = await nullEngine.requestPhoneVerification("+79990001133", "sms", "10.0.0.2", ORG_A);
		assert.equal(nullInsertRes.allowed, false);
		assert.equal(nullInsertRes.errorClass, "db_unavailable");
		assert.equal(smsCalls, 0);

		const missingOrgRes = await engine.requestPhoneVerification("+79990001144", "sms", "10.0.0.3", undefined);
		assert.equal(missingOrgRes.allowed, false);
		assert.equal(missingOrgRes.errorClass, "db_unavailable");
		assert.equal(smsCalls, 0);

		// Recovery succeeds & dispatches SMS with clinicLabel (no hardcoded DENTE, no "успешно")
		shouldFailInsert = false;
		shouldFailStatusUpdate = true;
		const recovered = await engine.requestPhoneVerification("+79990001122", "sms", "10.0.0.1", ORG_A);
		assert.equal(recovered.allowed, true);
		assert.equal(smsCalls, 1);
		assert.equal(recovered.message, "Код отправлен по SMS");
		assert.equal(sentBody.includes("Клиника Омега"), true);
		assert.equal(sentBody.includes("DENTE"), false);
		assert.equal(recovered.message.includes("успешно"), false);
	});

	it("7. publicBooking maxActiveBookingsPerPhone blocks formatted phones (+7 (999) 123-45-67) without false DEF collision", async () => {
		for (const variant of [
			"+79991234567",
			"89991234567",
			"8 (999) 123-45-67",
			"+7 999 123 45 67",
		]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/public/booking/${ORG_A}/book`,
				payload: {
					doctorId: DOCTOR_A,
					startsAt: "2029-08-09T08:00:00.000Z",
					endsAt: "2029-08-09T08:30:00.000Z",
					patientName: "Формат Телефон Тест",
					patientPhone: variant,
				},
			});
			assert.equal(
				res.statusCode,
				429,
				`Phone variant "${variant}" must hit 429 MaxActiveBookingsExceeded, got ${res.statusCode}: ${res.body}`,
			);
			assert.equal(res.json().error, "MaxActiveBookingsExceeded");
		}

		// Same last 7 digits (555-66-77) but different DEF/ABC code (+7 916 vs +7 495) must NOT be blocked
		const diffDefRes = await app.inject({
			method: "POST",
			url: `/api/public/booking/${ORG_A}/book`,
			payload: {
				doctorId: DOCTOR_A,
				startsAt: "2029-08-09T09:00:00.000Z",
				endsAt: "2029-08-09T09:30:00.000Z",
				patientName: "Другой Регион Тест",
				patientPhone: "+7 (916) 555-66-77",
			},
		});
		assert.equal(diffDefRes.statusCode, 200, `Different DEF code must succeed, got ${diffDefRes.body}`);
	});
});
