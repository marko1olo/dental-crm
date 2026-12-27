import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	fiscalReceiptQueue,
	organizations,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerShiftLifecycleRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftLifecycleRoutes.js";
import { registerShiftReconciliationRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import { processCashboxLedgerStage } from "../../routes/cashbox/paymentStages/cashboxLedgerStage.js";
import { processFiscalQueueStage } from "../../routes/cashbox/paymentStages/fiscalQueueStage.js";
import type { PaymentProcessingContext } from "../../routes/cashbox/paymentStages/types.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { generateUuidV7 } from "@dental/shared";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `w8-cashier-${randomUUID()}`;
const ORG_STAFF = fixtureUuid(NS, 1);
const ORG_EMPTY = fixtureUuid(NS, 2);
const OWNER_STAFF_ID = fixtureUuid(NS, 11);
const OWNER_EMPTY_ID = fixtureUuid(NS, 12);
const PATIENT_STAFF_ID = fixtureUuid(NS, 21);
const PATIENT_EMPTY_ID = fixtureUuid(NS, 22);
const BOX_STAFF_ID = fixtureUuid(NS, 31);
const BOX_EMPTY_ID = fixtureUuid(NS, 32);
const SHIFT_STAFF_ID = fixtureUuid(NS, 41);
const PAYMENT_STAFF_ID = fixtureUuid(NS, 51);
const PAYMENT_EMPTY_ID = fixtureUuid(NS, 52);
const SESS_STAFF = fixtureUuid(NS, 61);
const SESS_EMPTY = fixtureUuid(NS, 62);

const REAL_OWNER_NAME = "Владельцева Ольга Петровна";

const xReportResponseSchema = z.object({
	success: z.literal(true),
	reportType: z.literal("x_report"),
	cashierFullName: z.string(),
});

const closeShiftResponseSchema = z.object({
	success: z.literal(true),
	closedShiftsCount: z.number(),
	zReportData: z
		.object({
			cashierFullName: z.string().nullable(),
		})
		.optional(),
});

const fiscalPayloadSchema = z.object({
	tag1021_cashierName: z.string(),
});

function buildOwnerHeadersWithoutFullName(
	organizationId: string,
	userId: string,
	sessionId: string,
): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken({ organizationId, type: "clinic" }, secret, 3600);
	const staffToken = signToken(
		{ organizationId, userId, role: "owner", sessionId },
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
	};
}

function makeStageContext(
	orgId: string,
	patientId: string,
	paymentRow: typeof payments.$inferSelect,
): PaymentProcessingContext {
	return {
		orgId,
		body: {
			method: "cash",
			isAdvanceDeposit: false,
		},
		effectiveMutationId: generateUuidV7(),
		isWarrantyPayment: false,
		totalKopecks: 150_000n,
		amountRubNumber: 1500,
		requiredDepositKopecks: 0n,
		requiredBonusKopecks: 0n,
		requiredCertificateKopecks: 0n,
		requiredDmsKopecks: 0n,
		effectiveTaxCode: null,
		resolvedPatientId: patientId,
		patientName: "Тестовый Пациент W8",
		patientRow: { id: patientId, fullName: "Тестовый Пациент W8", familyGroupId: null },
		lockedTopupFamilyGroup: null,
		topupPrevBalKop: 0n,
		topupNewBalKop: 0n,
		lockedFamilyGroup: null,
		advanceRows: [],
		familyBalanceKop: 0n,
		isPersonalDepositSpend: false,
		lockedBonusBalance: null,
		pointsToDeductKop: 0n,
		newActiveBonusKop: 0n,
		lockedCertificate: null,
		certAmountToDeductKop: 0n,
		newCertBalanceRub: "0.00",
		lockedDmsLetter: null,
		dmsAmountToDeductKop: 0n,
		newDmsUsedKopecks: 0n,
		newDmsUsedRub: 0,
		isDmsExhausted: false,
		isEmergencyLetterAlias: false,
		effectiveVisitId: null,
		lockedInvoice: null,
		resolvedCashKop: 150_000,
		resolvedCardKop: 0,
		resolvedSbpKop: 0,
		resolvedElecKop: 0,
		splitTenderCount: 1,
		receiptNumber: "CHK-W8-001",
		issuedAt: new Date().toISOString(),
		newPayment: paymentRow,
		createdPaymentIds: [paymentRow.id],
		enqueuedReceiptId: null,
	};
}

describe("W8: cashbox shift & payment stages resolve real 54-FZ cashier names without phantom fallbacks", () => {
	let app: FastifyInstance;
	let staffHeaders: Record<string, string>;
	let emptyHeaders: Record<string, string>;

	before(async () => {
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "w8-cashier-test-secret-32-bytes-minimum!!";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_STAFF, ORG_EMPTY]);

		await withFixtureTenant(ORG_STAFF, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_STAFF, name: "W8 Staff Clinic" });
			await tx.insert(users).values({
				id: OWNER_STAFF_ID,
				organizationId: ORG_STAFF,
				fullName: REAL_OWNER_NAME,
				role: "owner",
				isActive: true,
				currentSessionId: SESS_STAFF,
			});
			await tx.insert(patients).values({
				id: PATIENT_STAFF_ID,
				organizationId: ORG_STAFF,
				fullName: "Тестовый Пациент W8",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_STAFF_ID,
				organizationId: ORG_STAFF,
				name: "Главная касса",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_STAFF_ID,
				organizationId: ORG_STAFF,
				cashBoxId: BOX_STAFF_ID,
				openedByUserId: OWNER_STAFF_ID,
				shiftNumber: 7,
				status: "open",
				openedAt: new Date(),
				startBalanceKopecks: 0n,
				incomeTotalKopecks: 0n,
				expenseTotalKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_EMPTY, name: "W8 Empty Cashier Clinic" });
			await tx.insert(users).values({
				id: OWNER_EMPTY_ID,
				organizationId: ORG_EMPTY,
				fullName: "   ",
				role: "owner",
				isActive: true,
				currentSessionId: SESS_EMPTY,
			});
			await tx.insert(patients).values({
				id: PATIENT_EMPTY_ID,
				organizationId: ORG_EMPTY,
				fullName: "Пациент Пустой Клиники",
			});
			await tx.insert(cashBoxes).values({
				id: BOX_EMPTY_ID,
				organizationId: ORG_EMPTY,
				name: "Главная касса",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
			});
		});

		staffHeaders = buildOwnerHeadersWithoutFullName(ORG_STAFF, OWNER_STAFF_ID, SESS_STAFF);
		emptyHeaders = buildOwnerHeadersWithoutFullName(ORG_EMPTY, OWNER_EMPTY_ID, SESS_EMPTY);

		app = await createIdempotentTenantTestApp();
		registerShiftReconciliationRoutes(app);
		registerShiftLifecycleRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app.close();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_STAFF, ORG_EMPTY]);
	});

	test("1. GET and POST /api/fiscal/x-report resolve real DB staff name and return empty string on blank-staff org", async () => {
		const getStaffRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: staffHeaders,
		});
		assert.equal(getStaffRes.statusCode, 200, getStaffRes.body);
		const getStaffBody = xReportResponseSchema.parse(getStaffRes.json());
		assert.equal(getStaffBody.cashierFullName, REAL_OWNER_NAME);

		const getEmptyRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/x-report",
			headers: emptyHeaders,
		});
		assert.equal(getEmptyRes.statusCode, 200, getEmptyRes.body);
		const getEmptyBody = xReportResponseSchema.parse(getEmptyRes.json());
		assert.equal(getEmptyBody.cashierFullName, "");

		const printedNames: string[] = [];
		const origPrintX = LanKktDriverService.printXReport.bind(LanKktDriverService);
		LanKktDriverService.printXReport = async (params) => {
			printedNames.push(params.cashierName ?? "");
			return {
				success: true,
				mode: "mock",
				transport: "none",
				reportType: "x_report",
			};
		};
		try {
			const postStaffRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/x-report",
				headers: {
					...staffHeaders,
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				payload: {},
			});
			assert.equal(postStaffRes.statusCode, 200, postStaffRes.body);
			const postStaffBody = xReportResponseSchema.parse(postStaffRes.json());
			assert.equal(postStaffBody.cashierFullName, REAL_OWNER_NAME);
			assert.deepEqual(printedNames, [REAL_OWNER_NAME]);
		} finally {
			LanKktDriverService.printXReport = origPrintX;
		}
	});

	test("2. POST /api/cashbox/shift/close passes real DB staff name to KKT closeShift and Z-report", async () => {
		const closedNames: string[] = [];
		const origClose = LanKktDriverService.closeShift.bind(LanKktDriverService);
		LanKktDriverService.closeShift = async (params) => {
			closedNames.push(params.cashierName ?? "");
			return {
				success: true,
				mode: "mock",
				transport: "none",
				reportType: "z_report",
			};
		};
		try {
			const res = await app.inject({
				method: "POST",
				url: "/api/cashbox/shift/close",
				headers: {
					...staffHeaders,
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				},
				payload: { countedCashRub: 0 },
			});
			assert.equal(res.statusCode, 200, res.body);
			const parsed = closeShiftResponseSchema.parse(res.json());
			assert.equal(parsed.closedShiftsCount, 1);
			assert.deepEqual(closedNames, [REAL_OWNER_NAME]);
			assert.equal(parsed.zReportData?.cashierFullName, REAL_OWNER_NAME);
		} finally {
			LanKktDriverService.closeShift = origClose;
		}
	});

	test("3. cashboxLedgerStage & fiscalQueueStage share single resolvedCashierFullName cache and never emit phantom Кассир", async () => {
		await withTenantWriteCtx(ORG_STAFF, async (tx) => {
			const [paymentRow] = await tx
				.insert(payments)
				.values({
					id: PAYMENT_STAFF_ID,
					organizationId: ORG_STAFF,
					patientId: PATIENT_STAFF_ID,
					amountKopecks: 150_000n,
					method: "cash",
					status: "paid",
				})
				.returning();
			assert.ok(paymentRow);
			const ctx = makeStageContext(ORG_STAFF, PATIENT_STAFF_ID, paymentRow);
			const ledgerRes = await processCashboxLedgerStage(tx, ctx);
			assert.equal("success" in ledgerRes && ledgerRes.success, true);
			assert.equal(ctx.resolvedCashierFullName, REAL_OWNER_NAME);

			const fiscalOutcome = await processFiscalQueueStage(tx, ctx);
			assert.equal(fiscalOutcome.statusCode, 200);
		});

		await withTenantReadCtx(ORG_STAFF, async (tx) => {
			const [op] = await tx
				.select({ operatorName: cashOperations.operatorName })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_STAFF))
				.limit(1);
			assert.equal(op?.operatorName, REAL_OWNER_NAME);

			const [queued] = await tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.organizationId, ORG_STAFF))
				.limit(1);
			assert.ok(queued);
			assert.equal(fiscalPayloadSchema.parse(queued.payloadJson).tag1021_cashierName, REAL_OWNER_NAME);
		});

		// Blank-staff org must persist "" instead of fabricating "Кассир"
		await withTenantWriteCtx(ORG_EMPTY, async (tx) => {
			const [paymentRow] = await tx
				.insert(payments)
				.values({
					id: PAYMENT_EMPTY_ID,
					organizationId: ORG_EMPTY,
					patientId: PATIENT_EMPTY_ID,
					amountKopecks: 150_000n,
					method: "cash",
					status: "paid",
				})
				.returning();
			assert.ok(paymentRow);
			const ctx = makeStageContext(ORG_EMPTY, PATIENT_EMPTY_ID, paymentRow);
			const ledgerRes = await processCashboxLedgerStage(tx, ctx);
			assert.equal("success" in ledgerRes && ledgerRes.success, true);
			assert.equal(ctx.resolvedCashierFullName, "");

			const fiscalOutcome = await processFiscalQueueStage(tx, ctx);
			assert.equal(fiscalOutcome.statusCode, 200);
		});

		await withTenantReadCtx(ORG_EMPTY, async (tx) => {
			const [op] = await tx
				.select({ operatorName: cashOperations.operatorName })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, ORG_EMPTY))
				.limit(1);
			assert.equal(op?.operatorName, "");

			const [queued] = await tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.organizationId, ORG_EMPTY))
				.limit(1);
			assert.ok(queued);
			assert.equal(fiscalPayloadSchema.parse(queued.payloadJson).tag1021_cashierName, "");
		});
	});
});
