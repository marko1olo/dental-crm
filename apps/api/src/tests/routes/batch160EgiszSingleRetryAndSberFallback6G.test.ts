/**
 * batch160EgiszSingleRetryAndSberFallback6G.test.ts
 *
 * Real PG18 + FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS) 6G tests:
 * 1. POST /api/egisz/outbox/:outboxId/retry:
 *    - validates UUID param and idempotency-key header (400)
 *    - enforces tenant isolation under FORCE RLS (cross-tenant -> 404, 0 foreign rows visible)
 *    - rejects already registered / delivered / sending / validating rows (409 Conflict)
 *    - rejects non-solo doctor (403), allows solo_doctor
 *    - unconfigured ViPNet channel returns 503 and updates ONLY target outboxId
 *    - configured gateway dispatches ONLY target outboxId (neighbor failed row stays byte-for-byte intact!)
 *    - DLQ-exhausted row (attempts === maxAttempts) gets 1 manual retry attempt and succeeds
 *    - missing/unsigned diary returns honest { success: false, item: { status: "rejected_by_remd" } }
 * 2. Direct exported Sber POS handlers WITHOUT txCtx (all 5 exports):
 *    - bare clinic token -> 401 StaffAuthRequired
 *    - team doctor (small_clinic) -> 403 CashboxDoctorForbidden
 *    - solo_doctor -> passes FINANCE_CASHBOX_WRITE_PERMISSION to validation/lookup (400/404)
 * 3. previewSvg darkroom WCAG contrast:
 *    - removes #0d9488 / #2dd4bf / #5eead4 / var(--teal)
 *    - uses #0f766e on badge accents and >= 4.5:1 luminance contrast for every text fallback hex on #090d16
 *    - XML-escapes untrusted study title and toothCode
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ImagingStudy } from "@dental/shared";
import {
	egiszOutbox,
	organizations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { registerEgiszOutboxRoutes } from "../../routes/egisz/outboxRoutes.js";
import { previewSvg } from "../../routes/imaging/previewSvg.js";
import {
	getSberPosStatusHandler,
	initiateSberPosPaymentHandler,
	reconcileRrnHandler,
	sberPosTransactionHandler,
	voidSberPosHandler,
} from "../../routes/payments/sberWebhook/idempotencyHandler.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch160EgiszSingleRetryAndSberFallback6G";
const TEST_SECRET = "batch160-egisz-sber-fallback-secret-".padEnd(48, "e");

const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_NO_VIPNET = fixtureUuid(NS, 4);

const OWNER_A = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 12);
const OWNER_B = fixtureUuid(NS, 13);
const SOLO_DOCTOR = fixtureUuid(NS, 14);
const OWNER_NO_VIPNET = fixtureUuid(NS, 15);
const DOCTOR_NO_VIPNET = fixtureUuid(NS, 16);

const PATIENT_A = fixtureUuid(NS, 21);
const PATIENT_NO_VIPNET = fixtureUuid(NS, 22);
const PATIENT_SOLO = fixtureUuid(NS, 23);

const VISIT_SIGNED_A = fixtureUuid(NS, 31);
const VISIT_UNSIGNED_A = fixtureUuid(NS, 32);
const VISIT_NO_VIPNET = fixtureUuid(NS, 33);
const VISIT_SOLO = fixtureUuid(NS, 34);

const OUTBOX_TARGET_A = fixtureUuid(NS, 41);
const OUTBOX_NEIGHBOR_A = fixtureUuid(NS, 42);
const OUTBOX_REGISTERED_A = fixtureUuid(NS, 43);
const OUTBOX_DELIVERED_A = fixtureUuid(NS, 44);
const OUTBOX_SENDING_A = fixtureUuid(NS, 45);
const OUTBOX_VALIDATING_A = fixtureUuid(NS, 46);
const OUTBOX_DLQ_A = fixtureUuid(NS, 47);
const OUTBOX_UNSIGNED_A = fixtureUuid(NS, 48);

const OUTBOX_NOVIP_TARGET = fixtureUuid(NS, 51);
const OUTBOX_NOVIP_NEIGHBOR = fixtureUuid(NS, 52);
const OUTBOX_SOLO_TARGET = fixtureUuid(NS, 61);

function srgbToLinear(channel: number): number {
	const c = channel / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
	const clean = hex.replace("#", "");
	const r = Number.parseInt(clean.slice(0, 2), 16);
	const g = Number.parseInt(clean.slice(2, 4), 16);
	const b = Number.parseInt(clean.slice(4, 6), 16);
	return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
	const l1 = relativeLuminance(hexA);
	const l2 = relativeLuminance(hexB);
	const lighter = Math.max(l1, l2);
	const darker = Math.min(l1, l2);
	return (lighter + 0.05) / (darker + 0.05);
}

function parseJsonBody(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(parsed)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

function baseOutboxValues(params: {
	id: string;
	organizationId: string;
	visitId: string;
	patientId: string;
	doctorId: string;
	dedupeKey: string;
	status: typeof egiszOutbox.$inferInsert.status;
	attempts?: number;
	maxAttempts?: number;
	lastErrorClass?: string | null;
	lastErrorMessage?: string | null;
	updatedAt?: Date;
}) {
	return {
		id: params.id,
		organizationId: params.organizationId,
		visitId: params.visitId,
		patientId: params.patientId,
		doctorId: params.doctorId,
		docTypeNsiCode: "108",
		status: params.status,
		payloadXml: "<ClinicalDocument><title>Test SEMD</title></ClinicalDocument>",
		payloadHashSha256: "abc123hash",
		doctorSignaturePkcs7: "cGtjczctc2lnbmF0dXJl",
		doctorCertSerial: "0123456789ABCDEF",
		doctorCertSubject: "CN=Тестовый Врач",
		doctorSignedAt: new Date("2026-12-01T10:00:00.000Z"),
		attempts: params.attempts ?? 1,
		maxAttempts: params.maxAttempts ?? 5,
		dedupeKey: params.dedupeKey,
		lastErrorClass: params.lastErrorClass ?? null,
		lastErrorMessage: params.lastErrorMessage ?? null,
		...(params.updatedAt ? { updatedAt: params.updatedAt } : {}),
	};
}

describe("Batch160 — EGISZ single-item retry, Sber direct fallback guard & previewSvg contrast (6G)", () => {
	let app: FastifyInstance;
	let mockGatewayServer: http.Server;
	let receivedRemdDocumentIds: string[] = [];

	let ownerAToken = "";
	let doctorAToken = "";
	let ownerBToken = "";
	let clinicAToken = "";
	let clinicBToken = "";
	let soloDoctorToken = "";
	let ownerNoVipnetToken = "";

	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		EGISZ_N3_BASE_URL: process.env.EGISZ_N3_BASE_URL,
		EGISZ_N3_AUTH_GUID: process.env.EGISZ_N3_AUTH_GUID,
		EGISZ_N3_GUID: process.env.EGISZ_N3_GUID,
		EGISZ_N3_ID_LPU: process.env.EGISZ_N3_ID_LPU,
		EGISZ_N3_LPU_ID: process.env.EGISZ_N3_LPU_ID,
		EGISZ_CLINIC_OID: process.env.EGISZ_CLINIC_OID,
		EGISZ_N3_EVENTLOG_TOKEN: process.env.EGISZ_N3_EVENTLOG_TOKEN,
		EGISZ_N3_API_KEY: process.env.EGISZ_N3_API_KEY,
		EGISZ_N3_VIPNET_ACTIVE: process.env.EGISZ_N3_VIPNET_ACTIVE,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};

	const neighborFrozenUpdatedAt = new Date("2026-12-10T08:15:00.000Z");

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		delete process.env.EGISZ_N3_AUTH_GUID;
		delete process.env.EGISZ_N3_GUID;
		delete process.env.EGISZ_N3_ID_LPU;
		delete process.env.EGISZ_N3_LPU_ID;
		delete process.env.EGISZ_CLINIC_OID;
		delete process.env.EGISZ_N3_EVENTLOG_TOKEN;
		delete process.env.EGISZ_N3_API_KEY;
		delete process.env.EGISZ_N3_VIPNET_ACTIVE;

		mockGatewayServer = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				if (req.method === "POST" && req.url === "/remd/documents") {
					const raw = Buffer.concat(chunks).toString("utf8");
					const body = parseJsonBody(raw);
					const docId = typeof body.documentId === "string" ? body.documentId : "";
					receivedRemdDocumentIds.push(docId);
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							status: "Registered",
							transactionId: `TX-${docId.slice(0, 8)}`,
							remdDocumentId: `REMD-${docId.slice(0, 8)}`,
							registrationDate: "2026-12-30T12:00:00.000Z",
						}),
					);
					return;
				}
				res.writeHead(404, { "content-type": "application/json" });
				res.end(JSON.stringify({ error: "Not found" }));
			});
		});

		await new Promise<void>((resolve) => {
			mockGatewayServer.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = mockGatewayServer.address() as AddressInfo | null;
		assert.ok(addr !== null, "Mock OIIS HTTP server must bind to an ephemeral port");
		const gatewayBaseUrl = `http://127.0.0.1:${addr.port}`;
		process.env.EGISZ_N3_BASE_URL = gatewayBaseUrl;

		const n3DbConfig = {
			authGuid: "11111111-2222-3333-4444-555555555555",
			idLpu: "22222222-3333-4444-5555-666666666666",
			clinicOid: "1.2.643.5.1.13.13.12.2.77.99160",
			emkServiceUrl: `${gatewayBaseUrl}/emk/EMKService.svc`,
			pixServiceUrl: `${gatewayBaseUrl}/emk/PixService.svc`,
			nsiFhirUrl: `${gatewayBaseUrl}/nsi/fhir/term/`,
			eventLogApiUrl: `${gatewayBaseUrl}/eventlog/`,
			eventLogToken: "synthetic-b160-token-0001", // gitleaks:allow
			isVipnetChannelActive: false,
			timeoutMs: 5000,
		};

		invalidateRoleMatrixCache();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO, ORG_NO_VIPNET]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch160 Clinic A",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { n3HealthVipnetConfig: n3DbConfig },
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец А", role: "owner", isActive: true },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач Командный А", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестов Пациент А",
				birthDate: "1990-05-05",
			});
			await tx.insert(visits).values([
				{ id: VISIT_SIGNED_A, organizationId: ORG_A, patientId: PATIENT_A, status: "signed" },
				{ id: VISIT_UNSIGNED_A, organizationId: ORG_A, patientId: PATIENT_A, status: "draft" },
			]);
			await tx.insert(visitDiaries).values({
				organizationId: ORG_A,
				visitId: VISIT_SIGNED_A,
				patientId: PATIENT_A,
				doctorId: DOCTOR_A,
				content: "Осмотр завершён.",
				isLocked: true,
				lockedAt: new Date("2026-12-01T10:00:00.000Z"),
			});
			await tx.insert(egiszOutbox).values([
				baseOutboxValues({
					id: OUTBOX_TARGET_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-target-a",
					status: "failed",
					attempts: 1,
					lastErrorClass: "TransmissionError",
					lastErrorMessage: "Временный сбой шлюза",
				}),
				baseOutboxValues({
					id: OUTBOX_NEIGHBOR_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-neighbor-a",
					status: "failed",
					attempts: 2,
					lastErrorClass: "TransmissionError",
					lastErrorMessage: "Соседняя ошибка",
					updatedAt: neighborFrozenUpdatedAt,
				}),
				baseOutboxValues({
					id: OUTBOX_REGISTERED_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-registered-a",
					status: "registered_in_remd",
				}),
				baseOutboxValues({
					id: OUTBOX_DELIVERED_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-delivered-a",
					status: "delivered_to_epgu",
				}),
				baseOutboxValues({
					id: OUTBOX_SENDING_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-sending-a",
					status: "sending",
				}),
				baseOutboxValues({
					id: OUTBOX_VALIDATING_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-validating-a",
					status: "validating",
				}),
				baseOutboxValues({
					id: OUTBOX_DLQ_A,
					organizationId: ORG_A,
					visitId: VISIT_SIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-dlq-a",
					status: "failed",
					attempts: 5,
					maxAttempts: 5,
					lastErrorClass: "DeadLetterQueueExhausted",
					lastErrorMessage: "Исчерпан лимит попыток",
				}),
				baseOutboxValues({
					id: OUTBOX_UNSIGNED_A,
					organizationId: ORG_A,
					visitId: VISIT_UNSIGNED_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					dedupeKey: "b160-unsigned-a",
					status: "failed",
					attempts: 1,
				}),
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch160 Clinic B",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { n3HealthVipnetConfig: n3DbConfig },
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец Б",
				role: "owner",
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_NO_VIPNET, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NO_VIPNET,
				name: "Batch160 No ViPNet Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{ id: OWNER_NO_VIPNET, organizationId: ORG_NO_VIPNET, fullName: "Владелец Без Шлюза", role: "owner", isActive: true },
				{ id: DOCTOR_NO_VIPNET, organizationId: ORG_NO_VIPNET, fullName: "Врач Без Шлюза", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PATIENT_NO_VIPNET,
				organizationId: ORG_NO_VIPNET,
				fullName: "Тестов Без Шлюза",
			});
			await tx.insert(visits).values({
				id: VISIT_NO_VIPNET,
				organizationId: ORG_NO_VIPNET,
				patientId: PATIENT_NO_VIPNET,
				status: "signed",
			});
			await tx.insert(egiszOutbox).values([
				baseOutboxValues({
					id: OUTBOX_NOVIP_TARGET,
					organizationId: ORG_NO_VIPNET,
					visitId: VISIT_NO_VIPNET,
					patientId: PATIENT_NO_VIPNET,
					doctorId: DOCTOR_NO_VIPNET,
					dedupeKey: "b160-novip-target",
					status: "failed",
					attempts: 1,
				}),
				baseOutboxValues({
					id: OUTBOX_NOVIP_NEIGHBOR,
					organizationId: ORG_NO_VIPNET,
					visitId: VISIT_NO_VIPNET,
					patientId: PATIENT_NO_VIPNET,
					doctorId: DOCTOR_NO_VIPNET,
					dedupeKey: "b160-novip-neighbor",
					status: "failed",
					attempts: 1,
					updatedAt: neighborFrozenUpdatedAt,
				}),
			]);
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Batch160 Solo Doctor",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { n3HealthVipnetConfig: n3DbConfig },
			});
			await tx.insert(users).values({
				id: SOLO_DOCTOR,
				organizationId: ORG_SOLO,
				fullName: "Соло Врач",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Пациент Соло",
			});
			await tx.insert(visits).values({
				id: VISIT_SOLO,
				organizationId: ORG_SOLO,
				patientId: PATIENT_SOLO,
				status: "signed",
			});
			await tx.insert(visitDiaries).values({
				organizationId: ORG_SOLO,
				visitId: VISIT_SOLO,
				patientId: PATIENT_SOLO,
				doctorId: SOLO_DOCTOR,
				content: "Соло-приём завершён.",
				isLocked: true,
				lockedAt: new Date("2026-12-01T10:00:00.000Z"),
			});
			await tx.insert(egiszOutbox).values(
				baseOutboxValues({
					id: OUTBOX_SOLO_TARGET,
					organizationId: ORG_SOLO,
					visitId: VISIT_SOLO,
					patientId: PATIENT_SOLO,
					doctorId: SOLO_DOCTOR,
					dedupeKey: "b160-solo-target",
					status: "failed",
					attempts: 0,
				}),
			);
		});

		const ownerASession = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Владелец А", role: "owner" },
		});
		const doctorASession = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: DOCTOR_A, fullName: "Врач Командный А", role: "doctor" },
		});
		const ownerBSession = await issueStaffSession({
			organizationId: ORG_B,
			user: { id: OWNER_B, fullName: "Владелец Б", role: "owner" },
		});
		const soloDoctorSession = await issueStaffSession({
			organizationId: ORG_SOLO,
			user: { id: SOLO_DOCTOR, fullName: "Соло Врач", role: "doctor" },
		});
		const ownerNoVipnetSession = await issueStaffSession({
			organizationId: ORG_NO_VIPNET,
			user: { id: OWNER_NO_VIPNET, fullName: "Владелец Без Шлюза", role: "owner" },
		});

		ownerAToken = ownerASession.staffToken;
		doctorAToken = doctorASession.staffToken;
		ownerBToken = ownerBSession.staffToken;
		clinicAToken = signToken({ organizationId: ORG_A }, TEST_SECRET, 3600);
		clinicBToken = signToken({ organizationId: ORG_B }, TEST_SECRET, 3600);
		soloDoctorToken = soloDoctorSession.staffToken;
		ownerNoVipnetToken = ownerNoVipnetSession.staffToken;

		app = createTenantTestApp();
		registerEgiszOutboxRoutes(app);

		// Direct exported Sber POS handlers invoked with NO txCtx (tests legacy fallback guard!)
		app.post("/__test/direct/sber/initiate", (req, rep) => initiateSberPosPaymentHandler(req, rep));
		app.get("/__test/direct/sber/status/:orderId", (req, rep) => getSberPosStatusHandler(req, rep));
		app.post("/__test/direct/sber/reconcile", (req, rep) => reconcileRrnHandler(req, rep));
		app.post("/__test/direct/sber/void", (req, rep) => voidSberPosHandler(req, rep));
		app.post("/__test/direct/sber/transaction", (req, rep) => sberPosTransactionHandler(req, rep));

		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		invalidateStaffSessionCache(DOCTOR_A, ORG_A);
		invalidateStaffSessionCache(OWNER_B, ORG_B);
		invalidateStaffSessionCache(SOLO_DOCTOR, ORG_SOLO);
		invalidateStaffSessionCache(OWNER_NO_VIPNET, ORG_NO_VIPNET);
		invalidateRoleMatrixCache();
		await app?.close();
		await new Promise<void>((resolve) => mockGatewayServer.close(() => resolve()));
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO, ORG_NO_VIPNET]);
		for (const [key, val] of Object.entries(prevEnv)) {
			if (val === undefined) {
				Reflect.deleteProperty(process.env, key);
			} else {
				process.env[key] = val;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("1. FORCE RLS isolates egisz_outbox under NOSUPERUSER NOBYPASSRLS role", async () => {
		const orgBRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["egisz_outbox"] },
			async (tx) => {
				const roleCheck = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT r.rolsuper, r.rolbypassrls FROM pg_roles r WHERE r.rolname = current_user`,
				);
				assert.equal(roleCheck.rows[0]?.rolsuper, false);
				assert.equal(roleCheck.rows[0]?.rolbypassrls, false);
				return tx
					.select({ id: egiszOutbox.id })
					.from(egiszOutbox)
					.where(eq(egiszOutbox.id, OUTBOX_TARGET_A));
			},
		);
		assert.equal(orgBRows.length, 0);

		const orgARows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["egisz_outbox"] },
			async (tx) =>
				tx
					.select({ id: egiszOutbox.id })
					.from(egiszOutbox)
					.where(eq(egiszOutbox.id, OUTBOX_TARGET_A)),
		);
		assert.equal(orgARows.length, 1);
		assert.equal(orgARows[0]?.id, OUTBOX_TARGET_A);
	});

	test("2. POST /api/egisz/outbox/:outboxId/retry validates UUID/headers, enforces RBAC and tenant 404", async () => {
		const badParam = await app.inject({
			method: "POST",
			url: "/api/egisz/outbox/not-a-uuid/retry",
			headers: { "x-dente-staff-token": ownerAToken },
		});
		assert.equal(badParam.statusCode, 400);

		const badHeader = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_TARGET_A}/retry`,
			headers: {
				"x-dente-staff-token": ownerAToken,
				"idempotency-key": "bad-key",
			},
		});
		assert.equal(badHeader.statusCode, 400);

		const teamDoctorRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_TARGET_A}/retry`,
			headers: {
				"x-dente-staff-token": doctorAToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(teamDoctorRes.statusCode, 403);

		const crossTenantRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_TARGET_A}/retry`,
			headers: {
				"x-dente-clinic-token": clinicBToken,
				"x-dente-staff-token": ownerBToken,
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(crossTenantRes.statusCode, 404);
		assert.equal(receivedRemdDocumentIds.length, 0);

		const unauthSpoofRetry = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_TARGET_A}/retry`,
			headers: {
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(unauthSpoofRetry.statusCode, 401);

		const unauthSpoofList = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox?limit=50",
			headers: {
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
			},
		});
		assert.equal(unauthSpoofList.statusCode, 401);

		const foreignSpoofList = await app.inject({
			method: "GET",
			url: "/api/egisz/outbox?limit=50",
			headers: {
				"x-dente-clinic-token": clinicBToken,
				"x-dente-staff-token": ownerBToken,
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
			},
		});
		assert.equal(foreignSpoofList.statusCode, 200, foreignSpoofList.body);
		assert.equal(foreignSpoofList.body.includes(OUTBOX_TARGET_A), false);
		assert.equal(foreignSpoofList.body.includes("b160-target-a"), false);
		assert.equal(foreignSpoofList.body.includes(ORG_A), false);

		const unauthSpoofDirectSber = await app.inject({
			method: "GET",
			url: "/__test/direct/sber/status/nonexistent-b160-order",
			headers: {
				"x-organization-id": ORG_A,
				organizationid: ORG_A,
			},
		});
		assert.equal(unauthSpoofDirectSber.statusCode, 401);

		const missingRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${randomUUID()}/retry`,
			headers: {
				"x-dente-staff-token": ownerAToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(missingRes.statusCode, 404);
	});

	test("3. POST /api/egisz/outbox/:outboxId/retry returns 409 for registered, delivered, sending, and validating statuses", async () => {
		for (const conflictId of [
			OUTBOX_REGISTERED_A,
			OUTBOX_DELIVERED_A,
			OUTBOX_SENDING_A,
			OUTBOX_VALIDATING_A,
		]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/egisz/outbox/${conflictId}/retry`,
				headers: {
					"x-dente-staff-token": ownerAToken,
					"idempotency-key": randomUUID(),
				},
			});
			assert.equal(res.statusCode, 409, `Expected 409 for ${conflictId}, got ${res.statusCode}: ${res.body}`);
		}
		assert.equal(receivedRemdDocumentIds.length, 0);
	});

	test("4. Single-item retry dispatches ONLY target outboxId and never touches neighboring failed rows", async () => {
		receivedRemdDocumentIds = [];

		const targetRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_TARGET_A}/retry`,
			headers: {
				"x-dente-staff-token": ownerAToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(targetRes.statusCode, 200, targetRes.body);
		const targetBody = parseJsonBody(targetRes.body);
		assert.equal(targetBody.success, true);
		assert.deepEqual(receivedRemdDocumentIds, [OUTBOX_TARGET_A]);

		const [targetAfter, neighborAfter] = await withFixtureTenant(ORG_A, async (tx) => {
			const [t] = await tx
				.select()
				.from(egiszOutbox)
				.where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, OUTBOX_TARGET_A)));
			const [n] = await tx
				.select()
				.from(egiszOutbox)
				.where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, OUTBOX_NEIGHBOR_A)));
			return [t, n];
		});
		assert.equal(targetAfter?.status, "registered_in_remd");
		assert.equal(neighborAfter?.status, "failed");
		assert.equal(neighborAfter?.attempts, 2);
		assert.equal(neighborAfter?.lastErrorMessage, "Соседняя ошибка");
		assert.equal(neighborAfter?.updatedAt.getTime(), neighborFrozenUpdatedAt.getTime());

		// DLQ exhausted row (attempts === maxAttempts === 5) gets 1 manual attempt
		const dlqRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_DLQ_A}/retry`,
			headers: {
				"x-dente-staff-token": ownerAToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(dlqRes.statusCode, 200, dlqRes.body);
		assert.equal(parseJsonBody(dlqRes.body).success, true);
		assert.deepEqual(receivedRemdDocumentIds, [OUTBOX_TARGET_A, OUTBOX_DLQ_A]);
		const [dlqAfter] = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ attempts: egiszOutbox.attempts, maxAttempts: egiszOutbox.maxAttempts })
				.from(egiszOutbox)
				.where(and(eq(egiszOutbox.organizationId, ORG_A), eq(egiszOutbox.id, OUTBOX_DLQ_A))),
		);
		assert.equal(dlqAfter?.attempts, 4);

		// Unsigned diary returns honest success: false without hitting external gateway
		const unsignedRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_UNSIGNED_A}/retry`,
			headers: {
				"x-dente-staff-token": ownerAToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(unsignedRes.statusCode, 200, unsignedRes.body);
		const unsignedBody = parseJsonBody(unsignedRes.body);
		assert.equal(unsignedBody.success, false);
		assert.equal(receivedRemdDocumentIds.length, 2);

		// solo_doctor is permitted to retry their own clinic outbox item
		const soloRes = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_SOLO_TARGET}/retry`,
			headers: {
				"x-dente-staff-token": soloDoctorToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(soloRes.statusCode, 200, soloRes.body);
		assert.equal(parseJsonBody(soloRes.body).success, true);
		assert.deepEqual(receivedRemdDocumentIds, [OUTBOX_TARGET_A, OUTBOX_DLQ_A, OUTBOX_SOLO_TARGET]);
	});

	test("5. Unconfigured ViPNet channel returns 503 and leaves neighboring failed row untouched", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/egisz/outbox/${OUTBOX_NOVIP_TARGET}/retry`,
			headers: {
				"x-dente-staff-token": ownerNoVipnetToken,
				"idempotency-key": randomUUID(),
			},
		});
		assert.equal(res.statusCode, 503, res.body);
		const body = parseJsonBody(res.body);
		assert.equal(body.error, "VipnetConfigUnresolved");

		const [targetAfter, neighborAfter] = await withFixtureTenant(ORG_NO_VIPNET, async (tx) => {
			const [t] = await tx
				.select()
				.from(egiszOutbox)
				.where(and(eq(egiszOutbox.organizationId, ORG_NO_VIPNET), eq(egiszOutbox.id, OUTBOX_NOVIP_TARGET)));
			const [n] = await tx
				.select()
				.from(egiszOutbox)
				.where(and(eq(egiszOutbox.organizationId, ORG_NO_VIPNET), eq(egiszOutbox.id, OUTBOX_NOVIP_NEIGHBOR)));
			return [t, n];
		});
		assert.equal(targetAfter?.status, "failed");
		assert.equal(targetAfter?.attempts, 2);
		assert.equal(targetAfter?.lastErrorClass, "VipnetConfigUnresolved");
		assert.equal(neighborAfter?.status, "failed");
		assert.equal(neighborAfter?.attempts, 1);
		assert.equal(neighborAfter?.updatedAt.getTime(), neighborFrozenUpdatedAt.getTime());
	});

	test("6. All 5 direct Sber POS handlers without txCtx enforce FINANCE_CASHBOX_WRITE_PERMISSION", async () => {
		const cases: Array<{
			name: string;
			method: "GET" | "POST";
			url: string;
			payload?: Record<string, unknown>;
			expectedSoloStatus: number;
			expectedSoloError?: string;
		}> = [
			{
				name: "initiate",
				method: "POST",
				url: "/__test/direct/sber/initiate",
				payload: {},
				expectedSoloStatus: 400,
			},
			{
				name: "status",
				method: "GET",
				url: "/__test/direct/sber/status/nonexistent-b160-order",
				expectedSoloStatus: 404,
			},
			{
				name: "reconcile",
				method: "POST",
				url: "/__test/direct/sber/reconcile",
				payload: {},
				expectedSoloStatus: 400,
			},
			{
				name: "void",
				method: "POST",
				url: "/__test/direct/sber/void",
				payload: {},
				expectedSoloStatus: 400,
			},
			{
				name: "transaction",
				method: "POST",
				url: "/__test/direct/sber/transaction",
				payload: {},
				expectedSoloStatus: 503,
				expectedSoloError: "TERMINAL_OFFLINE",
			},
		];

		for (const item of cases) {
			const clinicOnlyRes = await app.inject({
				method: item.method,
				url: item.url,
				headers: { "x-dente-clinic-token": clinicAToken },
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				clinicOnlyRes.statusCode,
				401,
				`Expected 401 StaffAuthRequired for direct ${item.name} without staff token, got ${clinicOnlyRes.statusCode}: ${clinicOnlyRes.body}`,
			);

			const teamDoctorRes = await app.inject({
				method: item.method,
				url: item.url,
				headers: { "x-dente-staff-token": doctorAToken },
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				teamDoctorRes.statusCode,
				403,
				`Expected 403 CashboxDoctorForbidden for direct ${item.name} team doctor, got ${teamDoctorRes.statusCode}: ${teamDoctorRes.body}`,
			);
			assert.equal(parseJsonBody(teamDoctorRes.body).error, "CashboxDoctorForbidden");

			const soloDoctorRes = await app.inject({
				method: item.method,
				url: item.url,
				headers: { "x-dente-staff-token": soloDoctorToken },
				...(item.payload ? { payload: item.payload } : {}),
			});
			assert.equal(
				soloDoctorRes.statusCode,
				item.expectedSoloStatus,
				`Expected ${item.expectedSoloStatus} for direct ${item.name} solo_doctor, got ${soloDoctorRes.statusCode}: ${soloDoctorRes.body}`,
			);
			if (item.expectedSoloError) {
				assert.equal(parseJsonBody(soloDoctorRes.body).error, item.expectedSoloError);
			}
		}
	});

	test("7. previewSvg replaces neon/low-contrast teal tokens with accessible darkroom palette and escapes XML", () => {
		const study: ImagingStudy = {
			id: randomUUID(),
			patientId: PATIENT_A,
			kind: "periapical",
			title: "Снимок <script>alert(1)</script>",
			toothCode: "36",
			capturedAt: "2026-12-30T09:00:00.000Z",
			sourceKind: "dicom_file",
			sourceName: "test.dcm",
			previewUrl: "/api/imaging/studies/x/preview.svg",
			viewerUrl: "/api/imaging/studies/x/preview.svg",
		};
		const svg = previewSvg(study);

		assert.equal(svg.includes("#0d9488"), false);
		assert.equal(svg.includes("#2dd4bf"), false);
		assert.equal(svg.includes("#5eead4"), false);
		assert.equal(svg.includes("var(--teal"), false);
		assert.equal(svg.includes("#0f766e"), true);
		assert.equal(svg.includes("<script>"), false);
		assert.equal(svg.includes("&lt;script&gt;"), true);

		const textColorMatches = Array.from(svg.matchAll(/<text\b[^>]*\bfill="var\([^,]+,\s*(#[0-9a-fA-F]{6})\)"/g));
		assert.ok(textColorMatches.length >= 5, "Expected all SVG text elements to define fallback hex colors");
		for (const match of textColorMatches) {
			const hex = match[1];
			assert.ok(hex !== undefined);
			const ratio = contrastRatio(hex, "#090d16");
			assert.ok(
				ratio >= 4.5,
				`Expected WCAG AA contrast >= 4.5:1 for SVG text color ${hex} on #090d16, got ${ratio.toFixed(2)}:1`,
			);
		}
	});
});
