/**
 * batch524SyncReconcilePortalConsentPep6G.test.ts
 *
 * Real PostgreSQL 18 6G suite for Batch524 (Audit36-RO P0 fixes):
 * 1. `POST /api/sync/reconcile` rejects unbounded refund without `parentPaymentId`/`invoiceId`
 *    (`REFUND_REFERENCE_REQUIRED`), defers valid refund safely to `status: "planned"` + `cashbox_offline_review`,
 *    and routes offline `payment` through canonical `processCashboxPayment` (no direct ledger bypass).
 * 2. `POST /api/sync/reconcile` and `SyncAdministrativeHandlers.handleInvoiceMutation` reject
 *    client-injected `status: "paid"` / `"partially_paid"` / `"refunded"` (`INVALID_INVOICE_STATUS`).
 * 3. `PgOfflineReconcilerStore.loadTreatmentPlan` filters `sync_tombstones` by candidate IDs (zero unbounded scan)
 *    and `OfflineMergeReconcilerService` blocks child `visit_diary` for tombstoned `visit` and composite
 *    `patientId:tooth` `odontogram_state` for tombstoned `patient`.
 * 4. HLC clock skew guard: `+2 days` and `+59s` future timestamps NEVER poison `tooth_states.updated_at`
 *    or `sync_entity_vectors` into the future, and cannot overwrite a fresh server implant with `extracted`.
 * 5. `SyncAdministrativeHandlers`: non-UUID `entityId` insert writes vector under the real inserted UUID
 *    and ignores client-spoofed `mutation.authorUserId`.
 * 6. `portalDocumentsRoutes`:
 *    - `POST /api/portal/consents/:consentId/sign` rejects unknown `consentId` (`400`), rejects remote
 *      `touch_screen` / bare `portal_pep` (`403 RemoteOtpRequired`), verifies real SMS OTP, writes HTML
 *      snapshot so `GET /api/portal/documents/:documentId/html` returns `200`, and `GET /consents`
 *      does NOT fabricate `"127.0.0.1"` when `ipAddress` is missing.
 *    - `POST /api/portal/treatment-plans/:planId/request-pep` issues a real 6-digit SMS OTP,
 *      `POST /api/portal/treatment-plans/:planId/approve` rejects fake `"ПЭП-..."` (`400 InvalidPepCode`)
 *      and accepts the real 6-digit code (`200 Approved`).
 *    - `GET /api/portal/me` exposes real `clinicInfo.currencyCode` from `organizations`.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	clinicalTasks,
	organizations,
	patientInvoices,
	patients,
	payments,
	syncEntityVectors,
	syncTombstones,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { registerSyncRoutes } from "../../routes/sync/index.js";
import { OfflineMergeReconcilerService } from "../../services/sync/offlineMergeReconcilerService.js";
import { PgOfflineReconcilerStore } from "../../services/sync/pgOfflineReconcilerStore.js";
import { SyncAdministrativeHandlers } from "../../services/sync/syncGateway/syncAdministrativeHandlers.js";
import { SyncClinicalHandlers } from "../../services/sync/syncGateway/syncClinicalHandlers.js";
import { SyncQueueManager } from "../../services/sync/syncGateway/syncQueueManager.js";
import {
	buildOdontogramVector,
	resolveAppointmentStatusConflict,
	resolveOdontogramToothConflict,
} from "../../services/sync/syncGateway/syncConflictResolver.js";
import { issuePepSmsOtpInTx } from "../../routes/documents/pepOtpCore.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch524SyncReconcilePortalConsentPep6G_${Date.now()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 10);
const PLAN_ID = fixtureUuid(NS, 20);
const INVOICE_PAID_ID = fixtureUuid(NS, 30);
const INVOICE_OPEN_ID = fixtureUuid(NS, 31);
const PARENT_PAYMENT_ID = fixtureUuid(NS, 40);
const VISIT_ID = fixtureUuid(NS, 50);
const DELETED_VISIT_ID = fixtureUuid(NS, 51);
const DELETED_PATIENT_ID = fixtureUuid(NS, 52);
const PLAN_ITEM_ID = fixtureUuid(NS, 60);
const OTHER_ITEM_TOMB_ID = fixtureUuid(NS, 61);
const SPOOFED_AUTHOR_ID = fixtureUuid(NS, 99);
const PATIENT_PHONE = "+7 913 524-00-01";
const TEST_SECRET = "batch524-test-auth-secret-minimum-32-chars-ok!";

describe("Batch524 6G (PG18): Reconcile Cashbox/Refund, Status Injection, HLC Future Poison, Tombstones & Portal PEP/HTML", () => {
	let portalApp: FastifyInstance;
	let syncApp: FastifyInstance;
	let portalToken = "";
	let staffToken = "";
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		const sessionId = generateUuidV7();
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Стоматология Batch524",
				inn: "7705240001",
				currencyCode: "RUB",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Batch524",
				address: "ул. Клиническая, 24",
				phone: "+7 495 524-00-24",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: OWNER_ID,
				organizationId: ORG_ID,
				fullName: "Врач Владелец B524",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
				currentSessionId: sessionId,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_ID,
					organizationId: ORG_ID,
					homeClinicId: CLINIC_ID,
					fullName: "Пациентов Тест B524",
					phone: PATIENT_PHONE,
					status: "active",
					administrativeProfile: {
						consentSignatures: {
							ids_anesthesia: {
								consentId: "ids_anesthesia",
								signatureMethod: "sms_otp",
								signedAtIso: "2026-12-01T10:00:00.000Z",
								integrityHash: "a".repeat(64),
							},
						},
					},
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				name: "План лечения B524",
				title: "Комплексное лечение",
				status: "Active",
				totalPriceKopecks: 20_000_000n,
				totalPrice: "200000.00",
			});
			await tx.insert(treatmentItems).values({
				id: PLAN_ITEM_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				treatmentPlanId: PLAN_ID,
				title: "Пломба 36",
				quantity: "1",
				priceKopecks: 500_000n,
				unitPriceKopecks: 500_000n,
			});
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
			});
			await tx.insert(patientInvoices).values([
				{
					id: INVOICE_PAID_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					totalPriceKopecks: 300_000n,
					status: "paid",
				},
				{
					id: INVOICE_OPEN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					totalPriceKopecks: 450_000n,
					status: "issued",
				},
			]);
			await tx.insert(payments).values({
				id: PARENT_PAYMENT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceId: INVOICE_PAID_ID,
				amountKopecks: 300_000n,
				method: "card",
				status: "paid",
			});
			await tx.insert(syncTombstones).values([
				{
					organizationId: ORG_ID,
					entityKind: "visit",
					entityId: DELETED_VISIT_ID,
					hlcTs: "2026-12-01T00:00:00.000Z",
				},
				{
					organizationId: ORG_ID,
					entityKind: "patient",
					entityId: DELETED_PATIENT_ID,
					hlcTs: "2026-12-01T00:00:00.000Z",
				},
				{
					organizationId: ORG_ID,
					entityKind: "treatment_item",
					entityId: OTHER_ITEM_TOMB_ID,
					hlcTs: "2026-12-01T00:00:00.000Z",
				},
			]);
		});

		portalToken = signToken(
			{ sub: PATIENT_ID, organizationId: ORG_ID, kind: "portal" },
			requireAuthTokenSecret(),
			3600,
		);
		staffToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				role: "owner",
				sessionId,
				fullName: "Врач Владелец B524",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			requireAuthTokenSecret(),
			3600,
		);

		portalApp = Fastify({ logger: false });
		await portalApp.register(portalRoutes, { prefix: "/api/portal" });
		await portalApp.ready();

		syncApp = await createIdempotentTenantTestApp();
		await registerSyncRoutes(syncApp);
		await syncApp.ready();
	});

	after(async () => {
		await portalApp?.close();
		await syncApp?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const k of Object.keys(process.env)) {
			if (!(k in originalEnv)) Reflect.deleteProperty(process.env, k);
		}
		Object.assign(process.env, originalEnv);
	});

	test("1. POST /api/sync/reconcile blocks unbounded refund, defers valid refund to planned + task, and blocks status='paid' injection", async () => {
		const unboundRefundKey = generateUuidV7(1_760_524_000_001);
		const validRefundKey = generateUuidV7(1_760_524_000_002);
		const overRefundKey = generateUuidV7(1_760_524_000_003);
		const injectedInvId = fixtureUuid(NS, 70);
		const injectedInvKey = generateUuidV7(1_760_524_000_004);
		const badMethodPayKey = generateUuidV7(1_760_524_000_005);
		const validPayKey = generateUuidV7(1_760_524_000_006);

		const res = await syncApp.inject({
			method: "POST",
			url: "/api/sync/reconcile",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				mutations: [
					{
						mutationId: "m-unbound-refund",
						idempotencyKey: unboundRefundKey,
						entityKind: "refund",
						entityId: "tmp_ref_unbound",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							amountKopecks: 99_999_900,
							method: "cash",
						},
					},
					{
						mutationId: "m-over-refund",
						idempotencyKey: overRefundKey,
						entityKind: "refund",
						entityId: "tmp_ref_over",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							parentPaymentId: PARENT_PAYMENT_ID,
							amountKopecks: 350_000,
							method: "card",
						},
					},
					{
						mutationId: "m-valid-refund",
						idempotencyKey: validRefundKey,
						entityKind: "refund",
						entityId: "tmp_ref_ok",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							parentPaymentId: PARENT_PAYMENT_ID,
							invoiceId: INVOICE_PAID_ID,
							amountKopecks: 100_000,
							method: "card",
						},
					},
					{
						mutationId: "m-stacked-over-refund",
						idempotencyKey: generateUuidV7(1_760_524_000_007),
						entityKind: "refund",
						entityId: "tmp_ref_stack",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							parentPaymentId: PARENT_PAYMENT_ID,
							invoiceId: INVOICE_PAID_ID,
							amountKopecks: 250_000,
							method: "card",
						},
					},
					{
						mutationId: "m-paid-invoice-injection",
						idempotencyKey: injectedInvKey,
						entityKind: "patient_invoice",
						entityId: injectedInvId,
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							totalPriceKopecks: 900_000,
							status: "paid",
						},
					},
					{
						mutationId: "m-valid-payment",
						idempotencyKey: validPayKey,
						entityKind: "payment",
						entityId: "tmp_pay_cashbox",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							invoiceId: INVOICE_OPEN_ID,
							amountKopecks: 450_000,
							method: "card",
						},
					},
					{
						mutationId: "m-bad-deposit",
						idempotencyKey: badMethodPayKey,
						entityKind: "payment",
						entityId: "tmp_pay_dep",
						action: "create",
						payload: {
							patientId: PATIENT_ID,
							amountKopecks: 200_000,
							method: "deposit",
						},
					},
				],
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			results: Array<{
				mutationId: string;
				status: string;
				quarantineReasonCode?: string;
				resolvedEntityId: string;
			}>;
		}>();
		const byId = new Map(body.results.map((r) => [r.mutationId, r]));

		assert.equal(byId.get("m-unbound-refund")?.status, "quarantined");
		assert.equal(byId.get("m-unbound-refund")?.quarantineReasonCode, "REFUND_REFERENCE_REQUIRED");
		assert.equal(byId.get("m-over-refund")?.status, "quarantined");
		assert.equal(byId.get("m-over-refund")?.quarantineReasonCode, "REFUND_EXCEEDS_ORIGINAL_PAYMENT");
		assert.equal(byId.get("m-paid-invoice-injection")?.status, "quarantined");
		assert.equal(byId.get("m-paid-invoice-injection")?.quarantineReasonCode, "INVALID_INVOICE_STATUS");
		assert.equal(byId.get("m-valid-refund")?.status, "applied");
		assert.equal(byId.get("m-stacked-over-refund")?.status, "quarantined");
		assert.equal(byId.get("m-stacked-over-refund")?.quarantineReasonCode, "REFUND_EXCEEDS_ORIGINAL_PAYMENT");
		assert.equal(byId.get("m-valid-payment")?.status, "applied");
		assert.equal(byId.get("m-bad-deposit")?.status, "applied");

		const validRefundRowId = byId.get("m-valid-refund")?.resolvedEntityId ?? "";
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [refRow] = await tx
				.select({ status: payments.status })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_ID), eq(payments.id, validRefundRowId)));
			assert.equal(refRow?.status, "planned", "Offline refund MUST defer to planned");

			const [invRow] = await tx
				.select({ status: patientInvoices.status })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.id, INVOICE_OPEN_ID)));
			assert.equal(invRow?.status, "paid", "Canonical processCashboxPayment must settle invoice");

			const [injectedRow] = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_ID), eq(patientInvoices.id, injectedInvId)));
			assert.equal(injectedRow, undefined, "Injected paid invoice must not be inserted");

			const reviewTasks = await tx
				.select({ id: clinicalTasks.id })
				.from(clinicalTasks)
				.where(
					and(
						eq(clinicalTasks.organizationId, ORG_ID),
						eq(clinicalTasks.taskType, "cashbox_offline_review"),
					),
				);
			assert.ok(reviewTasks.length >= 2, "Deferred refund and deposit must create cashbox review tasks");
		});
	});

	test("2. SyncAdministrativeHandlers rejects status='paid', syncs non-UUID vector ID, ignores spoofed authorUserId", async () => {
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			const invRes = await SyncAdministrativeHandlers.handleInvoiceMutation(tx, ORG_ID, {
				mutationId: generateUuidV7(),
				idempotencyKey: generateUuidV7(),
				payloadHash: computePayloadHash({ patientId: PATIENT_ID, totalPriceKopecks: 10_000, status: "paid" }),
				entityKind: "patient_invoice",
				entityId: fixtureUuid(NS, 75),
				action: "create",
				payload: { patientId: PATIENT_ID, totalPriceKopecks: 10_000, status: "paid" },
				updatedAt: new Date().toISOString(),
			});
			assert.equal(invRes.status, "rejected");
			assert.equal(invRes.entity.errorCode, "INVALID_INVOICE_STATUS");

			const patRes = await SyncAdministrativeHandlers.handlePatientMutation(
				tx,
				ORG_ID,
				{
					mutationId: generateUuidV7(),
					idempotencyKey: generateUuidV7(),
					payloadHash: computePayloadHash({ fullName: "НонЮуид Пациент" }),
					entityKind: "patient",
					entityId: "non-uuid-client-temp",
					action: "create",
					authorUserId: SPOOFED_AUTHOR_ID,
					payload: { fullName: "НонЮуид Пациент" },
					updatedAt: new Date().toISOString(),
				},
				"client-b524",
				undefined,
			);
			assert.equal(patRes.status, "applied");
			const insertedPatId = String(patRes.entity.id);
			assert.notEqual(insertedPatId, "non-uuid-client-temp");

			const [vec] = await tx
				.select({ entityId: syncEntityVectors.entityId, vectorJson: syncEntityVectors.vectorJson })
				.from(syncEntityVectors)
				.where(
					and(
						eq(syncEntityVectors.organizationId, ORG_ID),
						eq(syncEntityVectors.entityKind, "patient"),
						eq(syncEntityVectors.entityId, insertedPatId),
					),
				);
			assert.ok(vec, "Vector row must be stored under inserted UUID, not raw client entityId");
			const fullNameMeta =
				vec?.vectorJson && typeof vec.vectorJson === "object"
					? (vec.vectorJson as Record<string, { authorId?: string }>).fullName
					: undefined;
			assert.notEqual(fullNameMeta?.authorId, SPOOFED_AUTHOR_ID, "Client-supplied authorUserId must not be trusted");
		});
	});

	test("3. Reconciler blocks visit_diary for tombstoned visit, composite patientId:tooth, and scopes treatment_plan tombstones", async () => {
		const res = await withTenantWriteCtx(ORG_ID, async (tx) => {
			const store = new PgOfflineReconcilerStore(tx);
			const scopedPlan = await store.loadTreatmentPlan(ORG_ID, PLAN_ID, []);
			assert.equal(
				scopedPlan.tombstones.includes(OTHER_ITEM_TOMB_ID),
				false,
				"Unrelated treatment_item tombstone must NOT be returned in scoped loadTreatmentPlan",
			);

			const reconciler = new OfflineMergeReconcilerService(store);
			return reconciler.reconcileBatch(ORG_ID, [
				{
					mutationId: "m-tomb-diary",
					idempotencyKey: generateUuidV7(),
					entityKind: "visit_diary",
					entityId: fixtureUuid(NS, 80),
					action: "create",
					payload: { visitId: DELETED_VISIT_ID, patientId: PATIENT_ID, complaints: "Попытка воскресения" },
				},
				{
					mutationId: "m-tomb-composite",
					idempotencyKey: generateUuidV7(),
					entityKind: "odontogram_state",
					entityId: `${DELETED_PATIENT_ID}:36`,
					action: "update",
					payload: { teeth: { "36": { crown: "caries" } } },
				},
			]);
		});

		const diaryRes = res.results.find((r) => r.mutationId === "m-tomb-diary");
		const compRes = res.results.find((r) => r.mutationId === "m-tomb-composite");
		assert.equal(diaryRes?.status, "quarantined");
		assert.equal(diaryRes?.quarantineReasonCode, "ENTITY_DELETED_TOMBSTONE");
		assert.equal(compRes?.status, "quarantined");
		assert.equal(compRes?.quarantineReasonCode, "ENTITY_DELETED_TOMBSTONE");

		const diariesCount = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: visitDiaries.id })
				.from(visitDiaries)
				.where(and(eq(visitDiaries.organizationId, ORG_ID), eq(visitDiaries.visitId, DELETED_VISIT_ID))),
		);
		assert.equal(diariesCount.length, 0);
	});

	test("4. HLC future clock skew (+59s and +2d) NEVER persists future updatedAt and cannot overwrite server implant with extracted", async () => {
		const nowMs = Date.now();
		const plus59s = new Date(nowMs + 59_000);
		const plus2d = new Date(nowMs + 2 * 86_400_000);

		const unitConflict = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 26, state: "extracted", surfaces: null, notes: null, visitId: null },
			serverTooth: { state: "implant", surfaces: null, updatedAt: new Date(nowMs) },
			incomingDate: plus2d,
			effectiveIncomingMs: nowMs - 60_000,
			nowMs,
		});
		assert.equal(unitConflict.clientWins, false);
		assert.equal(unitConflict.effectiveState, "implant");

		const vec = buildOdontogramVector({
			serverVector: {},
			teethList: [{ toothNumber: 26, state: "caries", surfaces: null, notes: null, visitId: null }],
			incomingDate: plus59s,
			clientId: "tablet-skew-59s",
			nowMs,
		});
		const storedVecMs = Date.parse(vec.tooth_26?.updatedAt ?? "");
		assert.ok(storedVecMs <= nowMs, `Vector timestamp must not be in the future (${vec.tooth_26?.updatedAt})`);

		const cancelConflict = resolveAppointmentStatusConflict({
			incomingStatus: "cancelled",
			existingStatus: "confirmed",
			clientUpdatedAt: plus59s.toISOString(),
			serverUpdatedAt: new Date(nowMs).toISOString(),
		});
		assert.equal(cancelConflict.effectiveStatus, "cancelled");

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(toothStates).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumber: 26,
				state: "implant",
				updatedAt: new Date(nowMs),
				version: 1,
			});

			const odontoRes = await SyncClinicalHandlers.handleOdontogramMutation(
				tx,
				ORG_ID,
				{
					mutationId: generateUuidV7(),
					idempotencyKey: generateUuidV7(),
					payloadHash: computePayloadHash({ patientId: PATIENT_ID, toothNumber: 26, state: "extracted" }),
					entityKind: "odontogram_state",
					entityId: `${PATIENT_ID}:26`,
					action: "update",
					payload: { patientId: PATIENT_ID, toothNumber: 26, state: "extracted" },
					updatedAt: plus2d.toISOString(),
				},
				"skewed-tablet",
				OWNER_ID,
			);
			assert.equal(odontoRes.status, "conflict_resolved");

			const [toothRow] = await tx
				.select({ state: toothStates.state, updatedAt: toothStates.updatedAt })
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_ID),
						eq(toothStates.toothNumber, 26),
					),
				);
			assert.equal(toothRow?.state, "implant", "Skewed +2d tablet must not overwrite fresh server implant");
			assert.ok((toothRow?.updatedAt?.getTime() ?? 0) <= nowMs + 1000);
		});
	});

	test("5. Portal consents allowlist/OTP/HTML snapshot (200), null missing IP, currencyCode in /me, and real treatment-plan PEP flow", async () => {
		const meRes = await portalApp.inject({
			method: "GET",
			url: "/api/portal/me",
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(meRes.statusCode, 200);
		assert.equal(meRes.json<{ clinicInfo: { currencyCode: string } }>().clinicInfo.currencyCode, "RUB");

		const consentsRes = await portalApp.inject({
			method: "GET",
			url: "/api/portal/consents",
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(consentsRes.statusCode, 200);
		const anesth = consentsRes.json<{
			consents: Array<{ id: string; signatureAudit?: { ipAddress: string | null } }>;
		}>().consents.find((c) => c.id === "ids_anesthesia");
		assert.equal(anesth?.signatureAudit?.ipAddress, null, "Missing IP must be null, never 127.0.0.1");

		const unknownConsentRes = await portalApp.inject({
			method: "POST",
			url: "/api/portal/consents/arbitrary_garbage_key/sign",
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { signatureMethod: "sms_otp", pepCode: "123456" },
		});
		assert.equal(unknownConsentRes.statusCode, 400);
		assert.equal(unknownConsentRes.json<{ error: string }>().error, "InvalidConsentId");

		const touchRemoteRes = await portalApp.inject({
			method: "POST",
			url: "/api/portal/consents/ids_treatment/sign",
			headers: { authorization: `Bearer ${portalToken}` },
			payload: {
				signatureMethod: "touch_screen",
				signatureSvg: `<svg viewBox="0 0 100 40"><path d="M5 20 L80 20" stroke="#000"/></svg>`,
			},
		});
		assert.equal(touchRemoteRes.statusCode, 403);
		assert.equal(touchRemoteRes.json<{ error: string }>().error, "RemoteOtpRequired");

		const consentOtp = await withFixtureTenant(ORG_ID, (tx) =>
			issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				phone: PATIENT_PHONE,
				dedupeScopeKey: "ids_treatment_b524",
				smsBody: (code) => `Код: ${code}`,
				enforceCooldown: false,
			}),
		);
		assert.equal(consentOtp.status, "sent");
		if (consentOtp.status !== "sent") return;

		const signedConsentRes = await portalApp.inject({
			method: "POST",
			url: "/api/portal/consents/ids_treatment/sign",
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { signatureMethod: "sms_otp", pepCode: consentOtp.otpCode },
		});
		assert.equal(signedConsentRes.statusCode, 200, signedConsentRes.body);
		const docId = signedConsentRes.json<{ documentId: string }>().documentId;
		assert.ok(docId);

		const htmlRes = await portalApp.inject({
			method: "GET",
			url: `/api/portal/documents/${docId}/html`,
			headers: { authorization: `Bearer ${portalToken}` },
		});
		assert.equal(htmlRes.statusCode, 200, "Signed consent HTML snapshot must be readable (not 409)");
		assert.ok(htmlRes.body.includes("Информированное добровольное согласие"));

		const fakePepRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_ID}/approve`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { pepCode: `ПЭП-63ФЗ-ВЕРИФИЦИРОВАНО:${Date.now()}`, selectedTier: "standard" },
		});
		assert.equal(fakePepRes.statusCode, 400);
		assert.equal(fakePepRes.json<{ error: string }>().error, "InvalidPepCode");

		const reqPepRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_ID}/request-pep`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: {},
		});
		assert.equal(reqPepRes.statusCode, 200);
		assert.equal(reqPepRes.json<{ smsSent: boolean }>().smsSent, true);

		const cooldownRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_ID}/request-pep`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: {},
		});
		assert.equal(cooldownRes.statusCode, 429);

		const realPlanOtp = await withFixtureTenant(ORG_ID, (tx) =>
			issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				phone: PATIENT_PHONE,
				dedupeScopeKey: PLAN_ID,
				targetEntityType: "treatment_plan",
				targetEntityId: PLAN_ID,
				purpose: "pep_sign_treatment_plan",
				enforceCooldown: false,
				smsBody: (code) => `Код плана: ${code}`,
			}),
		);
		assert.equal(realPlanOtp.status, "sent");
		if (realPlanOtp.status !== "sent") return;

		// Cross-purpose replay: treatment_plan OTP must NOT sign a portal consent
		const crossPurposeRes = await portalApp.inject({
			method: "POST",
			url: "/api/portal/consents/ids_anesthesia/sign",
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { signatureMethod: "sms_otp", pepCode: realPlanOtp.otpCode },
		});
		assert.equal(crossPurposeRes.statusCode, 400, "treatment_plan OTP must not sign consent");

		const approveRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_ID}/approve`,
			headers: { authorization: `Bearer ${portalToken}` },
			payload: { pepCode: realPlanOtp.otpCode, selectedTier: "standard" },
		});
		assert.equal(approveRes.statusCode, 200, approveRes.body);
		assert.equal(approveRes.json<{ status: string }>().status, "Approved");
	});
});
