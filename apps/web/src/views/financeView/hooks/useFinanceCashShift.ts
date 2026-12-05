import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import type { Dashboard, Payment } from "@dental/shared";
import { rublesToKopecks, kopecksToRubles } from "@dental/shared";
import {
	clinicQueryKeys,
	resolveActiveClinicQueryOrgId,
	useClinicDomainInvalidation,
	useClinicMutation,
	useClinicQuery,
} from "../../../lib/query/index";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../../components/GlobalToast";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
	safeLocalStorageRemoveItem,
} from "../../../lib/safeLocalStorage";
import { localDayKey, summarizeCashDay } from "../../../components/finance/cashDaySummary";
import { onClinicEvent } from "../../../lib/clinicEventBus";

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
	const invalidateDomains = useClinicDomainInvalidation(activeOrgId);
	const shiftGenericSchema = z.record(z.string(), z.unknown());

	const openShiftMutation = useClinicMutation<Record<string, unknown>, z.infer<typeof shiftGenericSchema>>({
		endpoint: "/api/cashbox/shift/open",
		method: "POST",
		responseSchema: shiftGenericSchema,
		invalidates: () => [clinicQueryKeys.billing.all(activeOrgId), clinicQueryKeys.invoices.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Не удалось открыть смену",
	});
	const closeShiftMutation = useClinicMutation<Record<string, unknown>, z.infer<typeof shiftGenericSchema>>({
		endpoint: "/api/cashbox/shift/close",
		method: "POST",
		responseSchema: shiftGenericSchema,
		invalidates: () => [clinicQueryKeys.billing.all(activeOrgId), clinicQueryKeys.invoices.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Не удалось закрыть смену",
	});
	const cashIntroductionMutation = useClinicMutation<Record<string, unknown>, z.infer<typeof shiftGenericSchema>>({
		endpoint: "/api/cash/cash-introduction",
		method: "POST",
		responseSchema: shiftGenericSchema,
		invalidates: () => [clinicQueryKeys.billing.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка внесения наличных",
	});
	const cashWithdrawalMutation = useClinicMutation<Record<string, unknown>, z.infer<typeof shiftGenericSchema>>({
		endpoint: "/api/cash/cash-withdrawal",
		method: "POST",
		responseSchema: shiftGenericSchema,
		invalidates: () => [clinicQueryKeys.billing.all(activeOrgId)],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка изъятия наличных",
	});
	const xReportMutation = useClinicMutation<Record<string, unknown>, z.infer<typeof shiftGenericSchema>>({
		endpoint: "/api/fiscal/x-report",
		method: "POST",
		responseSchema: shiftGenericSchema,
		invalidates: () => [],
		offlinePolicy: "online_only_with_retry_toast",
		errorTitle: "Ошибка формирования X-отчёта",
	});

	const [isShiftOpen, setIsShiftOpen] = useState<boolean>(() => {
		const saved = safeLocalStorageGetItem("dente_cash_shift_open");
		return saved === "true";
	});
	const [shiftNumber, setShiftNumber] = useState<number>(() => {
		const saved = safeLocalStorageGetItem("dente_cash_shift_number");
		const parsed = saved ? Number.parseInt(saved, 10) : 1;
		return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
	});
	const [manualCashDeltaRub, setManualCashDeltaRub] = useState<number>(() => {
		const savedKop = safeLocalStorageGetItem("dente_cash_shift_delta_kop");
		if (savedKop) {
			const parsed = Number.parseInt(savedKop, 10);
			if (Number.isFinite(parsed)) return kopecksToRubles(parsed);
		}
		const saved = safeLocalStorageGetItem("dente_cash_shift_delta");
		return saved ? kopecksToRubles(rublesToKopecks(Number(saved) || 0)) : 0;
	});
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

	const cashBoxQuery = useClinicQuery({
		queryKey: clinicQueryKeys.billing.cashShift(activeOrgId, "cash-box"),
		endpoint: "/api/cash/cash-box",
		responseSchema: cashBoxResponseSchema,
		enabled: typeof window !== "undefined",
		staleTime: 15_000,
		errorTitle: "Ошибка чтения остатка кассы",
	});

	const shiftQuery = useClinicQuery({
		queryKey: clinicQueryKeys.billing.cashShift(activeOrgId, "shift"),
		endpoint: "/api/cashbox/shift",
		responseSchema: cashShiftSnapshotSchema,
		enabled: typeof window !== "undefined",
		staleTime: 15_000,
		errorTitle: "Ошибка чтения статуса кассовой смены",
	});

	const refetchCashBox = cashBoxQuery.refetch;
	const refetchShift = shiftQuery.refetch;

	useEffect(() => {
		if (cashBoxQuery.isError) {
			clientLogger.warn("[useFinanceCashShift] Server cashbox returned error", cashBoxQuery.error, { module: "Finance" });
			setIsLocalBalanceFallback(true);
			return;
		}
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
	}, [cashBoxQuery.data, cashBoxQuery.isError, cashBoxQuery.error]);

	useEffect(() => {
		const shiftObj = shiftQuery.data;
		if (!shiftObj) return;
		const openOnServer = shiftObj.hasOpenShift === true;
		setIsShiftOpen(openOnServer);
		safeLocalStorageSetItem("dente_cash_shift_open", openOnServer ? "true" : "false");
		if (openOnServer) {
			const parsedShiftNumber = readNumericField(shiftObj, "shiftNumber");
			if (parsedShiftNumber > 0) {
				setShiftNumber(parsedShiftNumber);
				safeLocalStorageSetItem("dente_cash_shift_number", String(parsedShiftNumber));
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
	}, [shiftQuery.data]);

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
		if (propsOnOpenShift) {
			await propsOnOpenShift();
		} else {
			try {
				await openShiftMutation.mutateAsync({
					cashierFullName: paymentFiscalCashierName || undefined,
					openedAt: new Date().toISOString(),
				});
			} catch (err: unknown) {
				clientLogger.warn("[useFinanceCashShift] Failed to open shift", err, { module: "Finance" });
				showToast(err instanceof Error ? err.message : "Не удалось открыть смену", "error");
				return;
			}
		}
		setIsShiftOpen(true);
		safeLocalStorageSetItem("dente_cash_shift_open", "true");
		const nextShift = shiftNumber + 1;
		setShiftNumber(nextShift);
		safeLocalStorageSetItem("dente_cash_shift_number", String(nextShift));
		void invalidateDomains(["billing", "invoices"]);
		void fetchServerCashBoxBalance();
	}, [propsOnOpenShift, openShiftMutation, paymentFiscalCashierName, shiftNumber, invalidateDomains, fetchServerCashBoxBalance]);

	const handleCloseShift = useCallback(async () => {
		if (propsOnCloseShift) {
			await propsOnCloseShift();
		} else {
			try {
				const now = new Date();
				const localDateCompact = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
				const zNumber = `Z-${localDateCompact}-${shiftNumber}`;
				await closeShiftMutation.mutateAsync({
					cashierFullName: paymentFiscalCashierName || undefined,
					zReportNumber: zNumber,
					shiftNumber,
					closedAt: new Date().toISOString(),
				});
			} catch (err: unknown) {
				clientLogger.warn("[useFinanceCashShift] Failed to close shift", err, { module: "Finance" });
				showToast(err instanceof Error ? err.message : "Не удалось закрыть смену", "error");
				return;
			}
		}
		setIsShiftOpen(false);
		safeLocalStorageSetItem("dente_cash_shift_open", "false");
		setManualCashDeltaRub(0);
		setServerCashBoxBalanceRub(null);
		setServerShiftSnapshot(null);
		safeLocalStorageRemoveItem("dente_cash_shift_delta");
		safeLocalStorageRemoveItem("dente_cash_shift_delta_kop");
		void invalidateDomains(["billing", "invoices"]);
		void fetchServerCashBoxBalance();
	}, [propsOnCloseShift, closeShiftMutation, paymentFiscalCashierName, shiftNumber, invalidateDomains, fetchServerCashBoxBalance]);

	const handleCashIn = useCallback(
		async (amountRub: number, basis: string, typeAlias?: string) => {
			if (propsOnCashIn) {
				await propsOnCashIn(amountRub, basis, typeAlias);
			} else {
				await cashIntroductionMutation.mutateAsync({
					amountRub,
					reasonText: basis || "Служебное внесение разменного фонда",
					typeAlias,
					cashierFullName: paymentFiscalCashierName || undefined,
				});
			}
			setManualCashDeltaRub((prev) => {
				const nextKop = rublesToKopecks(prev) + rublesToKopecks(amountRub);
				const next = kopecksToRubles(nextKop);
				safeLocalStorageSetItem("dente_cash_shift_delta_kop", String(nextKop));
				return next;
			});
			void invalidateDomains(["billing"]);
			void fetchServerCashBoxBalance();
		},
		[propsOnCashIn, cashIntroductionMutation, paymentFiscalCashierName, invalidateDomains, fetchServerCashBoxBalance],
	);

	const handleCashOut = useCallback(
		async (
			amountRub: number,
			basis: string,
			recipientFio?: string,
			typeAlias?: string,
		) => {
			if (propsOnCashOut) {
				await propsOnCashOut(amountRub, basis, recipientFio, typeAlias);
			} else {
				await cashWithdrawalMutation.mutateAsync({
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
			}
			setManualCashDeltaRub((prev) => {
				const nextKop = rublesToKopecks(prev) - rublesToKopecks(amountRub);
				const next = kopecksToRubles(nextKop);
				safeLocalStorageSetItem("dente_cash_shift_delta_kop", String(nextKop));
				return next;
			});
			void invalidateDomains(["billing"]);
			void fetchServerCashBoxBalance();
		},
		[propsOnCashOut, cashWithdrawalMutation, paymentFiscalCashierName, invalidateDomains, fetchServerCashBoxBalance],
	);

	const handlePrintXReport = useCallback(async () => {
		try {
			await xReportMutation.mutateAsync({
				cashierFullName: paymentFiscalCashierName || undefined,
				shiftNumber,
			});
		} catch (err: unknown) {
			clientLogger.warn("[useFinanceCashShift] Failed X-report", err, { module: "Finance" });
			showToast(err instanceof Error ? err.message : "Ошибка формирования X-отчёта", "error");
		}
	}, [xReportMutation, paymentFiscalCashierName, shiftNumber]);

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
