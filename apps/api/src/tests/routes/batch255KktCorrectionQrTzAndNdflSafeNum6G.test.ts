import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { TenantDb } from "../../db/client.js";
import {
	cashBoxes,
	clinics,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	users,
} from "../../db/schema.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { createDenteApiApp } from "../../server.js";
import { NdflTaxService } from "../../services/documents/ndflTaxService.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { printKktFiscalReceipt } from "../../services/hardware/kktModules/kktReceiptPrinter.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import type { KktLanConfig, KktPrintResult } from "../../services/hardware/types.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch255KktCorrectionQrTzAndNdflSafeNum6G";
const ORG_VLAD = fixtureUuid(NS, 1);
const ORG_SAMARA = fixtureUuid(NS, 2);
const ORG_NDFL_A = fixtureUuid(NS, 3);
const ORG_NDFL_B = fixtureUuid(NS, 4);

const USER_VLAD = fixtureUuid(NS, 11);
const USER_SAMARA = fixtureUuid(NS, 12);

const PAT_VLAD = fixtureUuid(NS, 21);
const PAT_SAMARA = fixtureUuid(NS, 22);
const PAY_VLAD = fixtureUuid(NS, 31);
const PAY_SAMARA = fixtureUuid(NS, 32);

const PAT_MIXED = fixtureUuid(NS, 41);
const PAT_OVERFLOW_CODE1 = fixtureUuid(NS, 42);
const PAT_OVERFLOW_DMS = fixtureUuid(NS, 43);
const PAT_OVERFLOW_RETAIL = fixtureUuid(NS, 44);
const PAT_OVERFLOW_QTY = fixtureUuid(NS, 45);
const PAT_LEGACY_EXPLICIT = fixtureUuid(NS, 46);
const PAT_NDFL_B = fixtureUuid(NS, 49);

const INV_PFLA = fixtureUuid(NS, 51);
const PAY_PFLA = fixtureUuid(NS, 52);

const SAFE_HALF_PLUS = 4_503_599_627_370_497n; // 2x = 9_007_199_254_740_994n > MAX_SAFE_INTEGER

const RLS_SELECT_TABLES = [
	"organizations",
	"clinics",
	"clinic_settings_v2",
	"patients",
	"patient_invoices",
	"treatment_items",
	"visits",
	"advance_deposit_taggings",
	"payments",
	"generated_documents",
	"country_fiscal_codes",
	"payment_fiscal_line_allocations",
	"fiscal_receipt_queue",
] as const;

async function startAtolMockServer(params: {
	readonly fnNumber: string;
	readonly shiftNumber: number;
	readonly fdNumber: number;
	readonly fpdSign: number;
}): Promise<{ port: number; close: () => Promise<void> }> {
	// Spec: https://integration.atol.ru/ (ATOL DTO 10 Web Requests REST API v2)
	const server = http.createServer((req, res) => {
		if (req.method === "POST" && req.url === "/api/v2/requests") {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const raw = Buffer.concat(chunks).toString("utf8");
				const body = JSON.parse(raw) as { request?: Array<{ type?: string }> };
				const taskType = body.request?.[0]?.type;
				res.writeHead(200, { "content-type": "application/json" });
				if (taskType === "getDeviceStatus") {
					res.end(
						JSON.stringify({
							results: [
								{
									status: "ready",
									result: {
										errorCode: 0,
										deviceInfo: { paperPresent: true, coverClosed: true },
										fnInfo: { fnPresent: true, fiscalized: true, fnNumber: params.fnNumber },
									},
								},
							],
						}),
					);
					return;
				}
				if (taskType === "ofdExchangeStatus") {
					res.end(JSON.stringify({ results: [{ status: "ready", result: { errorCode: 0, notSentCount: 0 } }] }));
					return;
				}
				if (taskType === "getShiftStatus") {
					res.end(JSON.stringify({ results: [{ status: "ready", result: { errorCode: 0 } }] }));
					return;
				}
				res.end(
					JSON.stringify({
						results: [
							{
								status: "ready",
								result: {
									errorCode: 0,
									fiscalParams: {
										shiftNumber: params.shiftNumber,
										fiscalDocumentNumber: params.fdNumber,
										fiscalDocumentSign: params.fpdSign,
										fnNumber: params.fnNumber,
									},
								},
							},
						],
					}),
				);
			});
			return;
		}
		res.writeHead(404, { "content-type": "application/json" });
		res.end("{}");
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const addr = server.address();
	if (!addr || typeof addr === "string") {
		throw new Error("Failed to bind mock ATOL server port");
	}
	return {
		port: addr.port,
		close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
	};
}

describe("Batch255 — KKT Z-Report & Correction/Refund QR TZ + NDFL SafeNum 6G", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let vladHeaders: Record<string, string> = {};
	let samaraHeaders: Record<string, string> = {};
	let prevAuthSecret: string | undefined;
	let prevKktModel: string | undefined;
	let prevKktFn: string | undefined;

	before(async () => {
		prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		prevKktModel = process.env.KKT_MODEL;
		prevKktFn = process.env.KKT_FN_SERIAL;
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "dente-test-secret-at-least-32-chars-long!!";
		process.env.KKT_MODEL = "emulator";
		process.env.KKT_FN_SERIAL = "0000000000000001";

		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA, ORG_NDFL_A, ORG_NDFL_B]);

		const seedFiscalTenant = async (params: {
			orgId: string;
			userId: string;
			patientId: string;
			paymentId: string;
			timeZone: string;
			name: string;
		}) => {
			await withFixtureTenant(params.orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: params.orgId,
					name: params.name,
					inn: "7702550001",
				});
				await tx.insert(clinics).values({
					organizationId: params.orgId,
					name: params.name,
					timezone: params.timeZone,
				});
				await upsertClinicTaxProfileInTx(tx, params.orgId, {
					taxSystem: "usn_income",
					usnVatRegime: "exempt",
					medicalVatExempt: true,
					retailDefaultVatRate: "vat_none",
					effectiveFrom: "2020-01-01",
				});
				await tx.insert(users).values({
					id: params.userId,
					organizationId: params.orgId,
					fullName: "Кассирова Ольга Игоревна",
					role: "admin",
					isActive: true,
				});
				await tx.insert(patients).values({
					id: params.patientId,
					organizationId: params.orgId,
					fullName: "Морозов Сергей Викторович",
					phone: "+79992550001",
				});
				await tx.insert(cashBoxes).values([
					{
						organizationId: params.orgId,
						name: "Основная",
						type: "main",
						isMain: true,
						isCashless: false,
						balanceKopecks: 5_000_000n,
					},
					{
						organizationId: params.orgId,
						name: "Безналичный расчёт",
						type: "cashless",
						isMain: false,
						isCashless: true,
						balanceKopecks: 5_000_000n,
					},
				]);
				await tx.insert(payments).values({
					id: params.paymentId,
					organizationId: params.orgId,
					patientId: params.patientId,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-30T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-255-ORIG",
				});
			});
		};

		await seedFiscalTenant({
			orgId: ORG_VLAD,
			userId: USER_VLAD,
			patientId: PAT_VLAD,
			paymentId: PAY_VLAD,
			timeZone: "Asia/Vladivostok",
			name: "Клиника Владивосток B255",
		});
		await seedFiscalTenant({
			orgId: ORG_SAMARA,
			userId: USER_SAMARA,
			patientId: PAT_SAMARA,
			paymentId: PAY_SAMARA,
			timeZone: "Europe/Samara",
			name: "Клиника Самара B255",
		});

		await withFixtureTenant(ORG_NDFL_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NDFL_A,
				name: "Клиника НДФЛ A B255",
				inn: "7702550002",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_NDFL_A,
				name: "Клиника НДФЛ A B255",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values([
				{ id: PAT_MIXED, organizationId: ORG_NDFL_A, fullName: "Смешанная Светлана Петровна", birthDate: "1988-04-12" },
				{ id: PAT_OVERFLOW_CODE1, organizationId: ORG_NDFL_A, fullName: "Переполнение Код1 Тест", birthDate: "1980-01-01" },
				{ id: PAT_OVERFLOW_DMS, organizationId: ORG_NDFL_A, fullName: "Переполнение ДМС Тест", birthDate: "1980-01-02" },
				{ id: PAT_OVERFLOW_RETAIL, organizationId: ORG_NDFL_A, fullName: "Переполнение Товар Тест", birthDate: "1980-01-03" },
				{ id: PAT_OVERFLOW_QTY, organizationId: ORG_NDFL_A, fullName: "Переполнение Колво Тест", birthDate: "1980-01-04" },
				{ id: PAT_LEGACY_EXPLICIT, organizationId: ORG_NDFL_A, fullName: "Легаси Сплит Тест", birthDate: "1980-01-05" },
			]);

			// Mixed PFLA + legacy payment with fractional quantity + retail exclusion + scaling
			await tx.insert(patientInvoices).values({
				id: INV_PFLA,
				organizationId: ORG_NDFL_A,
				patientId: PAT_MIXED,
				status: "paid",
				totalPriceKopecks: 15_200_000n,
			});
			await tx.insert(payments).values({
				id: PAY_PFLA,
				organizationId: ORG_NDFL_A,
				patientId: PAT_MIXED,
				invoiceId: INV_PFLA,
				amountKopecks: 15_200_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-05-10T10:00:00.000Z"),
				fiscalReceiptNumber: "FD-PFLA-255",
			});
			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_NDFL_A,
					paymentId: PAY_PFLA,
					invoiceId: INV_PFLA,
					receiptRole: "sell",
					itemName: "Лечение кариеса",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
					vatRate: "vat_none",
					unitPriceKopecks: 5_000_000n,
					lineGrossKopecks: 5_000_000n,
					lineNetKopecks: 5_000_000n,
					cardKopecks: 5_000_000n,
				},
				{
					organizationId: ORG_NDFL_A,
					paymentId: PAY_PFLA,
					invoiceId: INV_PFLA,
					receiptRole: "sell",
					itemName: "Имплантация зуба",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "02",
					vatRate: "vat_none",
					unitPriceKopecks: 10_000_000n,
					lineGrossKopecks: 10_000_000n,
					lineNetKopecks: 10_000_000n,
					cardKopecks: 10_000_000n,
				},
				{
					organizationId: ORG_NDFL_A,
					paymentId: PAY_PFLA,
					invoiceId: INV_PFLA,
					receiptRole: "sell",
					itemName: "Зубная щётка электрическая",
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
					taxDeductionCode: null,
					vatRate: "vat_none",
					unitPriceKopecks: 200_000n,
					lineGrossKopecks: 200_000n,
					lineNetKopecks: 200_000n,
					cardKopecks: 200_000n,
				},
			]);

			// Legacy payment on same patient with items (Code 1 qty=1.5 -> 6000 RUB, Code 2 -> 20000 RUB, retail -> 1000 RUB)
			await tx.insert(payments).values({
				organizationId: ORG_NDFL_A,
				patientId: PAT_MIXED,
				amountKopecks: 2_600_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-06-15T10:00:00.000Z"),
				fiscalReceiptNumber: "FD-LEG-255",
				fiscalReceipt: {
					items: [
						{ id: "m1", name: "Пломбирование канала", priceRub: 4000, quantity: 1.5 },
						{ id: "m2", name: "Дентальная имплантация", priceRub: 20000, quantity: 1 },
						{ id: "r1", name: "Зубная щётка", category: "retail_goods", priceRub: 500, quantity: 2 },
					],
				},
			});

			// Overflow: two Code 1 payments whose sum exceeds Number.MAX_SAFE_INTEGER
			await tx.insert(payments).values([
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_CODE1,
					amountKopecks: SAFE_HALF_PLUS,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-03-01T10:00:00.000Z"),
					taxDeductionCode: "1",
				},
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_CODE1,
					amountKopecks: SAFE_HALF_PLUS,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-03-02T10:00:00.000Z"),
					taxDeductionCode: "1",
				},
			]);

			// Overflow: two DMS payments whose sum exceeds Number.MAX_SAFE_INTEGER
			await tx.insert(payments).values([
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_DMS,
					amountKopecks: SAFE_HALF_PLUS,
					method: "insurance",
					status: "paid",
					paidAt: new Date("2026-03-01T10:00:00.000Z"),
					note: "Полис ДМС 1",
				},
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_DMS,
					amountKopecks: SAFE_HALF_PLUS,
					method: "insurance",
					status: "paid",
					paidAt: new Date("2026-03-02T10:00:00.000Z"),
					note: "Полис ДМС 2",
				},
			]);

			// Overflow: two retail items whose sum exceeds Number.MAX_SAFE_INTEGER (payment amount itself fits buildPatientLedgers)
			await tx.insert(payments).values([
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_RETAIL,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-03-01T10:00:00.000Z"),
					fiscalReceipt: {
						items: [
							{ id: "ret-1", name: "Ирригатор", category: "retail_goods", amountKopecks: Number(SAFE_HALF_PLUS) },
						],
					},
				},
				{
					organizationId: ORG_NDFL_A,
					patientId: PAT_OVERFLOW_RETAIL,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date("2026-03-02T10:00:00.000Z"),
					fiscalReceipt: {
						items: [
							{ id: "ret-2", name: "Зубная паста", category: "retail_goods", amountKopecks: Number(SAFE_HALF_PLUS) },
						],
					},
				},
			]);

			// Overflow: scaled quantity * 1000 exceeds Number.MAX_SAFE_INTEGER in JSONB
			await tx.insert(payments).values({
				organizationId: ORG_NDFL_A,
				patientId: PAT_OVERFLOW_QTY,
				amountKopecks: 100_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-03-01T10:00:00.000Z"),
				fiscalReceipt: {
					items: [{ id: "q-ov", name: "Консультация", priceRub: 100, quantity: 1e14 }],
				},
			});

			// Legacy patient for direct explicit/non-finite split tests
			await tx.insert(payments).values({
				organizationId: ORG_NDFL_A,
				patientId: PAT_LEGACY_EXPLICIT,
				amountKopecks: 1_000_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-04-01T10:00:00.000Z"),
				fiscalReceiptNumber: "FD-EXPL-255",
			});
		});

		await withFixtureTenant(ORG_NDFL_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_NDFL_B,
				name: "Клиника НДФЛ B B255",
				inn: "7702550003",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_NDFL_B,
				name: "Клиника НДФЛ B B255",
				timezone: "Europe/Moscow",
			});
			await tx.insert(patients).values({
				id: PAT_NDFL_B,
				organizationId: ORG_NDFL_B,
				fullName: "Чужой Пациент B255",
				birthDate: "1992-05-05",
			});
		});

		const secret = authTokenSecret();
		const sessionTtl = 86400 * 7; // Survive mocked midnight rollover +1d in test 2
		const [vladSession, samaraSession] = await Promise.all([
			issueStaffSession({
				organizationId: ORG_VLAD,
				ttlSeconds: sessionTtl,
				user: { id: USER_VLAD, fullName: "Кассирова Ольга Игоревна", role: "admin" },
			}),
			issueStaffSession({
				organizationId: ORG_SAMARA,
				ttlSeconds: sessionTtl,
				user: { id: USER_SAMARA, fullName: "Кассирова Ольга Игоревна", role: "admin" },
			}),
		]);
		vladHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_VLAD }, secret, sessionTtl),
			[STAFF_TOKEN_HEADER]: vladSession.staffToken,
		};
		samaraHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_SAMARA }, secret, sessionTtl),
			[STAFF_TOKEN_HEADER]: samaraSession.staffToken,
		};

		app = await createDenteApiApp({
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startEgiszWorker: false,
		});
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_VLAD, ORG_SAMARA, ORG_NDFL_A, ORG_NDFL_B]);
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevKktModel === undefined) delete process.env.KKT_MODEL;
		else process.env.KKT_MODEL = prevKktModel;
		if (prevKktFn === undefined) delete process.env.KKT_FN_SERIAL;
		else process.env.KKT_FN_SERIAL = prevKktFn;
	});

	it("1. kktShiftOperations propagates cfg.timeZone for both atol_* and emulator Z-reports across midnight rollovers", async (t) => {
		const atolServer = await startAtolMockServer({
			fnNumber: "0000000000000001",
			shiftNumber: 12,
			fdNumber: 345,
			fpdSign: 1234567890,
		});
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T14:00:00.000Z") });
		try {
			// 2026-12-31T14:00:00Z -> Vladivostok (+10) = 2027-01-01 00:00, Samara (+4) = 2026-12-31 18:00
			const atolVlad = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 12 },
				{ model: "atol_web_server", host: "127.0.0.1", port: atolServer.port, timeZone: "Asia/Vladivostok" },
			);
			assert.equal(atolVlad.success, true, atolVlad.errorMessage);
			assert.equal(
				atolVlad.qrString,
				"t=20270101T0000&s=0.00&fn=0000000000000001&i=345&fp=1234567890&n=1",
			);

			const atolSamara = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 12 },
				{ model: "atol_json_tcp", host: "127.0.0.1", port: atolServer.port, timeZone: "Europe/Samara" },
			);
			assert.equal(atolSamara.success, true, atolSamara.errorMessage);
			assert.ok(atolSamara.qrString?.startsWith("t=20261231T1800&"), atolSamara.qrString);

			const emuVlad = await LanKktDriverService.printZReport(
				{ cashierName: "Кассирова О. И.", shiftNumber: 12 },
				{ model: "emulator", timeZone: "Asia/Vladivostok" },
			);
			assert.equal(emuVlad.success, true);
			assert.ok(emuVlad.qrString?.startsWith("t=20270101T0000&"), emuVlad.qrString);

			const emuSamara = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 12 },
				{ model: "emulator", timeZone: "Europe/Samara" },
			);
			assert.equal(emuSamara.success, true);
			assert.ok(emuSamara.qrString?.startsWith("t=20261231T1800&"), emuSamara.qrString);

			// Invalid timezone safely falls back to Moscow (+3 -> 17:00)
			const invalidTz = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 12 },
				{ model: "emulator", timeZone: "+05:00" },
			);
			assert.equal(invalidTz.success, true);
			assert.ok(invalidTz.qrString?.startsWith("t=20261231T1700&"), invalidTz.qrString);

			// Samara midnight rollover: 2026-12-31T20:00:00Z -> Samara 2027-01-01 00:00, Moscow 2026-12-31 23:00
			t.mock.timers.setTime(new Date("2026-12-31T20:00:00.000Z").getTime());
			const samaraMidnight = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 13 },
				{ model: "atol_web_server", host: "127.0.0.1", port: atolServer.port, timeZone: "Europe/Samara" },
			);
			assert.ok(samaraMidnight.qrString?.startsWith("t=20270101T0000&"), samaraMidnight.qrString);
			const mskBeforeMidnight = await LanKktDriverService.closeShift(
				{ cashierName: "Кассирова О. И.", shiftNumber: 13 },
				{ model: "emulator", timeZone: "Europe/Moscow" },
			);
			assert.ok(mskBeforeMidnight.qrString?.startsWith("t=20261231T2300&"), mskBeforeMidnight.qrString);

			// Unset KKT_FN_SERIAL never fabricates qrString on emulator Z-report
			const savedFn = process.env.KKT_FN_SERIAL;
			delete process.env.KKT_FN_SERIAL;
			try {
				const noFn = await LanKktDriverService.closeShift(
					{ cashierName: "Кассирова О. И.", shiftNumber: 13 },
					{ model: "emulator", timeZone: "Asia/Vladivostok" },
				);
				assert.equal(noFn.fnSerial, "");
				assert.equal(noFn.qrString, undefined);
			} finally {
				if (savedFn === undefined) delete process.env.KKT_FN_SERIAL;
				else process.env.KKT_FN_SERIAL = savedFn;
			}
		} finally {
			await atolServer.close();
		}
	});

	it("2. refund, self-correction (with & without docDate), and prescription handlers forward clinicTimeZone to printFiscalReceipt (PG18)", async (t) => {
		const calls: Array<{ url: string; timeZone: string | undefined; qrString: string | undefined }> = [];
		let currentLabel = "";
		t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-31T14:00:00.000Z") });
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (
				receipt: Parameters<typeof printKktFiscalReceipt>[0],
				config?: Partial<KktLanConfig>,
			): Promise<KktPrintResult> => {
				const res = await printKktFiscalReceipt(receipt, { ...config, model: "emulator" });
				calls.push({ url: currentLabel, timeZone: config?.timeZone, qrString: res.qrString });
				return res;
			},
		);

		// (a) Refund in Vladivostok
		currentLabel = "refund:vlad";
		const refVladRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/refund",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				originalPaymentId: PAY_VLAD,
				originalReceiptNumber: "FD-255-ORIG",
				patientId: PAT_VLAD,
				cashierFullName: "Кассирова Ольга Игоревна",
				refundCashKopecks: 0,
				refundElectronicKopecks: 100000,
				refundPrepaidKopecks: 0,
				totalRefundKopecks: 100000,
				reason: "Частичный возврат B255",
				items: [
					{
						name: "Консультация",
						priceKopecks: 100000,
						quantity: 1,
						amountKopecks: 100000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(refVladRes.statusCode, 200, refVladRes.body);

		// (b) Refund in Samara
		currentLabel = "refund:samara";
		const refSamaraRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/refund",
			headers: { ...samaraHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				originalPaymentId: PAY_SAMARA,
				originalReceiptNumber: "FD-255-ORIG",
				patientId: PAT_SAMARA,
				cashierFullName: "Кассирова Ольга Игоревна",
				refundCashKopecks: 0,
				refundElectronicKopecks: 100000,
				refundPrepaidKopecks: 0,
				totalRefundKopecks: 100000,
				reason: "Частичный возврат B255",
				items: [
					{
						name: "Консультация",
						priceKopecks: 100000,
						quantity: 1,
						amountKopecks: 100000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(refSamaraRes.statusCode, 200, refSamaraRes.body);

		// (c) Self-correction WITH explicit docDate (forces Phase-1 TX clinicTimeZone(orgId, tx) lookup)
		currentLabel = "self:vlad:explicitDate";
		const selfExplicitRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/correction/self-calculation",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_VLAD,
				operationType: "income",
				customerContact: "+79992550001",
				cashierFullName: "Кассирова Ольга Игоревна",
				totalKopecks: 200000,
				cashKopecks: 0,
				electronicCardKopecks: 200000,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				correctionDocDate: "2026-12-31",
				items: [
					{
						name: "Коррекция приёма",
						priceKopecks: 200000,
						quantity: 1,
						amountKopecks: 200000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(selfExplicitRes.statusCode, 201, selfExplicitRes.body);

		// (d) Self-correction WITHOUT docDate (reuses knownClinicTimeZone so docDate and QR match Vladivostok 2027-01-01)
		currentLabel = "self:vlad:autoDate";
		const selfAutoRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/correction/self-calculation",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_VLAD,
				operationType: "income",
				customerContact: "+79992550001",
				cashierFullName: "Кассирова Ольга Игоревна",
				totalKopecks: 150000,
				cashKopecks: 150000,
				electronicCardKopecks: 0,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				items: [
					{
						name: "Коррекция приёма автодата",
						priceKopecks: 150000,
						quantity: 1,
						amountKopecks: 150000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(selfAutoRes.statusCode, 201, selfAutoRes.body);
		const selfAutoBody = JSON.parse(selfAutoRes.body) as { correctionQueueId: string };
		const [autoQueueRow] = await withFixtureTenant(ORG_VLAD, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.id, selfAutoBody.correctionQueueId))
				.limit(1),
		);
		const autoPayload = autoQueueRow?.payloadJson as {
			correctionDetails?: { tag1178_correctionDocDate?: string };
		};
		assert.equal(autoPayload?.correctionDetails?.tag1178_correctionDocDate, "2027-01-01");

		// (e) Prescription correction in Samara
		currentLabel = "prescription:samara";
		const rxSamaraRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/correction/prescription",
			headers: { ...samaraHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_SAMARA,
				operationType: "income",
				customerContact: "+79992550001",
				cashierFullName: "Кассирова Ольга Игоревна",
				totalKopecks: 250000,
				cashKopecks: 0,
				electronicCardKopecks: 250000,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				correctionDocNumber: "ПР-255/26",
				correctionDocDate: "2026-12-30",
				items: [
					{
						name: "Коррекция по предписанию",
						priceKopecks: 250000,
						quantity: 1,
						amountKopecks: 250000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(rxSamaraRes.statusCode, 201, rxSamaraRes.body);

		// (f) Unified /api/fiscal/correction dispatcher with by_instruction in Vladivostok
		currentLabel = "correction:vlad:dispatch";
		const dispatchVladRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/correction",
			headers: { ...vladHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PAT_VLAD,
				operationType: "income",
				customerContact: "+79992550001",
				cashierFullName: "Кассирова Ольга Игоревна",
				totalKopecks: 120000,
				cashKopecks: 120000,
				electronicCardKopecks: 0,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				correctionType: "by_instruction",
				correctionDocNumber: "ПР-256/26",
				correctionDocDate: "2026-12-31",
				items: [
					{
						name: "Коррекция единый роут",
						priceKopecks: 120000,
						quantity: 1,
						amountKopecks: 120000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
			},
		});
		assert.equal(dispatchVladRes.statusCode, 201, dispatchVladRes.body);

		assert.deepEqual(
			calls.map((c) => ({ url: c.url, timeZone: c.timeZone, prefix: c.qrString?.split("&")[0] })),
			[
				{ url: "refund:vlad", timeZone: "Asia/Vladivostok", prefix: "t=20270101T0000" },
				{ url: "refund:samara", timeZone: "Europe/Samara", prefix: "t=20261231T1800" },
				{ url: "self:vlad:explicitDate", timeZone: "Asia/Vladivostok", prefix: "t=20270101T0000" },
				{ url: "self:vlad:autoDate", timeZone: "Asia/Vladivostok", prefix: "t=20270101T0000" },
				{ url: "prescription:samara", timeZone: "Europe/Samara", prefix: "t=20261231T1800" },
				{ url: "correction:vlad:dispatch", timeZone: "Asia/Vladivostok", prefix: "t=20270101T0000" },
			],
		);

		// Cross-tenant FORCE RLS check: ORG_SAMARA sees 0 rows belonging to ORG_VLAD
		const leakedRows = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_SAMARA, selectTables: RLS_SELECT_TABLES },
			async (tx) =>
				tx
					.select({ id: fiscalReceiptQueue.id })
					.from(fiscalReceiptQueue)
					.where(eq(fiscalReceiptQueue.organizationId, ORG_VLAD)),
		);
		assert.equal(leakedRows.length, 0);
	});

	it("3. NdflTaxService calculates mixed PFLA + legacy accurately under FORCE RLS and rejects overflow / non-finite values with RangeError", async () => {
		// (a) Mixed PFLA + legacy patient under real NOSUPERUSER NOBYPASSRLS FORCE RLS
		const mixed = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
			(tx) => NdflTaxService.calculatePreview(ORG_NDFL_A, PAT_MIXED, { taxYear: 2026 }, tx),
		);
		// PFLA: Code 1 = 50 000 RUB (5_000_000 kop), Code 2 = 100 000 RUB (10_000_000 kop), retail = 2 000 RUB
		// Legacy: Code 1 = 4000 * 1.5 = 6 000 RUB (600_000 kop), Code 2 = 20 000 RUB (2_000_000 kop), retail = 1 000 RUB
		assert.equal(mixed.code1TotalKopecks, "5600000");
		assert.equal(mixed.code2TotalKopecks, "12000000");
		assert.equal(mixed.code1TotalRub, 56000);
		assert.equal(mixed.code2TotalRub, 120000);
		assert.equal(mixed.totalEligibleRub, 176000);
		assert.equal(mixed.excludedNonMedicalGoodsRub, 3000);
		assert.equal(mixed.excludedNonMedicalCount, 2);

		// Cross-tenant isolation: ORG_NDFL_B cannot read ORG_NDFL_A patient
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_NDFL_B, selectTables: RLS_SELECT_TABLES },
					(tx) => NdflTaxService.calculatePreview(ORG_NDFL_B, PAT_MIXED, { taxYear: 2026 }, tx),
				),
			/не найден/i,
		);

		// Wraps Drizzle select builders so we can inject synthetic overflow/non-finite rows strictly
		// after `clinics` lookup (letting real PG18 `buildPatientLedgers` finish first).
		const wrapSelectTx = (
			baseTx: TenantDb,
			transform: (table: unknown, rows: unknown[], afterClinicTz: boolean) => unknown[],
		): TenantDb => {
			let afterClinicTz = false;
			const origSelect = baseTx.select.bind(baseTx);
			const wrapPromise = <T extends object>(node: T, table: unknown): T =>
				new Proxy(node, {
					get(target, prop, receiver) {
						if (prop === "then") {
							return (
								onFulfilled?: ((v: unknown) => unknown) | null,
								onRejected?: ((e: unknown) => unknown) | null,
							) => {
								const origThen: unknown = Reflect.get(target, "then", receiver);
								if (typeof origThen !== "function") {
									return Promise.resolve(target).then(onFulfilled, onRejected);
								}
								return (Reflect.apply(origThen, target, [
									(rows: unknown) =>
										Array.isArray(rows) ? transform(table, rows, afterClinicTz) : rows,
								]) as Promise<unknown>).then(onFulfilled, onRejected);
							};
						}
						const value = Reflect.get(target, prop, receiver);
						if (typeof value === "function") {
							return (...args: unknown[]) => {
								const next: unknown = Reflect.apply(value, target, args);
								return typeof next === "object" && next !== null && "then" in next
									? wrapPromise(next, table)
									: next;
							};
						}
						return value;
					},
				});

			return new Proxy(baseTx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (fields?: unknown) => {
							const builder = origSelect(fields as never);
							return new Proxy(builder, {
								get(bTarget, bProp, bReceiver) {
									if (bProp === "from") {
										return (table: unknown) => {
											if (table === clinics) afterClinicTz = true;
											const q = bTarget.from(table as never);
											return wrapPromise(q, table);
										};
									}
									return Reflect.get(bTarget, bProp, bReceiver);
								},
							});
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});
		};

		// (b) Sum overflow > Number.MAX_SAFE_INTEGER on splitSummary.code1NetKopecks (pure PG18!)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
					(tx) => NdflTaxService.calculatePreview(ORG_NDFL_A, PAT_OVERFLOW_CODE1, { taxYear: 2026 }, tx),
				),
			(err: unknown) =>
				err instanceof RangeError && /ndfl\.code1NetKopecks/.test(err.message),
		);

		const makePatchedTx = (
			baseTx: TenantDb,
			paymentPatch?: Record<string, unknown>,
			patientPatch?: Record<string, unknown>,
			onlyPaymentsAfterClinicTz = false,
		): TenantDb =>
			wrapSelectTx(baseTx, (table, rows, afterClinicTz) =>
				rows.map((r) => {
					if (typeof r !== "object" || r === null) return r;
					if (
						table === payments &&
						paymentPatch &&
						(!onlyPaymentsAfterClinicTz || afterClinicTz)
					) {
						return { ...r, ...paymentPatch };
					}
					if (table === patients && patientPatch) {
						return { ...r, ...patientPatch };
					}
					return r;
				}),
			);

		// (c) Sum overflow > Number.MAX_SAFE_INTEGER on excludedDmsKopecks (pure PG18!)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
					(tx) => NdflTaxService.calculatePreview(ORG_NDFL_A, PAT_OVERFLOW_DMS, { taxYear: 2026 }, tx),
				),
			(err: unknown) =>
				err instanceof RangeError && /ndfl\.excludedDmsKopecks/.test(err.message),
		);

		// (d) Sum overflow > Number.MAX_SAFE_INTEGER on excludedNonMedicalKopecks (pure PG18!)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
					(tx) => NdflTaxService.calculatePreview(ORG_NDFL_A, PAT_OVERFLOW_RETAIL, { taxYear: 2026 }, tx),
				),
			(err: unknown) =>
				err instanceof RangeError && /ndfl\.excludedNonMedicalKopecks/.test(err.message),
		);

		// (e) Legacy item quantity * 1000 overflow > Number.MAX_SAFE_INTEGER (pure PG18!)
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
					(tx) => NdflTaxService.calculatePreview(ORG_NDFL_A, PAT_OVERFLOW_QTY, { taxYear: 2026 }, tx),
				),
			(err: unknown) =>
				err instanceof RangeError && /receiptItem\.quantity/.test(err.message),
		);

		// (f) Non-finite numeric values inside reachable fiscalReceipt.items fields

		const badCases: Array<{
			label: string;
			paymentPatch?: Record<string, unknown>;
			patientPatch?: Record<string, unknown>;
		}> = [
			{
				label: "fiscalReceipt.items[0].quantity=NaN",
				paymentPatch: { fiscalReceipt: { items: [{ id: "x1", name: "Услуга", priceRub: 100, quantity: Number.NaN }] } },
			},
			{
				label: "fiscalReceipt.items[0].quantity=Infinity",
				paymentPatch: { fiscalReceipt: { items: [{ id: "x2", name: "Услуга", priceRub: 100, quantity: Number.POSITIVE_INFINITY }] } },
			},
			{
				label: "fiscalReceipt.items[0].quantity=-Infinity",
				paymentPatch: { fiscalReceipt: { items: [{ id: "x2b", name: "Услуга", priceRub: 100, quantity: Number.NEGATIVE_INFINITY }] } },
			},
			{
				label: "fiscalReceipt.items[0].amountKopecks=NaN",
				paymentPatch: { fiscalReceipt: { items: [{ id: "x3", name: "Услуга", amountKopecks: Number.NaN }] } },
			},
			{
				label: "fiscalReceipt.items[0].priceRub=Infinity",
				paymentPatch: { fiscalReceipt: { items: [{ id: "x4", name: "Услуга", priceRub: Number.POSITIVE_INFINITY, quantity: 1 }] } },
			},
		];

		for (const bad of badCases) {
			await assert.rejects(
				() =>
					withTxLocalRlsTesterRole(
						{ tenantId: ORG_NDFL_A, selectTables: RLS_SELECT_TABLES },
						(tx) =>
							NdflTaxService.calculatePreview(
								ORG_NDFL_A,
								PAT_LEGACY_EXPLICIT,
								{ taxYear: 2026 },
								makePatchedTx(tx, bad.paymentPatch, bad.patientPatch, true),
							),
					),
				RangeError,
				`Expected RangeError for ${bad.label}`,
			);
		}
	});
});
