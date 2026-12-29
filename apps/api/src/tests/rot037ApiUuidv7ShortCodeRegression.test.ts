/**
 * Regression suite for ROT-037 (UUIDv7 timestamp-prefix collision fixes in apps/api/src).
 *
 * Uses pairs of RFC 9562 UUIDv7 identifiers that share the exact same 48-bit millisecond
 * timestamp prefix (`0195f4a8-b2c0-7000-8000-...`) so naive `.slice(0, 4..8)` collides,
 * proving every fixed API path delegates to `formatShortEntityCode` (trailing entropy)
 * or full UUID isolation (backup filename filtering).
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { endPool } from "../db/client.js";
import * as schema from "../db/schema.js";
import { handleManageClinicSettingsCatalog } from "../ai/dentalTools/databaseModules/manageClinicSettingsCatalogTool.js";
import { buildTreatmentPlanPdfDispositionHeader } from "../routes/documents/pdf.js";
import { calculateMarketingAttributionReport } from "../routes/marketingModules/marketingAttributionCalculator.js";
import { computeChairUtilizationAll } from "../services/biAnalytics/biAnalyticsEngine.js";
import { runZtlLookAheadScan } from "../services/daemons/ztlLookAheadDaemon.js";
import { NdflTaxService } from "../services/documents/ndflTaxService.js";
import { OiisGatewayClient } from "../services/egisz/OiisGatewayClient.js";
import { renderWatermarkedPatientsPdfExport } from "../services/sec6/dlpExportArmorService.js";
import { purgeFixtureOrganizations, withFixtureTenant } from "./support/fixtureOrganizations.js";

const SHARED_ORG_PREFIX = "dce70000-0000-7000-8000";
const SHARED_TS_PREFIX = "0195f4a8-b2c0-7000-8000";
const ORG_A = `${SHARED_ORG_PREFIX}-d0000000aaaa`;
const ORG_B = `${SHARED_ORG_PREFIX}-d0000000bbbb`;
const CLINIC_A = `${SHARED_TS_PREFIX}-d05000000001`;
const DOCTOR_ID = `${SHARED_TS_PREFIX}-d10000000001`;
const CHAIR_A = `${SHARED_TS_PREFIX}-d2000000aaaa`;
const CHAIR_B = `${SHARED_TS_PREFIX}-d2000000bbbb`;
const PATIENT_A = `${SHARED_TS_PREFIX}-d3000000aaaa`;
const PATIENT_B = `${SHARED_TS_PREFIX}-d3000000bbbb`;
const APPT_A = `${SHARED_TS_PREFIX}-d4000000aaaa`;
const APPT_B = `${SHARED_TS_PREFIX}-d4000000bbbb`;
const LAB_ORDER_A = `${SHARED_TS_PREFIX}-d5000000aaaa`;
const LAB_ORDER_B = `${SHARED_TS_PREFIX}-d5000000bbbb`;
const PAY_A = `${SHARED_TS_PREFIX}-d6000000aaaa`;
const PAY_B = `${SHARED_TS_PREFIX}-d6000000bbbb`;
const DOC_A = `${SHARED_TS_PREFIX}-d7000000aaaa`;
const DOC_B = `${SHARED_TS_PREFIX}-d7000000bbbb`;

describe("ROT-037 API UUIDv7 trailing-entropy short codes & backup tenant isolation", () => {
	const baseNow = new Date("2026-06-15T08:00:00.000Z");
	let prevBackupDir: string | undefined;
	let tempBackupDir = "";

	before(async () => {
		prevBackupDir = process.env.DENTE_BACKUP_DIR;
		tempBackupDir = await fs.mkdtemp(path.join(os.tmpdir(), "dente-rot037-backups-"));
		process.env.DENTE_BACKUP_DIR = tempBackupDir;

		await fs.writeFile(path.join(tempBackupDir, `org_${ORG_A}_backup_20260615.enc`), "a");
		await fs.writeFile(path.join(tempBackupDir, `org_${ORG_B}_backup_20260615.enc`), "b");

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: ORG_A, name: "Клиника ROT-037 A" })
				.onConflictDoNothing();

			await tx
				.insert(schema.users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_A,
					fullName: "Д-р Тестов Алексей Петрович",
					role: "doctor",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_A,
					organizationId: ORG_A,
					name: "Филиал ROT-037 A",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.chairs)
				.values([
					{ id: CHAIR_A, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кабинет 1" },
					{ id: CHAIR_B, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кабинет 2" },
				])
				.onConflictDoNothing();

			await tx
				.insert(schema.patients)
				.values([
					{
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Петров Николай Сергеевич",
						phone: "+79001112201",
						birthDate: "1988-05-10",
					},
					{
						id: PATIENT_B,
						organizationId: ORG_A,
						fullName: "Сидорова Мария Ивановна",
						phone: "+79001112202",
						birthDate: "1992-08-20",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(schema.appointments)
				.values([
					{
						id: APPT_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_A,
						status: "completed",
						startsAt: new Date(baseNow.getTime() - 2 * 60 * 60 * 1000),
						endsAt: new Date(baseNow.getTime() - 1 * 60 * 60 * 1000),
					},
					{
						id: APPT_B,
						organizationId: ORG_A,
						patientId: PATIENT_B,
						doctorUserId: DOCTOR_ID,
						chairId: CHAIR_B,
						status: "confirmed",
						startsAt: new Date(baseNow.getTime() + 2 * 60 * 60 * 1000),
						endsAt: new Date(baseNow.getTime() + 3 * 60 * 60 * 1000),
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(schema.appointments)
				.values({
					id: `${SHARED_TS_PREFIX}-d4000000cccc`,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_B,
					status: "completed",
					startsAt: new Date(baseNow.getTime() - 4 * 60 * 60 * 1000),
					endsAt: new Date(baseNow.getTime() - 3 * 60 * 60 * 1000),
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.labOrders)
				.values([
					{
						id: LAB_ORDER_A,
						organizationId: ORG_A,
						patientId: PATIENT_B,
						doctorId: DOCTOR_ID,
						secureToken: `rot037-tok-${LAB_ORDER_A}`,
						toothFdi: "16",
						material: "Диоксид циркония",
						status: "sent",
					},
					{
						id: LAB_ORDER_B,
						organizationId: ORG_A,
						patientId: PATIENT_B,
						doctorId: DOCTOR_ID,
						secureToken: `rot037-tok-${LAB_ORDER_B}`,
						toothFdi: "26",
						material: "Пресс-керамика",
						status: "in_progress",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(schema.payments)
				.values([
					{
						id: PAY_A,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						amountKopecks: 150_000n,
						method: "card",
						status: "paid",
						paidAt: baseNow,
						fiscalReceiptNumber: null,
						note: "Терапия A",
					},
					{
						id: PAY_B,
						organizationId: ORG_A,
						patientId: PATIENT_A,
						amountKopecks: 200_000n,
						method: "cash",
						status: "paid",
						paidAt: baseNow,
						fiscalReceiptNumber: null,
						note: "Терапия B",
					},
				])
				.onConflictDoNothing();
		});
	});

	after(async () => {
		if (prevBackupDir === undefined) {
			delete process.env.DENTE_BACKUP_DIR;
		} else {
			process.env.DENTE_BACKUP_DIR = prevBackupDir;
		}
		if (tempBackupDir) {
			await fs.rm(tempBackupDir, { recursive: true, force: true });
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await endPool();
	});

	it("1. buildTreatmentPlanPdfDispositionHeader separates same-timestamp UUIDv7 document IDs", () => {
		const headerA = buildTreatmentPlanPdfDispositionHeader(DOC_A, "", "Europe/Moscow");
		const headerB = buildTreatmentPlanPdfDispositionHeader(DOC_B, "", "Europe/Moscow");

		assert.notEqual(headerA, headerB);
		assert.ok(headerA.includes("plan-0000aaaa-"), headerA);
		assert.ok(headerB.includes("plan-0000bbbb-"), headerB);
		assert.equal(headerA.includes("0195f4a8"), false);
		assert.equal(headerB.includes("0195f4a8"), false);
	});

	it("2. calculateMarketingAttributionReport separates same-timestamp UUIDv7 patient fallback labels", () => {
		const report = calculateMarketingAttributionReport({
			organizationId: ORG_A,
			allLeads: [],
			allAppts: [],
			allPayments: [],
			allPatients: [
				{ id: PATIENT_A, fullName: "" },
				{ id: PATIENT_B, fullName: "   " },
			],
			allCallEvents: [],
			allMarketingExpenses: [],
		});

		const labels = report.attributions.map((a) => a.patientFullName);
		assert.deepEqual(labels, ["Пациент #00AAAA", "Пациент #00BBBB"]);
	});

	it("3. renderWatermarkedPatientsPdfExport deterministic PDF uses trailing UUIDv7 code", async () => {
		const { pdf } = await renderWatermarkedPatientsPdfExport({
			watermarkText: "DENTE ROT-037 Test",
			watermarkEnabled: true,
			skipHeadlessBrowser: true,
			rows: [
				{
					id: PATIENT_A,
					fullName: "Patient A",
					phone: null,
					birthDate: null,
					status: "active",
					balanceRub: 0,
				},
				{
					id: PATIENT_B,
					fullName: "Patient B",
					phone: null,
					birthDate: null,
					status: "active",
					balanceRub: 0,
				},
			],
		});

		const text = pdf.toString("latin1");
		assert.ok(text.includes("0000AAAA"));
		assert.ok(text.includes("0000BBBB"));
		assert.equal(text.includes("0195f4a8"), false);
	});

	it("4. OiisGatewayClient.sendRemdDocument separates same-timestamp UUIDv7 document IDs", async () => {
		const client = new OiisGatewayClient({ isSandbox: true });
		const makePkg = (documentId: string) => ({
			documentId,
			documentVersion: 1,
			xmlCanonicalPayload: "<ClinicalDocument/>",
			doctorSignature: {
				signatureBase64: "c3ludGhldGljLXNpZw==",
				certificateSerialNumber: "00112233",
				certificateSubject: "CN=Test Doctor",
				signedAt: baseNow.toISOString(),
				algorithmOid: "1.2.643.7.1.1.1.1",
			},
			metadata: {
				patientSnils: "",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.1001",
				docTypeNsiCode: "108",
			},
		});

		const resA = await client.sendRemdDocument(makePkg(DOC_A));
		const resB = await client.sendRemdDocument(makePkg(DOC_B));
		assert.equal(resA.success, true);
		assert.equal(resB.success, true);
		assert.ok(resA.transactionId.endsWith("-0000AAAA"), resA.transactionId);
		assert.ok(resB.transactionId.endsWith("-0000BBBB"), resB.transactionId);
		assert.notEqual(resA.transactionId, resB.transactionId);
	});

	it("5. get_bots_and_backup_status isolates backup files for two orgs sharing UUIDv7 timestamp prefix", async () => {
		const rawResult = await handleManageClinicSettingsCatalog(
			{ action: "get_bots_and_backup_status" },
			{
				organizationId: ORG_A,
				userId: DOCTOR_ID,
				userRole: "owner",
				clinicMode: "small_clinic",
			},
		);

		assert.equal(typeof rawResult, "object");
		assert.ok(rawResult !== null);
		const backups = Reflect.get(rawResult, "latestBackups");
		assert.ok(Array.isArray(backups));
		const filenames = backups.map((entry) => Reflect.get(entry, "filename"));
		assert.deepEqual(filenames, [`org_${ORG_A}_backup_20260615.enc`]);
	});

	it("6. computeChairUtilizationAll separates same-timestamp UUIDv7 chair IDs (PG18)", async () => {
		const utilization = await withFixtureTenant(ORG_A, (tx) =>
			computeChairUtilizationAll([ORG_A], tx),
		);
		const points = utilization.get(ORG_A) ?? [];
		const names = points.map((p) => p.name).sort();
		assert.deepEqual(names, ["Кресло AAAA", "Кресло BBBB"]);
	});

	it("7. runZtlLookAheadScan separates same-timestamp UUIDv7 lab order IDs in alerts (PG18)", async () => {
		const alerts = await runZtlLookAheadScan({
			organizationId: ORG_A,
			lookAheadHours: 24,
			now: baseNow,
		});
		assert.equal(alerts.length, 2);
		const alertA = alerts.find((a) => a.labOrderId === LAB_ORDER_A);
		const alertB = alerts.find((a) => a.labOrderId === LAB_ORDER_B);
		assert.ok(alertA?.message.includes("#0000AAAA"), alertA?.message);
		assert.ok(alertB?.message.includes("#0000BBBB"), alertB?.message);
		assert.equal(alertA?.message.includes("#0195f4a8"), false);
		assert.equal(alertB?.message.includes("#0195f4a8"), false);
	});

	it("8. NdflTaxService.calculatePreview separates same-timestamp UUIDv7 payment receipt fallbacks (PG18)", async () => {
		const preview = await withFixtureTenant(ORG_A, (tx) =>
			NdflTaxService.calculatePreview(ORG_A, PATIENT_A, { taxYear: 2026 }, tx),
		);
		const receiptA = preview.receipts.find((r) => r.id === PAY_A);
		const receiptB = preview.receipts.find((r) => r.id === PAY_B);
		assert.equal(receiptA?.receiptNumber, "0000AAAA");
		assert.equal(receiptB?.receiptNumber, "0000BBBB");
		assert.notEqual(receiptA?.receiptNumber, receiptB?.receiptNumber);
	});
});
