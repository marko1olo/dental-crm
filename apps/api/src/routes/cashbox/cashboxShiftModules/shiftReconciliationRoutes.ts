/**
 * shiftReconciliationRoutes.ts — Mid-shift X-Reports and Live Reconciliation Endpoints.
 *
 * Implements:
 * - GET & POST /api/fiscal/x-report (54-FZ X-Report without closing)
 * - GET /api/cashbox/shift (Pre-closure financial audit)
 *
 * Strict compliance with:
 * - Federal Law 54-FZ (X-Report without shift reset)
 * - KKT hardware I/O strictly outside PostgreSQL transactions
 * - Pure read-only HTTP GET endpoints
 */

import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { kopecksToRub } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	defineStreamRoute,
	defineTenantQuery,
	type StreamRouteContext,
} from "../../../core/routeFactories.js";
import type { TenantDb } from "../../../db/rls.js";
import { cashBoxes, cashBoxShifts } from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../../security/cashboxAccessGuard.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { xReportQueryOrBodySchema } from "../cashboxSchemas.js";
import { calculateShiftTenderTotals } from "./shiftReconciliationEngine.js";

async function readXReportDbSnapshot(tx: TenantDb, orgId: string) {
	const boxes = await tx
		.select()
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, orgId))
		.orderBy(cashBoxes.displayOrder);

	const openShifts = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.status, "open"),
			),
		);

	let totalCashKop = 0n;
	let totalIncomeKop = 0n;
	let totalExpenseKop = 0n;

	for (const b of boxes) {
		if (b.type === "main") {
			totalCashKop += b.balanceKopecks ?? 0n;
		}
	}

	for (const s of openShifts) {
		totalIncomeKop += s.incomeTotalKopecks ?? 0n;
		totalExpenseKop += s.expenseTotalKopecks ?? 0n;
	}

	return {
		boxesCount: boxes.length,
		openShiftsCount: openShifts.length,
		firstShiftNumber: openShifts[0]?.shiftNumber ?? 1,
		openedAt: openShifts[0]?.openedAt,
		totalCashKop,
		totalIncomeKop,
		totalExpenseKop,
	};
}

async function buildShiftReconciliationPayload(tx: TenantDb, orgId: string) {
	const openShifts = await tx
		.select()
		.from(cashBoxShifts)
		.where(
			and(
				eq(cashBoxShifts.organizationId, orgId),
				eq(cashBoxShifts.status, "open"),
			),
		);

	const mainBox = await tx
		.select()
		.from(cashBoxes)
		.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "main")))
		.limit(1)
		.then((rows) => rows[0]);

	const primaryShift = openShifts.find((s) => s.cashBoxId === mainBox?.id) || openShifts[0];

	if (!primaryShift) {
		return {
			success: true,
			hasOpenShift: false,
			message: "В клинике нет открытых кассовых смен.",
		};
	}

	const now = new Date();
	const totals = await calculateShiftTenderTotals(tx, orgId, primaryShift, mainBox, now);

	const startingBalanceKopSafe = requireSafeKopecksNumber(
		primaryShift.startBalanceKopecks,
		"cash_box_shifts.start_balance_kopecks",
	);

	return {
		success: true,
		hasOpenShift: true,
		shiftId: primaryShift.id,
		shiftNumber: primaryShift.shiftNumber,
		openedAt: primaryShift.openedAt,
		cashierId: primaryShift.openedByUserId,
		startingBalanceRub: kopecksToRub(startingBalanceKopSafe),
		startingBalanceKopecks: startingBalanceKopSafe,
		expectedCashInDrawerRub: totals.expectedCashInDrawerRub,
		incomeCashRub: totals.incomeCashRub,
		incomeElectronicRub: totals.incomeElectronicRub,
		incomeSbpRub: totals.incomeSbpRub,
		advanceOffsetRub: totals.advanceOffsetRub,
		advanceDepositsRub: totals.advanceDepositsRub,
		insuranceTotalRub: totals.insuranceTotalRub,
		returnTotalRub: totals.returnTotalRub,
		operationalExpenseRub: totals.operationalExpenseRub,
		netRevenueRub: totals.netRevenueRub,
		totalIntroductionsRub: totals.totalIntroductionsRub,
		totalWithdrawalsRub: totals.totalWithdrawalsRub,
	};
}

export function registerShiftReconciliationRoutes(app: FastifyInstance): void {
	/**
	 * 1. POST /api/fiscal/x-report (печать X-отчёта на ККТ вне PG TX)
	 *    GET  /api/fiscal/x-report (строго READ ONLY срез без аппаратных side-effect'ов)
	 */
	const formatXReportResponse = (
		dbSnapshot: Awaited<ReturnType<typeof readXReportDbSnapshot>>,
		params: {
			shiftNumber: number;
			cashierFullName: string;
			now: Date;
			kktResult?: Awaited<ReturnType<typeof LanKktDriverService.printXReport>> | undefined;
		},
	) => {
		const shiftStatus: "open" | "closed" =
			dbSnapshot.openShiftsCount > 0 ? "open" : "closed";
		const totalCashKopSafe = requireSafeKopecksNumber(
			dbSnapshot.totalCashKop,
			"cash_boxes.balance_kopecks",
		);
		const totalIncomeKopSafe = requireSafeKopecksNumber(
			dbSnapshot.totalIncomeKop,
			"cash_box_shifts.income_total_kopecks",
		);
		const totalExpenseKopSafe = requireSafeKopecksNumber(
			dbSnapshot.totalExpenseKop,
			"cash_box_shifts.expense_total_kopecks",
		);
		return {
			success: true,
			reportType: "x_report" as const,
			shiftNumber: params.shiftNumber,
			status: shiftStatus,
			openedAt: dbSnapshot.openedAt ?? params.now,
			printedAt: params.now.toISOString(),
			cashierFullName: params.cashierFullName,
			totalCashInDrawerRub: kopecksToRub(totalCashKopSafe),
			totalCashInDrawerKopecks: totalCashKopSafe,
			totalIncomeRub: kopecksToRub(totalIncomeKopSafe),
			totalIncomeKopecks: totalIncomeKopSafe,
			totalExpenseRub: kopecksToRub(totalExpenseKopSafe),
			totalExpenseKopecks: totalExpenseKopSafe,
			openShiftsCount: dbSnapshot.openShiftsCount,
			boxesCount: dbSnapshot.boxesCount,
			kktResult: params.kktResult,
		};
	};

	const handlePostXReport = async ({
		organizationId,
		runWriteTx,
		request,
		reply,
	}: StreamRouteContext<undefined, undefined, undefined>) => {
		if (!organizationId) {
			return reply.code(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
		}
		const orgId = organizationId;
		const parsed = xReportQueryOrBodySchema.safeParse(request.body ?? {});
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры запроса Х-отчета.",
				details: parsed.error.issues,
			});
		}

		const requestCashierName =
			parsed.data.cashierFullName || getRequestIdentity(request).fullName;
		const { dbSnapshot, cashierFullName, timeZone } = await runWriteTx(async (tx) => {
			await ensureOrganizationCashBoxes(tx, orgId);
			const resolvedCashierName = await resolveEffectiveCashierFullName(
				tx,
				orgId,
				requestCashierName,
			);
			const snapshot = await readXReportDbSnapshot(tx, orgId);
			const tz = await clinicTimeZone(orgId, tx);
			return { dbSnapshot: snapshot, cashierFullName: resolvedCashierName, timeZone: tz };
		});

		const currentShiftNumber = parsed.data.shiftNumber ?? dbSnapshot.firstShiftNumber;
		const now = new Date();

		// Аппаратный запрос Х-отчета строго ВНЕ транзакции PostgreSQL и только на POST
		let kktResult: Awaited<ReturnType<typeof LanKktDriverService.printXReport>> | undefined;
		try {
			kktResult = await LanKktDriverService.printXReport(
				{
					cashierName: cashierFullName,
					shiftNumber: currentShiftNumber,
				},
				timeZone ? { timeZone } : undefined,
			);
		} catch (err: unknown) {
			request.log.warn({ err }, "LanKktDriverService.printXReport non-blocking warning");
		}

		return formatXReportResponse(dbSnapshot, {
			shiftNumber: currentShiftNumber,
			cashierFullName,
			now,
			kktResult,
		});
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/x-report",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: handlePostXReport,
	});
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/fiscal/x-report",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = xReportQueryOrBodySchema.safeParse(request.query ?? {});
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса Х-отчета.",
					details: parsed.error.issues,
				});
			}
			const cashierFullName = await resolveEffectiveCashierFullName(
				tx,
				orgId,
				parsed.data.cashierFullName || getRequestIdentity(request).fullName,
			);
			const dbSnapshot = await readXReportDbSnapshot(tx, orgId);
			const currentShiftNumber = parsed.data.shiftNumber ?? dbSnapshot.firstShiftNumber;
			return formatXReportResponse(dbSnapshot, {
				shiftNumber: currentShiftNumber,
				cashierFullName,
				now: new Date(),
			});
		},
	});

	/**
	 * 2. GET /api/cashbox/shift
	 * Полный срез сумм по открытой смене перед снятием Z-отчета.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/cashbox/shift",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: async ({ tx, organizationId: orgId }) =>
			buildShiftReconciliationPayload(tx, orgId),
	});
}
