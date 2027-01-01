/**
 * shiftLifecycleRoutes.ts — Shift Opening & Shift Journal Endpoints.
 *
 * Implements:
 * - POST /api/cashbox/shift/open
 * - POST /api/cashbox/shift/close (delegates to shiftCloseHandler)
 * - GET /api/cashbox/shifts
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { kopecksToRubles as kopecksToRub } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	defineStreamRoute,
	defineTenantQuery,
	type StreamRouteContext,
} from "../../../core/routeFactories.js";
import {
	cashBoxes,
	cashBoxShifts,
	users,
} from "../../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../../db/seeds/seed_cash_and_reasons.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import {
	CASHBOX_READ_PERMISSION,
	CASHBOX_WRITE_PERMISSION,
} from "../../../security/cashboxAccessGuard.js";
import { checkAndAutoCloseExpiredShifts } from "../../shifts/shiftAutoCloseService.js";
import { resolveEffectiveCashierUserId } from "../cashboxHelpers.js";
import { openShiftBodySchema } from "../cashboxSchemas.js";
import type { OpenShiftResponseBody, ZReportDataPayload } from "../types.js";
import { handleCloseCashShift } from "./shiftCloseHandler.js";

function readHeaderValue(value: string | string[] | undefined): string | undefined {
	if (typeof value === "string") return value;
	if (Array.isArray(value) && typeof value[0] === "string") return value[0];
	return undefined;
}

function readOptionalNumber(obj: object, key: string): number | undefined {
	const value = Reflect.get(obj, key);
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readOptionalString(obj: object, key: string): string | null | undefined {
	const value = Reflect.get(obj, key);
	if (value === null || typeof value === "string") return value;
	return undefined;
}

function extractZReportData(raw: unknown): Partial<ZReportDataPayload> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return {};
	}
	const incomeCashRub = readOptionalNumber(raw, "incomeCashRub");
	const incomeElectronicRub = readOptionalNumber(raw, "incomeElectronicRub");
	const incomeSbpRub = readOptionalNumber(raw, "incomeSbpRub");
	const advanceOffsetRub = readOptionalNumber(raw, "advanceOffsetRub");
	const fiscalDocNumber = readOptionalString(raw, "fiscalDocNumber");
	return {
		...(incomeCashRub !== undefined ? { incomeCashRub } : {}),
		...(incomeElectronicRub !== undefined ? { incomeElectronicRub } : {}),
		...(incomeSbpRub !== undefined ? { incomeSbpRub } : {}),
		...(advanceOffsetRub !== undefined ? { advanceOffsetRub } : {}),
		...(fiscalDocNumber !== undefined ? { fiscalDocNumber } : {}),
	};
}

function normalizeShiftStatus(raw: string): "open" | "closing" | "closed" {
	if (raw === "closed") return "closed";
	if (raw === "closing") return "closing";
	return "open";
}

export function registerShiftLifecycleRoutes(app: FastifyInstance): void {
	/**
	 * 1. POST /api/cashbox/shift/open
	 * Групповое утреннее открытие смен по всем кассовым счетам клиники.
	 */
	const handleOpenCashShift = async ({
		principal,
		organizationId,
		runReadTx,
		runWriteTx,
		body,
		request,
		reply,
	}: StreamRouteContext<undefined, undefined, typeof openShiftBodySchema>) => {
		if (!organizationId || !principal) {
			return reply.code(401).send({ error: "AuthRequired", message: "Требуется авторизация." });
		}
		const orgId = organizationId;
		const currentUserId = principal.userId;
		const requestedUserId = body.openedByUserId;

		const rawOpenKey =
			readHeaderValue(request.headers["idempotency-key"]) ||
			readHeaderValue(request.headers["x-idempotency-key"]);
		const openIdempotencyKey = rawOpenKey?.trim();
		const baseOpenKey = openIdempotencyKey?.includes("#")
			? openIdempotencyKey.split("#")[0]
			: openIdempotencyKey;
		if (openIdempotencyKey && !isValidUuid(baseOpenKey || "")) {
			return reply.code(400).send({
				error: "ValidationError",
				message:
					"Для открытия кассовой смены требуется валидный UUID/UUIDv7 в заголовке Idempotency-Key.",
			});
		}

		const resolvedUserId = await runReadTx(async (tx) =>
			resolveEffectiveCashierUserId(tx, orgId, requestedUserId, currentUserId),
		);

		if (!resolvedUserId) {
			return reply.code(400).send({
				error: "UserRequired",
				message:
					"Для открытия кассовой смены требуется идентификатор сотрудника (кассира/администратора/врача).",
			});
		}
		const openedByUserId = resolvedUserId;

		const { shifts: openedShifts, timeZone, cashierFullName } = await runWriteTx(async (tx) => {
			// Блокируем параллельные гонки открытия смен
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_box_shifts_lock'))`,
			);

			await checkAndAutoCloseExpiredShifts(tx, orgId);
			await ensureOrganizationCashBoxes(tx, orgId);

			const boxes = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, orgId));

			const shifts: (typeof cashBoxShifts.$inferSelect)[] = [];
			const now = new Date();

			const boxIds = boxes.map((b) => b.id);
			const existingOpenShifts =
				boxIds.length > 0
					? await tx
							.select()
							.from(cashBoxShifts)
							.where(
								and(
									eq(cashBoxShifts.organizationId, orgId),
									inArray(cashBoxShifts.status, ["open", "closing"]),
									inArray(cashBoxShifts.cashBoxId, boxIds),
								),
							)
					: [];
			const openShiftsByBoxId = new Map(existingOpenShifts.map((s) => [s.cashBoxId, s]));

			for (const box of boxes) {
				const existingOpenShift = openShiftsByBoxId.get(box.id);

				if (!existingOpenShift) {
					const [lastShift] = await tx
						.select({ shiftNumber: cashBoxShifts.shiftNumber })
						.from(cashBoxShifts)
						.where(
							and(
								eq(cashBoxShifts.organizationId, orgId),
								eq(cashBoxShifts.cashBoxId, box.id),
							),
						)
						.orderBy(desc(cashBoxShifts.shiftNumber))
						.limit(1);

					const nextShiftNumber = (lastShift?.shiftNumber ?? 0) + 1;
					const startBalKop = BigInt(box.balanceKopecks ?? 0n);

					const [newShift] = await tx
						.insert(cashBoxShifts)
						.values({
							organizationId: orgId,
							cashBoxId: box.id,
							shiftNumber: nextShiftNumber,
							status: "open",
							openedAt: now,
							openedByUserId,
							startBalanceKopecks: startBalKop,
							incomeTotalKopecks: 0n,
							expenseTotalKopecks: 0n,
						})
						.returning();

					if (newShift) {
						shifts.push(newShift);
					}
				} else {
					shifts.push(existingOpenShift);
				}
			}

			const timeZone = await clinicTimeZone(orgId, tx);
			const cashierFullName = await resolveEffectiveCashierFullName(
				tx,
				orgId,
				principal.fullName,
			);
			return { shifts, timeZone, cashierFullName };
		});

		// Аппаратное открытие смены на ККТ строго ВНЕ транзакции PostgreSQL
		try {
			await LanKktDriverService.openShift(
				{
					cashierName: cashierFullName,
					shiftNumber: openedShifts[0]?.shiftNumber ?? 1,
				},
				timeZone ? { timeZone } : undefined,
			);
		} catch (err: unknown) {
			request.log.warn({ err }, "LanKktDriverService.openShift non-blocking warning");
		}

		const response: OpenShiftResponseBody = {
			success: true,
			message: `Кассовые смены открыты (${openedShifts.length} счетов).`,
			openedShiftsCount: openedShifts.length,
			shifts: openedShifts,
		};

		if (openIdempotencyKey) {
			reply.header("Idempotency-Key", openIdempotencyKey);
			reply.header("X-Idempotency-Key", openIdempotencyKey);
		}

		return response;
	};

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/cashbox/shift/open",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		bodySchema: openShiftBodySchema,
		validationErrorCode: "ValidationError",
		validationErrorMessage: "Некорректные параметры открытия кассовой смены.",
		handler: handleOpenCashShift,
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/cashbox/shift/close",
		permission: CASHBOX_WRITE_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: async ({ request, reply }) => handleCloseCashShift(request, reply),
	});

	/**
	 * 3. GET /api/cashbox/shifts
	 * Сводный журнал кассовых смен клиники: статус, выручка, нал/безнал/СБП/аванс, ОФД и Z-отчеты.
	 */
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/cashbox/shifts",
		permission: CASHBOX_READ_PERMISSION,
		authOptions: { requireStaffToken: true },
		handler: async ({ tx, organizationId: orgId }) => {
			const rows = await tx
				.select({
					shift: cashBoxShifts,
					cashier: users,
				})
				.from(cashBoxShifts)
				.leftJoin(
					users,
					and(eq(cashBoxShifts.openedByUserId, users.id), eq(users.organizationId, orgId)),
				)
				.where(eq(cashBoxShifts.organizationId, orgId))
				.orderBy(desc(cashBoxShifts.openedAt))
				.limit(50);

			const shiftsList = rows.map(({ shift, cashier }) => {
				const zData = extractZReportData(shift.zReportData);
				const ofdStatus: "delivered" | "pending" = zData.fiscalDocNumber
					? "delivered"
					: "pending";
				const startBalanceKopecks = requireSafeKopecksNumber(
					shift.startBalanceKopecks,
					"cash_box_shifts.start_balance_kopecks",
				);
				const closingBalanceKopecks =
					shift.closingBalanceKopecks != null
						? requireSafeKopecksNumber(
								shift.closingBalanceKopecks,
								"cash_box_shifts.closing_balance_kopecks",
							)
						: null;
				const incomeTotalKopecks = requireSafeKopecksNumber(
					shift.incomeTotalKopecks,
					"cash_box_shifts.income_total_kopecks",
				);
				const expenseTotalKopecks = requireSafeKopecksNumber(
					shift.expenseTotalKopecks,
					"cash_box_shifts.expense_total_kopecks",
				);
				return {
					id: shift.id,
					shiftNumber: shift.shiftNumber,
					status: normalizeShiftStatus(shift.status),
					openedAt: shift.openedAt,
					closedAt: shift.closedAt,
					cashierName: cashier?.fullName?.trim() || "",
					startBalanceRub: kopecksToRub(startBalanceKopecks),
					startBalanceKopecks,
					closingBalanceRub:
						closingBalanceKopecks != null ? kopecksToRub(closingBalanceKopecks) : null,
					closingBalanceKopecks,
					incomeTotalRub: kopecksToRub(incomeTotalKopecks),
					incomeTotalKopecks,
					expenseTotalRub: kopecksToRub(expenseTotalKopecks),
					expenseTotalKopecks,
					incomeCashRub: zData.incomeCashRub ?? 0,
					incomeElectronicRub: zData.incomeElectronicRub ?? 0,
					incomeSbpRub: zData.incomeSbpRub ?? 0,
					advanceOffsetRub: zData.advanceOffsetRub ?? 0,
					ofdStatus,
					zReportNumber:
						shift.zReportNumber ||
						(shift.status === "closed" ? `Z-${shift.shiftNumber}` : null),
					zReportData: shift.zReportData,
				};
			});

			return { success: true, data: shiftsList, total: shiftsList.length };
		},
	});
}
