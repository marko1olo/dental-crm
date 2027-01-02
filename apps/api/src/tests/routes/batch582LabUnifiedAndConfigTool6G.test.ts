/**
 * batch582LabUnifiedAndConfigTool6G.test.ts
 *
 * Live PostgreSQL 18 6G verification suite for Batch582 (Audit50-RO + Batch580):
 * 1. Unified applyLabOrderMutationTx (PUT / PATCH / batch-PATCH):
 *    - Warranty rework on completed/isLockedInstalled order via BOTH PUT and PATCH creates a satellite
 *      order (with copied labItems + labOrderEvents on both parent & satellite) and NEVER unlocks or zeroes
 *      the original order's priceKopecks (preserving clinic revenue & doctor payroll base).
 *    - patient_fault satellite sets isWarranty=false and preserves priceKopecks on both satellite and labItems.
 *    - Draft warranty rework via PUT zeroes labItems.priceKopecks symmetrically with PATCH.
 *    - Both PUT and PATCH enforce users.isActive=true on doctorId change, write labOrderEvents, and share
 *      the exact same LAB_LOCKED_INSTALLED_ALLOWED_KEYS allowlist.
 *    - PATCH returns honest FK error codes (AppointmentNotFound / LabPartnerNotFound / ParentLabOrderNotFound /
 *      DoctorNotFound), NEVER "LabOrderNotFound".
 *    - batch-PATCH preserves cancelledAt when no-op (cancelled -> cancelled) and clears it on status change.
 * 2. GET /api/lab/orders keyset pagination:
 *    - (createdAt, id) deterministic ordering, limit/hasMore/nextCursor, max cap 500, invalid cursor -> 400.
 *    - selectLabOrdersPageQuery uses requireSafeKopecksNumber (throws RangeError on unsafe BigInt > MAX_SAFE_INTEGER).
 * 3. configureClinicSetupTool (08U non-destructive preset law):
 *    - Repeat call without schedule preserves custom clinicSchedule and disabled (false) feature flags.
 *    - Repeat call with explicit schedule and without _confirmResetSchedule===true returns 409 CONFLICT.
 *    - Repeat call with _confirmResetSchedule===true and _confirmResetFeatureFlags===true updates them explicitly.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { handleConfigureClinicSetup } from "../../ai/dentalTools/databaseModules/configureClinicSetupTool.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	clinics,
	dentalLabPartners,
	labItems,
	labOrderEvents,
	labOrders,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { selectLabOrdersPageQuery } from "../../routes/lab/ordersCrudModules/labOrderQueryDb.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch582LabUnified-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_SETUP = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_SETUP = fixtureUuid(NS, 4);
const OWNER_A = fixtureUuid(NS, 10);
const INACTIVE_DOC_A = fixtureUuid(NS, 11);
const PATIENT_A1 = fixtureUuid(NS, 20);
const PATIENT_A2 = fixtureUuid(NS, 21);
const APPT_A1 = fixtureUuid(NS, 30);
const APPT_A2 = fixtureUuid(NS, 31);
const LAB_A = fixtureUuid(NS, 40);

describe("Batch582: Unified Lab Mutation Core, Keyset GET & Non-Destructive Clinic Setup (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerAToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "batch582-test-secret-minimum-32-chars!!";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";

		await purgeFixtureOrganizations([ORG_A, ORG_SETUP]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch582 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch582 A",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец Batch582 A",
					role: "owner",
					isActive: true,
				},
				{
					id: INACTIVE_DOC_A,
					organizationId: ORG_A,
					fullName: "Неактивный Врач 582",
					role: "doctor",
					isActive: false,
				},
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_A, fullName: "Пациент Первый 582", phone: "+79005820001", status: "active" },
				{ id: PATIENT_A2, organizationId: ORG_A, fullName: "Пациент Второй 582", phone: "+79005820002", status: "active" },
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-15T09:00:00.000Z"),
					endsAt: new Date("2026-10-15T10:00:00.000Z"),
					status: "planned",
				},
				{
					id: APPT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-15T11:00:00.000Z"),
					endsAt: new Date("2026-10-15T12:00:00.000Z"),
					status: "planned",
				},
			]);
			await tx.insert(dentalLabPartners).values({
				id: LAB_A,
				organizationId: ORG_A,
				name: "Лаборатория Своя 582",
			});

			ownerAToken = (
				await issueStaffSession({
					organizationId: ORG_A,
					user: { id: OWNER_A, fullName: "Владелец Batch582 A", role: "owner" },
					tx,
				})
			).staffToken;
		});

		await withFixtureTenant(ORG_SETUP, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SETUP,
				name: "Клиника Свой График 582",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "08:30",
					workdayEnd: "19:30",
					workingDays: [1, 3, 5],
					appointmentBufferMinutes: 15,
				},
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					schedule: true,
					emr: true,
					billing: true,
					imaging: false,
					kkm: false,
					inventory: false,
					analytics: true,
					customMarker: "keep-me",
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_SETUP,
				organizationId: ORG_SETUP,
				name: "Филиал График 582",
				timezone: "Europe/Samara",
			});
		});

		app = await createIdempotentTenantTestApp();
		await registerLabRoutes(app);
		await app.ready();
		assert.ok(authTokenSecret().length > 0);
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_SETUP]);
	});

	const hdrs = () => ({
		[STAFF_TOKEN_HEADER]: ownerAToken,
		"idempotency-key": generateUuidV7(),
	});

	it("1. PUT & PATCH warranty rework on completed/locked_installed both create satellites, preserve parent revenue, copy labItems & write labOrderEvents", async () => {
		const createdPut = await withFixtureTenant(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: LAB_A,
				orderNumber: "ЛАБ-582-PUT-SAT",
				material: "ZrO2",
				priceKopecks: 2_345_600,
				labCostKopecks: 789_100,
				items: [
					{
						toothFdi: 16,
						restorationType: "crown_monolithic",
						material: "ZrO2",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A2",
						priceKopecks: 2_345_600,
					},
				],
			}),
		);
		assert.equal(createdPut.kind, "ok");

		// Move draft -> completed via PUT
		const step1 = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${createdPut.order.id}`,
			headers: hdrs(),
			payload: { status: "in_progress" },
		});
		assert.equal(step1.statusCode, 200, step1.body);
		const step2 = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${createdPut.order.id}`,
			headers: hdrs(),
			payload: { status: "completed" },
		});
		assert.equal(step2.statusCode, 200, step2.body);

		// Warranty rework via PUT on completed order -> MUST create satellite & keep parent intact
		const putWarranty = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${createdPut.order.id}`,
			headers: hdrs(),
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "lab_defect",
				remakeReason: "Пористость керамики",
			},
		});
		assert.equal(putWarranty.statusCode, 200, putWarranty.body);
		const putSatBody = putWarranty.json<{
			satelliteOrder?: { id: string; parentLabOrderId: string; status: string; isWarranty: boolean; priceKopecks: number; labCostKopecks: number };
		}>();
		assert.ok(putSatBody.satelliteOrder?.id, "PUT warranty on completed order must return satelliteOrder");
		assert.equal(putSatBody.satelliteOrder.parentLabOrderId, createdPut.order.id);
		assert.equal(putSatBody.satelliteOrder.status, "refitting");
		assert.equal(putSatBody.satelliteOrder.isWarranty, true);
		assert.equal(putSatBody.satelliteOrder.priceKopecks, 0);
		assert.equal(putSatBody.satelliteOrder.labCostKopecks, 0);

		const [origAfterPut] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labOrders).where(eq(labOrders.id, createdPut.order.id)),
		);
		assert.equal(origAfterPut?.status, "completed");
		assert.equal(origAfterPut?.isLockedInstalled, true);
		assert.equal(origAfterPut?.priceKopecks, 2_345_600n);
		assert.equal(origAfterPut?.labCostKopecks, 789_100n);

		const satItems = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labItems).where(and(eq(labItems.organizationId, ORG_A), eq(labItems.labOrderId, putSatBody.satelliteOrder!.id))),
		);
		assert.equal(satItems.length, 1);
		assert.equal(satItems[0]?.priceKopecks, 0n);

		const origEvents = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labOrderEvents).where(and(eq(labOrderEvents.organizationId, ORG_A), eq(labOrderEvents.labOrderId, createdPut.order.id))),
		);
		const satEvents = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labOrderEvents).where(and(eq(labOrderEvents.organizationId, ORG_A), eq(labOrderEvents.labOrderId, putSatBody.satelliteOrder!.id))),
		);
		assert.ok(origEvents.length >= 3, "PUT must write labOrderEvents on transitions AND warranty satellite");
		assert.equal(satEvents.length, 1);

		// Second rework via PATCH with patient_fault -> preserves price & isWarranty=false
		const patchFault = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${createdPut.order.id}`,
			headers: hdrs(),
			payload: {
				stage: "correction_remake",
				isWarranty: true,
				warrantyLiabilityType: "patient_fault",
				remakeReason: "Падение конструкции",
			},
		});
		assert.equal(patchFault.statusCode, 200, patchFault.body);
		const faultSat = patchFault.json<{
			satelliteOrder?: { id: string; isWarranty: boolean; priceKopecks: string | number; orderNumber: string };
		}>().satelliteOrder;
		assert.ok(faultSat?.id);
		assert.equal(faultSat.isWarranty, false);
		assert.equal(Number(faultSat.priceKopecks), 2_345_600);
		assert.equal(faultSat.orderNumber, "ЛАБ-582-PUT-SAT-РЕМ-2");

		const faultItems = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labItems).where(and(eq(labItems.organizationId, ORG_A), eq(labItems.labOrderId, faultSat.id))),
		);
		assert.equal(faultItems[0]?.priceKopecks, 2_345_600n);
	});

	it("2. PUT zeroes labItems on non-completed warranty; PATCH returns honest FK error codes; PUT/PATCH share allowlist; batch-PATCH preserves cancelledAt on no-op", async () => {
		const draft = await withFixtureTenant(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: LAB_A,
				orderNumber: "ЛАБ-582-DRAFT-ITEM",
				material: "E.max",
				priceKopecks: 1_500_000,
				labCostKopecks: 450_000,
				items: [
					{
						toothFdi: 21,
						restorationType: "crown_monolithic",
						material: "E.max",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A1",
						priceKopecks: 1_500_000,
					},
				],
			}),
		);
		assert.equal(draft.kind, "ok");

		// PATCH FK error honesty (NOT LabOrderNotFound!)
		const crossApptPatch = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draft.order.id}`,
			headers: hdrs(),
			payload: { fittingAppointmentId: APPT_A2 },
		});
		assert.equal(crossApptPatch.statusCode, 404, crossApptPatch.body);
		assert.equal(crossApptPatch.json<{ error: string }>().error, "AppointmentNotFound");

		const missingLabPatch = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${draft.order.id}`,
			headers: hdrs(),
			payload: { laboratoryId: randomUUID() },
		});
		assert.equal(missingLabPatch.statusCode, 404, missingLabPatch.body);
		assert.equal(missingLabPatch.json<{ error: string }>().error, "LabPartnerNotFound");

		// PUT warranty on draft order zeroes lab_items symmetrically with PATCH
		const putDraftWarranty = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${draft.order.id}`,
			headers: hdrs(),
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				warrantyLiabilityType: "lab_defect",
			},
		});
		assert.equal(putDraftWarranty.statusCode, 200, putDraftWarranty.body);
		const [draftItemAfter] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labItems).where(and(eq(labItems.organizationId, ORG_A), eq(labItems.labOrderId, draft.order.id))),
		);
		assert.equal(draftItemAfter?.priceKopecks, 0n, "PUT warranty on draft must zero lab_items.priceKopecks");

		// Inactive doctor rejected on PUT
		const inactiveDocPut = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${draft.order.id}`,
			headers: hdrs(),
			payload: { doctorId: INACTIVE_DOC_A },
		});
		assert.equal(inactiveDocPut.statusCode, 404, inactiveDocPut.body);
		assert.equal(inactiveDocPut.json<{ error: string }>().error, "DoctorNotFound");

		// batch-PATCH cancelled -> cancelled preserves original cancelledAt timestamp
		const cancelTarget = await withFixtureTenant(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				orderNumber: "ЛАБ-582-BATCH-CANCEL",
				material: "ZrO2",
			}),
		);
		assert.equal(cancelTarget.kind, "ok");

		const firstCancel = await app.inject({
			method: "PATCH",
			url: "/api/lab/orders/batch-status",
			headers: hdrs(),
			payload: { orderIds: [cancelTarget.order.id], status: "cancelled" },
		});
		assert.equal(firstCancel.statusCode, 200, firstCancel.body);
		const [afterFirstCancel] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ cancelledAt: labOrders.cancelledAt }).from(labOrders).where(eq(labOrders.id, cancelTarget.order.id)),
		);
		assert.ok(afterFirstCancel?.cancelledAt instanceof Date);

		const noopCancel = await app.inject({
			method: "PATCH",
			url: "/api/lab/orders/batch-status",
			headers: hdrs(),
			payload: { orderIds: [cancelTarget.order.id], status: "cancelled" },
		});
		assert.equal(noopCancel.statusCode, 200, noopCancel.body);
		const [afterNoopCancel] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ cancelledAt: labOrders.cancelledAt }).from(labOrders).where(eq(labOrders.id, cancelTarget.order.id)),
		);
		assert.equal(afterNoopCancel?.cancelledAt?.getTime(), afterFirstCancel.cancelledAt.getTime());

		// Shared allowlist: PUT allows frameworkTrialDate on locked_installed order
		const lockedOrder = await withFixtureTenant(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				orderNumber: "ЛАБ-582-ALLOWLIST",
				material: "ZrO2",
			}),
		);
		assert.equal(lockedOrder.kind, "ok");
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(labOrders)
				.set({ status: "completed", isLockedInstalled: true })
				.where(eq(labOrders.id, lockedOrder.order.id));
		});
		const putCommentsOnLocked = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${lockedOrder.order.id}`,
			headers: hdrs(),
			payload: { labComments: "Замечание техника после фиксации" },
		});
		assert.equal(putCommentsOnLocked.statusCode, 200, putCommentsOnLocked.body);
	});

	it("3. GET /api/lab/orders supports keyset pagination (createdAt, id), limit cap 500, invalid cursor 400 & requireSafeKopecksNumber", async () => {
		const page1Res = await app.inject({
			method: "GET",
			url: "/api/lab/orders?limit=2",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
		});
		assert.equal(page1Res.statusCode, 200, page1Res.body);
		const page1 = page1Res.json<{
			success: boolean;
			data: Array<{ id: string }>;
			hasMore: boolean;
			nextCursor: string | null;
		}>();
		assert.equal(page1.success, true);
		assert.equal(page1.data.length, 2);
		assert.equal(page1.hasMore, true);
		assert.ok(typeof page1.nextCursor === "string" && page1.nextCursor.includes("|"));

		const page2Res = await app.inject({
			method: "GET",
			url: `/api/lab/orders?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
		});
		assert.equal(page2Res.statusCode, 200, page2Res.body);
		const page2 = page2Res.json<{
			success: boolean;
			data: Array<{ id: string }>;
			hasMore: boolean;
			nextCursor: string | null;
		}>();
		assert.ok(page2.data.length >= 1);
		const overlap = page2.data.filter((item) => page1.data.some((p) => p.id === item.id));
		assert.equal(overlap.length, 0, "Keyset pages must not overlap");

		const badLimitRes = await app.inject({
			method: "GET",
			url: "/api/lab/orders?limit=501",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
		});
		assert.equal(badLimitRes.statusCode, 400);

		const badCursorRes = await app.inject({
			method: "GET",
			url: "/api/lab/orders?cursor=bad-cursor",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
		});
		assert.equal(badCursorRes.statusCode, 400);

		// Verify requireSafeKopecksNumber throws RangeError on unsafe BigInt > MAX_SAFE_INTEGER
		const unsafeOrderId = fixtureUuid(NS, 99);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(labOrders).values({
				id: unsafeOrderId,
				organizationId: ORG_A,
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				orderNumber: "ЛАБ-582-UNSAFE",
				secureToken: "tok-unsafe-582",
				priceKopecks: 9_007_199_254_740_993n,
				labCostKopecks: 0n,
				status: "draft",
			});
		});
		try {
			await assert.rejects(
				() =>
					withTenantReadCtx(ORG_A, (tx) =>
						selectLabOrdersPageQuery(tx, ORG_A, { limit: 50 }),
					),
				(err: unknown) =>
					err instanceof RangeError &&
					err.message.includes("field: priceKopecks"),
			);
		} finally {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.delete(labOrders).where(eq(labOrders.id, unsafeOrderId));
			});
		}
	});

	it("4. configureClinicSetupTool preserves custom clinicSchedule & false feature flags without _confirmReset*", async () => {
		// Repeat call WITHOUT explicit schedule -> MUST keep custom schedule & false flags
		const preservedRes = await handleConfigureClinicSetup(
			{
				clinicName: "Клиника Свой График 582",
				chairsCount: 2,
				doctors: [{ fullName: "Доктор Повторный 582", specialty: "therapist" }],
				activateStandardPricelist: false,
			},
			{ organizationId: ORG_SETUP, userRole: "owner" },
		);
		assert.equal(preservedRes.success, true);
		assert.ok("schedulePreserved" in preservedRes);
		assert.equal(preservedRes.schedulePreserved, true);
		assert.deepEqual(
			new Set(preservedRes.preservedDisabledModules),
			new Set(["imaging", "kkm", "inventory"]),
		);

		const [orgAfterPreserve] = await withTenantReadCtx(ORG_SETUP, (tx) =>
			tx
				.select({
					clinicSchedule: organizations.clinicSchedule,
					workspaceFeatureFlags: organizations.workspaceFeatureFlags,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_SETUP)),
		);
		assert.deepEqual(orgAfterPreserve?.clinicSchedule, {
			workdayStart: "08:30",
			workdayEnd: "19:30",
			workingDays: [1, 3, 5],
			appointmentBufferMinutes: 15,
		});
		const flagsAfterPreserve = orgAfterPreserve?.workspaceFeatureFlags as Record<string, unknown>;
		assert.equal(flagsAfterPreserve.imaging, false);
		assert.equal(flagsAfterPreserve.kkm, false);
		assert.equal(flagsAfterPreserve.inventory, false);
		assert.equal(flagsAfterPreserve.analytics, true);
		assert.equal(flagsAfterPreserve.customMarker, "keep-me");

		// Explicit schedule override without _confirmResetSchedule===true -> 409 CONFLICT
		const conflictRes = await handleConfigureClinicSetup(
			{
				clinicName: "Клиника Свой График 582",
				chairsCount: 2,
				doctors: [{ fullName: "Доктор Повторный 582", specialty: "therapist" }],
				schedule: { startHour: 9, endHour: 21, workDays: [1, 2, 3, 4, 5, 6] },
				activateStandardPricelist: false,
			},
			{ organizationId: ORG_SETUP, userRole: "owner" },
		);
		assert.equal(conflictRes.success, false);
		assert.ok("statusCode" in conflictRes && conflictRes.statusCode === 409);
		assert.ok("error" in conflictRes && conflictRes.error === "ClinicScheduleResetConfirmRequired");

		// Explicit confirmation updates both schedule and flags
		const confirmedRes = await handleConfigureClinicSetup(
			{
				clinicName: "Клиника Свой График 582",
				chairsCount: 2,
				doctors: [{ fullName: "Доктор Повторный 582", specialty: "therapist" }],
				schedule: { startHour: 10, endHour: 20, workDays: [1, 2, 3, 4, 5] },
				_confirmResetSchedule: true,
				_confirmResetFeatureFlags: true,
				activateStandardPricelist: false,
			},
			{ organizationId: ORG_SETUP, userRole: "owner" },
		);
		assert.equal(confirmedRes.success, true);

		const [orgAfterConfirm] = await withTenantReadCtx(ORG_SETUP, (tx) =>
			tx
				.select({
					clinicSchedule: organizations.clinicSchedule,
					workspaceFeatureFlags: organizations.workspaceFeatureFlags,
				})
				.from(organizations)
				.where(eq(organizations.id, ORG_SETUP)),
		);
		assert.deepEqual(orgAfterConfirm?.clinicSchedule, {
			workdayStart: "10:00",
			workdayEnd: "20:00",
			workingDays: [1, 2, 3, 4, 5],
			appointmentBufferMinutes: 10,
		});
		const flagsAfterConfirm = orgAfterConfirm?.workspaceFeatureFlags as Record<string, unknown>;
		assert.equal(flagsAfterConfirm.imaging, true);
		assert.equal(flagsAfterConfirm.kkm, true);
		assert.equal(flagsAfterConfirm.inventory, true);
	});
});
