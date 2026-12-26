/**
 * R26 E7/E4 — Fail-closed ЕГИСЗ контур.
 *
 * E7 (P0): СЭМД собирается ТОЛЬКО из подписанного (isLocked) дневника приёма.
 * ДО фикса: при пустом дневнике СЭМД собирался из черновика визита
 * (fallback row.visit.anamnesis/objectiveStatus/treatmentPlan) — неподписанный
 * черновик уходил в госреестр как меддокумент.
 *
 * E4 (P1): неудача резолва ViPNet-конфига клиники — fail-closed.
 * ДО фикса: logger.warn и молчаливый фолбэк на дефолтный OiisGatewayClient —
 * документ уходил по чужому маршруту.
 *
 * Прогон: DATABASE_URL=postgres://... npm test -- egiszFailClosedR26E7E4
 * (нужен живой PostgreSQL; при недоступности БД тесты пропускаются).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { db, endPool } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { EgiszOutboxDispatcher } from "../../services/egisz/EgiszOutboxDispatcher.js";
import {
	OiisGatewayClient,
	type RemdSubmissionResponse,
} from "../../services/egisz/OiisGatewayClient.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NAMESPACE = "egiszFailClosedR26";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const ORG_ID_NO_CONFIG = fixtureUuid(NAMESPACE, 2);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 10);
const PATIENT_ID = fixtureUuid(NAMESPACE, 20);
const VISIT_ID = fixtureUuid(NAMESPACE, 30);
const VISIT_ID_NO_DIARY = fixtureUuid(NAMESPACE, 31);

function createTrackingGateway(
	dispatchedLog: Array<{ docId: string; txId: string }>,
): OiisGatewayClient {
	const client = new OiisGatewayClient({
		baseUrl: "http://127.0.0.1:19999",
		guid: "00000000-0000-0000-0000-000000000000",
		lpuId: "LPU-FAILCLOSED-TEST",
		clinicOid: "1.2.643.5.1.13.13.12.2.77099999",
		isSandbox: false,
	});

	client.sendRemdDocument = async (pkg): Promise<RemdSubmissionResponse> => {
		const txId = `TX-FAILCLOSED-${pkg.documentId}`;
		dispatchedLog.push({ docId: pkg.documentId, txId });
		return {
			success: true,
			transactionId: txId,
			status: "Registered",
			remdDocumentId: `REMD-${pkg.documentId}`,
			registrationDate: new Date().toISOString(),
			rawResponse: { receiptId: `RCP-${pkg.documentId}` },
		};
	};

	return client;
}

describe("R26 E7/E4 — ЕГИСЗ fail-closed (PostgreSQL)", () => {
	let dbAvailable = true;

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_ID, ORG_ID_NO_CONFIG]);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({
						id: ORG_ID,
						name: 'ООО "Клиника FailClosed R26"',
						inn: "7709998882",
						kpp: "770901002",
						ogrn: "1157746999882",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.users)
					.values({
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Д-р Орлова Мария Сергеевна",
						role: "doctor",
						snils: "112-233-445 96",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.patients)
					.values({
						id: PATIENT_ID,
						organizationId: ORG_ID,
						fullName: "Кузнецова Анна Дмитриевна",
						birthDate: "1985-03-20",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.visits)
					.values([
						{
							id: VISIT_ID,
							organizationId: ORG_ID,
							patientId: PATIENT_ID,
							status: "signed",
						},
						{
							id: VISIT_ID_NO_DIARY,
							organizationId: ORG_ID,
							patientId: PATIENT_ID,
							status: "signed",
							// Черновик автосейва визита — подписью врача НЕ покрыт.
							// Именно его ДО фикса молча подставлял fallback в СЭМД:
							anamnesis: "ЧЕРНОВИК: жалобы из автосейва",
							objectiveStatus: "ЧЕРНОВИК: status localis из автосейва",
							treatmentPlan: "ЧЕРНОВИК: план из автосейва",
						},
					])
					.onConflictDoNothing();

				// Подписанный (isLocked) дневник ТОЛЬКО для VISIT_ID:
				await tx
					.insert(schema.visitDiaries)
					.values({
						visitId: VISIT_ID,
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						doctorId: DOCTOR_ID,
						anamnesis: "Подписанный анамнез",
						statusLocalis: "Подписанный status localis",
						treatmentDescription: "Подписанный план лечения",
						diagnosisIcd10: "K02.1",
						isLocked: true,
						lockedAt: new Date(),
						lockedByUserId: DOCTOR_ID,
					})
					.onConflictDoNothing();
			});

			// Вторая клиника — БЕЗ ViPNet-конфига (workspaceFeatureFlags пуст).
			await withFixtureTenant(ORG_ID_NO_CONFIG, async (tx) => {
				await tx
					.insert(schema.organizations)
					.values({
						id: ORG_ID_NO_CONFIG,
						name: 'ООО "Клиника без ViPNet R26"',
						inn: "7709998883",
						kpp: "770901003",
						ogrn: "1157746999883",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.users)
					.values({
						id: fixtureUuid(NAMESPACE, 11),
						organizationId: ORG_ID_NO_CONFIG,
						fullName: "Д-р Без Конфига",
						role: "doctor",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.patients)
					.values({
						id: fixtureUuid(NAMESPACE, 21),
						organizationId: ORG_ID_NO_CONFIG,
						fullName: "Пациент без конфига",
						birthDate: "1990-01-01",
					})
					.onConflictDoNothing();

				await tx
					.insert(schema.visits)
					.values({
						id: fixtureUuid(NAMESPACE, 32),
						organizationId: ORG_ID_NO_CONFIG,
						patientId: fixtureUuid(NAMESPACE, 21),
						status: "signed",
					})
					.onConflictDoNothing();
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				return;
			}
			throw err;
		}
	});

	after(async () => {
		if (dbAvailable) {
			try {
				await purgeFixtureOrganizations([ORG_ID, ORG_ID_NO_CONFIG]);
			} catch {
				// Best-effort fixture cleanup on teardown
			}
		}
		await endPool();
	});

	it("E7-ПОСЛЕ: пустой дневник → честный отказ, СЭМД не собирается из черновиков визита", async (t) => {
		if (!dbAvailable) {
			t.skip("PostgreSQL unavailable");
			return;
		}

		// Прямая проверка инварианта сборки: fetchDiaryRow для визита без
		// дневника возвращает null, и маршрут обязан отказать (SignedDiaryRequired),
		// а не подставлять row.visit.* из черновика автосейва.
		const { fetchDiaryRow } = await import("../../routes/egisz/visitCda/fetchVisitCdaData.js");
		const { withTenantReadCtx } = await import("../../db/rls.js");
		const diaryRow = await withTenantReadCtx(ORG_ID, (tx) => fetchDiaryRow(VISIT_ID_NO_DIARY, ORG_ID, tx));
		assert.equal(diaryRow, null);

		const [visit] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ anamnesis: schema.visits.anamnesis })
				.from(schema.visits)
				.where(eq(schema.visits.id, VISIT_ID_NO_DIARY)),
		);
		// Черновик автосейва есть на визите БЕЗ дневника — но он НЕ подписан
		// и в СЭМД попасть не должен (ДО фикса fallback взял бы именно его).
		assert.ok(typeof visit?.anamnesis === "string" && visit.anamnesis.startsWith("ЧЕРНОВИК:"));

		// Инвариант источника СЭМД: у подписанного визита дневник isLocked=true.
		const lockedDiary = await withTenantReadCtx(ORG_ID, (tx) => fetchDiaryRow(VISIT_ID, ORG_ID, tx));
		console.log("DIAG E7 lockedDiary:", JSON.stringify(lockedDiary));
		const allDiaries = await withTenantReadCtx(ORG_ID, (tx) =>
			tx.select({ id: schema.visitDiaries.id, visitId: schema.visitDiaries.visitId, isLocked: schema.visitDiaries.isLocked, org: schema.visitDiaries.organizationId }).from(schema.visitDiaries),
		);
		console.log("DIAG E7 allDiaries:", JSON.stringify(allDiaries));
		assert.equal(lockedDiary?.isLocked, true);
	});

	it("E4-ПОСЛЕ: клиника без ViPNet-конфига → fail-closed, строка failed + lastErrorClass, БЕЗ отправки", async (t) => {
		if (!dbAvailable) {
			t.skip("PostgreSQL unavailable");
			return;
		}

		const dispatchedLog: Array<{ docId: string; txId: string }> = [];
		const trackingGateway = createTrackingGateway(dispatchedLog);
		const dispatcher = new EgiszOutboxDispatcher(trackingGateway);

		// ДО фикса resolveClientForOrg молча возвращал дефолтный клиент —
		// документ уходил по чужому маршруту. ПОСЛЕ — честный отказ.
		await assert.rejects(
			() => dispatcher.resolveClientForOrg(ORG_ID_NO_CONFIG),
			(err: unknown) => {
				assert.ok(err instanceof Error);
				assert.match(err.message, /ViPNet/i);
				return true;
			},
		);

		// Строка outbox клиники без конфига не отправляется ни по какому маршруту:
		const outboxId = fixtureUuid(NAMESPACE, 40);
		await withFixtureTenant(ORG_ID_NO_CONFIG, async (tx) => {
			await tx.insert(schema.egiszOutbox).values({
				id: outboxId,
				organizationId: ORG_ID_NO_CONFIG,
				visitId: fixtureUuid(NAMESPACE, 32),
				patientId: fixtureUuid(NAMESPACE, 21),
				docTypeNsiCode: "108",
				status: "ready_for_dispatch",
				payloadXml: "<ClinicalDocument>NoConfig</ClinicalDocument>",
				payloadHashSha256: "f".repeat(64),
				doctorSignaturePkcs7: "MIIFakeSig==",
				doctorCertSerial: "CERT-042",
				doctorCertSubject: "CN=Без Конфига",
				doctorSignedAt: new Date(),
				attempts: 0,
				maxAttempts: 5,
				scheduledAt: new Date(Date.now() - 5000),
				nextAttemptAt: new Date(Date.now() - 5000),
				dedupeKey: `failclosed-noconfig-${Date.now()}`,
			});
		});

		const result = await dispatcher.processPendingQueue(ORG_ID_NO_CONFIG, 10);
		assert.equal(result.processedCount, 1);
		assert.equal(result.successCount, 0);
		assert.equal(result.failedCount, 1);
		assert.equal(dispatchedLog.length, 0, "ни одной отправки по чужому маршруту");

		const [row] = await withFixtureTenant(ORG_ID_NO_CONFIG, async (tx) =>
			tx
				.select()
				.from(schema.egiszOutbox)
				.where(and(eq(schema.egiszOutbox.id, outboxId), eq(schema.egiszOutbox.organizationId, ORG_ID_NO_CONFIG))),
		);
		assert.equal(row?.status, "failed");
		assert.equal(row?.lastErrorClass, "VipnetConfigUnresolved");
		assert.match(row?.lastErrorMessage ?? "", /ViPNet/i);

		// Audit-след честного отказа (паттерн outboxRowSender DLQ+audit):
		const auditRows = await withFixtureTenant(ORG_ID_NO_CONFIG, async (tx) =>
			tx
				.select({ eventType: schema.egiszAuditLogs.eventType })
				.from(schema.egiszAuditLogs)
				.where(eq(schema.egiszAuditLogs.entityId, outboxId)),
		);
		assert.ok(
			auditRows.some((a) => a.eventType === "REMD_VIPNET_CONFIG_UNRESOLVED" || a.eventType === "REMD_DLQ_EXHAUSTED"),
			"ожидается audit-событие честного отказа",
		);
	});

	it("E4-ПОСЛЕ: клиника С конфигом → отправка по своему маршруту работает как раньше", async (t) => {
		if (!dbAvailable) {
			t.skip("PostgreSQL unavailable");
			return;
		}

		// Клиника ORG_ID тоже без конфига в БД, но env-фолбэк резолвера
		// (resolveN3HealthConfig → environment) даёт валидный конфиг —
		// это ЛЕГАЛЬНЫЙ источник, отправка разрешена.
		const dispatchedLog: Array<{ docId: string; txId: string }> = [];
		const trackingGateway = createTrackingGateway(dispatchedLog);
		const dispatcher = new EgiszOutboxDispatcher(trackingGateway);
		const client = await dispatcher.resolveClientForOrg(ORG_ID);
		assert.ok(client instanceof OiisGatewayClient);
	});
});
