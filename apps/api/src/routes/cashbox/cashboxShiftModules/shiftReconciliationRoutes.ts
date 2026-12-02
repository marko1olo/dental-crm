/**
 * shiftReconciliationRoutes.ts — Mid-shift X-Reports and Live Reconciliation Endpoints.
 *
 * Implements:
 * - GET & POST /api/cash/x-report & /api/fiscal/x-report (54-FZ X-Report without closing)
 * - GET & POST /api/cash/shift-reconciliation (Pre-closure financial audit)
 *
 * Strict compliance with:
 * - Federal Law 54-FZ (X-Report without shift reset)
 * - KKT hardware I/O strictly outside PostgreSQL transactions
 * - Pure read-only HTTP GET endpoints
 */

import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { kopecksToRub, rublesToKopecks } from "@dental/shared";
import {
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
	type StreamRouteContext,
} from "../../../core/routeFactories.js";
import type { TenantDb } from "../../../db/rls.js";
import { cashBoxes, cashBoxShifts } from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { checkAndAutoCloseExpiredShifts } from "../../shifts/shiftAutoCloseService.js";
import { xReportQueryOrBodySchema } from "../cashboxSchemas.js";
import { calculateShiftTenderTotals } from "./shiftReconciliationEngine.js";

function resolveSafeKopecks(
	kopecksVal: number | null | undefined,
	rubVal: number | null | undefined,
): number {
	const kop = kopecksVal ?? 0;
	const rub = Number(rubVal || 0);
	return kop !== 0 || rub === 0 ? kop : rublesToKopecks(rub);
}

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

	let totalCashKop = 0;
	let totalIncomeKop = 0;
	let totalExpenseKop = 0;

	for (const b of boxes) {
		if (b.type === "main") {
			totalCashKop += Number(b.balanceKopecks ?? 0);
		}
	}

	for (const s of openShifts) {
		totalIncomeKop += Number(s.incomeTotalKopecks ?? 0);
		totalExpenseKop += Number(s.expenseTotalKopecks ?? 0);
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

	return {
		success: true,
		hasOpenShift: true,
		shiftId: primaryShift.id,
		shiftNumber: primaryShift.shiftNumber,
		openedAt: primaryShift.openedAt,
		cashierId: primaryShift.openedByUserId,
		startingBalanceRub: kopecksToRub(Number(primaryShift.startBalanceKopecks ?? 0)),
		startingBalanceKopecks: Number(primaryShift.startBalanceKopecks ?? 0),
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
	 * 1. POST & GET /api/fiscal/x-report
	 * Промежуточный срез смены без гашения (Х-отчет 54-ФЗ).
	 */
	const handleXReport = async ({
		organizationId,
		runReadTx,
		runWriteTx,
		request,
		reply,
	}: StreamRouteContext<undefined, undefined, undefined>) => {
		if (!organizationId) {
			return reply.code(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
		}
		const orgId = organizationId;
		const queryOrBody = (request.method === "POST" ? request.body : request.query) ?? {};
		const parsed = xReportQueryOrBodySchema.safeParse(queryOrBody);
		if (!parsed.success) {
			return reply.code(400).send({
				error: "ValidationError",
				message: "Некорректные параметры запроса Х-отчета.",
				details: parsed.error.issues,
			});
		}

		const cashierFullName = parsed.data.cashierFullName || "Кассир / Администратор";

		const dbSnapshot =
			request.method === "POST"
				? await runWriteTx(async (tx) => {
						await ensureOrganizationCashBoxes(tx, orgId);
						return readXReportDbSnapshot(tx, orgId);
					})
				: await runReadTx(async (tx) => readXReportDbSnapshot(tx, orgId));

		const currentShiftNumber = parsed.data.shiftNumber ?? dbSnapshot.firstShiftNumber;
		const now = new Date();

		// Аппаратный запрос Х-отчета строго ВНЕ транзакции PostgreSQL
		let kktResult: Awaited<ReturnType<typeof LanKktDriverService.printXReport>> | undefined;
		if (request.method === "POST" || parsed.data.print) {
			try {
				kktResult = await LanKktDriverService.printXReport({
					cashierName: cashierFullName,
					shiftNumber: currentShiftNumber,
				});
			} catch (err: unknown) {
				request.log.warn({ err }, "LanKktDriverService.printXReport non-blocking warning");
			}
		}

		const shiftStatus: "open" | "closed" =
			dbSnapshot.openShiftsCount > 0 ? "open" : "closed";

		return {
			success: true,
			reportType: "x_report" as const,
			shiftNumber: currentShiftNumber,
			status: shiftStatus,
			openedAt: dbSnapshot.openedAt ?? now,
			printedAt: now.toISOString(),
			cashierFullName,
			totalCashInDrawerRub: kopecksToRub(dbSnapshot.totalCashKop),
			totalCashInDrawerKopecks: dbSnapshot.totalCashKop,
			totalIncomeRub: kopecksToRub(dbSnapshot.totalIncomeKop),
			totalIncomeKopecks: dbSnapshot.totalIncomeKop,
			totalExpenseRub: kopecksToRub(dbSnapshot.totalExpenseKop),
			totalExpenseKopecks: dbSnapshot.totalExpenseKop,
			openShiftsCount: dbSnapshot.openShiftsCount,
			boxesCount: dbSnapshot.boxesCount,
			kktResult,
		};
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/fiscal/x-report",
		permission: "finance.write",
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: handleXReport,
	});
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/fiscal/x-report",
		permission: "finance.read",
		authOptions: { allowClinicTokenWithoutStaff: true },
		handler: handleXReport,
	});

	/**
	 * 2. GET & POST /api/cash/shift-reconciliation & /api/cashbox/shift
	 * Полный срез сумм по открытой смене перед снятием Z-отчета.
	 */
	for (const path of ["/api/cash/shift-reconciliation", "/api/cashbox/shift"] as const) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: "finance.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			handler: async ({ tx, organizationId: orgId }) =>
				buildShiftReconciliationPayload(tx, orgId),
		});

		defineTenantMutation(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: { allowClinicTokenWithoutStaff: true },
			idempotency: "optional_header",
			handler: async ({ tx, organizationId: orgId }) => {
				await ensureOrganizationCashBoxes(tx, orgId);
				await checkAndAutoCloseExpiredShifts(tx, orgId);
				return buildShiftReconciliationPayload(tx, orgId);
			},
		});
	}
}
