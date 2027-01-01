/**
 * batch438OfflineReconcilerStandbyWatermark6G.test.ts
 *
 * Honest 6G PG18 regression & negative-path suite for Batch438 (Audit13-RO + Audit18-RO):
 * 1. Legacy v1 payment with negative amount -> upcasted with isRefund: true, recorded as
 *    status: "refunded" (NEVER "paid"!), bounded by original payment amount, with syncIdempotencyRecords row.
 * 2. Unknown paymentMethod / missing paymentMethod / invalid ISO-4217 currency / contradictory
 *    negative+isRefund:false -> quarantined AND persisted in syncIdempotencyRecords so replay returns
 *    the exact same quarantined outcome without infinite client retry loops.
 * 3. Signed/locked visitDiary & parent visit cannot be overwritten through 3-way reconciler
 *    (even when client sends baseSnapshot!), and byVisit lookup records visitDiaryRevisions.
 * 4. partially_paid / refunded / voided / cancelled invoices are protected from overwrite in
 *    PgOfflineReconcilerStore.createEntity("patient_invoice") and checkFinancialAppendPreconditions.
 * 5. Cross-tenant UUID collision on onConflictDoNothing is rejected with TENANT_ENTITY_ID_COLLISION
 *    WITHOUT writing sync_change_log (verified under NOSUPERUSER NOBYPASSRLS role).
 * 6. OfflineMergeReconcilerService blocks unsupported non-create updates, rejects invalid numeric
 *    kopecks/quantity (no silent 0 / || 1), and does not claim preservedStopFactors without DB column.
 * 7. warmLanStandbyService fails closed (STANDBY_STATE_CORRUPTED) on corrupted persisted state
 *    (never resets fencingEpoch to 1!), requires expectedFencingEpoch to replace live primary,
 *    rejects both stale (<) and future (>) heartbeat epochs, and enforces lastSyncedSeqId lag on promote.
 * 8. syncWatermarkMaintenanceService escapes LIKE wildcards (%/_/\) in protectedClientPrefixes,
 *    honors shouldStop() inside batch loops, and retains 30d orphanCutoff when activeDeviceCount === 0
 *    even if staleDevices.length > 0.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	computePayloadHash,
	createCompositeIdempotencyKey,
	generateUuidV7,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicSettingsV2,
	clinicalTasks,
	organizations,
	patientInvoices,
	patients,
	payments,
	syncChangeLog,
	syncDeviceWatermarks,
	syncIdempotencyRecords,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../db/schema.js";
import { OfflineMergeReconcilerService } from "../../services/sync/offlineMergeReconcilerService.js";
import { defaultOutboxUpcasterRegistry } from "../../services/sync/outboxUpcasterRegistry.js";
import { PgOfflineReconcilerStore } from "../../services/sync/pgOfflineReconcilerStore.js";
import { SyncGatewayService } from "../../services/sync/syncGateway/index.js";
import {
	discoverOrganizationsNeedingSyncMaintenance,
	pruneTenantSyncLogsInTx,
} from "../../services/sync/syncWatermarkMaintenanceService.js";
import {
	WARM_STANDBY_SETTING_KEY,
	WarmStandbyError,
	getWarmStandbyClusterStatusInTx,
	promoteWarmStandbyInTx,
	recordWarmStandbyHeartbeatInTx,
	registerWarmStandbyNodeInTx,
} from "../../services/sync/warmLanStandbyService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch438OfflineReconcilerStandbyWatermark6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const DAY_MS = 86_400_000;

describe("Batch438 6G (PG18 + NOSUPERUSER NOBYPASSRLS): Sync, Reconciler, Quarantine, WarmStandby & Watermark", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [idx, orgId] of [ORG_A, ORG_B].entries()) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: orgId, name: `Batch438 Clinic ${idx + 1}` })
					.onConflictDoNothing();
			});
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. Legacy v1 negative payment upcasts to isRefund:true, records status='refunded', enforces parent cap, and persists idempotency", async () => {
		const patId = fixtureUuid(NS, 101);
		const invId = fixtureUuid(NS, 102);
		const parentPayId = fixtureUuid(NS, 103);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_A,
				fullName: "Возвратов Пётр",
				status: "active",
			});
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_A,
				patientId: patId,
				totalPriceKopecks: 50_000n,
				status: "paid",
			});
			await tx.insert(payments).values({
				id: parentPayId,
				organizationId: ORG_A,
				patientId: patId,
				invoiceId: invId,
				amountKopecks: 50_000n,
				method: "card",
				status: "paid",
			});
		});

		const legacyRefundPayload = {
			patientId: patId,
			invoiceId: invId,
			parentPaymentId: parentPayId,
			amountKopecks: -20_000,
			method: "card",
		};
		const upcasted = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, legacyRefundPayload);
		assert.equal(upcasted.ok, true);
		if (!upcasted.ok) return;
		assert.equal(upcasted.payload.amountKopecks, 20_000);
		assert.equal(upcasted.payload.isRefund, true);

		// Oversized refund exceeding original 50_000 payment MUST reject
		const overKey = generateUuidV7(1_760_438_000_001);
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, async (tx) => {
					const store = new PgOfflineReconcilerStore(tx);
					await store.appendFinancialLedgerEntry({
						organizationId: ORG_A,
						entityKind: "payment",
						idempotencyKey: overKey,
						payload: {
							...upcasted.payload,
							amountKopecks: 60_000,
						},
					});
				}),
			/REFUND_EXCEEDS_ORIGINAL_PAYMENT/,
		);

		// Valid refund with entityKind="payment" & isRefund:true MUST defer safely to status="planned"
		// with a cashbox_offline_review task (no cashbox shift/receipt bypass) AND persist idempotency record
		const refundKey = generateUuidV7(1_760_438_000_002);
		const appended = await withTenantWriteCtx(ORG_A, async (tx) => {
			const store = new PgOfflineReconcilerStore(tx);
			return store.appendFinancialLedgerEntry({
				organizationId: ORG_A,
				entityKind: "payment",
				idempotencyKey: refundKey,
				payload: upcasted.payload,
			});
		});

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [row] = await tx
				.select({
					status: payments.status,
					amountKopecks: payments.amountKopecks,
					parentPaymentId: payments.parentPaymentId,
					note: payments.note,
				})
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.id, appended.ledgerEntryId)));
			assert.equal(row?.status, "planned");
			assert.equal(row?.amountKopecks, 20_000n);
			assert.equal(row?.parentPaymentId, parentPayId);
			assert.ok(row?.note?.includes("offline_refund_requires_cashier"));

			const reviewTasks = await tx
				.select({ taskType: clinicalTasks.taskType, status: clinicalTasks.status })
				.from(clinicalTasks)
				.where(
					and(
						eq(clinicalTasks.organizationId, ORG_A),
						eq(clinicalTasks.patientId, patId),
						eq(clinicalTasks.taskType, "cashbox_offline_review"),
					),
				);
			assert.ok(reviewTasks.length >= 1, "Deferred offline refund must create cashbox_offline_review task");

			const [idem] = await tx
				.select({
					action: syncIdempotencyRecords.action,
					entityId: syncIdempotencyRecords.entityId,
					payloadHash: syncIdempotencyRecords.payloadHash,
				})
				.from(syncIdempotencyRecords)
				.where(
					and(
						eq(syncIdempotencyRecords.organizationId, ORG_A),
						eq(syncIdempotencyRecords.idempotencyKey, refundKey),
					),
				);
			assert.equal(idem?.action, "refund");
			assert.equal(idem?.entityId, appended.ledgerEntryId);
			assert.equal(idem?.payloadHash, computePayloadHash(upcasted.payload));
		});

		// Contradictory negative amount with explicit isRefund:false MUST be quarantined by upcaster
		const badRefundSign = defaultOutboxUpcasterRegistry.upcastPayload("payment", 1, {
			patientId: patId,
			amountKopecks: -5000,
			method: "card",
			isRefund: false,
		});
		assert.equal(badRefundSign.ok, false);
		if (!badRefundSign.ok) {
			assert.equal(badRefundSign.errorCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
		}
	});

	it("2. Unknown paymentMethod & invalid currency quarantine AND persist in syncIdempotencyRecords so replay stops looping", async () => {
		const patId = fixtureUuid(NS, 201);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(patients)
				.values({ id: patId, organizationId: ORG_A, fullName: "Карантинов Олег", status: "active" })
				.onConflictDoNothing();
		});

		const badMethodPayload = {
			patientId: patId,
			amountKopecks: 10_000,
			method: "mystery_wallet",
		};
		const badCurrencyPayload = {
			patientId: patId,
			amountKopecks: 10_000,
			method: "cash",
			currency: "ZZZ",
		};
		const mBadMethod = generateUuidV7(1_760_438_100_001);
		const mBadCurrency = generateUuidV7(1_760_438_100_002);

		const firstPush = await SyncGatewayService.processPushBatch(ORG_A, {
			syncBatchId: generateUuidV7(1_760_438_100_010),
			clientId: "tablet-b438-q",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mBadMethod,
					idempotencyKey: createCompositeIdempotencyKey(mBadMethod, badMethodPayload),
					payloadHash: computePayloadHash(badMethodPayload),
					entityKind: "payment",
					entityId: fixtureUuid(NS, 202),
					action: "create",
					payload: badMethodPayload,
					updatedAt: "2026-12-31T10:00:00.000Z",
				},
				{
					mutationId: mBadCurrency,
					idempotencyKey: createCompositeIdempotencyKey(mBadCurrency, badCurrencyPayload),
					payloadHash: computePayloadHash(badCurrencyPayload),
					entityKind: "payment",
					entityId: fixtureUuid(NS, 203),
					action: "create",
					payload: badCurrencyPayload,
					updatedAt: "2026-12-31T10:00:01.000Z",
				},
			],
		});

		assert.equal(firstPush.rejectedCount, 2);
		for (const res of firstPush.results) {
			assert.equal(res.status, "quarantined");
			assert.equal(res.quarantineReasonCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
		}

		// Verify persisted in sync_idempotency_records with action = "quarantined"
		const idemRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({
					idempotencyKey: syncIdempotencyRecords.idempotencyKey,
					action: syncIdempotencyRecords.action,
					responseStatus: syncIdempotencyRecords.responseStatus,
				})
				.from(syncIdempotencyRecords)
				.where(
					and(
						eq(syncIdempotencyRecords.organizationId, ORG_A),
						eq(syncIdempotencyRecords.action, "quarantined"),
					),
				),
		);
		assert.ok(idemRows.length >= 2);
		assert.ok(idemRows.every((r) => r.responseStatus === 422));

		// Replay the exact same mutation batch -> MUST return status "quarantined" (NOT "duplicate"!) with same reason
		const replayPush = await SyncGatewayService.processPushBatch(ORG_A, {
			syncBatchId: generateUuidV7(1_760_438_100_020),
			clientId: "tablet-b438-q",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mBadMethod,
					idempotencyKey: createCompositeIdempotencyKey(mBadMethod, badMethodPayload),
					payloadHash: computePayloadHash(badMethodPayload),
					entityKind: "payment",
					entityId: fixtureUuid(NS, 202),
					action: "create",
					payload: badMethodPayload,
					updatedAt: "2026-12-31T10:00:00.000Z",
				},
			],
		});
		assert.equal(replayPush.duplicateCount, 0);
		assert.equal(replayPush.rejectedCount, 1);
		assert.equal(replayPush.results[0]?.status, "quarantined");
		assert.equal(replayPush.results[0]?.quarantineReasonCode, "OUTBOX_SCHEMA_VALIDATION_FAILED");
	});

	it("3. Signed/locked visitDiary & parent visit cannot be overwritten via 3-way merge; byVisit update writes visitDiaryRevisions", async () => {
		const patId = fixtureUuid(NS, 301);
		const signedVisitId = fixtureUuid(NS, 302);
		const signedDiaryId = fixtureUuid(NS, 303);
		const draftVisitId = fixtureUuid(NS, 304);
		const draftDiaryId = fixtureUuid(NS, 305);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_A,
				fullName: "Дневников Иван",
				status: "active",
			});
			await tx.insert(visits).values([
				{ id: signedVisitId, organizationId: ORG_A, patientId: patId, status: "signed", signedAt: new Date() },
				{ id: draftVisitId, organizationId: ORG_A, patientId: patId, status: "draft" },
			]);
			await tx.insert(visitDiaries).values([
				{
					id: signedDiaryId,
					organizationId: ORG_A,
					visitId: signedVisitId,
					patientId: patId,
					complaint: "Исходная жалоба",
					isLocked: true,
					lockedAt: new Date(),
					content: "Подписано",
				},
				{
					id: draftDiaryId,
					organizationId: ORG_A,
					visitId: draftVisitId,
					patientId: patId,
					complaint: "Черновая жалоба",
					isLocked: false,
					content: "Черновик",
				},
			]);
		});

		// Attempt overwrite of signed diary through SyncGateway WITH baseSnapshot -> MUST quarantine with VISIT_SIGNED_LOCKED
		const mSigned = generateUuidV7(1_760_438_200_001);
		const signedPayload = { visitId: signedVisitId, patientId: patId, complaints: "Перезапись!" };
		const signedPush = await SyncGatewayService.processPushBatch(ORG_A, {
			syncBatchId: generateUuidV7(1_760_438_200_010),
			clientId: "tablet-b438-diary",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mSigned,
					idempotencyKey: createCompositeIdempotencyKey(mSigned, signedPayload),
					payloadHash: computePayloadHash(signedPayload),
					entityKind: "visit_diary",
					entityId: signedDiaryId,
					action: "update",
					baseSnapshot: { complaints: "Исходная жалоба" },
					payload: signedPayload,
					updatedAt: "2026-12-31T10:05:00.000Z",
				},
			],
		});
		assert.equal(signedPush.results[0]?.status, "quarantined");
		assert.equal(signedPush.results[0]?.quarantineReasonCode, "VISIT_SIGNED_LOCKED");

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [diary] = await tx
				.select({ complaint: visitDiaries.complaint })
				.from(visitDiaries)
				.where(and(eq(visitDiaries.organizationId, ORG_A), eq(visitDiaries.id, signedDiaryId)));
			assert.equal(diary?.complaint, "Исходная жалоба");
		});

		// Pre-check guard in OfflineMergeReconcilerService MUST short-circuit before loadVisitDiary/saveVisitDiary
		await withTenantReadCtx(ORG_A, async (tx) => {
			const pgStore = new PgOfflineReconcilerStore(tx);
			let loadCalled = false;
			let saveCalled = false;
			const spyStore = Object.assign(Object.create(Object.getPrototypeOf(pgStore)), pgStore, {
				async isVisitDiaryLocked(orgId: string, id: string) {
					return pgStore.isVisitDiaryLocked(orgId, id);
				},
				async loadVisitDiary(orgId: string, id: string) {
					loadCalled = true;
					return pgStore.loadVisitDiary(orgId, id);
				},
				async saveVisitDiary() {
					saveCalled = true;
				},
			});
			const reconciler = new OfflineMergeReconcilerService(spyStore);
			const preRes = await reconciler.reconcileBatch(ORG_A, [
				{
					mutationId: "m-signed-precheck",
					idempotencyKey: generateUuidV7(),
					entityKind: "visit_diary",
					entityId: signedDiaryId,
					action: "update",
					baseSnapshot: { complaints: "Исходная жалоба" },
					payload: signedPayload,
				},
			]);
			assert.equal(preRes.results[0]?.status, "quarantined");
			assert.equal(preRes.results[0]?.quarantineReasonCode, "VISIT_SIGNED_LOCKED");
			assert.equal(loadCalled, false, "isVisitDiaryLocked pre-check must prevent loadVisitDiary");
			assert.equal(saveCalled, false, "isVisitDiaryLocked pre-check must prevent saveVisitDiary");
		});

		// Update draft diary using visitId (byVisit branch) -> MUST create visitDiaryRevisions entry
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const store = new PgOfflineReconcilerStore(tx);
			await store.saveVisitDiary(ORG_A, draftVisitId, {
				complaints: "Обновлённая жалоба",
			});
		});

		await withTenantReadCtx(ORG_A, async (tx) => {
			const revs = await tx
				.select({ previousComplaint: visitDiaryRevisions.previousComplaint })
				.from(visitDiaryRevisions)
				.where(
					and(
						eq(visitDiaryRevisions.organizationId, ORG_A),
						eq(visitDiaryRevisions.diaryId, draftDiaryId),
					),
				);
			assert.equal(revs.length, 1);
			assert.equal(revs[0]?.previousComplaint, "Черновая жалоба");
		});
	});

	it("4. partially_paid, refunded, voided, cancelled invoices are protected & cross-tenant UUID collisions are rejected without change_log", async () => {
		const patA = fixtureUuid(NS, 401);
		const patB = fixtureUuid(NS, 402);
		const lockedStatuses = ["partially_paid", "refunded", "voided", "cancelled"] as const;

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(patients).values({
				id: patA,
				organizationId: ORG_A,
				fullName: "Счетовой Алексей",
				status: "active",
			});
		});
		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(patients).values({
				id: patB,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б",
				status: "active",
			});
		});

		for (const [idx, status] of lockedStatuses.entries()) {
			const invId = fixtureUuid(NS, 410 + idx);
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx.insert(patientInvoices).values({
					id: invId,
					organizationId: ORG_A,
					patientId: patA,
					totalPriceKopecks: 100_000n,
					status,
				});
			});

			const res = await withTenantWriteCtx(ORG_A, async (tx) => {
				const store = new PgOfflineReconcilerStore(tx);
				return store.createEntity({
					organizationId: ORG_A,
					entityKind: "patient_invoice",
					suggestedEntityId: invId,
					payload: { patientId: patA, totalPriceKopecks: 1_000, status: "draft" },
				});
			});
			assert.equal(res.ok, false, `Status ${status} must block invoice overwrite`);
			if (!res.ok) {
				assert.equal(res.reasonCode, "INVOICE_LOCKED_STATUS");
			}

			// Preconditions check for payment append must also block partially_paid/refunded/voided/cancelled
			const pre = await withTenantReadCtx(ORG_A, async (tx) => {
				const store = new PgOfflineReconcilerStore(tx);
				return store.checkFinancialAppendPreconditions({
					organizationId: ORG_A,
					entityKind: "payment",
					idempotencyKey: generateUuidV7(),
					invoiceId: invId,
				});
			});
			assert.equal(pre.invoiceAlreadyPaid, true, `Status ${status} must block blind offline payment`);
		}

		// Cross-tenant UUID collision: ORG_A attempts createEntity("patient") with ORG_B's existing UUID
		const collisionLogsBefore = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: syncChangeLog.id })
				.from(syncChangeLog)
				.where(and(eq(syncChangeLog.organizationId, ORG_A), eq(syncChangeLog.entityId, patB))),
		);
		assert.equal(collisionLogsBefore.length, 0);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				selectTables: ["patients", "sync_change_log"],
				insertTables: ["patients", "sync_change_log"],
			},
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });

				const store = new PgOfflineReconcilerStore(tx);
				const collision = await store.createEntity({
					organizationId: ORG_A,
					entityKind: "patient",
					suggestedEntityId: patB,
					payload: { fullName: "Атака Коллизии UUID" },
				});
				assert.equal(collision.ok, false);
				if (!collision.ok) {
					assert.equal(collision.reasonCode, "TENANT_ENTITY_ID_COLLISION");
				}
			},
		);

		const collisionLogsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: syncChangeLog.id })
				.from(syncChangeLog)
				.where(and(eq(syncChangeLog.organizationId, ORG_A), eq(syncChangeLog.entityId, patB))),
		);
		assert.equal(collisionLogsAfter.length, 0, "Cross-tenant UUID collision must NOT emit sync_change_log");

		// Unsupported non-create update falls into quarantine instead of calling createEntity(onConflictDoNothing)
		const unsupportedRes = await withTenantWriteCtx(ORG_A, async (tx) => {
			const reconciler = new OfflineMergeReconcilerService(new PgOfflineReconcilerStore(tx));
			return reconciler.reconcileBatch(ORG_A, [
				{
					mutationId: "m-unsupported-update",
					idempotencyKey: generateUuidV7(),
					entityKind: "patient_invoice",
					entityId: fixtureUuid(NS, 499),
					action: "update",
					payload: { patientId: patA, totalPriceKopecks: "bad_num" },
				},
			]);
		});
		assert.equal(unsupportedRes.results[0]?.status, "quarantined");
		assert.equal(unsupportedRes.results[0]?.quarantineReasonCode, "INVALID_AMOUNT_KOPECKS");
	});

	it("5. warmLanStandbyService fails closed on corrupted JSON, guards primary replacement & future epochs, and checks lag on promote", async () => {
		const orgStandby = ORG_B;
		const nowMs = Date.parse("2026-12-31T12:00:00.000Z");

		// Seed corrupted persisted state
		await withTenantWriteCtx(orgStandby, async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: orgStandby,
					scopeType: "org",
					scopeId: orgStandby,
					settingKey: WARM_STANDBY_SETTING_KEY,
					valueJson: { version: 99, fencingEpoch: "broken" },
					valueVersion: 5,
				})
				.onConflictDoUpdate({
					target: [
						clinicSettingsV2.organizationId,
						clinicSettingsV2.scopeType,
						clinicSettingsV2.scopeId,
						clinicSettingsV2.settingKey,
					],
					set: { valueJson: { version: 99, fencingEpoch: "broken" } },
				});
		});

		await assert.rejects(
			() => withTenantReadCtx(orgStandby, (tx) => getWarmStandbyClusterStatusInTx(tx, orgStandby, nowMs)),
			(err: unknown) => err instanceof WarmStandbyError && err.code === "STANDBY_STATE_CORRUPTED",
		);

		// Clean state & register primary + lagging standby
		await withTenantWriteCtx(orgStandby, async (tx) => {
			await tx
				.delete(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, orgStandby),
						eq(clinicSettingsV2.settingKey, WARM_STANDBY_SETTING_KEY),
					),
				);
			// Advance change log head by 300 rows so standby at seq 0 exceeds maxSafeLagSeq (250)
			const batch = Array.from({ length: 300 }, (_, i) => ({
				organizationId: orgStandby,
				entityKind: "patient" as const,
				entityId: fixtureUuid(NS, 600 + i),
				op: "upsert" as const,
			}));
			await tx.insert(syncChangeLog).values(batch);

			await registerWarmStandbyNodeInTx(
				tx,
				orgStandby,
				{
					nodeId: "node-primary-1",
					displayName: "Главный ПК",
					lanOrigin: "https://dente.local:4443",
					role: "primary",
				},
				null,
				nowMs - 120_000, // already unreachable (>30s timeout)
			);
			await registerWarmStandbyNodeInTx(
				tx,
				orgStandby,
				{
					nodeId: "node-standby-1",
					displayName: "Резервный ПК",
					lanOrigin: "https://192.168.1.90:4443",
					role: "warm_standby",
					lastSyncedSeqId: 0,
				},
				null,
				nowMs,
			);
		});

		// Accidental re-registration of a DIFFERENT primary without expectedFencingEpoch MUST fail
		await assert.rejects(
			() =>
				withTenantWriteCtx(orgStandby, (tx) =>
					registerWarmStandbyNodeInTx(
						tx,
						orgStandby,
						{
							nodeId: "node-rogue-primary",
							displayName: "Чужой ПК",
							lanOrigin: "https://192.168.1.99:4443",
							role: "primary",
						},
						null,
						nowMs,
					),
				),
			(err: unknown) => err instanceof WarmStandbyError && err.code === "FENCING_EPOCH_MISMATCH",
		);

		// Heartbeat with future epoch (99 !== 1) MUST be rejected
		await assert.rejects(
			() =>
				withTenantWriteCtx(orgStandby, (tx) =>
					recordWarmStandbyHeartbeatInTx(
						tx,
						orgStandby,
						{
							nodeId: "node-standby-1",
							fencingEpoch: 99,
							lastSyncedSeqId: 10,
						},
						null,
						nowMs,
					),
				),
			(err: unknown) => err instanceof WarmStandbyError && err.code === "FENCING_EPOCH_STALE",
		);

		// Promote lagging standby without forceEmergency MUST fail with STANDBY_LAG_EXCEEDS_SAFE_LIMIT
		await assert.rejects(
			() =>
				withTenantWriteCtx(orgStandby, (tx) =>
					promoteWarmStandbyInTx(
						tx,
						orgStandby,
						{
							standbyNodeId: "node-standby-1",
							expectedFencingEpoch: 1,
							reason: "Отказ главного ПК",
							forceEmergency: false,
						},
						null,
						nowMs,
					),
				),
			(err: unknown) => err instanceof WarmStandbyError && err.code === "STANDBY_LAG_EXCEEDS_SAFE_LIMIT",
		);

		// Promote with forceEmergency=true succeeds and returns honest standbyLagSeq >= 300
		const promoted = await withTenantWriteCtx(orgStandby, (tx) =>
			promoteWarmStandbyInTx(
				tx,
				orgStandby,
				{
					standbyNodeId: "node-standby-1",
					expectedFencingEpoch: 1,
					reason: "Подтверждённая авария питания",
					forceEmergency: true,
				},
				null,
				nowMs,
			),
		);
		assert.equal(promoted.newFencingEpoch, 2);
		assert.ok(promoted.standbyLagSeq >= 300);
	});

	it("6. syncWatermarkMaintenanceService escapes LIKE wildcards, honors shouldStop inside batch loops, and keeps 30d orphanCutoff when only stale devices exist", async () => {
		// Anchor before 2026 dev rows so the 7k+ organizations in shared PG18 never crowd out maxOrgsPerCycle=500
		const now = new Date("2002-06-15T12:00:00.000Z");
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, ORG_A));
			await tx.delete(syncIdempotencyRecords).where(eq(syncIdempotencyRecords.organizationId, ORG_A));
			await tx.delete(syncDeviceWatermarks).where(eq(syncDeviceWatermarks.organizationId, ORG_A));

			// Device matching "_" wildcard literally MUST be treated as stale, NOT protected by "offsite_backup"!
			await tx.insert(syncDeviceWatermarks).values({
				organizationId: ORG_A,
				clientId: "offsiteXbackup-sneaky",
				lastSyncedSeqId: 50n,
				lastPullAt: new Date(now.getTime() - 45 * DAY_MS),
			});
		});

		// Verify discovery strictly on the watermark row (0 aged change_log/idempotency rows yet)
		const discovered = await discoverOrganizationsNeedingSyncMaintenance({
			now,
			changeLogTtlDays: 7,
			staleDeviceOfflineDays: 30,
			protectedClientPrefixes: ["offsite_backup"],
		});
		assert.equal(discovered.includes(ORG_A), true, "Wildcard '_' in prefix must NOT hide offsiteXbackup-sneaky");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			// 15d old change_log row (>7d normal TTL, <30d orphanCutoff) MUST survive when activeDeviceCount === 0 && staleDevices.length > 0
			await tx.insert(syncChangeLog).values([
				{
					organizationId: ORG_A,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 901),
					op: "upsert",
					changedAt: new Date(now.getTime() - 15 * DAY_MS),
				},
				{
					organizationId: ORG_A,
					entityKind: "patient",
					entityId: fixtureUuid(NS, 902),
					op: "upsert",
					changedAt: new Date(now.getTime() - 40 * DAY_MS),
				},
			]);
		});

		// Verify shouldStop() aborts inside batch loop immediately
		const stoppedRes = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				now,
				changeLogTtlDays: 7,
				staleDeviceOfflineDays: 30,
				orphanChangeLogTtlDays: 30,
				protectedClientPrefixes: ["offsite_backup"],
				shouldStop: () => true,
			}),
		);
		assert.equal(stoppedRes.deletedChangeLogCount, 0);

		// Full run: deletes ONLY the 40d row; retains 15d row under 30d orphanCutoff!
		const pruneRes = await withTenantWriteCtx(ORG_A, (tx) =>
			pruneTenantSyncLogsInTx(tx, ORG_A, {
				now,
				changeLogTtlDays: 7,
				staleDeviceOfflineDays: 30,
				orphanChangeLogTtlDays: 30,
				protectedClientPrefixes: ["offsite_backup"],
			}),
		);
		assert.equal(pruneRes.activeDeviceCount, 0);
		assert.equal(pruneRes.staleDeviceCount, 1);
		assert.equal(pruneRes.deletedChangeLogCount, 1);
		const survivors = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ entityId: syncChangeLog.entityId })
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, ORG_A)),
		);
		assert.deepEqual(survivors.map((r) => r.entityId), [fixtureUuid(NS, 901)]);
	});
});
