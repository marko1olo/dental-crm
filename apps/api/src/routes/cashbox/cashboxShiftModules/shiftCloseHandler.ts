/**
 * shiftCloseHandler.ts — Atomic Shift Closing & 54-FZ Z-Report Engine.
 *
 * Strictly separates DB transactions from physical KKT network/serial I/O:
 * - Phase 1: withTenantWriteCtx advisory lock + idempotency check + atomic claim (`status = "closing"`)
 * - Phase 2: LanKktDriverService.closeShift OUTSIDE PostgreSQL transaction
 * - Phase 3: withTenantWriteCtx advisory lock + Z-report reconciliation & update (`"closing"` -> `"closed"`)
 */

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireResolvedStaffOrAdminOrganizationId } from "../../../security/tenantContext.js";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
} from "../../../db/schema.js";
import { isValidUuid } from "../../../plugins/idempotencyModules/idempotencyHeaderParser.js";
import { getRequestIdentity } from "../../../security/identity.js";
import { LanKktDriverService } from "../../../services/hardware/lanKktDriverService.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { clinicTimeZone } from "../../../services/reports/managerReports/timezone.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { resolveEffectiveCashierUserId } from "../cashboxHelpers.js";
import { closeShiftBodySchema } from "../cashboxSchemas.js";
import type { CloseShiftResponseBody, ZReportDataPayload } from "../types.js";
import { reconcileSingleShift } from "./shiftReconciliationEngine.js";

const STALE_CLOSING_LOCK_MS = 120_000;

function readHeaderString(val: string | string[] | undefined): string | undefined {
	if (typeof val === "string") return val;
	if (Array.isArray(val) && typeof val[0] === "string") return val[0];
	return undefined;
}

function readZReportStringField(raw: unknown, key: string): string | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const value = Reflect.get(raw, key);
	return typeof value === "string" ? value : undefined;
}

function isZReportDataPayload(raw: unknown): raw is ZReportDataPayload {
	if (!raw || typeof raw !== "object") return false;
	return (
		typeof Reflect.get(raw, "closedAtIso") === "string" &&
		typeof Reflect.get(raw, "startingBalanceRub") === "number" &&
		typeof Reflect.get(raw, "finalBalanceRub") === "number"
	);
}

function buildInitialZReportStub(
	nowIso: string,
	cashierName: string | null,
	idempotencyKey: string,
): ZReportDataPayload {
	return {
		closedAtIso: nowIso,
		cashierFullName: cashierName,
		startingBalanceRub: 0,
		finalBalanceRub: 0,
		incomeTotalRub: 0,
		expenseTotalRub: 0,
		countedCashRub: 0,
		incomeCashRub: null,
		incomeElectronicRub: null,
		incomeSbpRub: null,
		advanceOffsetRub: null,
		netRevenueRub: null,
		differenceRub: 0,
		isBalanced: true,
		closeIdempotencyKey: idempotencyKey,
		closingStartedAt: nowIso,
		reconciliation: null,
	};
}

export async function handleCloseCashShift(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<unknown> {
	const orgId = await requireResolvedStaffOrAdminOrganizationId(
		request,
		reply,
		"cash boxes close shift",
	);
	if (reply.sent) return reply;
	if (!orgId) return reply;

	const identity = getRequestIdentity(request);
	const currentUserId = identity.userId;

	const parsed = closeShiftBodySchema.safeParse(request.body ?? {});
	if (!parsed.success) {
		return reply.code(400).send({
			error: "ValidationError",
			message: "Некорректные параметры закрытия кассовой смены.",
			details: parsed.error.issues,
		});
	}
	const inputData = parsed.data;
	const requestedUserId = inputData.closedByUserId;

	const rawKey =
		readHeaderString(request.headers["idempotency-key"]) ||
		readHeaderString(request.headers["x-idempotency-key"]) ||
		inputData.idempotencyKey ||
		inputData.clientMutationId;
	const parsedKey = rawKey?.trim();

	if (!parsedKey) {
		return reply.code(400).send({
			error: "IdempotencyKeyRequired",
			message:
				"Для закрытия кассовой смены обязателен заголовок Idempotency-Key или поле clientMutationId.",
		});
	}

	if (!isValidUuid(parsedKey)) {
		return reply.code(400).send({
			error: "ValidationError",
			message:
				"Для закрытия кассовой смены требуется валидный UUID/UUIDv7 в заголовке Idempotency-Key.",
		});
	}
	const idempotencyKey = parsedKey;

	// Phase 1: Atomic DB claim inside advisory lock (idempotency fast-path + status='closing')
	type Phase1Result =
		| {
				readonly kind: "replay";
				readonly shifts: (typeof cashBoxShifts.$inferSelect)[];
		  }
		| { readonly kind: "in_progress" }
		| {
				readonly kind: "claimed";
				readonly effectiveUserId: string | null;
				readonly claimedShiftIds: readonly string[];
				readonly firstShiftNumber: number;
				readonly effectiveCashierFullName: string;
				readonly timeZone: string | null;
		  };

	const preflight = await withTenantWriteCtx(orgId, async (tx): Promise<Phase1Result> => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_box_shifts_lock'))`,
		);

		const existingByIdem = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					sql`${cashBoxShifts.zReportData}->>'closeIdempotencyKey' = ${idempotencyKey}`,
				),
			)
			.orderBy(asc(cashBoxShifts.id));

		if (existingByIdem.length > 0) {
			const hasAnyClosing = existingByIdem.some((s) => s.status === "closing");
			if (hasAnyClosing) {
				return { kind: "in_progress" };
			}
			const allClosed = existingByIdem.every((s) => s.status === "closed");
			if (allClosed) {
				return { kind: "replay", shifts: existingByIdem };
			}
			// Prior Phase 3 rolled back to "open" while keeping closeIdempotencyKey:
			// resume Phase 2/3 (Phase 2 skips KKT closeShift if kktZReportPrinted / FD+FP persisted).
			const resumableOpenShifts = existingByIdem.filter((s) => s.status === "open");
			if (resumableOpenShifts.length > 0) {
				await assertAccountingPeriodOpen(tx, orgId, new Date());
				const resumeBoxIds = [...new Set(resumableOpenShifts.map((s) => s.cashBoxId))].sort();
				if (resumeBoxIds.length > 0) {
					await tx
						.select({ id: cashBoxes.id })
						.from(cashBoxes)
						.where(and(eq(cashBoxes.organizationId, orgId), inArray(cashBoxes.id, resumeBoxIds)))
						.orderBy(asc(cashBoxes.id))
						.for("update");
				}
				const lockedResumeShifts = await tx
					.select()
					.from(cashBoxShifts)
					.where(
						and(
							eq(cashBoxShifts.organizationId, orgId),
							inArray(cashBoxShifts.id, resumableOpenShifts.map((s) => s.id)),
							eq(cashBoxShifts.status, "open"),
						),
					)
					.orderBy(asc(cashBoxShifts.id))
					.for("update");
				if (lockedResumeShifts.length === 0) {
					return { kind: "in_progress" };
				}
				const resumeNow = new Date();
				const resumeNowIso = resumeNow.toISOString();
				const resumeUserId = await resolveEffectiveCashierUserId(
					tx,
					orgId,
					requestedUserId,
					currentUserId,
				);
				const resumeCashierFullName = await resolveEffectiveCashierFullName(
					tx,
					orgId,
					inputData.cashierFullName || identity.fullName,
				);
				for (const s of lockedResumeShifts) {
					const prevZ = s.zReportData;
					const nextZ: ZReportDataPayload = isZReportDataPayload(prevZ)
						? {
								...prevZ,
								closeIdempotencyKey: idempotencyKey,
								closingStartedAt: resumeNowIso,
							}
						: buildInitialZReportStub(resumeNowIso, resumeCashierFullName || null, idempotencyKey);
					await tx
						.update(cashBoxShifts)
						.set({
							status: "closing",
							zReportData: nextZ,
							updatedAt: resumeNow,
						})
						.where(and(eq(cashBoxShifts.id, s.id), eq(cashBoxShifts.organizationId, orgId)));
				}
				const resumeTimeZone = await clinicTimeZone(orgId, tx);
				return {
					kind: "claimed",
					effectiveUserId: resumeUserId,
					claimedShiftIds: lockedResumeShifts.map((s) => s.id),
					firstShiftNumber: lockedResumeShifts[0]?.shiftNumber ?? 1,
					effectiveCashierFullName: resumeCashierFullName,
					timeZone: resumeTimeZone,
				};
			}
		}

		const activeClosingShifts = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.status, "closing"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update");

		const now = new Date();
		const nowIso = now.toISOString();
		const staleClosingIds: string[] = [];

		for (const cs of activeClosingShifts) {
			const startedRaw = readZReportStringField(cs.zReportData, "closingStartedAt");
			const startedMs = typeof startedRaw === "string" ? Date.parse(startedRaw) : NaN;
			if (!Number.isFinite(startedMs)) {
				request.log.warn(
					{ orgId, shiftId: cs.id, closingStartedAt: startedRaw ?? null },
					"Corrupted or missing closingStartedAt on closing shift; treating lock as stale for safe recovery",
				);
				staleClosingIds.push(cs.id);
				continue;
			}
			if (now.getTime() - startedMs < STALE_CLOSING_LOCK_MS) {
				return { kind: "in_progress" };
			}
			staleClosingIds.push(cs.id);
		}

		const effectiveUserId = await resolveEffectiveCashierUserId(
			tx,
			orgId,
			requestedUserId,
			currentUserId,
		);

		// Global lock order: lock cash_boxes (ORDER BY id ASC FOR UPDATE) BEFORE cash_box_shifts
		// so Phase 1 matches cashboxLedgerStage / advanceRefundOp / Phase 3 (prevents 40P01 ABBA deadlock).
		const candidateOpenRows = await tx
			.select({
				id: cashBoxShifts.id,
				cashBoxId: cashBoxShifts.cashBoxId,
			})
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id));
		const phase1BoxIds = [...new Set(candidateOpenRows.map((s) => s.cashBoxId))].sort();
		if (phase1BoxIds.length > 0) {
			await tx
				.select({ id: cashBoxes.id })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, orgId), inArray(cashBoxes.id, phase1BoxIds)))
				.orderBy(asc(cashBoxes.id))
				.for("update");
		}

		const openShifts = await tx
			.select()
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					eq(cashBoxShifts.status, "open"),
				),
			)
			.orderBy(asc(cashBoxShifts.id))
			.for("update");

		const claimableShifts = [...openShifts, ...activeClosingShifts.filter((s) => staleClosingIds.includes(s.id))];
		if (claimableShifts.length === 0) {
			return {
				kind: "claimed",
				effectiveUserId,
				claimedShiftIds: [],
				firstShiftNumber: 1,
				effectiveCashierFullName: "",
				timeZone: null,
			};
		}

		// Check accounting period in Phase 1 BEFORE claiming shifts or calling physical KKT closeShift (no phantom Z-report in closed period).
		await assertAccountingPeriodOpen(tx, orgId, now);

		const effectiveCashierFullName = await resolveEffectiveCashierFullName(
			tx,
			orgId,
			inputData.cashierFullName || identity.fullName,
		);
		const cashierName = effectiveCashierFullName || null;
		const claimedShiftIds: string[] = [];
		for (const shift of claimableShifts) {
			const prevZ = shift.zReportData;
			const nextZ: ZReportDataPayload = isZReportDataPayload(prevZ)
				? {
						...prevZ,
						closeIdempotencyKey: idempotencyKey,
						closingStartedAt: nowIso,
					}
				: buildInitialZReportStub(nowIso, cashierName, idempotencyKey);

			await tx
				.update(cashBoxShifts)
				.set({
					status: "closing",
					zReportData: nextZ,
					updatedAt: now,
				})
				.where(and(eq(cashBoxShifts.id, shift.id), eq(cashBoxShifts.organizationId, orgId)));
			claimedShiftIds.push(shift.id);
		}

		const timeZone = await clinicTimeZone(orgId, tx);

		return {
			kind: "claimed",
			effectiveUserId,
			claimedShiftIds,
			firstShiftNumber: claimableShifts[0]?.shiftNumber ?? 1,
			effectiveCashierFullName,
			timeZone,
		};
	});

	if (preflight.kind === "replay") {
		reply.header("Idempotency-Key", idempotencyKey);
		reply.header("X-Idempotency-Key", idempotencyKey);
		reply.header("x-idempotency-replayed", "true");
		const firstZReport = preflight.shifts[0]?.zReportData;
		const replayBody: CloseShiftResponseBody = {
			success: true,
			isReplay: true,
			message: `Закрытие кассовых смен уже выполнено ранее (повторный запрос, ${preflight.shifts.length}).`,
			closedShiftsCount: preflight.shifts.length,
			shifts: preflight.shifts,
			zReportData: isZReportDataPayload(firstZReport) ? firstZReport : undefined,
		};
		return replayBody;
	}

	if (preflight.kind === "in_progress") {
		reply.header("Retry-After", "1");
		return reply.code(409).send({
			error: "ShiftCloseInProgress",
			message: "Закрытие кассовой смены уже выполняется. Повторите запрос через 1 секунду.",
		});
	}

	// Phase 2: Physical KKT Z-report strictly OUTSIDE PostgreSQL transactions (zero lock holding on TCP I/O).
	// Skip hardware closeShift if a prior attempt already printed Z-report FD/FP on this shift (persisted across Phase 3 rollback).
	let kktZResult: Awaited<ReturnType<typeof LanKktDriverService.closeShift>> | undefined;
	let kktWarning: string | undefined;
	const alreadyPrintedZReport = await withTenantReadCtx(orgId, async (tx) => {
		if (preflight.claimedShiftIds.length === 0) return false;
		const rows = await tx
			.select({ zReportData: cashBoxShifts.zReportData })
			.from(cashBoxShifts)
			.where(
				and(
					eq(cashBoxShifts.organizationId, orgId),
					inArray(cashBoxShifts.id, [...preflight.claimedShiftIds]),
				),
			);
		return rows.some((r) => {
			if (r.zReportData && typeof r.zReportData === "object" && Reflect.get(r.zReportData, "kktZReportPrinted") === true) {
				return true;
			}
			const fd = readZReportStringField(r.zReportData, "fiscalDocNumber");
			const fp = readZReportStringField(r.zReportData, "fiscalSign");
			return Boolean(fd && fp);
		});
	});
	if (preflight.claimedShiftIds.length > 0 && !alreadyPrintedZReport) {
		try {
			kktZResult = await LanKktDriverService.closeShift(
				{
					cashierName: preflight.effectiveCashierFullName,
					shiftNumber: preflight.firstShiftNumber,
				},
				preflight.timeZone ? { timeZone: preflight.timeZone } : undefined,
			);
		} catch (err: unknown) {
			request.log.warn({ err, orgId, idempotencyKey }, "LanKktDriverService.closeShift non-blocking warning");
			kktWarning =
				"Кассовый аппарат не подтвердил печать Z-отчёта. Смена закрыта в учёте — проверьте кассу вручную.";
		}
	}

	// Phase 3: Atomic ACID reconciliation, Z-report storage, and shift closure inside advisory lock
	let closeResponse: CloseShiftResponseBody;
	try {
		closeResponse = await withTenantWriteCtx(orgId, async (tx) => {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':cash_box_shifts_lock'))`,
			);

			let activeVisitsInChair: {
				id: string;
				patientId: string | null;
				doctorUserId: string | null;
				startsAt: Date;
			}[] = [];

			const unfinishedVisits = await tx
				.select({
					id: appointments.id,
					patientId: appointments.patientId,
					doctorUserId: appointments.doctorUserId,
					startsAt: appointments.startsAt,
				})
				.from(appointments)
				.where(
					and(
						eq(appointments.organizationId, orgId),
						eq(appointments.status, "in_treatment"),
					),
				)
				.limit(10);

			if (unfinishedVisits.length > 0) {
				activeVisitsInChair = unfinishedVisits;
				request.log.warn(
					{ unfinishedCount: unfinishedVisits.length, orgId },
					"Closing cash shift with active visits in chair (non-blocking soft warning)",
				);
			}

			// Global lock order matches cashboxLedgerStage / cashTransferRoutes / advanceRefundOp / acquiringGatewayService:
			// ALWAYS lock cash_boxes (ORDER BY id ASC FOR UPDATE) BEFORE cash_box_shifts (ORDER BY id ASC FOR UPDATE) to avoid ABBA deadlock 40P01.
			const candidateShifts =
				preflight.claimedShiftIds.length > 0
					? await tx
							.select({
								id: cashBoxShifts.id,
								cashBoxId: cashBoxShifts.cashBoxId,
							})
							.from(cashBoxShifts)
							.where(
								and(
									eq(cashBoxShifts.organizationId, orgId),
									inArray(cashBoxShifts.id, [...preflight.claimedShiftIds]),
									eq(cashBoxShifts.status, "closing"),
								),
							)
							.orderBy(asc(cashBoxShifts.id))
					: [];

			const boxIds = [...new Set(candidateShifts.map((s) => s.cashBoxId))].sort();
			const boxes =
				boxIds.length > 0
					? await tx
							.select()
							.from(cashBoxes)
							.where(and(eq(cashBoxes.organizationId, orgId), inArray(cashBoxes.id, boxIds)))
							.orderBy(asc(cashBoxes.id))
							.for("update")
					: [];
			const boxMap = new Map(boxes.map((b) => [b.id, b]));

			const closingShifts =
				candidateShifts.length > 0
					? await tx
							.select()
							.from(cashBoxShifts)
							.where(
								and(
									eq(cashBoxShifts.organizationId, orgId),
									inArray(
										cashBoxShifts.id,
										candidateShifts.map((s) => s.id),
									),
									eq(cashBoxShifts.status, "closing"),
								),
							)
							.orderBy(asc(cashBoxShifts.id))
							.for("update")
					: [];

			for (const shift of closingShifts) {
				if (!boxMap.has(shift.cashBoxId)) {
					throw new Error(
						`CashBoxLockMismatch: shift ${shift.id} references unlocked cash box ${shift.cashBoxId}`,
					);
				}
			}

			const closed: (typeof cashBoxShifts.$inferSelect)[] = [];
			const now = new Date();

			let primaryResult: Awaited<ReturnType<typeof reconcileSingleShift>> | undefined;
			await assertAccountingPeriodOpen(tx, orgId, now);

			// Two-pass inside the TX: reconcile ALL closing shifts BEFORE flipping any row to "closed",
			// otherwise main box stops seeing sibling cashless/dms shifts after the first iteration.
			const reconciledEntries: Array<{
				shift: typeof cashBoxShifts.$inferSelect;
				box: typeof cashBoxes.$inferSelect | undefined;
				reconciliationResult: Awaited<ReturnType<typeof reconcileSingleShift>>;
			}> = [];
			const reconciliationInput =
				inputData.cashierFullName || !preflight.effectiveCashierFullName
					? inputData
					: { ...inputData, cashierFullName: preflight.effectiveCashierFullName };
			for (const shift of closingShifts) {
				const box = boxMap.get(shift.cashBoxId);
				const reconciliationResult = await reconcileSingleShift(
					tx,
					orgId,
					shift,
					box,
					reconciliationInput,
					preflight.effectiveUserId,
					now,
				);
				reconciledEntries.push({ shift, box, reconciliationResult });
			}

			for (const { shift, box, reconciliationResult } of reconciledEntries) {
				const closingBalanceKop = requireSafeKopecksNumber(
					box?.balanceKopecks,
					"cash_boxes.balance_kopecks",
				);

				reconciliationResult.zReportData.closeIdempotencyKey = idempotencyKey;

				const prevZForPreserve = isZReportDataPayload(shift.zReportData)
					? shift.zReportData
					: null;
				const persistedFd =
					kktZResult?.success && kktZResult.fiscalDocumentNumber
						? kktZResult.fiscalDocumentNumber
						: prevZForPreserve?.fiscalDocNumber;
				const persistedFp =
					kktZResult?.success && kktZResult.fiscalSign
						? kktZResult.fiscalSign
						: prevZForPreserve?.fiscalSign;
				const persistedQr =
					kktZResult?.success && kktZResult.qrString
						? kktZResult.qrString
						: prevZForPreserve?.qrString;
				if (persistedFd) {
					reconciliationResult.fiscalDocNumber = persistedFd;
					reconciliationResult.zReportData.fiscalDocNumber = persistedFd;
				}
				if (persistedFp) {
					reconciliationResult.fiscalSign = persistedFp;
					reconciliationResult.zReportData.fiscalSign = persistedFp;
				}
				if (persistedQr) {
					reconciliationResult.qrString = persistedQr;
					reconciliationResult.zReportData.qrString = persistedQr;
				}
				if (
					(kktZResult?.success && persistedFd) ||
					(shift.zReportData && typeof shift.zReportData === "object" && Reflect.get(shift.zReportData, "kktZReportPrinted") === true)
				) {
					Reflect.set(reconciliationResult.zReportData, "kktZReportPrinted", true);
				}

				if (!primaryResult || box?.type === "main") {
					primaryResult = reconciliationResult;
				}

				const grossShiftIncomeKop =
					reconciliationResult.totalsKopecks.incomeCashKop +
					reconciliationResult.totalsKopecks.incomeElectronicKop +
					reconciliationResult.totalsKopecks.incomeSbpKop +
					reconciliationResult.totalsKopecks.advanceOffsetKop +
					reconciliationResult.totalsKopecks.insuranceTotalKop;
				const existingShiftIncomeKop = BigInt(shift.incomeTotalKopecks ?? 0n);
				const computedShiftIncomeKop =
					grossShiftIncomeKop + reconciliationResult.totalsKopecks.totalIntroductionsKop;
				const effectiveIncomeKop =
					existingShiftIncomeKop > computedShiftIncomeKop
						? existingShiftIncomeKop
						: computedShiftIncomeKop;
				if (existingShiftIncomeKop > computedShiftIncomeKop) {
					request.log.warn(
						{
							orgId,
							shiftId: shift.id,
							cashBoxId: shift.cashBoxId,
							existingShiftIncomeKopecks: existingShiftIncomeKop.toString(10),
							computedShiftIncomeKopecks: computedShiftIncomeKop.toString(10),
						},
						"Preserving higher accumulated cash_box_shifts.incomeTotalKopecks on shift close",
					);
				}
				const incomeTotalKop = requireSafeKopecksNumber(
					effectiveIncomeKop,
					"cash_box_shifts.income_total_kopecks",
				);
				const combinedExpenseKop =
					reconciliationResult.totalsKopecks.returnTotalKop +
					reconciliationResult.totalsKopecks.operationalExpenseKop;
				const existingShiftExpenseKop = BigInt(shift.expenseTotalKopecks ?? 0n);
				const computedShiftExpenseKop =
					combinedExpenseKop + reconciliationResult.totalsKopecks.totalWithdrawalsKop;
				const effectiveExpenseKop =
					existingShiftExpenseKop > computedShiftExpenseKop
						? existingShiftExpenseKop
						: computedShiftExpenseKop;
				if (existingShiftExpenseKop > computedShiftExpenseKop) {
					request.log.warn(
						{
							orgId,
							shiftId: shift.id,
							cashBoxId: shift.cashBoxId,
							existingShiftExpenseKopecks: existingShiftExpenseKop.toString(10),
							computedShiftExpenseKopecks: computedShiftExpenseKop.toString(10),
						},
						"Preserving higher accumulated cash_box_shifts.expenseTotalKopecks on shift close",
					);
				}
				const expenseTotalKop = requireSafeKopecksNumber(
					effectiveExpenseKop,
					"cash_box_shifts.expense_total_kopecks",
				);

				const [updatedShift] = await tx
					.update(cashBoxShifts)
					.set({
						status: "closed",
						closedAt: now,
						closedByUserId: preflight.effectiveUserId ?? null,
						closingBalanceKopecks: BigInt(closingBalanceKop),
						incomeTotalKopecks: BigInt(incomeTotalKop),
						expenseTotalKopecks: BigInt(expenseTotalKop),
						zReportNumber: reconciliationResult.zReportNumber,
						zReportData: reconciliationResult.zReportData,
						updatedAt: now,
					})
					.where(and(eq(cashBoxShifts.id, shift.id), eq(cashBoxShifts.organizationId, orgId)))
					.returning();

				if (updatedShift) {
					closed.push(updatedShift);
				}
			}

			onTenantTxCommit(async () => {
				request.log.info(
					{
						orgId,
						idempotencyKey,
						closedShiftsCount: closed.length,
						fiscalDocNumber: primaryResult?.fiscalDocNumber ?? null,
					},
					"Cash shift closed and reconciled",
				);
			});

			const response: CloseShiftResponseBody = {
				success: true,
				message:
					activeVisitsInChair.length > 0
						? `Закрыты все открытые кассовые смены со снятием Z-отчетов (${closed.length}). В кресле остались незавершённые визиты (${activeVisitsInChair.length}).`
						: `Закрыты все открытые кассовые смены со снятием Z-отчетов (${closed.length}).`,
				closedShiftsCount: closed.length,
				shifts: closed,
				...(kktWarning ? { kktWarning } : {}),
				...(activeVisitsInChair.length > 0
					? {
							unfinishedVisitsWarning: {
								count: activeVisitsInChair.length,
								appointments: activeVisitsInChair,
							},
						}
					: {}),
				zReportData: primaryResult?.zReportData,
				reconciliation: primaryResult
					? {
							countedCashRub: primaryResult.zReportData.countedCashRub,
							expectedCashInDrawerRub: primaryResult.zReportData.expectedCashInDrawerRub,
							incomeCashRub: primaryResult.zReportData.incomeCashRub,
							incomeElectronicRub: primaryResult.zReportData.incomeElectronicRub,
							incomeSbpRub: primaryResult.zReportData.incomeSbpRub,
							advanceOffsetRub: primaryResult.zReportData.advanceOffsetRub,
							insuranceTotalRub: primaryResult.zReportData.insuranceTotalRub,
							returnTotalRub: primaryResult.zReportData.returnTotalRub,
							netRevenueRub: primaryResult.zReportData.netRevenueRub,
							differenceRub: primaryResult.differenceRub,
							isBalanced: primaryResult.isBalanced,
							discrepancyType: primaryResult.discrepancyType,
							fiscalDocNumber: primaryResult.fiscalDocNumber,
							fiscalSign: primaryResult.fiscalSign,
							qrString: primaryResult.qrString,
						}
					: undefined,
			};

			return response;
		});
	} catch (phase3Err: unknown) {
		// Roll status back to "open" so retry doesn't block for 120s, BUT persist Phase 2 KKT FD/FP
		// inside zReportData so retry never invokes LanKktDriverService.closeShift a second time.
		if (preflight.claimedShiftIds.length > 0) {
			try {
				await withTenantWriteCtx(orgId, async (tx) => {
					const hasKktDoc = Boolean(
						kktZResult?.fiscalDocumentNumber && kktZResult?.fiscalSign,
					);
					await tx
						.update(cashBoxShifts)
						.set({
							status: "open",
							...(hasKktDoc && kktZResult
								? {
										zReportData: sql`jsonb_set(jsonb_set(jsonb_set(coalesce(${cashBoxShifts.zReportData}, '{}'::jsonb), '{kktZReportPrinted}', 'true'::jsonb), '{fiscalDocNumber}', to_jsonb(${String(kktZResult.fiscalDocumentNumber)}::text)), '{fiscalSign}', to_jsonb(${String(kktZResult.fiscalSign)}::text))`,
									}
								: {}),
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(cashBoxShifts.organizationId, orgId),
								inArray(cashBoxShifts.id, [...preflight.claimedShiftIds]),
								eq(cashBoxShifts.status, "closing"),
							),
						);
				});
			} catch (rollbackErr: unknown) {
				request.log.error(
					{ err: rollbackErr, orgId, idempotencyKey },
					"Failed to revert closing shift status back to open after Phase 3 error",
				);
			}
		}
		throw phase3Err;
	}

	reply.header("Idempotency-Key", idempotencyKey);
	reply.header("X-Idempotency-Key", idempotencyKey);

	return closeResponse;
}
