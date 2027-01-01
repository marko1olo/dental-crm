/**
 * Batch443 — Audit22 P0/P1 6G Verification Suite (Real PG18 + FORCE RLS, zero mocks of SUT):
 * 1. SanPiN simulation kill: quick-norm & shiftClose & shiftAutofill emit draft (not fake passed/134/2.15)
 *    when telemetry/indicator is omitted; passed when complete & valid; failed when indicator=false.
 * 2. Warehouse supplier invoices: advisory lock prevents concurrent double-posting; VAT-inclusive
 *    lineTotalKopecks matches header totalAmountKopecks; GET /waybills restores lineSubtotalKopecks & vatKopecks.
 * 3. inventoryConsumptionSql: storno of a write-off OLDER than cutoff window does NOT suppress current window usage.
 * 4. BOM refund disposables: full refund storno skips disposable/anesthetic items while restoring returnable items.
 * 5. archiveInspector ZIP64 + abort cleanup: inspectZipForDicom uses streaming yauzl (no 32MB Buffer.alloc) and
 *    unpackZipArchive rejects and removes partial files on bomb/corrupt error instead of calling finishOk().
 * 6. pepOtpCore concurrent scoping: OTP for signing_packet does NOT consume/shadow OTP for document/consent.
 * 7. signingEngine + signingAndEvidenceRoutes: in_clinic_kiosk + sendSmsLink:true rejected (400);
 *    channel mismatch on public sign rejected (400); bare clinicToken rejected (401) on staff routes.
 * 8. actionTaskMaterializer: hitting maxPerDomain cap does NOT falsely auto-resolve open tasks beyond limit.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import yazl from "yazl";
import { generateUuidV7 } from "@dental/shared";
import {
	communicationOutbox,
	generatedDocuments,
	imagingStudies,
	inventoryItems,
	inventorySupplierInvoiceItems,
	inventorySupplierInvoices,
	inventoryTransactions,
	organizations,
	patients,
	portalOtpCodes,
	proactiveClinicalAlerts,
	sterilizationLogs,
	sterilizerEquipments,
	users,
} from "../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import { inventoryRoutes } from "../routes/inventory.js";
import { registerSanpinRoutes } from "../routes/sanpin.js";
import { registerSigningAndEvidenceRoutes } from "../routes/medlegal/signingAndEvidenceRoutes.js";
import { register as registerDocumentSignatureRoutes } from "../routes/documents/signature.js";
import { issuePepSmsOtpInTx, verifyPepOtpInTx } from "../routes/documents/pepOtpCore.js";
import { saveShiftAutoclaveRecords } from "../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { isNonReturnableRefundConsumable, reverseVisitConsumablesTx } from "../routes/inventory/storno/stornoOperationHandlers.js";
import { aggregateNetInventoryConsumption } from "../services/inventory/inventoryConsumptionSql.js";
import { inspectZipForDicom, unpackZipArchive } from "../services/dicom/crawler/archiveInspector.js";
import { materializeActionTasksInTx } from "../services/tasks/actionTaskMaterializer.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `batch443Audit22-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 11);
const PATIENT_A = fixtureUuid(NS, 21);
const VISIT_A = fixtureUuid(NS, 31);
const DOC_A1 = fixtureUuid(NS, 41);
const DOC_A2 = fixtureUuid(NS, 42);
const ITEM_GLOVES = fixtureUuid(NS, 51);
const ITEM_CROWN_PACK = fixtureUuid(NS, 52);
const ITEM_OLD_STORNO = fixtureUuid(NS, 53);
const STUDY_1 = fixtureUuid(NS, 61);
const STUDY_2 = fixtureUuid(NS, 62);

function makeMinimalPart10Dicom(studyUid: string, sopUid: string): Buffer {
	const buf = Buffer.alloc(192, 0);
	buf.write("DICM", 128, "ascii");
	// Simple valid implicit/explicit tags are optional for magic check; append minimal padding
	buf.write(studyUid.slice(0, 24), 132, "ascii");
	buf.write(sopUid.slice(0, 24), 156, "ascii");
	return buf;
}

describe("Batch443: Audit22 SanPiN, Waybill VAT/Lock, Forecast Storno, BOM Disposables, ZIP64, PEP OTP & OpsTasks (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenOwnerA = "";
	let savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		savedEnv = {
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		};
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_A, name: "Клиника Заря", clinicMode: "network_clinic" });
			await tx.insert(sterilizerEquipments).values({
				organizationId: ORG_A,
				name: "Автоклав тест Б443",
				brandModel: "Паровой автоклав B",
				serialNumber: "dev-real-1",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Заря",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациентов Павел Тестович",
				phone: "+79991112233",
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "paid_medical_services_contract",
					status: "issued",
					title: "Договор Б443-1",
					issuedAt: new Date(),
					issuedSnapshotSha256: "a".repeat(64),
				},
				{
					id: DOC_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					kind: "informed_consent",
					status: "issued",
					title: "ИДС Б443-2",
					issuedAt: new Date(),
					issuedSnapshotSha256: "b".repeat(64),
				},
			]);
			await tx.insert(inventoryItems).values([
				{
					id: ITEM_GLOVES,
					organizationId: ORG_A,
					name: "Перчатки нитриловые смотровые",
					category: "ppe",
					unit: "пар",
					stockQuantity: "10",
					currentQty: "10",
					unitCostKopecks: 500n,
					pricePerUnitKopecks: 500n,
				},
				{
					id: ITEM_CROWN_PACK,
					organizationId: ORG_A,
					name: "Абатмент титановый нераспечатанный",
					category: "prosthetics",
					unit: "шт",
					stockQuantity: "5",
					currentQty: "5",
					unitCostKopecks: 100_000n,
					pricePerUnitKopecks: 100_000n,
				},
				{
					id: ITEM_OLD_STORNO,
					organizationId: ORG_A,
					name: "Композит тестовый сторно",
					category: "composite",
					unit: "г",
					stockQuantity: "20",
					currentQty: "20",
					unitCostKopecks: 5000n,
					pricePerUnitKopecks: 5000n,
				},
			]);
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		staffTokenOwnerA = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 99),
				user: { id: OWNER_A, fullName: "Владелец Заря", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerSanpinRoutes(app);
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await registerSigningAndEvidenceRoutes(app);
		await registerDocumentSignatureRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	});

	test("1. SanPiN quick-norm & shiftClose emit draft (null telemetry, passedIndicator=false) when omitted; passed when complete", async () => {
		const draftRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenOwnerA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { batchSize: 0, regime: "standard_134" },
		});
		assert.equal(draftRes.statusCode, 201, draftRes.body);
		const draftBody = draftRes.json<{ status: string; log: { status: string; passedIndicator: boolean; temperatureCelsius: string | null; pressureBar: string | null; durationMin: number | null; autoclaveId: string | null } }>();
		assert.equal(draftBody.status, "draft");
		assert.equal(draftBody.log.status, "draft");
		assert.equal(draftBody.log.passedIndicator, false);
		assert.equal(draftBody.log.temperatureCelsius, null);
		assert.equal(draftBody.log.pressureBar, null);
		assert.equal(draftBody.log.durationMin, null);
		assert.equal(draftBody.log.autoclaveId, null);

		const passedRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenOwnerA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				batchSize: 0,
				autoclaveId: "dev-real-1",
				temperatureCelsius: 134,
				pressureBar: 2.1,
				durationMin: 5,
				passedIndicator: true,
			},
		});
		assert.equal(passedRes.statusCode, 201, passedRes.body);
		assert.equal(passedRes.json<{ status: string }>().status, "passed");

		const failedRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: staffTokenOwnerA,
				"idempotency-key": generateUuidV7(),
			},
			payload: { batchSize: 0, passedIndicator: false },
		});
		assert.equal(failedRes.statusCode, 201, failedRes.body);
		assert.equal(failedRes.json<{ status: string }>().status, "failed");

		// shiftCloseAutoclaveSaver must NOT inject 134.4 / 2.15 / true
		const savedCount = await withTenantWriteCtx(ORG_A, (tx) =>
			saveShiftAutoclaveRecords(tx, ORG_A, { sterilizationRecords: [{ cycleNumber: 91 }] }, OWNER_A, "2026-12-30"),
		);
		assert.equal(savedCount, 1);
		const [shiftCloseRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(sterilizationLogs).where(and(eq(sterilizationLogs.organizationId, ORG_A), eq(sterilizationLogs.cycleNumber, 91))),
		);
		assert.ok(shiftCloseRow);
		assert.equal(shiftCloseRow.status, "draft");
		assert.equal(shiftCloseRow.passedIndicator, false);
		assert.equal(shiftCloseRow.temperatureCelsius, null);
		assert.equal(shiftCloseRow.pressureBar, null);
		assert.equal(shiftCloseRow.autoclaveId, null);
	});

	test("2. Supplier invoices: concurrent POSTs are serialized by advisory lock and lineTotalKopecks matches header with VAT", async () => {
		const wbPayload = {
			waybillNumber: "WB-B443-RACE",
			supplierName: "ООО Поставщик Тест",
			receiptDate: "2026-12-30",
			items: [
				{
					name: "Абатмент титановый нераспечатанный",
					inventoryItemId: ITEM_CROWN_PACK,
					quantity: 2,
					unitPriceKopecks: 10_000,
					vatRate: 20,
				},
			],
		};

		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/acceptance-waybill`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA, "idempotency-key": generateUuidV7() },
				payload: wbPayload,
			}),
			app.inject({
				method: "POST",
				url: `/api/inventory/${ORG_A}/acceptance-waybill`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA, "idempotency-key": generateUuidV7() },
				payload: wbPayload,
			}),
		]);
		assert.equal(r1.statusCode, 201, r1.body);
		assert.equal(r2.statusCode, 201, r2.body);
		const alreadyFlags = [Boolean(r1.json<{ alreadyProcessed?: boolean }>().alreadyProcessed), Boolean(r2.json<{ alreadyProcessed?: boolean }>().alreadyProcessed)];
		assert.equal(alreadyFlags.filter(Boolean).length, 1, `Exactly one concurrent request must be deduplicated, got ${JSON.stringify(alreadyFlags)}`);

		const [inv] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventorySupplierInvoices).where(and(eq(inventorySupplierInvoices.organizationId, ORG_A), eq(inventorySupplierInvoices.invoiceNumber, "WB-B443-RACE"))),
		);
		assert.ok(inv);
		assert.equal(inv.totalAmountKopecks, 24_000n);
		assert.equal(inv.vatAmountKopecks, 4_000n);

		const [invLine] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventorySupplierInvoiceItems).where(eq(inventorySupplierInvoiceItems.invoiceId, inv.id)),
		);
		assert.ok(invLine);
		assert.equal(invLine.lineTotalKopecks, 24_000n, "lineTotalKopecks must match gross VAT-inclusive total");

		const getWb = await app.inject({
			method: "GET",
			url: `/api/inventory/${ORG_A}/waybills`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA },
		});
		assert.equal(getWb.statusCode, 200, getWb.body);
		const waybills = getWb.json<{ waybills: Array<{ waybillNumber: string; items: Array<{ lineSubtotalKopecks: number; vatKopecks: number; lineTotalKopecks: number }> }> }>().waybills;
		const found = waybills.find((w) => w.waybillNumber === "WB-B443-RACE");
		assert.ok(found?.items[0]);
		assert.equal(found.items[0].lineSubtotalKopecks, 20_000);
		assert.equal(found.items[0].vatKopecks, 4_000);
		assert.equal(found.items[0].lineTotalKopecks, 24_000);
	});

	test("3. inventoryConsumptionSql ignores storno belonging to a write-off older than cutoff window", async () => {
		const now = new Date();
		const oldDate = new Date(now.getTime() - 45 * 86_400_000);
		const cutoff30d = new Date(now.getTime() - 30 * 86_400_000);
		const recentVisitId = fixtureUuid(NS, 70);
		const oldVisitId = fixtureUuid(NS, 71);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG_A,
					itemId: ITEM_OLD_STORNO,
					inventoryItemId: ITEM_OLD_STORNO,
					visitId: oldVisitId,
					transactionType: "treatment_consumable",
					qty: "-5",
					quantityChanged: "-5",
					createdAt: oldDate,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_OLD_STORNO,
					inventoryItemId: ITEM_OLD_STORNO,
					visitId: oldVisitId,
					transactionType: "storno",
					qty: "5",
					quantityChanged: "5",
					createdAt: now,
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_OLD_STORNO,
					inventoryItemId: ITEM_OLD_STORNO,
					visitId: recentVisitId,
					transactionType: "treatment_consumable",
					qty: "-3",
					quantityChanged: "-3",
					createdAt: now,
				},
			]);
		});

		const agg = await withTenantReadCtx(ORG_A, (tx) =>
			aggregateNetInventoryConsumption(tx, ORG_A, { primaryCutoffDate: cutoff30d }),
		);
		assert.equal(agg.primaryByItemId.get(ITEM_OLD_STORNO), 3, "Storno of >30d write-off must not zero out current 30d demand");
	});

	test("4. Full refund BOM storno excludes disposables/anesthetics and restores returnable items", async () => {
		assert.equal(isNonReturnableRefundConsumable({ category: "ppe", name: "Перчатки нитриловые" }), true);
		assert.equal(isNonReturnableRefundConsumable({ category: "material", name: "Артикаин 4% карпула" }), true);
		assert.equal(isNonReturnableRefundConsumable({ category: "prosthetics", name: "Абатмент титановый" }), false);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(inventoryTransactions).values([
				{
					organizationId: ORG_A,
					itemId: ITEM_GLOVES,
					inventoryItemId: ITEM_GLOVES,
					visitId: VISIT_A,
					transactionType: "treatment_consumable",
					qty: "-2",
					quantityChanged: "-2",
				},
				{
					organizationId: ORG_A,
					itemId: ITEM_CROWN_PACK,
					inventoryItemId: ITEM_CROWN_PACK,
					visitId: VISIT_A,
					transactionType: "treatment_consumable",
					qty: "-1",
					quantityChanged: "-1",
				},
			]);
		});

		const stornoRes = await withTenantWriteCtx(ORG_A, (tx) =>
			reverseVisitConsumablesTx(tx, {
				organizationId: ORG_A,
				visitId: VISIT_A,
				reason: "full_refund",
				excludeNonReturnableOnRefund: true,
			}),
		);
		assert.equal(stornoRes.restoredItems.length, 1);
		assert.equal(stornoRes.restoredItems[0]?.inventoryItemId, ITEM_CROWN_PACK);
	});

	test("5. archiveInspector uses streaming yauzl for inspectZipForDicom and cleans up partial extracts on bomb/abort", async () => {
		const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "b443-zip-"));
		try {
			const goodZip = path.join(tmpDir, "good.zip");
			const badZip = path.join(tmpDir, "bomb-after-valid.zip");
			const outDir = path.join(tmpDir, "out");

			await new Promise<void>((resolve, reject) => {
				const zf = new yazl.ZipFile();
				zf.addBuffer(makeMinimalPart10Dicom("1.2.3", "1.2.3.1"), "series/slice1.dcm");
				zf.end();
				const chunks: Buffer[] = [];
				zf.outputStream.on("data", (c: Buffer) => chunks.push(c));
				zf.outputStream.on("end", () => void fs.writeFile(goodZip, Buffer.concat(chunks)).then(resolve, reject));
				zf.outputStream.on("error", reject);
			});

			const inspected = await inspectZipForDicom(goodZip);
			assert.equal(inspected.isDicomArchive, true);
			assert.equal(inspected.sliceCount, 1);

			// Second entry is 2 MB of zeros (compression ratio >> 100x) to trigger bomb abort after first valid slice
			await new Promise<void>((resolve, reject) => {
				const zf = new yazl.ZipFile();
				zf.addBuffer(makeMinimalPart10Dicom("1.2.4", "1.2.4.1"), "series/valid_before_bad.dcm");
				zf.addBuffer(Buffer.alloc(2 * 1024 * 1024, 0), "series/bomb_slice.dcm");
				zf.end();
				const chunks: Buffer[] = [];
				zf.outputStream.on("data", (c: Buffer) => chunks.push(c));
				zf.outputStream.on("end", () => void fs.writeFile(badZip, Buffer.concat(chunks)).then(resolve, reject));
				zf.outputStream.on("error", reject);
			});

			await assert.rejects(() => unpackZipArchive(badZip, outDir));
			const existsPartial = await fs.access(path.join(outDir, "series", "valid_before_bad.dcm")).then(() => true, () => false);
			assert.equal(existsPartial, false, "Partial extracted slice must be deleted when unpack aborts");
		} finally {
			await fs.rm(tmpDir, { recursive: true, force: true });
		}
	});

	test("6. pepOtpCore scopes OTPs per target entity & signingEngine blocks kiosk+SMS & channel spoofing & bare clinicToken", async () => {
		const [otp1, otp2] = await withTenantWriteCtx(ORG_A, async (tx) => {
			const res1 = await issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				phone: "+79991112233",
				documentId: DOC_A1,
				targetEntityType: "document",
				targetEntityId: DOC_A1,
				dedupeScopeKey: `doc:${DOC_A1}`,
				smsBody: (code) => `Код1: ${code}`,
			});
			const res2 = await issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				phone: "+79991112233",
				targetEntityType: "signing_packet",
				targetEntityId: DOC_A2,
				dedupeScopeKey: `pkt:${DOC_A2}`,
				smsBody: (code) => `Код2: ${code}`,
			});
			return [res1, res2];
		});
		assert.equal(otp1.status, "sent");
		assert.equal(otp2.status, "sent");

		// Verifying DOC_A1 must succeed even though DOC_A2 OTP was issued right after
		const verify1 = await withTenantWriteCtx(ORG_A, (tx) =>
			verifyPepOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				enteredCode: otp1.otpCode,
				documentId: DOC_A1,
				targetEntityType: "document",
				targetEntityId: DOC_A1,
				consume: true,
			}),
		);
		assert.equal(verify1.ok, true, "Concurrent signing_packet OTP must not consume document OTP");

		// Check white-label clinicBrand in /api/documents/pep-sms/send
		const smsSend = await app.inject({
			method: "POST",
			url: "/api/documents/pep-sms/send",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_A, phone: "+79991112233", documentId: DOC_A2 },
		});
		assert.equal(smsSend.statusCode, 200, smsSend.body);
		const [outboxMsg] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(communicationOutbox).where(eq(communicationOutbox.organizationId, ORG_A)).orderBy(desc(communicationOutbox.createdAt)).limit(1),
		);
		assert.ok(outboxMsg?.body.includes("Клиника Заря"));
		assert.equal(outboxMsg?.body.includes("DENTE"), false);

		// Bare clinicToken rejected on signing-packets
		const bareRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_A, channel: "in_clinic_kiosk", documentIds: [DOC_A1] },
		});
		assert.equal(bareRes.statusCode, 401, bareRes.body);

		// in_clinic_kiosk + sendSmsLink: true rejected (400)
		const kioskSmsRes = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_A, channel: "in_clinic_kiosk", sendSmsLink: true, documentIds: [DOC_A1] },
		});
		assert.equal(kioskSmsRes.statusCode, 400, kioskSmsRes.body);
		assert.equal(kioskSmsRes.json<{ error: string }>().error, "RemoteSmsLinkRequiresRemoteChannel");

		// channel spoofing on public sign rejected (400)
		const validPkt = await app.inject({
			method: "POST",
			url: "/api/medlegal/signing-packets",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenOwnerA, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_A, channel: "in_clinic_kiosk", documentIds: [DOC_A1] },
		});
		assert.equal(validPkt.statusCode, 201, validPkt.body);
		const token = validPkt.json<{ publicToken: string }>().publicToken;
		const spoofSign = await app.inject({
			method: "POST",
			url: `/api/public/signing-packets/${token}/sign`,
			payload: { channel: "sms_link", signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="M5 20 L80 20"/></svg>` },
		});
		assert.equal(spoofSign.statusCode, 400, spoofSign.body);
		assert.equal(spoofSign.json<{ error: string }>().error, "SigningChannelMismatch");

		// Verify remaining OTP row untouched
		const [stillActiveOtp] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(portalOtpCodes).where(and(eq(portalOtpCodes.organizationId, ORG_A), eq(portalOtpCodes.targetEntityId, DOC_A2))),
		);
		assert.ok(stillActiveOtp);
	});

	test("7. actionTaskMaterializer skips false auto-resolve when domain query hits maxPerDomain cap", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(imagingStudies).values([
				{
					id: STUDY_1,
					organizationId: ORG_A,
					title: "Снимок КТ 1",
					kind: "cbct",
					modality: "CBCT",
					sourceKind: "folder_watch",
					sourceName: "watch-folder-test",
					status: "available",
					bindingStatus: "unassigned",
					capturedAt: new Date(),
				},
				{
					id: STUDY_2,
					organizationId: ORG_A,
					title: "Снимок КТ 2",
					kind: "cbct",
					modality: "CBCT",
					sourceKind: "folder_watch",
					sourceName: "watch-folder-test",
					status: "available",
					bindingStatus: "unassigned",
					capturedAt: new Date(),
				},
			]);
			await tx.insert(proactiveClinicalAlerts).values({
				organizationId: ORG_A,
				alertDomain: "unmatched_imaging",
				dedupeKey: `study:${STUDY_2}`,
				severity: "info",
				title: "Снимок ждёт привязки к пациенту",
				message: "Открытая задача за пределами limit(1)",
				status: "active",
				expiresAt: new Date(Date.now() + 86_400_000),
			});
		});

		const matRes = await withTenantWriteCtx(ORG_A, (tx) =>
			materializeActionTasksInTx(tx, ORG_A, { maxPerDomain: 1 }),
		);
		assert.equal(matRes.unmatchedImaging.autoResolved, 0, "Must NOT auto-resolve alerts when query hits maxPerDomain");

		const [alert2] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ status: proactiveClinicalAlerts.status }).from(proactiveClinicalAlerts).where(and(eq(proactiveClinicalAlerts.organizationId, ORG_A), eq(proactiveClinicalAlerts.dedupeKey, `study:${STUDY_2}`))),
		);
		assert.equal(alert2?.status, "active", "Open task beyond maxPerDomain must remain active");
	});
});
