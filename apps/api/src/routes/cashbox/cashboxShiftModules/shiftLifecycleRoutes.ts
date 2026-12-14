/**
 * shiftLifecycleRoutes.ts — Shift Opening & Shift Journal Endpoints.
 *
 * Implements:
 * - POST /api/cash/cash-box-all-open & POST /api/fiscal/shift/open
 * - POST /api/cash/cash-box-all-closing & POST /api/fiscal/shift/close (delegates to shiftCloseHandler)
 * - GET /api/cashbox/shifts & GET /api/cash/shifts
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { kopecksToRubles as kopecksToRub, rublesToKopecks } from "@dental/shared";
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

function normalizeShiftStatus(raw: string): "open" | "closed" {
	return raw === "closed" ? "closed" : "open";
}

export function registerShiftLifecycleRoutes(app: FastifyInstance): void {
	/**
	 * 1. POST /api/cash/cash-box-all-open & POST /api/fiscal/shift/open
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

		const openedShifts = await runWriteTx(async (tx) => {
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
									eq(cashBoxShifts.status, "open"),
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

			return shifts;
		});

		// Аппаратное открытие смены на ККТ строго ВНЕ транзакции PostgreSQL
		try {
			await LanKktDriverService.openShift({
				cashierName: principal.fullName || "Кассир клиники",
				shiftNumber: openedShifts[0]?.shiftNumber ?? 1,
			});
		} catch (err: unknown) {
			request.log.warn({ err }, "LanKktDriverService.openShift non-blocking warning");
		}

		const response: OpenShiftResponseBody = {
			success: true,
			message: `Кассовые смены успешно открыты (${openedShifts.length} счетов).`,
			openedShiftsCount: openedShifts.length,
			shifts: openedShifts,
		};

		if (openIdempotencyKey) {
			reply.header("Idempotency-Key", openIdempotencyKey);
			reply.header("X-Idempotency-Key", openIdempotencyKey);
		}

		return response;
	};

	for (const path of [
		"/api/cash/cash-box-all-open",
		"/api/cashbox/shift/open",
		"/api/fiscal/shift/open",
	] as const) {
		defineStreamRoute(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: { requireStaffToken: true },
			bodySchema: openShiftBodySchema,
			validationErrorCode: "ValidationError",
			validationErrorMessage: "Некорректные параметры открытия кассовой смены.",
			handler: handleOpenCashShift,
		});
	}

	for (const path of [
		"/api/cash/cash-box-all-closing",
		"/api/cashbox/shift/close",
		"/api/fiscal/shift/close",
		"/api/cashbox/shifts/close",
	] as const) {
		defineStreamRoute(app, {
			method: "POST",
			path,
			permission: "finance.write",
			authOptions: { requireStaffToken: true },
			handler: async ({ request, reply }) => handleCloseCashShift(request, reply),
		});
	}

	/**
	 * 3. GET /api/cashbox/shifts & GET /api/cash/shifts
	 * Сводный журнал кассовых смен клиники: статус, выручка, нал/безнал/СБП/аванс, ОФД и Z-отчеты.
	 */
	for (const path of [
		"/api/cashbox/shifts",
		"/api/cash/shifts",
		"/api/fiscal/shifts",
		"/api/finance/shifts",
	] as const) {
		defineTenantQuery(app, {
			method: "GET",
			path,
			permission: "finance.read",
			authOptions: { allowClinicTokenWithoutStaff: true },
			handler: async ({ tx, organizationId: orgId }) => {
				const rows = await tx
					.select({
						shift: cashBoxShifts,
						cashier: users,
					})
					.from(cashBoxShifts)
					.leftJoin(users, eq(cashBoxShifts.openedByUserId, users.id))
					.where(eq(cashBoxShifts.organizationId, orgId))
					.orderBy(desc(cashBoxShifts.openedAt))
					.limit(50);

				const shiftsList = rows.map(({ shift, cashier }) => {
					const zData = extractZReportData(shift.zReportData);
					const ofdStatus: "delivered" | "pending" = zData.fiscalDocNumber
						? "delivered"
						: "pending";
					const startBalanceKopecks = Number(shift.startBalanceKopecks ?? 0);
					const closingBalanceKopecks =
						shift.closingBalanceKopecks != null ? Number(shift.closingBalanceKopecks) : null;
					const incomeTotalKopecks = Number(shift.incomeTotalKopecks ?? 0);
					const expenseTotalKopecks = Number(shift.expenseTotalKopecks ?? 0);
					return {
						id: shift.id,
						shiftNumber: shift.shiftNumber,
						status: normalizeShiftStatus(shift.status),
						openedAt: shift.openedAt,
						closedAt: shift.closedAt,
						cashierName: cashier?.fullName || "Кассир клиники",
						startBalanceRub: kopecksToRub(startBalanceKopecks),
						startBalanceKopecks,
						closingBalanceRub:
							closingBalanceKopecks != null ? kopecksToRub(closingBalanceKopecks) : null,
						closingBalanceKopecks,
						incomeTotalRub: kopecksToRub(incomeTotalKopecks),
						incomeTotalKopecks,
						expenseTotalRub: kopecksToRub(expenseTotalKopecks),
						expenseTotalKopecks,
						incomeCashRub: Number(
							zData.incomeCashRub ?? (shift.status === "open" ? kopecksToRub(incomeTotalKopecks) : 0),
						),
						incomeElectronicRub: Number(zData.incomeElectronicRub ?? 0),
						incomeSbpRub: Number(zData.incomeSbpRub ?? 0),
						advanceOffsetRub: Number(zData.advanceOffsetRub ?? 0),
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
}
