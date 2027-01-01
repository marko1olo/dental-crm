import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { after, before, describe, it } from "node:test";
import {
	allocateMixedReceiptBigInt,
	allocateMonotonicRefundByItemsBigInt,
	computeKnd1151156MedicalBaseFromAllocations,
} from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import yazl from "yazl";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	acquiringReconcileBatches,
	acquiringReconcileRows,
	cashBoxShifts,
	cashBoxes,
	cashOperations,
	clinics,
	clinicTaxProfiles,
	fiscalSagaJobs,
	interbranchClearingBatches,
	interbranchClearingEntries,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	users,
} from "../../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerW18FiscalClearingRoutes } from "../../../routes/finance/fiscalSagaClearingAcquiringRoutes.js";
import { registerHealthRoutes } from "../../../routes/health.js";
import { resetAuthSecretCacheForTests } from "../../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../../security/identity.js";
import { withTxLocalRlsTesterRole } from "../../../tests/support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	assertValidFfd12TlvTags,
	evaluateFnShift24hMine27Guard,
} from "../../kkt/FiscalReceiptFactory.js";
import {
	parseDecimalRublesStringToKopecksBigInt,
	reconcileAcquiringStatementStream,
} from "../acquiringReconcileService.js";
import {
	executePaymentFiscalSaga,
	type KktSagaTransportPort,
} from "../paymentFiscalSaga.js";

function makeUuidV7(): string {
	const ms = BigInt(Date.now());
	const bytes = randomBytes(16);
	bytes[0] = Number((ms >> 40n) & 0xffn);
	bytes[1] = Number((ms >> 32n) & 0xffn);
	bytes[2] = Number((ms >> 24n) & 0xffn);
	bytes[3] = Number((ms >> 16n) & 0xffn);
	bytes[4] = Number((ms >> 8n) & 0xffn);
	bytes[5] = Number(ms & 0xffn);
	bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
	bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function extractPgErrorCode(err: unknown): unknown {
	if (!err || typeof err !== "object") return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (cause && typeof cause === "object") {
		return Reflect.get(cause, "code");
	}
	return undefined;
}

function parseJsonRecord(raw: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(raw);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new Error(`Expected JSON object, received: ${raw}`);
	}
	return Object.fromEntries(Object.entries(parsed));
}

async function buildMinimalXlsxBuffer(rows: ReadonlyArray<ReadonlyArray<string>>): Promise<Buffer> {
	const zip = new yazl.ZipFile();
	const contentTypes =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
		'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
		'<Default Extension="xml" ContentType="application/xml"/>' +
		'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
		'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
		"</Types>";
	const rels =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
		"</Relationships>";
	const wbRels =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
		"</Relationships>";
	const workbook =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
		'<sheets><sheet name="Bank" sheetId="1" r:id="rId1"/></sheets></workbook>';

	const colName = (idx: number): string => String.fromCharCode(65 + idx);
	const rowXml = rows
		.map((cells, rIdx) => {
			const rNum = rIdx + 1;
			const cellsXml = cells
				.map(
					(val, cIdx) =>
						`<c r="${colName(cIdx)}${rNum}" t="inlineStr"><is><t>${val}</t></is></c>`,
				)
				.join("");
			return `<row r="${rNum}">${cellsXml}</row>`;
		})
		.join("");
	const sheetXml =
		'<?xml version="1.0" encoding="UTF-8"?>' +
		`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;

	zip.addBuffer(Buffer.from(contentTypes, "utf8"), "[Content_Types].xml");
	zip.addBuffer(Buffer.from(rels, "utf8"), "_rels/.rels");
	zip.addBuffer(Buffer.from(workbook, "utf8"), "xl/workbook.xml");
	zip.addBuffer(Buffer.from(wbRels, "utf8"), "xl/_rels/workbook.xml.rels");
	zip.addBuffer(Buffer.from(sheetXml, "utf8"), "xl/worksheets/sheet1.xml");
	zip.end();

	const chunks: Buffer[] = [];
	for await (const chunk of zip.outputStream) {
		chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
	}
	return Buffer.concat(chunks);
}

const TEST_SECRET = "test-secret-w18-fiscal-clearing-synthetic-key";
const ORG_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 1);
const ORG_B = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 2);
const CLINIC_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 11);
const CLINIC_B = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 12);
const CLINIC_C = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 13);
const USER_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 21);
const SESSION_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 22);
const PATIENT_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 31);
const INVOICE_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 41);
const CASHBOX_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 51);
const SHIFT_A = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 52);
const PAY_SAGA = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 61);
const PAY_ACQ_MATCH = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 62);
const PAY_ACQ_DIFF = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 63);
const PAY_ACQ_FAKE = fixtureUuid("w18FiscalSagaClearingAcquiring6G", 64);

describe("Wave W18 (DDL 0344): Финансовая броня 2.0 — Saga, MINE-27, Clearing A->B->C, Streaming Acquiring & PG18 RLS", () => {
	let app: FastifyInstance;
	let adminTokenA = "";
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		const prevTrap = process.env.DENTE_STRICT_TENANT_DB_TRAP;
		delete process.env.DENTE_STRICT_TENANT_DB_TRAP;
		try {
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_A,
						name: "Сеть клиник W18-A",
						inn: "7701000018",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();

				await tx
					.insert(clinics)
					.values([
						{
							id: CLINIC_A,
							organizationId: ORG_A,
							name: "Филиал Арбат (А)",
							legalInn: "7701000018",
							timezone: "Europe/Moscow",
						},
						{
							id: CLINIC_B,
							organizationId: ORG_A,
							name: "Центральный Хаб (Б)",
							legalInn: "7701000018",
							timezone: "Europe/Moscow",
						},
						{
							id: CLINIC_C,
							organizationId: ORG_A,
							name: "Филиал Сити (В)",
							legalInn: "7701000018",
							timezone: "Europe/Moscow",
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(clinicTaxProfiles)
					.values({
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						taxSystem: "usn_income",
						usnVatRegime: "usn_5",
						medicalVatExempt: true,
						retailDefaultVatRate: "vat_5",
						effectiveFrom: "2026-01-01",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: USER_A,
						organizationId: ORG_A,
						fullName: "Финансист W18",
						role: "admin",
						passwordHash: "synthetic-hash-w18",
						currentSessionId: SESSION_A,
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Пациентов Иван Петрович",
						birthDate: "1988-04-12",
						phone: "+79991112233",
					})
					.onConflictDoNothing();

				await tx
					.insert(patientInvoices)
					.values({
						id: INVOICE_A,
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						patientId: PATIENT_A,
						totalPriceKopecks: 500_000n,
						status: "issued",
					})
					.onConflictDoNothing();

				await tx
					.insert(cashBoxes)
					.values({
						id: CASHBOX_A,
						organizationId: ORG_A,
						name: "Касса №1 Арбат",
						type: "main",
						balanceKopecks: 150_000n,
					})
					.onConflictDoNothing();

				await tx
					.insert(cashBoxShifts)
					.values({
						id: SHIFT_A,
						organizationId: ORG_A,
						cashBoxId: CASHBOX_A,
						openedByUserId: USER_A,
						startBalanceKopecks: 0n,
						status: "open",
					})
					.onConflictDoNothing();

				await tx
					.insert(cashOperations)
					.values({
						organizationId: ORG_A,
						clinicId: CLINIC_A,
						cashBoxId: CASHBOX_A,
						shiftId: SHIFT_A,
						operationType: "income",
						amountKopecks: 150_000n,
						balanceBeforeKopecks: 0n,
						balanceAfterKopecks: 150_000n,
						reasonText: "Оплата по кассе до клиринга",
					})
					.onConflictDoNothing();

				const paidTime = new Date("2026-12-10T10:15:00Z");
				await tx
					.insert(payments)
					.values([
						{
							id: PAY_SAGA,
							organizationId: ORG_A,
							clinicId: CLINIC_A,
							patientId: PATIENT_A,
							invoiceId: INVOICE_A,
							amountKopecks: 500_000n,
							method: "card",
							status: "paid",
							paidAt: new Date("2026-12-01T10:00:00Z"),
						},
						{
							id: PAY_ACQ_MATCH,
							organizationId: ORG_A,
							clinicId: CLINIC_A,
							patientId: PATIENT_A,
							amountKopecks: 500_000n,
							method: "card",
							status: "paid",
							paidAt: paidTime,
						},
						{
							id: PAY_ACQ_DIFF,
							organizationId: ORG_A,
							clinicId: CLINIC_A,
							patientId: PATIENT_A,
							amountKopecks: 300_000n,
							method: "card",
							status: "paid",
							paidAt: paidTime,
						},
						{
							id: PAY_ACQ_FAKE,
							organizationId: ORG_A,
							clinicId: CLINIC_A,
							patientId: PATIENT_A,
							amountKopecks: 200_000n,
							method: "card",
							status: "paid",
							paidAt: paidTime,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(paymentExecutionSagas)
					.values([
						{
							organizationId: ORG_A,
							patientId: PATIENT_A,
							clientMutationId: `mut-match-${ORG_A}`,
							paymentChannel: "card",
							amountKopecks: 500_000n,
							state: "COMPLETED",
							rrn: "RRN-MATCH-01",
							paymentId: PAY_ACQ_MATCH,
						},
						{
							organizationId: ORG_A,
							patientId: PATIENT_A,
							clientMutationId: `mut-diff-${ORG_A}`,
							paymentChannel: "card",
							amountKopecks: 300_000n,
							state: "COMPLETED",
							rrn: "RRN-DIFF-02",
							paymentId: PAY_ACQ_DIFF,
						},
						{
							organizationId: ORG_A,
							patientId: PATIENT_A,
							clientMutationId: `mut-fake-${ORG_A}`,
							paymentChannel: "card",
							amountKopecks: 200_000n,
							state: "COMPLETED",
							rrn: "RRN-FAKE-03",
							paymentId: PAY_ACQ_FAKE,
						},
					])
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_B,
						name: "Сеть клиник W18-B",
						inn: "7702000018",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();
			});
		} finally {
			process.env.DENTE_STRICT_TENANT_DB_TRAP = prevTrap ?? "1";
		}

		adminTokenA = signToken(
			{
				userId: USER_A,
				organizationId: ORG_A,
				role: "admin",
				sessionId: SESSION_A,
				type: "staff_session",
			},
			TEST_SECRET,
		);

		app = await createIdempotentTenantTestApp();
		registerHealthRoutes(app);
		registerW18FiscalClearingRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		process.env = originalEnv;
		resetAuthSecretCacheForTests();
		clearInMemoryIdempotencyCache();
	});

	it("1. Consolidated Hamilton adapter supports USN 5%/7%/5_105/7_107/10%/20% + Art.149 + Tag 1215 with 0n drift", () => {
		const res = allocateMixedReceiptBigInt({
			items: [
				{
					lineId: "med-1",
					name: "Имплантация (ст. 149 НК)",
					fiscalCategory: "medical_service",
					paymentSubject: "service",
					tag1212: 4,
					vatRate: "vat_none",
					unitPriceKopecks: 500_000n,
					quantity: 1,
					lineDiscountKopecks: 0n,
					allowCheckDiscount: true,
					isMedicalTaxDeductible: true,
					taxDeductionCode: "02",
				},
				{
					lineId: "usn5-2",
					name: "Набор ухода УСН 5%",
					fiscalCategory: "retail_goods",
					paymentSubject: "commodity",
					tag1212: 1,
					vatRate: "vat_5",
					unitPriceKopecks: 100_001n,
					quantity: 3,
					lineDiscountKopecks: 1n,
					allowCheckDiscount: true,
					isMedicalTaxDeductible: false,
				},
				{
					lineId: "usn7-adv-3",
					name: "Предоплата за элайнеры УСН 7/107",
					fiscalCategory: "advance_deposit",
					paymentSubject: "payment",
					tag1212: 10,
					vatRate: "vat_7_107",
					unitPriceKopecks: 214_000n,
					quantity: 1,
					lineDiscountKopecks: 0n,
					allowCheckDiscount: false,
					isMedicalTaxDeductible: false,
				},
			],
			globalDiscountKopecks: 10_000n,
			loyaltyBonusKopecks: 5_000n,
			tenders: {
				cashKopecks: 199_002n,
				cardKopecks: 500_000n,
				sbpKopecks: 100_000n,
				advanceKopecks: 200_000n,
				creditKopecks: 0n,
			},
		});

		assert.equal(res.totalNetKopecks, 999_002n);
		assert.equal(res.ffd12Summary.tag1215_advanceOffsetKopecks, 200_000n);
		assert.equal(res.ffd12Summary.invariantDeltaKopecks, 0n);

		const sumLineNets = res.lines.reduce((acc, l) => acc + BigInt(l.lineNetKopecks), 0n);
		assert.equal(sumLineNets, 999_002n);

		const refund = allocateMonotonicRefundByItemsBigInt({
			existingAllocations: [
				{
					id: "alloc-1",
					itemName: "Набор ухода УСН 5%",
					fiscalCategory: "retail_goods",
					vatRate: "vat_5",
					isMedicalTaxDeductible: false,
					cashKopecks: 10_000n,
					cardKopecks: 20_000n,
					sbpKopecks: 0n,
					advanceKopecks: 0n,
					creditKopecks: 0n,
					refundedCashKopecks: 10_000n,
					refundedCardKopecks: 0n,
					refundedSbpKopecks: 0n,
					refundedAdvanceKopecks: 0n,
					refundedCreditKopecks: 0n,
				},
			],
			requestedItems: [{ allocationId: "alloc-1", refundAmountKopecks: 15_000n }],
		});
		assert.equal(refund.totalTenders.cashKopecks, 0n);
		assert.equal(refund.totalTenders.cardKopecks, 15_000n);

		const knd = computeKnd1151156MedicalBaseFromAllocations([
			{
				receiptRole: "sell",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "02",
				lineNetKopecks: 490_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
		]);
		assert.equal(knd.expensiveCode02Kopecks, 490_000);
	});

	it("2. Two-Phase PaymentFiscalSaga enforces MINE-27 (>=23h55m), statutory FFD 1.2 TLV order without phantom 10531/701, and timeout recovery without double receipt", async () => {
		// Reject phantom MDLP/non-FFD tags (10531, 701), missing core tags, and inverted order
		assert.throws(() => {
			assertValidFfd12TlvTags([
				{ tag: 1054, value: 1 },
				{ tag: 1055, value: 2 },
				{ tag: 10531, value: "5000.00" },
				{ tag: 1020, value: "5000.00" },
				{ tag: 1031, value: "0.00" },
				{ tag: 1081, value: "5000.00" },
				{ tag: 1215, value: "0.00" },
			]);
		}, /10531/);
		assert.throws(() => {
			assertValidFfd12TlvTags([
				{ tag: 1054, value: 1 },
				{ tag: 1055, value: 2 },
				{ tag: 1020, value: "5000.00" },
				{ tag: 1031, value: "0.00" },
				{ tag: 1081, value: "5000.00" },
				{ tag: 1215, value: "0.00" },
				{ tag: 701, value: "phantom" },
			]);
		}, /701/);
		assert.throws(() => {
			assertValidFfd12TlvTags([
				{ tag: 1020, value: "5000.00" },
				{ tag: 1054, value: 1 },
				{ tag: 1055, value: 2 },
				{ tag: 1031, value: "0.00" },
				{ tag: 1081, value: "5000.00" },
				{ tag: 1215, value: "0.00" },
			]);
		}, /1054\/1055/);

		const expiredGuard = evaluateFnShift24hMine27Guard({
			shiftOpenedAt: new Date(Date.now() - (23 * 60 + 56) * 60_000),
		});
		assert.equal(expiredGuard.rotationRequired, true);

		let rotateCount = 0;
		let printCalls = 0;
		const idemKey = makeUuidV7();

		const baseSagaInput = {
			clinicId: CLINIC_A,
			paymentId: PAY_SAGA,
			invoiceId: INVOICE_A,
			idempotencyKey: idemKey,
			operationType: "income" as const,
			shiftOpenedAt: new Date(Date.now() - (23 * 60 + 56) * 60_000).toISOString(),
			autoRotateShift: false,
			globalDiscountKopecks: 0,
			loyaltyBonusKopecks: 0,
			tenders: {
				cashKopecks: 0,
				cardKopecks: 500_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				creditKopecks: 0,
			},
			items: [
				{
					lineId: "saga-item-1",
					name: "Лечение кариеса",
					fiscalCategory: "medical_service" as const,
					unitPriceKopecks: 500_000,
					quantity: 1,
					lineDiscountKopecks: 0,
					allowCheckDiscount: true,
					isMedicalTaxDeductible: true,
				},
			],
		};

		// Step A: autoRotateShift=false blocks at >= 23h55m without calling KKT print
		const blocked = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: baseSagaInput,
			transport: {
				rotateShift: async () => {
					rotateCount += 1;
					return { newShiftOpenedAt: new Date().toISOString() };
				},
				printReceipt: async () => {
					printCalls += 1;
					return { status: "confirmed", fdNumber: "1", fpd: "2", fnSerial: "3" };
				},
			},
		});
		assert.equal(blocked.job.state, "SHIFT_ROTATION_REQUIRED");
		assert.equal(blocked.shiftGuard.rotationRequired, true);
		assert.equal(printCalls, 0);

		// Step B: autoRotateShift=true rotates shift then simulates KKT timeout
		const timeoutTransport: KktSagaTransportPort = {
			rotateShift: async () => {
				rotateCount += 1;
				return { newShiftOpenedAt: new Date().toISOString() };
			},
			printReceipt: async ({ tlvTags }) => {
				printCalls += 1;
				const tagIds = tlvTags.map((t) => t.tag);
				assert.equal(tagIds.includes(10531), false, "MDLP schema 10531 must not appear in FFD 1.2 TLV");
				assert.equal(tagIds.includes(701), false, "Non-FFD tag 701 must not appear in FFD 1.2 TLV");
				const idx1054 = tagIds.indexOf(1054);
				const idx1055 = tagIds.indexOf(1055);
				const idx1059 = tagIds.indexOf(1059);
				const idx1020 = tagIds.indexOf(1020);
				const idx1031 = tagIds.indexOf(1031);
				const idx1081 = tagIds.indexOf(1081);
				const idx1215 = tagIds.indexOf(1215);
				assert.ok(
					idx1054 >= 0 &&
						idx1055 > idx1054 &&
						idx1059 > idx1055 &&
						idx1020 > idx1059 &&
						idx1031 > idx1020 &&
						idx1081 > idx1031 &&
						idx1215 > idx1081,
					`Unexpected FFD 1.2 TLV tag order: ${tagIds.join(",")}`,
				);
				return { status: "timeout", errorMessage: "ОФД не ответил вовремя" };
			},
		};

		const timedOut = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: { ...baseSagaInput, autoRotateShift: true },
			transport: timeoutTransport,
		});
		assert.equal(timedOut.job.state, "KKT_UNKNOWN_TIMEOUT");
		assert.equal(timedOut.shiftGuard.shiftAutoRotated, true);
		assert.equal(rotateCount, 1);
		assert.equal(printCalls, 1);

		// Step C: blind retry of KKT_UNKNOWN_TIMEOUT with same idempotencyKey MUST fail-closed (409) without printing a second receipt
		await assert.rejects(
			() =>
				executePaymentFiscalSaga({
					runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
					runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					organizationId: ORG_A,
					input: { ...baseSagaInput, shiftOpenedAt: new Date().toISOString(), autoRotateShift: true },
					transport: {
						rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
						printReceipt: async () => {
							printCalls += 1;
							return {
								status: "confirmed",
								fdNumber: "99999",
								fpd: "11111",
								fnSerial: "9960440300112233",
							};
						},
					},
				}),
			(err: unknown) =>
				err instanceof Error &&
				"statusCode" in err &&
				Reflect.get(err, "statusCode") === 409 &&
				"code" in err &&
				Reflect.get(err, "code") === "FISCAL_RECONCILIATION_REQUIRED",
		);
		assert.equal(printCalls, 1, "Must NEVER emit a second receipt while job is KKT_UNKNOWN_TIMEOUT");

		// Step D: a confirmed receipt (separate idempotencyKey) stamps payment and replays idempotently
		const confirmedInput = {
			...baseSagaInput,
			idempotencyKey: makeUuidV7(),
			shiftOpenedAt: new Date().toISOString(),
			autoRotateShift: true,
		};
		const confirmed = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: confirmedInput,
			transport: {
				rotateShift: async () => ({ newShiftOpenedAt: new Date().toISOString() }),
				printReceipt: async () => {
					printCalls += 1;
					return {
						status: "confirmed",
						fdNumber: "88421",
						fpd: "3399112200",
						fnSerial: "9960440300112233",
						kktRegNumber: "0000001112223334",
					};
				},
			},
		});
		assert.equal(confirmed.job.state, "FISCAL_CONFIRMED");
		assert.equal(confirmed.job.fdNumber, "88421");
		assert.equal(confirmed.job.fpd, "3399112200");
		assert.equal(printCalls, 2);

		// Step E: replay with same confirmed idempotencyKey does NOT touch KKT print again
		const replayed = await executePaymentFiscalSaga({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			input: confirmedInput,
			transport: {
				rotateShift: async () => {
					throw new Error("Should not rotate on replay");
				},
				printReceipt: async () => {
					throw new Error("Should not print twice on idempotent replay");
				},
			},
		});
		assert.equal(replayed.replayed, true);
		assert.equal(replayed.job.fdNumber, "88421");

		const payRow = await withTenantReadCtx(ORG_A, async (tx) => {
			const [row] = await tx.select().from(payments).where(eq(payments.id, PAY_SAGA));
			return row;
		});
		assert.equal(payRow?.fiscalReceiptNumber, "Чек №88421");

		// Step F: HTTP POST /api/v1/finance/fiscal-saga/execute replay verifies JSON BigInt serialization without DAG false-positive
		const httpReplay = await app.inject({
			method: "POST",
			url: "/api/v1/finance/fiscal-saga/execute",
			headers: {
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": makeUuidV7(),
			},
			payload: confirmedInput,
		});
		assert.equal(httpReplay.statusCode, 200, httpReplay.body);
		const httpReplayBody = parseJsonRecord(httpReplay.body);
		const httpData = parseJsonRecord(JSON.stringify(Reflect.get(httpReplayBody, "data") ?? httpReplayBody));
		assert.equal(Reflect.get(httpData, "replayed"), true);
		assert.ok(Array.isArray(Reflect.get(httpData, "tlvTagsOrder")));
	});

	it("3. 3-branch A->B->C interbranch clearing + monthly settlement act leaves cashbox Z-reports 100% intact", async () => {
		const resChain = await app.inject({
			method: "POST",
			url: "/api/v1/finance/clearing/entries",
			headers: {
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": makeUuidV7(),
			},
			payload: {
				fromClinicId: CLINIC_A,
				viaClinicId: CLINIC_B,
				toClinicId: CLINIC_C,
				patientId: PATIENT_A,
				amountKopecks: "100000",
				kind: "cross_branch_treatment",
				businessDate: "2026-12-12",
				memo: "Оплата в Арбате, лечение в Сити через Хаб",
			},
		});
		assert.equal(resChain.statusCode, 201, resChain.body);
		const created = parseJsonRecord(resChain.body);
		const dataObj = parseJsonRecord(JSON.stringify(Reflect.get(created, "data") ?? created));
		assert.equal(Reflect.get(dataObj, "hops"), 2);

		const resSummary = await app.inject({
			method: "GET",
			url: "/api/v1/finance/clearing/summary?periodYm=2026-12",
			headers: { [STAFF_TOKEN_HEADER]: adminTokenA },
		});
		assert.equal(resSummary.statusCode, 200, resSummary.body);
		const sumRoot = parseJsonRecord(resSummary.body);
		const sumData = parseJsonRecord(JSON.stringify(Reflect.get(sumRoot, "data") ?? sumRoot));
		assert.equal(Reflect.get(sumData, "zReportClearingLeakCount"), 0);
		assert.equal(Reflect.get(sumData, "cashboxZReportTotalKopecks"), "150000");

		const clinicsList = Reflect.get(sumData, "clinics");
		assert.ok(Array.isArray(clinicsList));
		const byId = new Map<string, string>();
		for (const item of clinicsList) {
			if (item && typeof item === "object") {
				byId.set(String(Reflect.get(item, "clinicId")), String(Reflect.get(item, "netBalanceKopecks")));
			}
		}
		assert.equal(byId.get(CLINIC_A), "-100000");
		assert.equal(byId.get(CLINIC_B), "0");
		assert.equal(byId.get(CLINIC_C), "100000");

		// Settle monthly mutual settlement acts A->B and B->C
		for (const pair of [
			{ from: CLINIC_A, to: CLINIC_B },
			{ from: CLINIC_B, to: CLINIC_C },
		]) {
			const resSettle = await app.inject({
				method: "POST",
				url: "/api/v1/finance/clearing/batches/settle",
				headers: {
					[STAFF_TOKEN_HEADER]: adminTokenA,
					"idempotency-key": makeUuidV7(),
				},
				payload: {
					clinicId: pair.from,
					fromClinicId: pair.from,
					toClinicId: pair.to,
					periodYm: "2026-12",
				},
			});
			assert.equal(resSettle.statusCode, 201, resSettle.body);
		}
	});

	it("4. Streaming CSV, XLSX, and JSON acquiring reconciliation checks RRN + Amount +-0 kop + Date +-1d without readFileSync", async () => {
		assert.equal(parseDecimalRublesStringToKopecksBigInt("12 500,05 ₽"), 1_250_005n);
		assert.equal(parseDecimalRublesStringToKopecksBigInt("-350.5"), -35_050n);

		// A. CSV stream test
		const csvContent = [
			"RRN;Дата операции;Сумма;Комиссия;К зачислению",
			"RRN-MATCH-01;10.12.2026 10:20:00;5000,00;75,00;4925,00",
			"RRN-DIFF-02;11.12.2026 09:00:00;3000,01;45,00;2955,01",
			"RRN-BANK-ONLY-04;10.12.2026 14:00:00;1500,00;22,50;1477,50",
		].join("\n");

		const csvRes = await reconcileAcquiringStatementStream({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			userId: USER_A,
			bankProvider: "sberbank",
			sourceFormat: "csv",
			sourceFilename: "sber-dec.csv",
			reconciliationDate: "2026-12-10",
			stream: Readable.from([Buffer.from(csvContent, "utf8")]),
		});

		assert.equal(csvRes.matchedCount, 1);
		assert.equal(csvRes.amountMismatchCount, 1);
		assert.equal(csvRes.missingInCrmCount, 1);
		assert.equal(csvRes.missingInBankCount, 1);
		assert.equal(csvRes.grossTotalKopecks, 950_001n);
		assert.equal(csvRes.feeTotalKopecks, 14_250n);
		assert.equal(csvRes.netTotalKopecks, 935_751n);

		const diffRow = csvRes.rows.find((r) => r.externalRrn === "RRN-DIFF-02");
		assert.equal(diffRow?.discrepancyStatus, "amount_mismatch");
		assert.equal(diffRow?.amountDeltaKopecks, 1n);

		const fakePaidRow = csvRes.rows.find((r) => r.matchedPaymentId === PAY_ACQ_FAKE);
		assert.equal(fakePaidRow?.discrepancyStatus, "missing_in_bank_crm_fake_paid");

		// B. Real binary XLSX stream over HTTP route
		const xlsxBuf = await buildMinimalXlsxBuffer([
			["RRN", "Date", "Gross", "Fee", "Net"],
			["RRN-MATCH-01", "2026-12-10", "5000.00", "50.00", "4950.00"],
		]);

		const xlsxHttp = await app.inject({
			method: "POST",
			url: "/api/v1/finance/acquiring/reconcile",
			headers: {
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": makeUuidV7(),
			},
			payload: {
				clinicId: CLINIC_A,
				bankProvider: "tbank",
				sourceFormat: "xlsx",
				sourceFilename: "tbank-dec.xlsx",
				reconciliationDate: "2026-12-10",
				contentBase64: xlsxBuf.toString("base64"),
			},
		});
		assert.equal(xlsxHttp.statusCode, 201, xlsxHttp.body);

		// C. JSON streaming + SHA-256 idempotent replay
		const jsonPayload = JSON.stringify([
			{ rrn: "RRN-MATCH-01", gross: "5000.00", fee: "60.00", date: "2026-12-10" },
		]);
		const jsonFirst = await reconcileAcquiringStatementStream({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			userId: USER_A,
			bankProvider: "alfa",
			sourceFormat: "json",
			sourceFilename: "alfa.json",
			reconciliationDate: "2026-12-10",
			stream: Readable.from([Buffer.from(jsonPayload.slice(0, 20)), Buffer.from(jsonPayload.slice(20))]),
		});
		assert.equal(jsonFirst.replayed, false);
		assert.equal(jsonFirst.matchedCount, 1);

		const jsonReplay = await reconcileAcquiringStatementStream({
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			organizationId: ORG_A,
			clinicId: CLINIC_A,
			userId: USER_A,
			bankProvider: "alfa",
			sourceFormat: "json",
			sourceFilename: "alfa.json",
			reconciliationDate: "2026-12-10",
			stream: Readable.from([Buffer.from(jsonPayload)]),
		});
		assert.equal(jsonReplay.replayed, true);
		assert.equal(jsonReplay.batchId, jsonFirst.batchId);
	});

	it("5. PG18 FORCE RLS (tx-local unprivileged role) isolates all 5 tables of DDL 0344 across tenants and blocks 401/422 mutations", async () => {
		const unauth = await app.inject({
			method: "GET",
			url: "/api/v1/finance/clearing/summary",
		});
		assert.equal(unauth.statusCode, 401);

		const sameClinicErr = await app.inject({
			method: "POST",
			url: "/api/v1/finance/clearing/entries",
			headers: {
				[STAFF_TOKEN_HEADER]: adminTokenA,
				"idempotency-key": makeUuidV7(),
			},
			payload: {
				fromClinicId: CLINIC_A,
				toClinicId: CLINIC_A,
				amountKopecks: "5000",
			},
		});
		assert.equal(sameClinicErr.statusCode, 422);

		const w18Tables = [
			"fiscal_saga_jobs",
			"interbranch_clearing_entries",
			"interbranch_clearing_batches",
			"acquiring_reconcile_batches",
			"acquiring_reconcile_rows",
		] as const;

		// Positive control: ORG_A sees its own rows under tx-local unprivileged role
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: w18Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				assert.ok((await tx.select().from(fiscalSagaJobs)).length >= 1);
				assert.ok((await tx.select().from(interbranchClearingEntries)).length >= 1);
			},
		);

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: w18Tables },
			async (tx) => {
				assert.equal((await tx.select().from(fiscalSagaJobs)).length, 0);
				assert.equal((await tx.select().from(interbranchClearingEntries)).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: w18Tables },
			async (tx) => {
				const sagaRows = await tx.select().from(fiscalSagaJobs);
				const clearingRows = await tx.select().from(interbranchClearingEntries);
				const clearingBatches = await tx.select().from(interbranchClearingBatches);
				const acqBatches = await tx.select().from(acquiringReconcileBatches);
				const acqRows = await tx.select().from(acquiringReconcileRows);
				assert.equal(sagaRows.length, 0);
				assert.equal(clearingRows.length, 0);
				assert.equal(clearingBatches.length, 0);
				assert.equal(acqBatches.length, 0);
				assert.equal(acqRows.length, 0);
			},
		);

		await assert.rejects(
			async () =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["fiscal_saga_jobs"],
						insertTables: ["fiscal_saga_jobs"],
					},
					async (tx) => {
						await tx.insert(fiscalSagaJobs).values({
							organizationId: ORG_A,
							clinicId: CLINIC_A,
							idempotencyKey: `rls-breach-${randomUUID()}`,
						});
					},
				),
			(err) => extractPgErrorCode(err) === "42501",
		);
	});
});
