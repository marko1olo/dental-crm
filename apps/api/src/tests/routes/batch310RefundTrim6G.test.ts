import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { asc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	clinics,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { applyCashBoxFiscalRefund } from "../../routes/fiscal/receiptRoutes/correction/receiptRefundHandler.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { createDenteApiApp } from "../../server.js";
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

const NS = "batch310RefundTrim6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const USER_A = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 21);
const PAY_HTTP_WS = fixtureUuid(NS, 31);
const PAY_HTTP_TRIM = fixtureUuid(NS, 32);

const RLS_SELECT_TABLES = [
	"organizations",
	"clinics",
	"patients",
	"cash_boxes",
	"cash_operations",
] as const;

describe("Batch310 — receiptRefundHandler operatorName trim & FORCE RLS 6G", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let headersA: Record<string, string> = {};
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

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Возвраты B310",
				inn: "7703100001",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_A,
				name: "Клиника Возвраты B310",
				timezone: "Europe/Moscow",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_A, {
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-01",
			});
			await tx.insert(users).values({
				id: USER_A,
				organizationId: ORG_A,
				fullName: "Кассирова Ольга Игоревна",
				role: "admin",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Смирнов Алексей Викторович",
				phone: "+79993100001",
			});
			await tx.insert(cashBoxes).values([
				{
					organizationId: ORG_A,
					name: "Основная",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 2_000_000n,
				},
				{
					organizationId: ORG_A,
					name: "Безналичный расчёт",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 2_000_000n,
				},
				{
					organizationId: ORG_A,
					name: "СБП",
					type: "sbp",
					isMain: false,
					isCashless: true,
					balanceKopecks: 2_000_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: PAY_HTTP_WS,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-30T10:00:00.000Z"),
					fiscalReceiptNumber: "FD-310-WS",
				},
				{
					id: PAY_HTTP_TRIM,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-30T10:05:00.000Z"),
					fiscalReceiptNumber: "FD-310-TRIM",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая клиника B310",
				inn: "7703100002",
			});
			await tx.insert(clinics).values({
				organizationId: ORG_B,
				name: "Чужая клиника B310",
				timezone: "Europe/Moscow",
			});
		});

		const secret = authTokenSecret();
		const session = await issueStaffSession({
			organizationId: ORG_A,
			ttlSeconds: 86400,
			user: { id: USER_A, fullName: "Кассирова Ольга Игоревна", role: "admin" },
		});
		headersA = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_A }, secret, 86400),
			[STAFF_TOKEN_HEADER]: session.staffToken,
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
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevKktModel === undefined) delete process.env.KKT_MODEL;
		else process.env.KKT_MODEL = prevKktModel;
		if (prevKktFn === undefined) delete process.env.KKT_FN_SERIAL;
		else process.env.KKT_FN_SERIAL = prevKktFn;
	});

	it("1. applyCashBoxFiscalRefund trims cashierFullName to null/trimmed on BOTH cash & electronic branches", async () => {
		const cases: ReadonlyArray<{
			readonly docNo: string;
			readonly cashierFullName: string | null | undefined;
			readonly expectedOperator: string | null;
			readonly refundMethod?: string | undefined;
		}> = [
			{ docNo: "B310-WS", cashierFullName: "   ", expectedOperator: null },
			{ docNo: "B310-PAD", cashierFullName: "  Кассир  ", expectedOperator: "Кассир" },
			{ docNo: "B310-EMPTY", cashierFullName: "", expectedOperator: null },
			{ docNo: "B310-NULL", cashierFullName: null, expectedOperator: null },
			{ docNo: "B310-UNDEF", cashierFullName: undefined, expectedOperator: null },
			{ docNo: "B310-SBP", cashierFullName: "  Оператор СБП  ", expectedOperator: "Оператор СБП", refundMethod: "online" },
		];

		for (const c of cases) {
			await withFixtureTenant(ORG_A, async (tx) => {
				await applyCashBoxFiscalRefund(
					tx,
					ORG_A,
					{
						patientId: PAT_A,
						refundCashKopecks: 10_000,
						refundElectronicKopecks: 20_000,
						refundPrepaidKopecks: 0,
						totalRefundKopecks: 30_000,
						cashierFullName: c.cashierFullName,
						originalReceiptNumber: c.docNo,
						...(c.refundMethod !== undefined ? { refundMethod: c.refundMethod } : {}),
					},
					{
						fiscalDocumentNumber: c.docNo,
						ofdVerificationUrl: "   ",
					},
				);
			});

			const ops = await withFixtureTenant(ORG_A, async (tx) =>
				tx
					.select({
						cashBoxId: cashOperations.cashBoxId,
						operatorName: cashOperations.operatorName,
						kkmReceiptUrl: cashOperations.kkmReceiptUrl,
						reasonText: cashOperations.reasonText,
						amountKopecks: cashOperations.amountKopecks,
					})
					.from(cashOperations)
					.where(eq(cashOperations.kkmDocNumber, c.docNo))
					.orderBy(asc(cashOperations.amountKopecks)),
			);

			assert.equal(ops.length, 2, `Expected 2 cash operations (cash + electronic) for ${c.docNo}`);
			const cashOp = ops[0];
			const elecOp = ops[1];
			assert.ok(cashOp && elecOp);
			assert.equal(cashOp.amountKopecks, 10_000n);
			assert.equal(cashOp.operatorName, c.expectedOperator, `cash branch ${c.docNo}`);
			assert.equal(cashOp.kkmReceiptUrl, null, `cash branch blank URL ${c.docNo}`);
			assert.equal(elecOp.amountKopecks, 20_000n);
			assert.equal(elecOp.operatorName, c.expectedOperator, `electronic branch ${c.docNo}`);
			assert.equal(elecOp.kkmReceiptUrl, null, `electronic branch blank URL ${c.docNo}`);
		}

		// Verify SBP refund routed strictly to sbp box, never main box
		const boxes = await withFixtureTenant(ORG_A, async (tx) =>
			tx
				.select({ id: cashBoxes.id, type: cashBoxes.type, balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_A)),
		);
		const mainBox = boxes.find((b) => b.type === "main");
		const cashlessBox = boxes.find((b) => b.type === "cashless");
		const sbpBox = boxes.find((b) => b.type === "sbp");
		assert.ok(mainBox && cashlessBox && sbpBox);
		assert.equal(mainBox.balanceKopecks, 2_000_000n - 60_000n);
		assert.equal(cashlessBox.balanceKopecks, 2_000_000n - 100_000n);
		assert.equal(sbpBox.balanceKopecks, 2_000_000n - 20_000n);

		// Cross-tenant FORCE RLS check: ORG_B sees 0 cash_operations from ORG_A
		const leaked = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: RLS_SELECT_TABLES },
			async (tx) =>
				tx
					.select({ id: cashOperations.id })
					.from(cashOperations)
					.where(eq(cashOperations.organizationId, ORG_A)),
		);
		assert.equal(leaked.length, 0);
	});

	it("2. POST /api/fiscal/refund stores null for whitespace-only cashierFullName and trimmed name for padded input", async (t) => {
		let docSeq = 31000;
		t.mock.method(
			LanKktDriverService,
			"printFiscalReceipt",
			async (
				receipt: Parameters<typeof printKktFiscalReceipt>[0],
				config?: Partial<KktLanConfig>,
			): Promise<KktPrintResult> => {
				docSeq += 1;
				const printed = await printKktFiscalReceipt(receipt, { ...config, model: "emulator" });
				return { ...printed, fiscalDocumentNumber: String(docSeq), ofdVerificationUrl: "   " };
			},
		);

		const submitRefund = async (paymentId: string, cashierFullName: string) =>
			app.inject({
				method: "POST",
				url: "/api/fiscal/refund",
				headers: { ...headersA, "idempotency-key": generateUuidV7() },
				payload: {
					originalPaymentId: paymentId,
					originalReceiptNumber: "FD-310-HTTP",
					patientId: PAT_A,
					cashierFullName,
					refundCashKopecks: 50_000,
					refundElectronicKopecks: 100_000,
					refundPrepaidKopecks: 0,
					totalRefundKopecks: 150_000,
					reason: "Проверка трима кассира B310",
					items: [
						{
							name: "Консультация",
							priceKopecks: 150_000,
							quantity: 1,
							amountKopecks: 150_000,
							subject: "service",
							method: "full_payment",
							vatRate: "vat_none",
							measure: "piece",
						},
					],
				},
			});

		const wsRes = await submitRefund(PAY_HTTP_WS, "   ");
		assert.equal(wsRes.statusCode, 200, wsRes.body);
		const wsDoc = String(docSeq);

		const padRes = await submitRefund(PAY_HTTP_TRIM, "  Кассир  ");
		assert.equal(padRes.statusCode, 200, padRes.body);
		const padDoc = String(docSeq);

		const [wsOps, padOps] = await Promise.all([
			withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ operatorName: cashOperations.operatorName, kkmReceiptUrl: cashOperations.kkmReceiptUrl })
					.from(cashOperations)
					.where(eq(cashOperations.kkmDocNumber, wsDoc)),
			),
			withFixtureTenant(ORG_A, (tx) =>
				tx
					.select({ operatorName: cashOperations.operatorName, kkmReceiptUrl: cashOperations.kkmReceiptUrl })
					.from(cashOperations)
					.where(eq(cashOperations.kkmDocNumber, padDoc)),
			),
		]);

		assert.equal(wsOps.length, 2);
		for (const row of wsOps) {
			assert.equal(row.operatorName, null);
			assert.equal(row.kkmReceiptUrl, null);
		}
		assert.equal(padOps.length, 2);
		for (const row of padOps) {
			assert.equal(row.operatorName, "Кассир");
			assert.equal(row.kkmReceiptUrl, null);
		}
	});
});
