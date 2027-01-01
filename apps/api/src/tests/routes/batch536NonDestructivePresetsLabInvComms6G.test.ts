/**
 * batch536NonDestructivePresetsLabInvComms6G.test.ts
 *
 * Live PostgreSQL 18 6G verification suite for Batch536:
 * 1. Non-destructive clinic scale preset (4 active chairs, custom schedule, hasDentalLab=true,
 *    numberOfDoctors=6): default apply preserves chairs, schedule, modules, doctor count + returns warnings;
 *    deactivateExtraChairs=true without confirmResetExtraChairs -> 409 ExtraChairsConfirmRequired;
 *    with confirmResetExtraChairs=true -> deactivates extra chairs cleanly.
 * 2. Lab order insert: refuses silent patient duplicate creation by fullName without patientId;
 *    refuses random .limit(1) doctor selection in multi-chair clinics (allows only 1 active clinician);
 *    preserves priceKopecks for patient_fault warranty orders and lab_items.
 * 3. Lab order patch & batch patch: preserves priceKopecks/lab_items and accurate clinicalNotes for
 *    patient_fault; writes real actorName instead of hardcoded "Клиника".
 * 4. Lab order pay: blocks cash expense from "main" box without open shift (409 cash_shift_required),
 *    allows non-cash "account" box without shift, and serializes idempotency replay via advisory lock.
 * 5. Inventory: batch tracking / receiveBatch marks missing expirationDate as expirationUnknown=true
 *    (returns expirationDate: null in API/query without masking as +3 years); writeOffFefoExecution
 *    rejects unknown name typo without createIfMissing=true; storno clamps manual materials to netDeducted
 *    unless overrideReason is provided; shift-batch-deduct / quick-writeoff-package enforce max(500) & UUID visitId.
 * 6. Communications: channelRouter refuses cross-tenant env TELEGRAM_BOT_TOKEN fallback when >1 orgs exist
 *    and fails closed (ChannelSecretDecryptError) when TelegramTokenVault decrypt fails; dispatcherCore
 *    preserves cascade failure trail in receiptDetail; inboxMessageSender blocks revoked opt_out early (403).
 * 7. Payroll lab allocation: prioritizes exact tooth match over generic ortho/appointment fallback.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	clinics,
	communicationOutbox,
	communicationSettings,
	denteTelegramBotConfigs,
	inventoryItems,
	inventoryTransactions,
	labItems,
	labOrderEvents,
	labOrders,
	organizations,
	patientCommunicationConsents,
	patients,
	stockBatches,
	uisSmsChatQuotas,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { inventoryQuery } from "../../db/inventoryQuery.js";
import {
	applyClinicScalePresetInDbDetailed,
	ExtraChairsConfirmRequiredError,
} from "../../db/settings/clinicScalePresetQueries.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { executeLabOrderPatchTx } from "../../routes/lab/patchModules/labOrderPatchDb.js";
import { executeLabOrderPayment } from "../../routes/lab/paymentModules/labOrderPayDb.js";
import { batchTrackingRoutes } from "../../routes/inventory/batchTrackingRoutes.js";
import { registerBatchDeductionRoutes } from "../../routes/inventory/writeOffModules/writeOffBatchDeduction.js";
import {
	executeFefoBatchDeduction,
	InventoryItemNotMatchedError,
} from "../../routes/inventory/writeOffModules/writeOffFefoExecution.js";
import { handleStornoRequest } from "../../routes/inventory/storno/stornoOperationHandlers.js";
import { processSendMessage } from "../../routes/communicationRoutes/messagingRoutes/inboxMessageSender.js";
import {
	ChannelSecretDecryptError,
	resolveChannelCredentials,
} from "../../services/communications/channelRouter.js";
import {
	dispatchDueMessages,
	enqueueMessage,
} from "../../services/communications/dispatch/dispatcherCore.js";
import { buildPayrollServicesAndAllocateLabOrders } from "../../routes/payrollModules/payrollLabAllocation.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch536Safety6G-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const OWNER_A = fixtureUuid(NS, 10);
const DOCTOR_A1 = fixtureUuid(NS, 11);
const DOCTOR_A2 = fixtureUuid(NS, 12);
const DOCTOR_B1 = fixtureUuid(NS, 13);
const PATIENT_A = fixtureUuid(NS, 20);
const PATIENT_B = fixtureUuid(NS, 21);
const CHAIR_1 = fixtureUuid(NS, 30);
const CHAIR_2 = fixtureUuid(NS, 31);
const CHAIR_3 = fixtureUuid(NS, 32);
const CHAIR_4 = fixtureUuid(NS, 33);
const MAIN_BOX_A = fixtureUuid(NS, 40);
const ACCOUNT_BOX_A = fixtureUuid(NS, 41);
const ITEM_EXP_A = fixtureUuid(NS, 50);
const ITEM_STORNO_A = fixtureUuid(NS, 51);
const VISIT_STORNO_A = fixtureUuid(NS, 52);

describe("Batch536 P0: Non-destructive scale presets + Audit37-RO lab/inventory/comms/payroll safety", () => {
	let app: FastifyInstance;
	let ownerAToken: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch536 A",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "07:30",
					workdayEnd: "22:00",
					workingDays: [0, 1, 2, 3, 4, 5, 6],
					appointmentBufferMinutes: 5,
					defaultVisitMinutes: 20,
				},
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					hasDentalLab: true,
					hasOrthodontics: true,
					hasInventoryModule: true,
					numberOfDoctors: 6,
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал A 536",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец A 536", role: "owner", isActive: true },
				{ id: DOCTOR_A1, organizationId: ORG_A, fullName: "Врач Первый A", role: "doctor", isActive: true },
				{ id: DOCTOR_A2, organizationId: ORG_A, fullName: "Врач Второй A", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент A 536",
				phone: "+79001112233",
				status: "active",
			});
			await tx.insert((await import("../../db/schema.js")).chairs).values([
				{ id: CHAIR_1, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 1", isActive: true },
				{ id: CHAIR_2, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 2", isActive: true },
				{ id: CHAIR_3, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 3", isActive: true },
				{ id: CHAIR_4, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 4", isActive: true },
			]);
			await tx.insert(cashBoxes).values([
				{
					id: MAIN_BOX_A,
					organizationId: ORG_A,
					name: "Основная касса A",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 5_000_000n,
				},
				{
					id: ACCOUNT_BOX_A,
					organizationId: ORG_A,
					name: "Расчётный счёт A",
					type: "account",
					isMain: false,
					isCashless: true,
					balanceKopecks: 5_000_000n,
				},
			]);
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_EXP_A,
					organizationId: ORG_A,
					name: "Композит без срока 536",
					unit: "шт",
					stockQuantity: "0",
					currentQty: "0",
					unitCostKopecks: 100_000n,
					pricePerUnitKopecks: 100_000n,
				},
				{
					id: ITEM_STORNO_A,
					organizationId: ORG_A,
					name: "Цемент для сторно 536",
					unit: "шт",
					stockQuantity: "8",
					currentQty: "8",
					unitCostKopecks: 50_000n,
					pricePerUnitKopecks: 50_000n,
				},
			]);
			await tx.insert(inventoryTransactions).values({
				organizationId: ORG_A,
				itemId: ITEM_STORNO_A,
				inventoryItemId: ITEM_STORNO_A,
				visitId: VISIT_STORNO_A,
				transactionType: "treatment_consumable",
				qty: "-2",
				quantityChanged: "-2",
				unitCostKopecks: 50_000n,
				notes: "Списание 2 ед. под визит",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Batch536 B (Solo)",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал B 536",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_B1,
				organizationId: ORG_B,
				fullName: "Единственный Врач B",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент B 536",
				phone: "+79004445566",
				status: "active",
			});
		});

		app = createTenantTestApp();
		registerClinicProfileRoutes(app);
		await app.register(batchTrackingRoutes, { prefix: "/api/inventory" });
		await app.register(registerBatchDeductionRoutes, { prefix: "/api/inventory" });
		app.post("/test-storno", async (request, reply) =>
			handleStornoRequest(ORG_A, request.body, request, reply),
		);
		await app.ready();

		ownerAToken = signToken(
			{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
			authTokenSecret(),
		);
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. scale-preset preserves 4 chairs, custom schedule, hasDentalLab and doctor count by default; 409 when deactivateExtraChairs=true without confirm", async () => {
		const defaultRes = await app.inject({
			method: "PATCH",
			url: "/api/settings/clinic/scale-preset",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: { preset: "solo_doctor" },
		});
		assert.equal(defaultRes.statusCode, 200, defaultRes.body);
		const body = defaultRes.json<{
			profile: {
				mode: string;
				defaultVisitMinutes: number;
				scheduleDefaults: { workdayStart: string; workdayEnd: string; workingDays: number[]; appointmentBufferMinutes: number };
			};
			chairs: Array<{ id: string; active: boolean }>;
			presetWarnings: string[];
			preservedExtraChairs: Array<{ id: string; name: string }>;
			preservedSchedule: boolean;
			preservedModules: string[];
		}>();
		assert.equal(body.chairs.filter((c) => c.active).length, 4, "4 active chairs must survive default preset switch");
		assert.equal(body.preservedExtraChairs.length, 3);
		assert.equal(body.preservedSchedule, true);
		assert.equal(body.profile.scheduleDefaults.workdayStart, "07:30");
		assert.equal(body.profile.scheduleDefaults.workdayEnd, "22:00");
		assert.equal(body.profile.defaultVisitMinutes, 20);
		assert.ok(body.preservedModules.includes("hasDentalLab"));
		assert.ok(body.preservedModules.includes("hasOrthodontics"));
		assert.ok(body.presetWarnings.length >= 2);

		const [orgAfterDefault] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ flags: organizations.workspaceFeatureFlags })
				.from(organizations)
				.where(eq(organizations.id, ORG_A)),
		);
		const flags = orgAfterDefault?.flags as Record<string, unknown>;
		assert.equal(flags.hasDentalLab, true);
		assert.equal(flags.hasOrthodontics, true);
		assert.equal(flags.numberOfDoctors, 6);

		// deactivateExtraChairs=true without confirmResetExtraChairs -> 409 ExtraChairsConfirmRequired
		const conflictRes = await app.inject({
			method: "PATCH",
			url: "/api/settings/clinic/scale-preset",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: { preset: "solo_doctor", deactivateExtraChairs: true },
		});
		assert.equal(conflictRes.statusCode, 409, conflictRes.body);
		const conflictBody = conflictRes.json<{
			error: string;
			activeChairsCount: number;
			targetChairLimit: number;
			extraChairs: Array<{ id: string; name: string }>;
		}>();
		assert.equal(conflictBody.error, "ExtraChairsConfirmRequired");
		assert.equal(conflictBody.activeChairsCount, 4);
		assert.equal(conflictBody.targetChairLimit, 1);
		assert.equal(conflictBody.extraChairs.length, 3);

		// Direct DB check throws ExtraChairsConfirmRequiredError
		await assert.rejects(
			() =>
				applyClinicScalePresetInDbDetailed(ORG_A, "solo_doctor", {
					deactivateExtraChairs: true,
					confirmResetExtraChairs: false,
				}),
			ExtraChairsConfirmRequiredError,
		);

		// Explicit confirmResetExtraChairs=true with deactivateExtraChairs=true deactivates extra chairs
		const confirmedRes = await applyClinicScalePresetInDbDetailed(ORG_A, "solo_doctor", {
			deactivateExtraChairs: true,
			confirmResetExtraChairs: true,
		});
		assert.equal(confirmedRes.settings.chairs.filter((c) => c.active).length, 1);
	});

	it("2. labOrderInsertDb refuses silent patient creation by fullName, refuses .limit(1) doctor pick in multi-chair, allows solo clinician, preserves patient_fault price", async () => {
		const dupName = `Несуществующий Тёзка ${Date.now()}`;
		const noPatient = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientName: dupName,
				doctorId: DOCTOR_A1,
				toothFdi: "11",
				material: "Диоксид циркония",
			}),
		);
		assert.equal(noPatient.kind, "patient_not_found");
		const createdPatients = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(patients).where(and(eq(patients.organizationId, ORG_A), eq(patients.fullName, dupName))),
		);
		assert.equal(createdPatients.length, 0);

		// Multi-chair (ORG_A has 3 active clinicians) without doctorId -> doctor_not_found
		const multiNoDoc = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A,
				toothFdi: "12",
				material: "E-max",
			}),
		);
		assert.equal(multiNoDoc.kind, "doctor_not_found");

		// Solo clinic (ORG_B has exactly 1 active clinician) -> auto-selects DOCTOR_B1
		const soloOk = await withTenantWriteCtx(ORG_B, (tx) =>
			insertLabOrderInDb(tx, ORG_B, {
				patientId: PATIENT_B,
				toothFdi: "12",
				material: "E-max",
			}),
		);
		assert.equal(soloOk.kind, "ok");
		assert.equal(soloOk.order.doctorId, DOCTOR_B1);

		// patient_fault warranty preserves patient priceKopecks and lab_items priceKopecks
		const pfOrder = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A,
				doctorId: DOCTOR_A1,
				isWarranty: true,
				warrantyLiabilityType: "patient_fault",
				priceKopecks: 2_500_000,
				labCostKopecks: 800_000,
				items: [
					{
						toothFdi: 16,
						restorationType: "crown",
						material: "zirconia",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A2",
						priceKopecks: 2_500_000,
					},
				],
			}),
		);
		assert.equal(pfOrder.kind, "ok");
		assert.equal(pfOrder.order.priceKopecks, 2_500_000);
		assert.ok(String(pfOrder.order.clinicalNotes).includes("вине пациента"));

		const [pfItem] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labItems).where(and(eq(labItems.organizationId, ORG_A), eq(labItems.labOrderId, pfOrder.order.id))),
		);
		assert.equal(pfItem?.priceKopecks, 2_500_000n);
	});

	it("3. labOrderPatchDb preserves patient_fault pricing/text and writes real actorName instead of 'Клиника'", async () => {
		const orderRes = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A,
				doctorId: DOCTOR_A1,
				priceKopecks: 1_900_000,
				labCostKopecks: 600_000,
				items: [
					{
						toothFdi: 21,
						restorationType: "crown",
						material: "emax",
						shadeSystem: "VITA_CLASSICAL",
						shadeFinal: "A1",
						priceKopecks: 1_900_000,
					},
				],
			}),
		);
		assert.equal(orderRes.kind, "ok");

		const patchRes = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(
				tx,
				ORG_A,
				orderRes.order.id,
				{
					isWarranty: true,
					warrantyLiabilityType: "patient_fault",
					remakeReason: "Скол при ударе",
				},
				"refitting",
				undefined,
				{ userId: DOCTOR_A1, fullName: "Д-р Первый Тест" },
			),
		);
		assert.equal(patchRes.kind, "ok");
		assert.equal(patchRes.updated.priceKopecks, 1_900_000n);
		assert.ok(patchRes.updated.clinicalNotes?.includes("вине пациента"));
		assert.equal(patchRes.updated.clinicalNotes?.includes("0 ₽ пациенту"), false);

		const [itemRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labItems).where(and(eq(labItems.organizationId, ORG_A), eq(labItems.labOrderId, orderRes.order.id))),
		);
		assert.equal(itemRow?.priceKopecks, 1_900_000n);

		const [eventRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(labOrderEvents).where(and(eq(labOrderEvents.organizationId, ORG_A), eq(labOrderEvents.labOrderId, orderRes.order.id))),
		);
		assert.equal(eventRow?.actorName, "Д-р Первый Тест");
		assert.equal(eventRow?.actorId, DOCTOR_A1);
		assert.notEqual(eventRow?.actorName, "Клиника");
	});

	it("4. labOrderPayDb blocks main cash expense without open shift (cash_shift_required) and allows account box", async () => {
		const orderRes = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A,
				doctorId: DOCTOR_A1,
				priceKopecks: 2_000_000,
				labCostKopecks: 500_000,
			}),
		);
		assert.equal(orderRes.kind, "ok");

		const mainRes = await executeLabOrderPayment(ORG_A, orderRes.order.id, {
			cashBoxId: MAIN_BOX_A,
			amountKopecks: 500_000,
		});
		assert.equal(mainRes.kind, "cash_shift_required");

		const accRes = await executeLabOrderPayment(ORG_A, orderRes.order.id, {
			cashBoxId: ACCOUNT_BOX_A,
			amountKopecks: 500_000,
			idempotencyKey: "11111111-2222-7333-8444-555555555536",
		});
		assert.equal(accRes.kind, "ok");

		const replayRes = await executeLabOrderPayment(ORG_A, orderRes.order.id, {
			cashBoxId: ACCOUNT_BOX_A,
			amountKopecks: 500_000,
			idempotencyKey: "11111111-2222-7333-8444-555555555536",
		});
		assert.equal(replayRes.kind, "ok");
		assert.equal(replayRes.isReplay, true);
	});

	it("5. Inventory: expirationUnknown honesty, no silent typo card creation, storno clamped to netDeducted, max(500) & UUID visitId", async () => {
		// receive-batch without expirationDate flags expirationUnknown=true and exposes expirationDate: null
		const recvRes = await app.inject({
			method: "POST",
			url: "/api/inventory/receive-batch",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: {
				inventoryItemId: ITEM_EXP_A,
				quantity: 5,
			},
		});
		assert.equal(recvRes.statusCode, 201, recvRes.body);
		const recvBody = recvRes.json<{ expirationUnknown: boolean; batch: { id: string; expirationDate: string | null; expirationUnknown: boolean } }>();
		assert.equal(recvBody.expirationUnknown, true);
		assert.equal(recvBody.batch.expirationUnknown, true);
		assert.equal(recvBody.batch.expirationDate, null);

		const batches = await inventoryQuery.getStockBatches(ORG_A, { itemId: ITEM_EXP_A });
		const foundBatch = batches.find((b) => b.id === recvBody.batch.id);
		assert.equal(foundBatch?.expirationUnknown, true);
		assert.equal(foundBatch?.expirationDate, null);

		// Typo name without createIfMissing -> InventoryItemNotMatchedError
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await assert.rejects(
				() =>
					executeFefoBatchDeduction(tx, {
						organizationId: ORG_A,
						effectiveUserId: OWNER_A,
						items: [{ name: "Опечатка Композзит 536", quantity: 1 }],
					}),
				InventoryItemNotMatchedError,
			);
		});

		// Manual storno > netDeducted (2) rejected 409 without overrideReason
		const overStornoRes = await app.inject({
			method: "POST",
			url: "/test-storno",
			payload: {
				visitId: VISIT_STORNO_A,
				items: [{ inventoryItemId: ITEM_STORNO_A, quantity: 5 }],
			},
		});
		assert.equal(overStornoRes.statusCode, 409, overStornoRes.body);
		assert.equal(overStornoRes.json<{ error: string }>().error, "StornoExceedsDeducted");

		// Valid storno within netDeducted succeeds
		const okStornoRes = await app.inject({
			method: "POST",
			url: "/test-storno",
			payload: {
				visitId: VISIT_STORNO_A,
				items: [{ inventoryItemId: ITEM_STORNO_A, quantity: 1 }],
			},
		});
		assert.equal(okStornoRes.statusCode, 200, okStornoRes.body);

		// quantityMultiplier > 500 rejected 400
		const bigMultRes = await app.inject({
			method: "POST",
			url: "/api/inventory/quick-writeoff-package",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: { packageId: "anesthesia", quantityMultiplier: 99999 },
		});
		assert.equal(bigMultRes.statusCode, 400, bigMultRes.body);

		// Non-UUID visitId in shift-batch-deduct rejected 400
		const badVisitRes = await app.inject({
			method: "POST",
			url: "/api/inventory/shift-batch-deduct",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken },
			payload: { visitId: "not-a-uuid", services: [{ serviceId: "svc-1", quantity: 1 }] },
		});
		assert.equal(badVisitRes.statusCode, 400, badVisitRes.body);
	});

	it("6. Communications: blocks cross-tenant env TELEGRAM_BOT_TOKEN, fails closed on vault decrypt error, preserves cascade detail, enforces opt_out early", async () => {
		const creds = await resolveChannelCredentials(ORG_A, {
			...process.env,
			TELEGRAM_BOT_TOKEN: "999999:ForeignEnvBotTokenShouldNotLeak",
		});
		assert.equal(creds.telegramBotToken, null, "Must refuse global env TELEGRAM_BOT_TOKEN when >1 orgs exist");

		// Corrupted tokenSecretRef in denteTelegramBotConfigs -> ChannelSecretDecryptError (no env fallback)
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.delete(denteTelegramBotConfigs)
				.where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
			await tx.insert(denteTelegramBotConfigs).values({
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				botConfigId: "default",
				mode: "clinic_owned_bot",
				tokenSecretRef: "enc:v1:corrupted:invalid:payload",
				isActive: true,
			});
		});
		await assert.rejects(
			() =>
				resolveChannelCredentials(ORG_A, {
					...process.env,
					TELEGRAM_BOT_TOKEN: "999999:ForeignEnvBotTokenShouldNotLeak",
				}),
			ChannelSecretDecryptError,
		);

		// Disable corrupted bot and verify cascade receiptDetail + opt_out guard
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(denteTelegramBotConfigs)
				.set({ mode: "disabled", isActive: false, tokenSecretRef: null })
				.where(eq(denteTelegramBotConfigs.organizationId, ORG_A));
			await tx
				.insert(communicationSettings)
				.values({
					organizationId: ORG_A,
					timezone: "Europe/Moscow",
					channelFallbackJson: '["telegram","sms"]',
				})
				.onConflictDoUpdate({
					target: communicationSettings.organizationId,
					set: { channelFallbackJson: '["telegram","sms"]' },
				});
			await tx
				.insert(uisSmsChatQuotas)
				.values({
					organizationId: ORG_A,
					monthYear: "2026-10-06",
					smsSentCount: 0,
					smsQuotaLimit: 100,
				})
				.onConflictDoNothing();
			await tx
				.insert(patientCommunicationConsents)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A,
					channel: "sms",
					scope: "service",
					state: "granted",
					source: "test",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientCommunicationConsents)
				.values({
					organizationId: ORG_A,
					patientId: PATIENT_A,
					channel: "sms",
					scope: "marketing",
					state: "revoked",
					source: "test_opt_out",
				})
				.onConflictDoNothing();
		});

		const prevSmsProvider = process.env.DENTE_SMS_PROVIDER;
		const prevSmsUser = process.env.DENTE_SMS_LOGIN;
		const prevSmsPass = process.env.DENTE_SMS_PASSWORD;
		process.env.DENTE_SMS_PROVIDER = "smsc";
		process.env.DENTE_SMS_LOGIN = "test-login";
		process.env.DENTE_SMS_PASSWORD = "test-password";
		try {
			const dayNow = new Date("2026-10-06T10:00:00.000Z");
			const enq = await enqueueMessage({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				channel: "telegram",
				intent: "appointment_confirmation",
				scope: "service",
				recipientAddress: "123456",
				body: "Напоминаем о приёме завтра.",
				dedupeKey: "b536:cascade:detail",
				scheduledAt: dayNow,
			});
			assert.equal(enq.ok, true);
			await dispatchDueMessages({ organizationId: ORG_A, now: dayNow });

			const [cascaded] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ channel: communicationOutbox.channel, receiptDetail: communicationOutbox.receiptDetail })
					.from(communicationOutbox)
					.where(and(eq(communicationOutbox.organizationId, ORG_A), eq(communicationOutbox.dedupeKey, "b536:cascade:detail"))),
			);
			assert.equal(cascaded?.channel, "sms");
			assert.ok(cascaded?.receiptDetail?.includes("telegram:"));
			assert.ok(cascaded?.receiptDetail?.includes("-> sms"));
		} finally {
			if (prevSmsProvider !== undefined) process.env.DENTE_SMS_PROVIDER = prevSmsProvider;
			else delete process.env.DENTE_SMS_PROVIDER;
			if (prevSmsUser !== undefined) process.env.DENTE_SMS_LOGIN = prevSmsUser;
			else delete process.env.DENTE_SMS_LOGIN;
			if (prevSmsPass !== undefined) process.env.DENTE_SMS_PASSWORD = prevSmsPass;
			else delete process.env.DENTE_SMS_PASSWORD;
		}

		// Revoked marketing consent blocks manual inbox message early with 403 ConsentRequired
		const blockedMsg = await processSendMessage(ORG_A, PATIENT_A, {
			message: "Специальное предложение на чистку",
			channel: "sms",
			intent: "general",
			scope: "marketing",
		});
		assert.equal(blockedMsg.success, false);
		assert.equal(blockedMsg.status, 403);
		assert.equal(blockedMsg.error, "ConsentRequired");
	});

	it("7. payrollLabAllocation prioritizes exact tooth match over generic ortho fallback", () => {
		const allocated = buildPayrollServicesAndAllocateLabOrders({
			treats: [
				{
					id: "t-36",
					visitId: "v-1",
					toothCode: "36",
					priceKopecks: 1_000_000n,
					unitPriceKopecks: 1_000_000n,
					discountKopecks: 0n,
					quantity: "1",
					title: "Пломба 36",
					category: "therapy",
					specialty: "therapist",
					code: "T-36",
					order804nCode: null,
				},
				{
					id: "t-11",
					visitId: "v-2",
					toothCode: "11",
					priceKopecks: 1_500_000n,
					unitPriceKopecks: 1_500_000n,
					discountKopecks: 0n,
					quantity: "1",
					title: "Коронка 11",
					category: "orthopedics",
					specialty: "orthopedist",
					code: "O-11",
					order804nCode: null,
				},
			],
			appts: [
				{ id: "a-1", patientId: "p-1", status: "completed", startsAt: new Date("2026-06-10T10:00:00Z"), patientName: "Пац", cardNumber: "1" },
				{ id: "a-2", patientId: "p-1", status: "completed", startsAt: new Date("2026-06-11T10:00:00Z"), patientName: "Пац", cardNumber: "1" },
			],
			visitToAppt: new Map([["v-1", "a-1"], ["v-2", "a-2"]]),
			totalGrossByVisit: new Map([["v-1", 1_000_000], ["v-2", 1_500_000]]),
			paidKopByVisit: new Map([["v-1", 1_000_000], ["v-2", 1_500_000]]),
			remainingPaidKopByVisit: new Map([["v-1", 1_000_000], ["v-2", 1_500_000]]),
			fiscalReceiptByVisit: new Map(),
			trackedLabOrders: [
				{ id: "lo-generic", patientId: "p-1", toothFdi: null, appointmentId: null, treatmentPlanId: null, remainingCostKop: 500_000 },
				{ id: "lo-11", patientId: "p-1", toothFdi: "11", appointmentId: null, treatmentPlanId: null, remainingCostKop: 400_000 },
				{ id: "lo-36", patientId: "p-1", toothFdi: "36", appointmentId: null, treatmentPlanId: null, remainingCostKop: 250_000 },
			],
			matCostByTreatmentId: new Map(),
			resolvedDocId: "doc-1",
			fromStr: "2026-06-01",
			toStr: "2026-06-30",
			clinicTimeZone: "Europe/Moscow",
		});

		const order36 = allocated.orders.find((o) => o.id === "t-36");
		const order11 = allocated.orders.find((o) => o.id === "t-11");
		const balanceRow = allocated.orders.find((o) => o.orderNumber === "ЗТЛ-БАЛАНС");
		assert.equal(order36?.labCostKopecks, 250_000, "Tooth 36 must get exact tooth order lo-36!");
		assert.equal(order11?.labCostKopecks, 900_000, "Ortho 11 gets lo-11 (400k) plus remaining lo-generic (500k)!");
		assert.equal(balanceRow, undefined);
		assert.equal(allocated.unallocatedLabKop, 0);
	});
});
