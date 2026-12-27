/**
 * R26 E7/E4 — Fail-closed ЕГИСЗ контур (live Fastify + PostgreSQL 18).
 *
 * 1. POST /api/egisz/send блокирует отсутствующий и неподписанный дневник приёма (422 SignedDiaryRequired)
 *    без подстановки черновиков row.visit.anamnesis / objectiveStatus / treatmentPlan.
 * 2. processOutboxRow блокирует строку с неподписанным дневником (rejected_by_remd, REMD_UNSIGNED_DIARY_BLOCKED)
 *    и не вызывает внешний шлюз.
 * 3. EgiszOutboxDispatcher.resolveClientForOrg падает с EgiszVipnetConfigUnresolvedError при отсутствии
 *    конфигурации клиники (без тихого фолбэка на default client), а processPendingQueue переводит строку
 *    в failed с lastErrorClass="VipnetConfigUnresolved" и audit-событием.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import {
	EgiszOutboxDispatcher,
	EgiszVipnetConfigUnresolvedError,
} from "../../services/egisz/EgiszOutboxDispatcher.js";
import {
	OiisGatewayClient,
	type RemdSubmissionResponse,
} from "../../services/egisz/OiisGatewayClient.js";
import { processOutboxRow } from "../../services/egisz/dispatcher/outboxRowSender.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "egiszFailClosedR26E7E4";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const ORG_NO_CONFIG_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 10);
const DOCTOR_NO_CONFIG_ID = fixtureUuid(NAMESPACE, 11);
const PATIENT_ID = fixtureUuid(NAMESPACE, 20);
const PATIENT_NO_CONFIG_ID = fixtureUuid(NAMESPACE, 21);
const VISIT_NO_DIARY_ID = fixtureUuid(NAMESPACE, 30);
const VISIT_UNSIGNED_DIARY_ID = fixtureUuid(NAMESPACE, 31);
const VISIT_SIGNED_DIARY_ID = fixtureUuid(NAMESPACE, 32);
const VISIT_NO_CONFIG_ID = fixtureUuid(NAMESPACE, 33);

const EGISZ_ENV_KEYS = [
	"EGISZ_N3_AUTH_GUID",
	"EGISZ_N3_GUID",
	"EGISZ_N3_ID_LPU",
	"EGISZ_N3_LPU_ID",
	"EGISZ_CLINIC_OID",
	"EGISZ_N3_EVENTLOG_TOKEN",
	"EGISZ_N3_API_KEY",
	"EGISZ_N3_VIPNET_ACTIVE",
] as const;

function createTrackingGateway(dispatched: string[]): OiisGatewayClient {
	const client = new OiisGatewayClient({
		baseUrl: "http://127.0.0.1:19999",
		guid: "00000000-0000-0000-0000-000000000000",
		lpuId: "LPU-FAILCLOSED-TEST",
		clinicOid: "1.2.643.5.1.13.13.12.2.77099999",
		isSandbox: false,
	});
	client.sendRemdDocument = async (pkg): Promise<RemdSubmissionResponse> => {
		dispatched.push(pkg.documentId);
		return {
			success: true,
			transactionId: `TX-${pkg.documentId}`,
			status: "Registered",
			remdDocumentId: `REMD-${pkg.documentId}`,
			registrationDate: new Date().toISOString(),
			rawResponse: { receiptId: `RCP-${pkg.documentId}` },
		};
	};
	return client;
}

describe("R26 E7/E4 — ЕГИСЗ fail-closed (PostgreSQL 18)", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;
	const savedEnv = new Map<string, string | undefined>();

	before(async () => {
		for (const key of EGISZ_ENV_KEYS) {
			savedEnv.set(key, process.env[key]);
			delete process.env[key];
		}

		await purgeFixtureOrganizations([ORG_ID, ORG_NO_CONFIG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_ID,
				name: "Клиника FailClosed R26",
				workspaceFeatureFlags: {
					n3HealthVipnetConfig: {
						authGuid: "11111111-2222-3333-4444-555555555555",
						idLpu: "LPU-R26-001",
						clinicOid: "1.2.643.5.1.13.13.12.2.77012345",
						emkServiceUrl: "http://127.0.0.1:18080/emk/EMKService.svc",
						pixServiceUrl: "http://127.0.0.1:18080/emk/PixService.svc",
						nsiFhirUrl: "http://127.0.0.1:18080/nsi/fhir/term/",
						eventLogApiUrl: "http://127.0.0.1:18080/eventlog/",
						eventLogToken: "synthetic-token-r26-test-value",
						isVipnetChannelActive: false,
						timeoutMs: 5000,
					},
				},
			});
			await tx.insert(schema.users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Орлова Мария Сергеевна",
				role: "doctor",
				snils: "112-233-445 95",
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(schema.patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Кузнецова Анна Дмитриевна",
				birthDate: "1985-03-20",
				administrativeProfile: {
					snils: "112-233-445 95",
					gender: "female",
				},
			});
			await tx.insert(schema.visits).values([
				{
					id: VISIT_NO_DIARY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
					diagnosis: "K02.1",
					anamnesis: "ЧЕРНОВИК без дневника",
					objectiveStatus: "ЧЕРНОВИК status localis",
					treatmentPlan: "ЧЕРНОВИК план лечения",
				},
				{
					id: VISIT_UNSIGNED_DIARY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
					diagnosis: "K02.1",
				},
				{
					id: VISIT_SIGNED_DIARY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "signed",
					diagnosis: "K02.1",
				},
			]);
			await tx.insert(schema.visitDiaries).values([
				{
					visitId: VISIT_UNSIGNED_DIARY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					anamnesis: "Неподписанный анамнез",
					statusLocalis: "Неподписанный статус",
					treatmentDescription: "Неподписанное лечение",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "36",
					isLocked: false,
				},
				{
					visitId: VISIT_SIGNED_DIARY_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					anamnesis: "Подписанный анамнез",
					statusLocalis: "Подписанный статус",
					treatmentDescription: "Подписанное лечение",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "36",
					isLocked: true,
					lockedAt: new Date(),
					lockedByUserId: DOCTOR_ID,
				},
			]);
		});

		await withFixtureTenant(ORG_NO_CONFIG_ID, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_NO_CONFIG_ID,
				name: "Клиника без настроек ЕГИСЗ",
				workspaceFeatureFlags: {},
			});
			await tx.insert(schema.users).values({
				id: DOCTOR_NO_CONFIG_ID,
				organizationId: ORG_NO_CONFIG_ID,
				fullName: "Врач без канала",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PATIENT_NO_CONFIG_ID,
				organizationId: ORG_NO_CONFIG_ID,
				fullName: "Пациент без канала",
				birthDate: "1990-01-01",
			});
			await tx.insert(schema.visits).values({
				id: VISIT_NO_CONFIG_ID,
				organizationId: ORG_NO_CONFIG_ID,
				patientId: PATIENT_NO_CONFIG_ID,
				status: "signed",
			});
		});

		app = createTenantTestApp();
		await registerEgiszModularRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		headers = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID, clinicId: ORG_ID, type: "clinic" }, secret, 3600),
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_ID,
					userId: DOCTOR_ID,
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				secret,
				3600,
			),
		};
	});

	after(async () => {
		for (const key of EGISZ_ENV_KEYS) {
			const prev = savedEnv.get(key);
			if (prev === undefined) delete process.env[key];
			else process.env[key] = prev;
		}
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID, ORG_NO_CONFIG_ID]);
		await endPool();
	});

	it("E7-HTTP: POST /api/egisz/send отклоняет визит без дневника и с неподписанным дневником (422 SignedDiaryRequired)", async () => {
		const noDiaryRes = await app.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers,
			payload: { patientId: PATIENT_ID, visitId: VISIT_NO_DIARY_ID },
		});
		assert.equal(noDiaryRes.statusCode, 422, noDiaryRes.body);
		assert.equal(noDiaryRes.json().error, "SignedDiaryRequired");

		const unsignedRes = await app.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers,
			payload: { patientId: PATIENT_ID, visitId: VISIT_UNSIGNED_DIARY_ID },
		});
		assert.equal(unsignedRes.statusCode, 422, unsignedRes.body);
		assert.equal(unsignedRes.json().error, "SignedDiaryRequired");

		// Подписанный дневник проходит проверку SignedDiaryRequired и доходит до проверки УКЭП
		const signedRes = await app.inject({
			method: "POST",
			url: "/api/egisz/send",
			headers,
			payload: { patientId: PATIENT_ID, visitId: VISIT_SIGNED_DIARY_ID },
		});
		assert.equal(signedRes.statusCode, 422, signedRes.body);
		assert.equal(signedRes.json().error, "MissingDoctorSignature");
	});

	it("E7-OUTBOX: processOutboxRow блокирует отправку неподписанного дневника без вызова шлюза", async () => {
		const outboxId = fixtureUuid(NAMESPACE, 41);
		const [inserted] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.insert(schema.egiszOutbox)
				.values({
					id: outboxId,
					organizationId: ORG_ID,
					visitId: VISIT_UNSIGNED_DIARY_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					docTypeNsiCode: "108",
					status: "sending",
					payloadXml: "<ClinicalDocument>Unsigned</ClinicalDocument>",
					payloadHashSha256: "a".repeat(64),
					doctorSignaturePkcs7: "MIIFakeSig==",
					doctorCertSerial: "CERT-UNSIGNED",
					doctorCertSubject: "CN=Орлова",
					doctorSignedAt: new Date(),
					attempts: 0,
					maxAttempts: 5,
					scheduledAt: new Date(),
					nextAttemptAt: new Date(),
					dedupeKey: `unsigned-diary-${Date.now()}`,
				})
				.returning(),
		);
		assert.ok(inserted);

		const dispatched: string[] = [];
		const gateway = createTrackingGateway(dispatched);
		const rowRes = await processOutboxRow(inserted, gateway);
		assert.equal(rowRes.success, false);
		assert.equal(rowRes.resultItem.status, "rejected_by_remd");
		assert.equal(dispatched.length, 0, "Шлюз не должен вызываться для неподписанного дневника");

		const [stored] = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.egiszOutbox)
				.where(and(eq(schema.egiszOutbox.id, outboxId), eq(schema.egiszOutbox.organizationId, ORG_ID))),
		);
		assert.equal(stored?.status, "rejected_by_remd");
		assert.equal(stored?.lastErrorClass, "SignedDiaryRequired");

		const auditRows = await withFixtureTenant(ORG_ID, async (tx) =>
			tx
				.select({ eventType: schema.egiszAuditLogs.eventType })
				.from(schema.egiszAuditLogs)
				.where(eq(schema.egiszAuditLogs.entityId, outboxId)),
		);
		assert.ok(auditRows.some((a) => a.eventType === "REMD_UNSIGNED_DIARY_BLOCKED"));
	});

	it("E4-FAILCLOSED: отсутствие конфигурации ViPNet бросает EgiszVipnetConfigUnresolvedError и не шлёт по маршруту по умолчанию", async () => {
		const dispatched: string[] = [];
		const dispatcher = new EgiszOutboxDispatcher(createTrackingGateway(dispatched));

		await assert.rejects(
			() => dispatcher.resolveClientForOrg(ORG_NO_CONFIG_ID),
			(err: unknown) => err instanceof EgiszVipnetConfigUnresolvedError,
		);

		const outboxId = fixtureUuid(NAMESPACE, 42);
		await withFixtureTenant(ORG_NO_CONFIG_ID, async (tx) => {
			await tx.insert(schema.egiszOutbox).values({
				id: outboxId,
				organizationId: ORG_NO_CONFIG_ID,
				visitId: VISIT_NO_CONFIG_ID,
				patientId: PATIENT_NO_CONFIG_ID,
				doctorId: DOCTOR_NO_CONFIG_ID,
				docTypeNsiCode: "108",
				status: "ready_for_dispatch",
				payloadXml: "<ClinicalDocument>NoConfig</ClinicalDocument>",
				payloadHashSha256: "f".repeat(64),
				doctorSignaturePkcs7: "MIIFakeSig==",
				doctorCertSerial: "CERT-NOCONFIG",
				doctorCertSubject: "CN=Без канала",
				doctorSignedAt: new Date(),
				attempts: 0,
				maxAttempts: 5,
				scheduledAt: new Date(Date.now() - 5000),
				nextAttemptAt: new Date(Date.now() - 5000),
				dedupeKey: `noconfig-${Date.now()}`,
			});
		});

		const result = await dispatcher.processPendingQueue(ORG_NO_CONFIG_ID, 10);
		assert.equal(result.processedCount, 1);
		assert.equal(result.successCount, 0);
		assert.equal(result.failedCount, 1);
		assert.equal(dispatched.length, 0, "Запрещена отправка по маршруту по умолчанию");

		const [stored] = await withFixtureTenant(ORG_NO_CONFIG_ID, async (tx) =>
			tx
				.select()
				.from(schema.egiszOutbox)
				.where(and(eq(schema.egiszOutbox.id, outboxId), eq(schema.egiszOutbox.organizationId, ORG_NO_CONFIG_ID))),
		);
		assert.equal(stored?.status, "failed");
		assert.equal(stored?.lastErrorClass, "VipnetConfigUnresolved");

		const auditRows = await withFixtureTenant(ORG_NO_CONFIG_ID, async (tx) =>
			tx
				.select({ eventType: schema.egiszAuditLogs.eventType })
				.from(schema.egiszAuditLogs)
				.where(eq(schema.egiszAuditLogs.entityId, outboxId)),
		);
		assert.ok(auditRows.some((a) => a.eventType === "REMD_VIPNET_CONFIG_UNRESOLVED"));

		// Позитивный кейс: клиника с настроенным конфигом в БД успешно получает OiisGatewayClient
		const resolved = await dispatcher.resolveClientForOrg(ORG_ID);
		assert.ok(resolved instanceof OiisGatewayClient);
		assert.equal(resolved.getConfig().clinicOid, "1.2.643.5.1.13.13.12.2.77012345");
	});
});
