import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { Dashboard, Payment } from "@dental/shared";
import { rublesToKopecks, kopecksToRubles } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicQuery,
} from "../../../lib/query/index";
import {
	closeCashboxShiftRequest,
	fetchCashBoxesRawRequest,
	fetchCashboxShiftRawRequest,
	openCashboxShiftRequest,
} from "../../../services/cashboxApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../../components/GlobalToast";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
	safeLocalStorageRemoveItem,
} from "../../../lib/safeLocalStorage";
import { localDayKey, summarizeCashDay } from "../../../components/finance/cashDaySummary";
import { printFiscalXReportApi } from "../../../components/cashbox/studioModules/cashRegisterApi";
import {
	introduceCashToCashboxApi,
	withdrawCashFromCashboxApi,
} from "../../../components/shift/cashShiftService";
import { onClinicEvent } from "../../../lib/clinicEventBus";
import { useAppStore } from "../../../store/appStore";

export function buildCashShiftStorageKey(
	baseKey: string,
	orgId: string,
	branchId?: string | null,
): string {
	const safeOrg = (orgId || "").trim() || "unscoped";
	const safeBranch = (branchId || "").trim() || "default";
	return `${baseKey}:${safeOrg}:${safeBranch}`;
}

function readScopedCashDeltaRub(orgId: string, branchId?: string | null): number {
	const savedKop = safeLocalStorageGetItem(buildCashShiftStorageKey("dente_cash_shift_delta_kop", orgId, branchId));
	if (savedKop) {
		const parsed = Number.parseInt(savedKop, 10);
		if (Number.isFinite(parsed)) return kopecksToRubles(parsed);
	}
	const saved = safeLocalStorageGetItem(buildCashShiftStorageKey("dente_cash_shift_delta", orgId, branchId));
	if (!saved) return 0;
	const normalized = saved.replace(/\s+/g, "").replace(",", ".");
	const numeric = Number(normalized);
	if (!Number.isFinite(numeric)) return 0;
	return kopecksToRubles(rublesToKopecks(numeric));
}

function readScopedShiftNumber(orgId: string, branchId?: string | null): number {
	const saved = safeLocalStorageGetItem(buildCashShiftStorageKey("dente_cash_shift_number", orgId, branchId));
	const parsed = saved ? Number.parseInt(saved, 10) : 1;
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function readScopedShiftOpen(orgId: string, branchId?: string | null): boolean {
	return safeLocalStorageGetItem(buildCashShiftStorageKey("dente_cash_shift_open", orgId, branchId)) === "true";
}

interface ServerCashBoxItem {
	readonly id: string;
	readonly type: string;
	readonly balanceRub?: number | string | null | undefined;
	readonly balanceKopecks?: number | string | bigint | null | undefined;
}

function readNumericField(obj: object, key: string): number {
	const value = Reflect.get(obj, key);
	return typeof value === "number" ? value : 0;
}

function readMessageField(obj: object): string | undefined {
	const message = Reflect.get(obj, "message");
	if (typeof message === "string" && message.length > 0) return message;
	const error = Reflect.get(obj, "error");
	return typeof error === "string" && error.length > 0 ? error : undefined;
}

async function extractShiftMutationErrorMessage(res: Response, fallbackMsg: string): Promise<string> {
	try {
		const rawText = await res.text();
		if (rawText) {
			const parsed: unknown = JSON.parse(rawText);
			if (parsed && typeof parsed === "object") {
				const nestedData = Reflect.get(parsed, "data");
				const fromNested = nestedData && typeof nestedData === "object"
					? readMessageField(nestedData)
					: undefined;
				const fromRoot = readMessageField(parsed);
				if (fromNested) return fromNested;
				if (fromRoot) return fromRoot;
			}
		}
	} catch (err) {
		clientLogger.warn("[useFinanceCashShift] Failed to parse shift mutation error JSON", {
			status: res.status,
			error: err instanceof Error ? err.message : String(err),
		}, { module: "Finance" });
	}
	return `${fallbackMsg} (HTTP ${res.status})`;
}

export interface UseFinanceCashShiftParams {
	readonly activePayments: Payment[];
	readonly dashboard?: Dashboard | undefined;
	readonly paymentFiscalCashierName?: string | undefined;
	readonly onCashIn?: ((amountRub: number, basis: string, typeAlias?: string) => void | Promise<void>) | undefined;
	readonly onCashOut?: ((amountRub: number, basis: string, recipientFio?: string, typeAlias?: string) => void | Promise<void>) | undefined;
	readonly onCloseShift?: (() => void | Promise<void>) | undefined;
	readonly onOpenShift?: (() => void | Promise<void>) | undefined;
	readonly loadDashboard?: (() => Promise<unknown> | void) | undefined;
}

/**
 * useFinanceCashShift — Управление кассовой сменой, разменным фондом и сводкой кассы дня.
 */
const cashBoxResponseSchema = z.union([
	z.array(
		z
			.object({
				id: z.string(),
				type: z.string(),
				balanceRub: z.union([z.number(), z.string()]).nullable().optional(),
			})
			.passthrough(),
	),
	z.record(z.string(), z.unknown()),
]);

const cashShiftSnapshotSchema = z
	.object({
		hasOpenShift: z.boolean().optional(),
		shiftNumber: z.number().optional(),
		startingBalanceRub: z.number().optional(),
		expectedCashInDrawerRub: z.number().optional(),
		incomeCashRub: z.number().optional(),
		incomeElectronicRub: z.number().optional(),
		incomeSbpRub: z.number().optional(),
		advanceOffsetRub: z.number().optional(),
		returnTotalRub: z.number().optional(),
		insuranceTotalRub: z.number().optional(),
		netRevenueRub: z.number().optional(),
	})
	.passthrough();

export function useFinanceCashShift(params: UseFinanceCashShiftParams) {
	const {
		activePayments,
		dashboard,
		paymentFiscalCashierName,
		onCashIn: propsOnCashIn,
		onCashOut: propsOnCashOut,
		onCloseShift: propsOnCloseShift,
		onOpenShift: propsOnOpenShift,
	} = params;
	const activeOrgId = resolveActiveClinicQueryOrgId();
	const activeBranchId = useAppStore((s) => s.activeClinicId) ?? "default";
	const scopeKey = `${activeOrgId}:${activeBranchId}`;
	const openStorageKey = buildCashShiftStorageKey("dente_cash_shift_open", activeOrgId, activeBranchId);
	const numberStorageKey = buildCashShiftStorageKey("dente_cash_shift_number", activeOrgId, activeBranchId);
	const deltaKopStorageKey = buildCashShiftStorageKey("dente_cash_shift_delta_kop", activeOrgId, activeBranchId);
	const deltaStorageKey = buildCashShiftStorageKey("dente_cash_shift_delta", activeOrgId, activeBranchId);
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);

	const [isShiftOpen, setIsShiftOpen] = useState<boolean>(() => readScopedShiftOpen(activeOrgId, activeBranchId));
	const [shiftNumber, setShiftNumber] = useState<number>(() => readScopedShiftNumber(activeOrgId, activeBranchId));
	const [manualCashDeltaRub, setManualCashDeltaRub] = useState<number>(() => readScopedCashDeltaRub(activeOrgId, activeBranchId));
	const [serverCashBoxBalanceRub, setServerCashBoxBalanceRub] = useState<number | null>(null);
	const [serverShiftSnapshot, setServerShiftSnapshot] = useState<{
		hasOpenShift: boolean;
		startingBalanceRub: number;
		expectedCashInDrawerRub: number;
		incomeCashRub: number;
		incomeElectronicRub: number;
		incomeSbpRub: number;
		advanceOffsetRub: number;
		returnTotalRub: number;
		insuranceTotalRub: number;
		netRevenueRub: number;
	} | null>(null);
	const [isLocalBalanceFallback, setIsLocalBalanceFallback] = useState<boolean>(false);

	const prevScopeKeyRef = useRef<string>(scopeKey);
	const activeScopeRef = useRef<string>(scopeKey);
	activeScopeRef.current = scopeKey;
	useEffect(() => {
		if (prevScopeKeyRef.current === scopeKey) return;
		prevScopeKeyRef.current = scopeKey;
		setIsShiftOpen(readScopedShiftOpen(activeOrgId, activeBranchId));
		setShiftNumber(readScopedShiftNumber(activeOrgId, activeBranchId));
		setManualCashDeltaRub(readScopedCashDeltaRub(activeOrgId, activeBranchId));
		setServerCashBoxBalanceRub(null);
		setServerShiftSnapshot(null);
		setIsLocalBalanceFallback(false);
	}, [scopeKey, activeOrgId, activeBranchId]);

	const cashBoxQuery = useClinicQuery({
		queryKey: clinicQueryKeys.billing.cashShift(activeOrgId, `${activeBranchId}:cash-box`),
		responseFn: ({ signal, headers }) =>
			fetchCashBoxesRawRequest({ clinicId: activeBranchId, signal, headers }),
		responseSchema: cashBoxResponseSchema,
		enabled: typeof window !== "undefined",
		staleTime: 15_000,
		errorTitle: "Ошибка чтения остатка кассы",
	});

	const shiftQuery = useClinicQuery({
		queryKey: clinicQueryKeys.billing.cashShift(activeOrgId, `${activeBranchId}:shift`),
		responseFn: ({ signal, headers }) =>
			fetchCashboxShiftRawRequest({ clinicId: activeBranchId, signal, headers }),
		responseSchema: cashShiftSnapshotSchema,
		enabled: typeof window !== "undefined",
		staleTime: 15_000,
		errorTitle: "Ошибка чтения статуса кассовой смены",
	});

	const refetchCashBox = cashBoxQuery.refetch;
	const refetchShift = shiftQuery.refetch;

	useEffect(() => {
		if (activeScopeRef.current !== scopeKey) return;
		if (cashBoxQuery.isError) {
			clientLogger.warn("[useFinanceCashShift] Server cashbox returned error", cashBoxQuery.error, { module: "Finance" });
			setIsLocalBalanceFallback(true);
			return;
		}
		if (cashBoxQuery.isFetching && cashBoxQuery.dataUpdatedAt === 0) return;
		const payload = cashBoxQuery.data;
		if (!payload) return;
		const rawList = Array.isArray(payload)
			? payload
			: Array.isArray(Reflect.get(payload, "data"))
				? (Reflect.get(payload, "data") as unknown[])
				: [];
		const boxes = rawList.filter(
			(item): item is ServerCashBoxItem =>
				typeof item === "object" &&
				item !== null &&
				typeof Reflect.get(item, "id") === "string" &&
				typeof Reflect.get(item, "type") === "string",
		);
		const deskBox = boxes.find((b) => b.type === "main" || b.type === "cash_desk");
		if (deskBox && deskBox.balanceRub !== undefined && deskBox.balanceRub !== null) {
			const parsed = Number(deskBox.balanceRub);
			if (Number.isFinite(parsed)) {
				setServerCashBoxBalanceRub(parsed);
				setIsLocalBalanceFallback(false);
			}
		}
	}, [cashBoxQuery.data, cashBoxQuery.isError, cashBoxQuery.error, cashBoxQuery.isFetching, cashBoxQuery.dataUpdatedAt, scopeKey]);

	useEffect(() => {
		if (activeScopeRef.current !== scopeKey) return;
		if (shiftQuery.isFetching && shiftQuery.dataUpdatedAt === 0) return;
		const shiftObj = shiftQuery.data;
		if (!shiftObj) return;
		const openOnServer = shiftObj.hasOpenShift === true;
		setIsShiftOpen(openOnServer);
		safeLocalStorageSetItem(openStorageKey, openOnServer ? "true" : "false");
		if (openOnServer) {
			const parsedShiftNumber = readNumericField(shiftObj, "shiftNumber");
			if (parsedShiftNumber > 0) {
				setShiftNumber(parsedShiftNumber);
				safeLocalStorageSetItem(numberStorageKey, String(parsedShiftNumber));
			}
			setServerShiftSnapshot({
				hasOpenShift: true,
				startingBalanceRub: readNumericField(shiftObj, "startingBalanceRub"),
				expectedCashInDrawerRub: readNumericField(shiftObj, "expectedCashInDrawerRub"),
				incomeCashRub: readNumericField(shiftObj, "incomeCashRub"),
				incomeElectronicRub: readNumericField(shiftObj, "incomeElectronicRub"),
				incomeSbpRub: readNumericField(shiftObj, "incomeSbpRub"),
				advanceOffsetRub: readNumericField(shiftObj, "advanceOffsetRub"),
				returnTotalRub: readNumericField(shiftObj, "returnTotalRub"),
				insuranceTotalRub: readNumericField(shiftObj, "insuranceTotalRub"),
				netRevenueRub: readNumericField(shiftObj, "netRevenueRub"),
			});
		} else {
			setServerShiftSnapshot({
				hasOpenShift: false,
				startingBalanceRub: 0,
				expectedCashInDrawerRub: 0,
				incomeCashRub: 0,
				incomeElectronicRub: 0,
				incomeSbpRub: 0,
				advanceOffsetRub: 0,
				returnTotalRub: 0,
				insuranceTotalRub: 0,
				netRevenueRub: 0,
			});
		}
	}, [shiftQuery.data, shiftQuery.isFetching, shiftQuery.dataUpdatedAt, openStorageKey, numberStorageKey, scopeKey]);

	const fetchServerCashBoxBalance = useCallback(async () => {
		await Promise.all([refetchCashBox(), refetchShift()]);
	}, [refetchCashBox, refetchShift]);

	useEffect(() => {
		const handleRefresh = () => {
			void fetchServerCashBoxBalance();
		};
		const unsubClinicEv_0 = onClinicEvent("cashbox:refresh", () => { handleRefresh(); });
		return () => {
			unsubClinicEv_0();
		};
	}, [fetchServerCashBoxBalance]);

	const todayKey = useMemo(() => localDayKey(new Date()) ?? "", []);
	const cashDayTotals = useMemo(() => {
		const sourcePayments =
			dashboard?.payments && dashboard.payments.length > 0
				? dashboard.payments
				: activePayments ?? [];
		return summarizeCashDay(sourcePayments, todayKey);
	}, [dashboard?.payments, activePayments, todayKey]);

	const cashInDrawerRub = useMemo(() => {
		if (serverShiftSnapshot?.hasOpenShift) {
			return Math.max(0, serverShiftSnapshot.expectedCashInDrawerRub);
		}
		if (serverCashBoxBalanceRub !== null && Number.isFinite(serverCashBoxBalanceRub)) {
			return Math.max(0, serverCashBoxBalanceRub);
		}
		return Math.max(
			0,
			kopecksToRubles(rublesToKopecks(cashDayTotals?.cashRub ?? 0) + rublesToKopecks(manualCashDeltaRub)),
		);
	}, [serverShiftSnapshot, serverCashBoxBalanceRub, cashDayTotals?.cashRub, manualCashDeltaRub]);
	const cardSumRub = serverShiftSnapshot?.hasOpenShift ? serverShiftSnapshot.incomeElectronicRub : (cashDayTotals?.cardRub ?? 0);
	const sbpSumRub = serverShiftSnapshot?.hasOpenShift ? serverShiftSnapshot.incomeSbpRub : (cashDayTotals?.sbpRub ?? 0);
	const advanceOffsetRub = serverShiftSnapshot?.hasOpenShift ? serverShiftSnapshot.advanceOffsetRub : (cashDayTotals?.advanceRub ?? 0);
	const returnTotalRub = serverShiftSnapshot?.returnTotalRub ?? 0;
	const insuranceTotalRub = serverShiftSnapshot?.insuranceTotalRub ?? 0;
	const netRevenueRub = serverShiftSnapshot?.netRevenueRub;
	const startingBalanceRub = serverShiftSnapshot?.startingBalanceRub ?? 0;

	const handleOpenShift = useCallback(async () => {
		const capturedScopeKey = activeScopeRef.current;
		let serverShiftNumber: number | undefined;
		if (propsOnOpenShift) {
			await propsOnOpenShift();
		} else {
			try {
				const openRes = await openCashboxShiftRequest({
					cashierFullName: paymentFiscalCashierName?.trim() || undefined,
					openedAt: new Date().toISOString(),
				});
				if (!openRes.ok) {
					const errMsg = await extractShiftMutationErrorMessage(openRes, "Не удалось открыть смену");
					throw new Error(errMsg);
				}
				const openResponse: unknown = await openRes.json();
				if (openResponse && typeof openResponse === "object") {
					const directNum = readNumericField(openResponse, "shiftNumber");
					const nested = Reflect.get(openResponse, "data");
					const nestedNum = nested && typeof nested === "object" ? readNumericField(nested, "shiftNumber") : 0;
					const resolvedNum = directNum > 0 ? directNum : nestedNum > 0 ? nestedNum : 0;
					if (resolvedNum > 0) {
						serverShiftNumber = resolvedNum;
					}
				}
			} catch (err: unknown) {
				clientLogger.warn("[useFinanceCashShift] Failed to open shift", err, { module: "Finance" });
				showToast(err instanceof Error ? err.message : "Не удалось открыть смену", "error");
				return;
			}
		}
		if (activeScopeRef.current !== capturedScopeKey) return;
		setIsShiftOpen(true);
		safeLocalStorageSetItem(openStorageKey, "true");
		if (serverShiftNumber !== undefined) {
			setShiftNumber(serverShiftNumber);
			safeLocalStorageSetItem(numberStorageKey, String(serverShiftNumber));
		}
		void invalidateDomains(["billing", "invoices"]);
		void fetchServerCashBoxBalance();
	}, [propsOnOpenShift, paymentFiscalCashierName, openStorageKey, numberStorageKey, invalidateDomains, fetchServerCashBoxBalance]);

	const handleCloseShift = useCallback(async () => {
		const capturedScopeKey = activeScopeRef.current;
		if (propsOnCloseShift) {
			await propsOnCloseShift();
		} else {
			try {
				const rawClinicTz = dashboard?.clinicSettings?.profile?.timezone?.trim();
				const resolvedTz = rawClinicTz && isValidIanaTimeZone(rawClinicTz) ? rawClinicTz : DEFAULT_CLINIC_TIMEZONE;
				const localDateCompact = getClinicTodayYmd(resolvedTz).replaceAll("-", "");
				const zNumber = `Z-${localDateCompact}-${shiftNumber}`;
				const closeRes = await closeCashboxShiftRequest({
					cashierFullName: paymentFiscalCashierName || undefined,
					zReportNumber: zNumber,
					shiftNumber,
					closedAt: new Date().toISOString(),
				});
				if (!closeRes.ok) {
					const errMsg = await extractShiftMutationErrorMessage(closeRes, "Не удалось закрыть смену");
					throw new Error(errMsg);
				}
			} catch (err: unknown) {
				clientLogger.warn("[useFinanceCashShift] Failed to close shift", err, { module: "Finance" });
				showToast(err instanceof Error ? err.message : "Не удалось закрыть смену", "error");
				return;
			}
		}
		if (activeScopeRef.current !== capturedScopeKey) return;
		setIsShiftOpen(false);
		safeLocalStorageSetItem(openStorageKey, "false");
		setManualCashDeltaRub(0);
		setServerCashBoxBalanceRub(null);
		setServerShiftSnapshot(null);
		safeLocalStorageRemoveItem(deltaStorageKey);
		safeLocalStorageRemoveItem(deltaKopStorageKey);
		void invalidateDomains(["billing", "invoices"]);
		void fetchServerCashBoxBalance();
	}, [propsOnCloseShift, paymentFiscalCashierName, shiftNumber, openStorageKey, deltaStorageKey, deltaKopStorageKey, invalidateDomains, fetchServerCashBoxBalance, dashboard?.clinicSettings?.profile?.timezone]);

	const handleCashIn = useCallback(
		async (amountRub: number, basis: string, typeAlias?: string) => {
			const capturedScopeKey = activeScopeRef.current;
			if (propsOnCashIn) {
				await propsOnCashIn(amountRub, basis, typeAlias);
			} else {
				try {
					await introduceCashToCashboxApi({
						amountRub,
						reasonText: basis || "Служебное внесение разменного фонда",
						typeAlias,
						cashierFullName: paymentFiscalCashierName || undefined,
					});
				} catch (err: unknown) {
					clientLogger.warn("[useFinanceCashShift] Failed cash introduction", err, { module: "Finance" });
					showToast(err instanceof Error ? err.message : "Ошибка внесения наличных", "error");
					throw err;
				}
			}
			if (activeScopeRef.current !== capturedScopeKey) return;
			setManualCashDeltaRub((prev) => {
				const nextKop = rublesToKopecks(prev) + rublesToKopecks(amountRub);
				const next = kopecksToRubles(nextKop);
				safeLocalStorageSetItem(deltaKopStorageKey, String(nextKop));
				return next;
			});
			void invalidateDomains(["billing"]);
			void fetchServerCashBoxBalance();
		},
		[propsOnCashIn, paymentFiscalCashierName, deltaKopStorageKey, invalidateDomains, fetchServerCashBoxBalance],
	);

	const handleCashOut = useCallback(
		async (
			amountRub: number,
			basis: string,
			recipientFio?: string,
			typeAlias?: string,
		) => {
			const capturedScopeKey = activeScopeRef.current;
			if (propsOnCashOut) {
				await propsOnCashOut(amountRub, basis, recipientFio, typeAlias);
			} else {
				try {
					await withdrawCashFromCashboxApi({
						amountRub,
						reasonText:
							basis ||
							(recipientFio
								? `Инкассация: ${recipientFio}`
								: "Служебное изъятие наличных средств"),
						recipientFio,
						typeAlias,
						cashierFullName: paymentFiscalCashierName || undefined,
					});
				} catch (err: unknown) {
					clientLogger.warn("[useFinanceCashShift] Failed cash withdrawal", err, { module: "Finance" });
					showToast(err instanceof Error ? err.message : "Ошибка изъятия наличных", "error");
					throw err;
				}
			}
			if (activeScopeRef.current !== capturedScopeKey) return;
			setManualCashDeltaRub((prev) => {
				const nextKop = rublesToKopecks(prev) - rublesToKopecks(amountRub);
				const next = kopecksToRubles(nextKop);
				safeLocalStorageSetItem(deltaKopStorageKey, String(nextKop));
				return next;
			});
			void invalidateDomains(["billing"]);
			void fetchServerCashBoxBalance();
		},
		[propsOnCashOut, paymentFiscalCashierName, deltaKopStorageKey, invalidateDomains, fetchServerCashBoxBalance],
	);

	const handlePrintXReport = useCallback(async () => {
		try {
			await printFiscalXReportApi(
				paymentFiscalCashierName?.trim() || undefined,
				shiftNumber,
			);
		} catch (err: unknown) {
			clientLogger.warn("[useFinanceCashShift] Failed X-report", err, { module: "Finance" });
			showToast(err instanceof Error ? err.message : "Ошибка формирования X-отчёта", "error");
		}
	}, [paymentFiscalCashierName, shiftNumber]);

	return {
		advanceOffsetRub,
		cardSumRub,
		cashDayTotals,
		cashInDrawerRub,
		handleCashIn,
		handleCashOut,
		handleCloseShift,
		handleOpenShift,
		handlePrintXReport,
		insuranceTotalRub,
		isLocalBalanceFallback,
		isServerBalanceOffline: isLocalBalanceFallback,
		isShiftOpen,
		netRevenueRub,
		returnTotalRub,
		sbpSumRub,
		shiftNumber,
		startingBalanceRub,
	};
}
