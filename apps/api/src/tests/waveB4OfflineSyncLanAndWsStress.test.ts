import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	HLC_MAX_DRIFT_MS,
	clampClientTimestampWithHlc,
	computePayloadHash,
	createCompositeIdempotencyKey,
	mergeFieldLevelCrdt,
} from "@dental/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { db } from "../db/client.js";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	cashOperations,
	chairs,
	clinicalTasks,
	clinics,
	dmsGuaranteeLetters,
	familyGroups,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	staffSessions,
	syncChangeLog,
	syncTombstones,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../db/schema.js";
import { registerSyncRoutes } from "../routes/sync/index.js";
import { registerWebsocketRoutes } from "../routes/websocket.js";
import { authTokenSecret } from "../security/authSecret.js";
import { issueStaffSession, revokeStaffSession } from "../security/staffSessionService.js";
import { invalidateStaffSessionCache } from "../security/unifiedAuthPerimeter.js";
import { SyncGatewayService } from "../services/sync/syncGatewayService.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import {
	WebsocketBrokerInstance,
	wsBroker,
} from "../services/websocketBroker.js";
import { signToken } from "../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "./support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "waveB4OfflineSyncLanAndWsStress";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CHAIR_A = fixtureUuid(NS, 4);
const ADMIN_1 = fixtureUuid(NS, 11);
const ADMIN_2 = fixtureUuid(NS, 12);
const DOCTOR_1 = fixtureUuid(NS, 13);
const DOCTOR_2 = fixtureUuid(NS, 14);
const DOCTOR_3 = fixtureUuid(NS, 15);
const MARKETER_1 = fixtureUuid(NS, 16);

const PATIENT_BILLING = fixtureUuid(NS, 21);
const PATIENT_SCHEDULE_1 = fixtureUuid(NS, 22);
const PATIENT_SCHEDULE_2 = fixtureUuid(NS, 23);
const PATIENT_TOMBSTONED = fixtureUuid(NS, 24);
const PATIENT_SKEW = fixtureUuid(NS, 25);
const PATIENT_ALL_ENTITIES = fixtureUuid(NS, 26);

const INVOICE_CASH_ID = fixtureUuid(NS, 31);
const INVOICE_PULL_ID = fixtureUuid(NS, 32);
const SERVICE_ID = fixtureUuid(NS, 41);
const FAMILY_ID = fixtureUuid(NS, 51);
const DMS_LETTER_ID = fixtureUuid(NS, 52);

function makeMutation(params: {
	mutationId: string;
	entityKind:
		| "patient"
		| "appointment"
		| "payment"
		| "visit"
		| "visit_diary"
		| "odontogram_state"
		| "treatment_item";
	entityId: string;
	action: "create" | "update" | "delete";
	payload: Record<string, unknown>;
	updatedAt: string;
	authorUserId?: string;
}) {
	return {
		mutationId: params.mutationId,
		idempotencyKey: createCompositeIdempotencyKey(params.mutationId, params.payload),
		payloadHash: computePayloadHash(params.payload),
		entityKind: params.entityKind,
		entityId: params.entityId,
		action: params.action,
		payload: params.payload,
		updatedAt: params.updatedAt,
		...(params.authorUserId ? { authorUserId: params.authorUserId } : {}),
	};
}

interface ParsedWsFrame {
	type?: string;
	payload?: Record<string, unknown>;
}

function connectWsClient(
	url: string,
): Promise<{
	ws: WebSocket;
	frames: ParsedWsFrame[];
	waitForFrame: (
		predicate: (frame: ParsedWsFrame) => boolean,
		timeoutMs?: number,
	) => Promise<ParsedWsFrame>;
	waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}> {
	return new Promise((resolve, reject) => {
		const ws = new WebSocket(url);
		const frames: ParsedWsFrame[] = [];
		const frameWaiters: Array<{
			predicate: (frame: ParsedWsFrame) => boolean;
			resolve: (frame: ParsedWsFrame) => void;
		}> = [];
		let closedInfo: { code: number; reason: string } | null = null;
		const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

		ws.on("message", (raw) => {
			const text = typeof raw === "string" ? raw : raw.toString("utf8");
			if (text === "PING" || text === "PONG") return;
			const parsed: unknown = JSON.parse(text);
			if (typeof parsed !== "object" || parsed === null) return;
			const record: ParsedWsFrame = {};
			if ("type" in parsed && typeof parsed.type === "string") {
				record.type = parsed.type;
			}
			if (
				"payload" in parsed &&
				typeof parsed.payload === "object" &&
				parsed.payload !== null &&
				!Array.isArray(parsed.payload)
			) {
				record.payload = Object.fromEntries(Object.entries(parsed.payload));
			}
			frames.push(record);
			for (let idx = frameWaiters.length - 1; idx >= 0; idx -= 1) {
				const waiter = frameWaiters[idx];
				if (waiter && waiter.predicate(record)) {
					frameWaiters.splice(idx, 1);
					waiter.resolve(record);
				}
			}
		});

		ws.on("close", (code, reasonBuf) => {
			closedInfo = {
				code,
				reason: reasonBuf ? reasonBuf.toString("utf8") : "",
			};
			while (closeWaiters.length > 0) {
				const w = closeWaiters.shift();
				if (w) w(closedInfo);
			}
		});

		ws.once("open", () => {
			resolve({
				ws,
				frames,
				waitForFrame: (predicate, timeoutMs = 4000) => {
					const existing = frames.find(predicate);
					if (existing) return Promise.resolve(existing);
					return new Promise((resFrame, rejFrame) => {
						const timer = setTimeout(() => {
							rejFrame(
								new Error(
									`Timed out waiting for WebSocket frame; seen=${JSON.stringify(frames.map((f) => f.type))}`,
								),
							);
						}, timeoutMs);
						frameWaiters.push({
							predicate,
							resolve: (frame) => {
								clearTimeout(timer);
								resFrame(frame);
							},
						});
					});
				},
				waitForClose: (timeoutMs = 4000) => {
					if (closedInfo) return Promise.resolve(closedInfo);
					return new Promise((resClose, rejClose) => {
						const timer = setTimeout(() => {
							rejClose(new Error("Timed out waiting for WebSocket close event"));
						}, timeoutMs);
						closeWaiters.push((info) => {
							clearTimeout(timer);
							resClose(info);
						});
					});
				},
			});
		});

		ws.once("error", reject);
	});
}

describe("Wave B4 Stress Suite: PG18 Offline Sync, Conflicts, Keyset Changelog, PG18 WS & FORCE RLS", () => {
	let app: FastifyInstance;
	let serverPort = 0;
	let doctorSessionId = "";
	let clinicToken = "";
	let doctorToken = "";
	let marketerToken = "";
	let secondaryBroker: WebsocketBrokerInstance | null = null;
	let baselineSeq = 0;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		doctorSessionId = crypto.randomUUID();
		const secret = authTokenSecret();

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Wave B4 Stress Clinic A" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Главный корпус B4",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({
					id: CHAIR_A,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					name: "Кресло 1 B4",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: ADMIN_1,
						organizationId: ORG_A,
						fullName: "Администратор Один",
						role: "admin",
					},
					{
						id: ADMIN_2,
						organizationId: ORG_A,
						fullName: "Администратор Два",
						role: "receptionist",
					},
					{
						id: DOCTOR_1,
						organizationId: ORG_A,
						fullName: "Врач Терапевт",
						role: "doctor",
						currentSessionId: doctorSessionId,
					},
					{
						id: DOCTOR_2,
						organizationId: ORG_A,
						fullName: "Врач Ортопед",
						role: "doctor",
					},
					{
						id: DOCTOR_3,
						organizationId: ORG_A,
						fullName: "Врач Хирург",
						role: "doctor",
					},
					{
						id: MARKETER_1,
						organizationId: ORG_A,
						fullName: "Маркетолог Отчет",
						role: "marketer",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values([
					{
						id: PATIENT_BILLING,
						organizationId: ORG_A,
						fullName: "Платежный Пациент Б4",
						phone: "+79001110001",
						status: "active",
					},
					{
						id: PATIENT_SCHEDULE_1,
						organizationId: ORG_A,
						fullName: "Записанный Первый Б4",
						phone: "+79001110002",
						status: "active",
					},
					{
						id: PATIENT_SCHEDULE_2,
						organizationId: ORG_A,
						fullName: "Записанный Второй Б4",
						phone: "+79001110003",
						status: "active",
					},
					{
						id: PATIENT_TOMBSTONED,
						organizationId: ORG_A,
						fullName: "Удаленный Офлайн Пациент Б4",
						phone: "+79001110004",
						status: "active",
					},
					{
						id: PATIENT_SKEW,
						organizationId: ORG_A,
						fullName: "Пациент Дрейфа Часов Б4",
						phone: "+79001110005",
						notes: "Серверная заметка",
						status: "active",
						updatedAt: new Date(Date.now() + HLC_MAX_DRIFT_MS + 15_000),
					},
					{
						id: PATIENT_ALL_ENTITIES,
						organizationId: ORG_A,
						fullName: "Синхронизация Сущностей Б4",
						phone: "+79001110006",
						status: "active",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patientInvoices)
				.values([
					{
						id: INVOICE_CASH_ID,
						organizationId: ORG_A,
						patientId: PATIENT_BILLING,
						totalPriceKopecks: 150000n,
						status: "issued",
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Wave B4 Stress Clinic B" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: fixtureUuid(NS, 201),
					organizationId: ORG_B,
					fullName: "Пациент Клиники Б",
					status: "active",
				})
				.onConflictDoNothing();
		});

		invalidateStaffSessionCache();

		clinicToken = signToken(
			{ organizationId: ORG_A, clinicId: CLINIC_A, type: "clinic" },
			secret,
			3600,
		);
		const docSession = await issueStaffSession({
			organizationId: ORG_A,
			sessionId: doctorSessionId,
			user: {
				id: DOCTOR_1,
				fullName: "Врач Терапевт",
				role: "doctor",
				canSignMedicalRecords: true,
			},
		});
		doctorToken = docSession.staffToken;

		const mktSession = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: MARKETER_1,
				fullName: "Маркетолог Отчет",
				role: "marketer",
				canSignMedicalRecords: false,
			},
		});
		marketerToken = mktSession.staffToken;

		const seqRow = await withTenantReadCtx(ORG_A, async (tx) => {
			const [maxRow] = await tx
				.select({
					maxSeq: sql<number>`coalesce(max(${syncChangeLog.seqId}), 0)::int`,
				})
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, ORG_A));
			return Number(maxRow?.maxSeq ?? 0);
		});
		baselineSeq = seqRow;

		app = createTenantTestApp();
		await registerSyncRoutes(app);
		await registerWebsocketRoutes(app);
		await app.ready();
		await app.listen({ port: 0, host: "127.0.0.1" });
		const addr = app.server.address();
		assert.ok(addr && typeof addr === "object", "Fastify address must be bound");
		serverPort = addr.port;
	});

	after(async () => {
		if (secondaryBroker) {
			await secondaryBroker.stopPgBridge();
			secondaryBroker.clear();
		}
		if (app) {
			await app.close();
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. Stress reconnect (2 admins + 3 doctors): cashbox ledger, safe refund/deposit deferral, overlap preservation, MODBL merge, tombstones & HLC +3d skew rejection", async () => {
		const nowMs = Date.now();
		const nowIso = new Date(nowMs).toISOString();
		const appt1Id = fixtureUuid(NS, 101);
		const appt2Id = fixtureUuid(NS, 102);
		const overlapStart = "2026-12-10T09:00:00.000Z";
		const overlapEnd = "2026-12-10T10:00:00.000Z";
		const cashPayId = fixtureUuid(NS, 111);
		const cardPayId = fixtureUuid(NS, 112);
		const refundPayId = fixtureUuid(NS, 113);
		const depositPayId = fixtureUuid(NS, 114);
		const toothEntityId = `${PATIENT_ALL_ENTITIES}:16`;

		const receivedConflictEvents: Array<{ type: string; payload: unknown }> = [];
		const conflictSocket = {
			readyState: 1,
			on: () => {},
			send: (raw: string) => {
				const parsed: unknown = JSON.parse(raw);
				if (
					typeof parsed === "object" &&
					parsed !== null &&
					"type" in parsed &&
					parsed.type === "SCHEDULE_OVERLAP_CONFLICT"
				) {
					receivedConflictEvents.push({
						type: "SCHEDULE_OVERLAP_CONFLICT",
						payload: "payload" in parsed ? parsed.payload : null,
					});
				}
			},
			close: () => {},
		};
		wsBroker.addClient(
			conflictSocket as never,
			ORG_A,
			undefined,
			true,
			undefined,
			ADMIN_1,
			false,
		);

		try {
			// Batch 1: Admin 1 deletes patient + books first appointment + accepts cash payment; Doctor 1 marks tooth mesial/occlusal
			const batchAdmin1 = await SyncGatewayService.processPushBatch(
				ORG_A,
				{
					syncBatchId: fixtureUuid(NS, 301),
					clientId: "admin-1-offline-pc",
					sentAt: nowIso,
					mutations: [
						makeMutation({
							mutationId: fixtureUuid(NS, 302),
							entityKind: "patient",
							entityId: PATIENT_TOMBSTONED,
							action: "delete",
							payload: { reason: "Дубль карты приёма" },
							updatedAt: nowIso,
							authorUserId: ADMIN_1,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 303),
							entityKind: "appointment",
							entityId: appt1Id,
							action: "create",
							payload: {
								patientId: PATIENT_SCHEDULE_1,
								doctorUserId: DOCTOR_1,
								chairId: CHAIR_A,
								startsAt: overlapStart,
								endsAt: overlapEnd,
								status: "planned",
								notes: "Первичная запись офлайн",
							},
							updatedAt: nowIso,
							authorUserId: ADMIN_1,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 304),
							entityKind: "payment",
							entityId: cashPayId,
							action: "create",
							payload: {
								patientId: PATIENT_BILLING,
								invoiceId: INVOICE_CASH_ID,
								amountKopecks: 50000,
								method: "cash",
								payerFullName: "Платежный Пациент Б4",
							},
							updatedAt: nowIso,
							authorUserId: ADMIN_1,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 305),
							entityKind: "odontogram_state",
							entityId: toothEntityId,
							action: "update",
							payload: {
								patientId: PATIENT_ALL_ENTITIES,
								toothNumber: 16,
								statusCode: "caries",
								surfaces: ["mesial", "occlusal"],
							},
							updatedAt: nowIso,
							authorUserId: DOCTOR_1,
						}),
					],
				},
				ADMIN_1,
			);
			assert.equal(batchAdmin1.appliedCount + batchAdmin1.mergedCount, 4, `batchAdmin1 results: ${JSON.stringify(batchAdmin1.results)}`);
			assert.equal(batchAdmin1.rejectedCount, 0, `batchAdmin1 results: ${JSON.stringify(batchAdmin1.results)}`);

			// Batch 2: Admin 2 + Doctors 2/3 reconnect with:
			// - card payment (goes via cashbox processor, fiscal receipt queued, settles invoice)
			// - offline refund & uncovered deposit payment (safely deferred to planned + clinical_tasks)
			// - overlapping appointment on same doctor/chair/slot (both preserved with conflict_group_id)
			// - Doctor 2 adds "distal" surface on tooth 16 (union with mesial/occlusal)
			// - Offline edit on deleted PATIENT_TOMBSTONED (strictly rejected)
			// - Offline edit on PATIENT_SKEW claiming +3 days clock skew (clamped by HLC, rejected as stale against serverUpdatedAt)
			const plus3DaysIso = new Date(nowMs + 3 * 86_400_000).toISOString();
			const clampRes = clampClientTimestampWithHlc(nowMs + 3 * 86_400_000, nowMs);
			assert.equal(clampRes.wasClamped, true);
			assert.ok(clampRes.clampedMs <= nowMs + HLC_MAX_DRIFT_MS + 5);
			assert.ok(clampRes.effectiveLwwMs <= nowMs);

			const batchReconnect = await SyncGatewayService.processPushBatch(
				ORG_A,
				{
					syncBatchId: fixtureUuid(NS, 310),
					clientId: "admin-2-doctor-2-reconnect",
					sentAt: nowIso,
					mutations: [
						makeMutation({
							mutationId: fixtureUuid(NS, 311),
							entityKind: "payment",
							entityId: cardPayId,
							action: "create",
							payload: {
								patientId: PATIENT_BILLING,
								invoiceId: INVOICE_CASH_ID,
								amountKopecks: 100000,
								method: "card",
								payerFullName: "Платежный Пациент Б4",
							},
							updatedAt: nowIso,
							authorUserId: ADMIN_2,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 312),
							entityKind: "payment",
							entityId: refundPayId,
							action: "create",
							payload: {
								patientId: PATIENT_BILLING,
								amountKopecks: -15000,
								method: "card",
								isRefund: true,
							},
							updatedAt: nowIso,
							authorUserId: ADMIN_2,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 313),
							entityKind: "payment",
							entityId: depositPayId,
							action: "create",
							payload: {
								patientId: PATIENT_BILLING,
								amountKopecks: 300000,
								method: "deposit",
							},
							updatedAt: nowIso,
							authorUserId: ADMIN_2,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 314),
							entityKind: "appointment",
							entityId: appt2Id,
							action: "create",
							payload: {
								patientId: PATIENT_SCHEDULE_2,
								doctorUserId: DOCTOR_1,
								chairId: CHAIR_A,
								startsAt: overlapStart,
								endsAt: overlapEnd,
								status: "planned",
								notes: "Вторая запись на то же время",
							},
							updatedAt: nowIso,
							authorUserId: DOCTOR_2,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 315),
							entityKind: "odontogram_state",
							entityId: toothEntityId,
							action: "update",
							payload: {
								patientId: PATIENT_ALL_ENTITIES,
								toothNumber: 16,
								statusCode: "caries",
								surfaces: ["distal"],
							},
							updatedAt: new Date(nowMs + 2000).toISOString(),
							authorUserId: DOCTOR_3,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 316),
							entityKind: "patient",
							entityId: PATIENT_TOMBSTONED,
							action: "update",
							payload: { notes: "Попытка воскрешения после удаления" },
							updatedAt: new Date(nowMs + 3000).toISOString(),
							authorUserId: DOCTOR_2,
						}),
						makeMutation({
							mutationId: fixtureUuid(NS, 317),
							entityKind: "patient",
							entityId: PATIENT_SKEW,
							action: "update",
							payload: { notes: "Захват через сдвиг часов +3 дня" },
							updatedAt: plus3DaysIso,
							authorUserId: DOCTOR_3,
						}),
					],
				},
				ADMIN_2,
			);

			assert.equal(batchReconnect.rejectedCount, 1, "Deleted patient update must be rejected");
			const tombRes = batchReconnect.results.find((r) => r.entityId === PATIENT_TOMBSTONED);
			assert.equal(tombRes?.status, "rejected");

			const refundRes = batchReconnect.results.find((r) => r.entityId === refundPayId);
			const depositRes = batchReconnect.results.find((r) => r.entityId === depositPayId);
			assert.equal(refundRes?.status, "conflict_resolved");
			assert.equal(depositRes?.status, "conflict_resolved");

			const cashRes = batchAdmin1.results.find((r) => r.entityId === cashPayId);
			const cardRes = batchReconnect.results.find((r) => r.entityId === cardPayId);
			assert.equal(cashRes?.status, "applied");
			assert.equal(cardRes?.status, "applied");
			const cashServerId =
				typeof cashRes?.currentServerEntity?.id === "string"
					? cashRes.currentServerEntity.id
					: cashPayId;
			const cardServerId =
				typeof cardRes?.currentServerEntity?.id === "string"
					? cardRes.currentServerEntity.id
					: cardPayId;

			// Verify HLC skew rejection directly on PG18 patient row & CRDT helper
			await withTenantReadCtx(ORG_A, async (tx) => {
				const [skewRow] = await tx
					.select({ notes: patients.notes })
					.from(patients)
					.where(and(eq(patients.organizationId, ORG_A), eq(patients.id, PATIENT_SKEW)));
				assert.equal(skewRow?.notes, "Серверная заметка");

				const [invoiceRow] = await tx
					.select()
					.from(patientInvoices)
					.where(and(eq(patientInvoices.organizationId, ORG_A), eq(patientInvoices.id, INVOICE_CASH_ID)));
				assert.equal(invoiceRow?.totalPriceKopecks, 150000n);
				assert.equal(invoiceRow?.status, "paid");
				assert.ok(invoiceRow?.paidAt, "Settled invoice must record paidAt");

				const payRows = await tx
					.select()
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, ORG_A),
							inArray(payments.id, [cashServerId, cardServerId, refundPayId, depositPayId]),
						),
					);
				const byId = new Map(payRows.map((row) => [row.id, row]));
				assert.equal(byId.get(cashServerId)?.status, "paid");
				assert.equal(byId.get(cardServerId)?.status, "paid");
				assert.equal(byId.get(refundPayId)?.status, "planned");
				assert.equal(byId.get(depositPayId)?.status, "planned");

				const cashOps = await tx
					.select()
					.from(cashOperations)
					.where(eq(cashOperations.organizationId, ORG_A));
				assert.ok(cashOps.length >= 1, "Cash payment must create cash_operations row");

				const receipts = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.organizationId, ORG_A));
				assert.ok(receipts.length >= 2, "Cash and card payments must enqueue fiscal receipts");

				// Both overlapping appointments survived with conflict flags
				const apptRows = await tx
					.select()
					.from(appointments)
					.where(and(eq(appointments.organizationId, ORG_A), inArray(appointments.id, [appt1Id, appt2Id])));
				assert.equal(apptRows.length, 2, "Neither patient booking may be silently lost");
				assert.equal(apptRows[0]?.hasScheduleConflict, true);
				assert.equal(apptRows[1]?.hasScheduleConflict, true);
				assert.ok(apptRows[0]?.conflictGroupId);
				assert.equal(apptRows[0]?.conflictGroupId, apptRows[1]?.conflictGroupId);

				const tasks = await tx
					.select({ id: clinicalTasks.id, taskType: clinicalTasks.taskType })
					.from(clinicalTasks)
					.where(eq(clinicalTasks.organizationId, ORG_A));
				assert.ok(tasks.some((t) => t.taskType === "schedule_overlap_conflict"));
				assert.ok(tasks.filter((t) => t.taskType === "cashbox_offline_review").length >= 2);

				// MODBL union merge preserved all 3 surfaces
				const [toothRow] = await tx
					.select()
					.from(toothStates)
					.where(and(eq(toothStates.organizationId, ORG_A), eq(toothStates.patientId, PATIENT_ALL_ENTITIES)));
				assert.ok(toothRow);
				const mergedSurfaces = Array.isArray(toothRow.surfaces) ? toothRow.surfaces : [];
				assert.ok(mergedSurfaces.includes("mesial"), `Expected mesial in ${JSON.stringify(mergedSurfaces)}`);
				assert.ok(mergedSurfaces.includes("occlusal"), `Expected occlusal in ${JSON.stringify(mergedSurfaces)}`);
				assert.ok(mergedSurfaces.includes("distal"), `Expected distal in ${JSON.stringify(mergedSurfaces)}`);

				// Deleted patient cannot be resurrected and has tombstone
				const [deletedPat] = await tx
					.select({ status: patients.status })
					.from(patients)
					.where(and(eq(patients.organizationId, ORG_A), eq(patients.id, PATIENT_TOMBSTONED)));
				assert.equal(deletedPat?.status, "archived");
			});

			// Post-commit WS overlap alert was delivered only after TX commit
			assert.ok(receivedConflictEvents.length >= 1, "WS overlap conflict notification must fire post-commit");

			// Shared HLC CRDT direct skew guard verification
			const crdtCheck = mergeFieldLevelCrdt({
				entityKind: "patient",
				entityId: PATIENT_SKEW,
				serverEntity: { notes: "Honest Server" },
				serverVector: {
					notes: { updatedAt: new Date(nowMs + 70_000).toISOString(), clientId: "honest", version: 1 },
				},
				clientPatch: { notes: "Spoofed +3d Clock" },
				clientUpdatedAt: plus3DaysIso,
				serverUpdatedAt: new Date(nowMs + 70_000).toISOString(),
				clientId: "skewed-tablet",
			});
			assert.equal(crdtCheck.mergedEntity.notes, "Honest Server");
		} finally {
			wsBroker.removeClient(conflictSocket as never);
		}
	});

	test("2. SYNC-3 READ ONLY pullChanges via sync_change_log.seq_id hydrates all 15 entity classes + tombstones without secret leak", async () => {
		const visitId = fixtureUuid(NS, 401);
		const diaryId = fixtureUuid(NS, 402);
		const planId = fixtureUuid(NS, 403);
		const planItemId = fixtureUuid(NS, 404);
		const taskId = fixtureUuid(NS, 405);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(patients)
				.set({ notes: "Обновлен для SYNC-3 pullChanges" })
				.where(and(eq(patients.organizationId, ORG_A), eq(patients.id, PATIENT_ALL_ENTITIES)));
			await tx
				.update(chairs)
				.set({ room: "Кабинет 101" })
				.where(and(eq(chairs.organizationId, ORG_A), eq(chairs.id, CHAIR_A)));
			await tx
				.update(users)
				.set({ email: "doctor2-b4@dente.local" })
				.where(and(eq(users.organizationId, ORG_A), eq(users.id, DOCTOR_2)));
			await tx.insert(serviceCatalogItems).values({
				id: SERVICE_ID,
				organizationId: ORG_A,
				code: "B4-TEST-01",
				title: "Консультация Б4",
				priceKopecks: 120000n,
			});
			await tx.insert(visits).values({
				id: visitId,
				organizationId: ORG_A,
				patientId: PATIENT_ALL_ENTITIES,
				status: "draft",
			});
			await tx.insert(visitDiaries).values({
				id: diaryId,
				organizationId: ORG_A,
				visitId,
				patientId: PATIENT_ALL_ENTITIES,
				complaint: "Боль при накусывании",
			});
			await tx.insert(treatmentPlans).values({
				id: planId,
				organizationId: ORG_A,
				patientId: PATIENT_ALL_ENTITIES,
				doctorId: DOCTOR_1,
				name: "План Б4",
				title: "План Б4",
			});
			await tx.insert(treatmentItems).values({
				id: planItemId,
				organizationId: ORG_A,
				patientId: PATIENT_ALL_ENTITIES,
				visitId,
				treatmentPlanId: planId,
				serviceId: SERVICE_ID,
				toothCode: "16",
				title: "Пломба Б4",
				priceKopecks: 450000n,
				unitPriceKopecks: 450000n,
			});
			await tx.execute(sql`
				INSERT INTO "clinical_tasks" (
					"id",
					"organization_id",
					"patient_id",
					"treatment_plan_id",
					"assigned_doctor_id",
					"task_type",
					"status",
					"title"
				) VALUES (
					${taskId}::uuid,
					${ORG_A}::uuid,
					${PATIENT_ALL_ENTITIES}::uuid,
					${planId}::uuid,
					${DOCTOR_1}::uuid,
					'recall_followup',
					'pending'::clinical_task_status,
					'Контрольный осмотр'
				)
			`);
			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_A,
				name: "Семья Б4",
				groupName: "Семья Б4",
				balanceKopecks: 200000n,
			});
			await tx.insert(dmsGuaranteeLetters).values({
				id: DMS_LETTER_ID,
				organizationId: ORG_A,
				patientId: PATIENT_ALL_ENTITIES,
				patientFullName: "Синхронизация Сущностей Б4",
				policyNumber: "POL-B4-001",
				insurerName: "СОГАЗ-Тест",
				letterNumber: "GL-B4-01",
				issueDate: "2026-12-01",
				validFrom: "2026-12-01",
				validUntil: "2027-12-01",
			});
			await tx.insert(patientInvoices).values({
				id: INVOICE_PULL_ID,
				organizationId: ORG_A,
				patientId: PATIENT_ALL_ENTITIES,
				totalPriceKopecks: 450000n,
				status: "issued",
			});
		});

		const pulled = await SyncStreamTransport.pullChanges(ORG_A, undefined, {
			sinceSeq: baselineSeq,
			limit: 200,
		});

		assert.ok((pulled.latestSeqId ?? 0) > baselineSeq);
		assert.ok(typeof pulled.serverTimeMs === "number" && pulled.serverTimeMs > 0);
		assert.ok(pulled.patients.length >= 1);
		assert.ok(pulled.visits.length >= 1);
		assert.ok(pulled.visitDiaries.length >= 1);
		assert.ok(pulled.payments.length >= 1);
		assert.ok(pulled.appointments.length >= 2);
		assert.ok(pulled.toothStates.length >= 1);
		assert.ok((pulled.invoices ?? []).length >= 1);
		assert.ok((pulled.treatmentPlans ?? []).length >= 1);
		assert.ok((pulled.treatmentItems ?? []).length >= 1);
		assert.ok((pulled.clinicalTasks ?? []).length >= 1);
		assert.ok((pulled.serviceCatalogItems ?? []).length >= 1);
		assert.ok((pulled.chairs ?? []).length >= 1);
		assert.ok((pulled.users ?? []).length >= 1);
		assert.ok((pulled.familyGroups ?? []).length >= 1);
		assert.ok((pulled.dmsGuaranteeLetters ?? []).length >= 1);
		assert.ok(pulled.tombstones.length >= 1);

		// Verify users projection never exposes password/pin hashes
		for (const rawUser of pulled.users ?? []) {
			if (typeof rawUser === "object" && rawUser !== null) {
				assert.equal("passwordHash" in rawUser, false);
				assert.equal("pinCodeHash" in rawUser, false);
			}
		}

		// Incremental delta check via seq_id + HTTP GET /api/sync/pull X-Server-Time-Ms
		const httpPullRes = await app.inject({
			method: "GET",
			url: `/api/sync/pull?sinceSeq=${baselineSeq}&limit=100`,
			headers: {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": doctorToken,
			},
		});
		assert.equal(httpPullRes.statusCode, 200);
		assert.ok(httpPullRes.headers["x-server-time-ms"]);
		const httpJson = httpPullRes.json();
		assert.ok(Array.isArray(httpJson.treatmentPlans));
		assert.ok(typeof httpJson.latestSeqId === "number");
	});

	test("3. SYNC-6 PG18 LISTEN/NOTIFY cross-broker Pub/Sub, lastSeqId delta catchup with 152-FZ filtering & real session revocation", async () => {
		const dbUrl = process.env.DATABASE_URL;
		assert.ok(dbUrl && dbUrl.length > 0, "DATABASE_URL must be loaded for PG18 LISTEN/NOTIFY test");

		secondaryBroker = new WebsocketBrokerInstance();
		await secondaryBroker.startPgBridge(dbUrl);
		await wsBroker.startPgBridge(dbUrl);

		const wsUrl = `ws://127.0.0.1:${serverPort}/api/ws/schedule`;
		const docClient = await connectWsClient(wsUrl);
		const mktClient = await connectWsClient(wsUrl);

		try {
			docClient.ws.send(
				JSON.stringify({
					type: "AUTH",
					payload: {
						clinicToken,
						staffToken: doctorToken,
						lastSeqId: baselineSeq,
					},
				}),
			);
			const docAuthOk = await docClient.waitForFrame((f) => f.type === "AUTH_OK");
			assert.ok(typeof docAuthOk.payload?.serverTimeMs === "number");

			const docCatchup = await docClient.waitForFrame((f) => f.type === "SYNC_CATCHUP_DELTA");
			const docChanges = Array.isArray(docCatchup.payload?.changes)
				? docCatchup.payload.changes
				: [];
			assert.ok(docChanges.length > 0, "Doctor must receive sync_change_log catchup delta");
			assert.ok(
				docChanges.some(
					(c) =>
						typeof c === "object" &&
						c !== null &&
						"entityKind" in c &&
						(c.entityKind === "visit_diary" || c.entityKind === "treatment_plan"),
				),
				"Doctor catchup must include clinical changes",
			);

			// Non-clinical marketer client receives catchup WITHOUT clinical entity kinds (152-FZ)
			mktClient.ws.send(
				JSON.stringify({
					type: "AUTH",
					payload: {
						clinicToken,
						staffToken: marketerToken,
						lastSeqId: baselineSeq,
					},
				}),
			);
			await mktClient.waitForFrame((f) => f.type === "AUTH_OK");
			const mktCatchup = await mktClient.waitForFrame((f) => f.type === "SYNC_CATCHUP_DELTA");
			const mktChanges = Array.isArray(mktCatchup.payload?.changes)
				? mktCatchup.payload.changes
				: [];
			const forbiddenKinds = new Set([
				"visit",
				"visit_diary",
				"odontogram_state",
				"treatment_plan",
				"treatment_item",
				"clinical_task",
			]);
			assert.equal(
				mktChanges.some(
					(c) =>
						typeof c === "object" &&
						c !== null &&
						"entityKind" in c &&
						typeof c.entityKind === "string" &&
						forbiddenKinds.has(c.entityKind),
				),
				false,
				"Marketer catchup delta must strip clinical entity kinds (152-FZ)",
			);

			// Cross-broker PG18 NOTIFY broadcast from secondaryBroker -> delivered to primary wsBroker socket
			await secondaryBroker.broadcastToOrganization(ORG_A, {
				type: "SCHEDULE_UPDATED",
				payload: { crossBrokerPing: true },
			});
			const crossFrame = await mktClient.waitForFrame(
				(f) => f.type === "SCHEDULE_UPDATED",
				4000,
			);
			assert.equal(crossFrame.payload?.crossBrokerPing, true);

			// Cross-broker PG18 NOTIFY session revocation: secondaryBroker.disconnectUser -> closes doctor's live socket on wsBroker!
			const closePromise = docClient.waitForClose(4000);
			secondaryBroker.disconnectUser(ORG_A, DOCTOR_1, "cross_broker_logout");
			const closed = await closePromise;
			assert.equal(closed.code, 4401);

			// Real DB session revocation prevents reconnect with the same doctorToken
			await revokeStaffSession({
				organizationId: ORG_A,
				userId: DOCTOR_1,
				sessionId: doctorSessionId,
				token: doctorToken,
				reason: "logout_test",
			});
			const retryClient = await connectWsClient(wsUrl);
			try {
				const retryClose = retryClient.waitForClose(4000);
				retryClient.ws.send(
					JSON.stringify({
						type: "AUTH",
						payload: {
							clinicToken,
							staffToken: doctorToken,
						},
					}),
				);
				const retryClosed = await retryClose;
				assert.equal(retryClosed.code, 4401);
			} finally {
				if (retryClient.ws.readyState < 2) {
					retryClient.ws.close();
				}
			}
		} finally {
			if (docClient.ws.readyState < 2) docClient.ws.close();
			if (mktClient.ws.readyState < 2) mktClient.ws.close();
		}
	});

	test("4. DDL 0312 FORCE ROW LEVEL SECURITY isolates sync_change_log under non-bypass PG18 role", async () => {
		const roleMeta = await withSuperuserBypass(async (tx) =>
			tx.execute(
				sql`SELECT current_user AS role_name, (rolsuper OR rolbypassrls) AS is_privileged FROM pg_roles WHERE rolname = current_user`,
			),
		);
		// Positive control: ORG_A reads its own sync_change_log rows under tx-local non-superuser role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["sync_change_log"] },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				const ownRows = await tx
					.select({ id: syncChangeLog.id })
					.from(syncChangeLog)
					.where(eq(syncChangeLog.organizationId, ORG_A))
					.limit(5);
				assert.ok(ownRows.length >= 1, "ORG_A must read its own sync_change_log rows");
			},
		);

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: ["sync_change_log"] },
			async (tx) => {
				const unscoped = await tx
					.select({ id: syncChangeLog.id })
					.from(syncChangeLog)
					.where(eq(syncChangeLog.organizationId, ORG_A));
				assert.equal(unscoped.length, 0, "Empty tenant must see 0 sync_change_log rows");
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["sync_change_log"] },
			async (tx) => {
				const leakedRows = await tx
					.select({ id: syncChangeLog.id })
					.from(syncChangeLog)
					.where(eq(syncChangeLog.organizationId, ORG_A));
				assert.equal(leakedRows.length, 0, "ORG_B must see 0 sync_change_log rows from ORG_A");
			},
		);
	});
});
