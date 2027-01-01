/**
 * useCashRegisterStudioState.ts — Состояние кассовой студии (DENTE CRM).
 * Строгий расчёт в целых копейках BigInt, реальные настройки ККТ/ОФД, Zero-Leak Draft (Мандаты 8e, 8bm, 8zq).
 */

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { generateUuidV7, kopecksToRubles, calculatePercentDiscountKopecks, rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import { requireSafeKopecksNumber } from "../../../utils/strictNumberParsing.js";
import { showToast } from "../../GlobalToast.js";
import { copyToClinicClipboard } from "../../ui/CopyableValue.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { fetchCashboxShiftRawRequest, fetchPatientBalanceApi } from "../../../services/cashboxApi.js";
import { fetchInvoicesKeysetPage } from "../../../lib/query/useInvoicesQuery.js";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import {
	type CashboxTenderType,
	type ClientPayerType,
	type CashRegisterStudioTab,
	type FiscalTapeOperationItem,
	OFD_UNCONFIGURED_LABEL,
	KKT_UNCONFIGURED_LABEL,
	resolveOfdDisplayName,
	formatMinorUnitsForInput,
	toKopecksBigInt,
	rubToKopecks,
	calculateExactCashChangeKopecks,
	generateFiscalTapeText,
} from "../cashRegisterCatalogData.js";
import type { CashRegisterStudioModalProps } from "../CashRegisterStudioModal.js";
import type { SbpPaymentSuccessResult } from "../../billing/sbp/sbpTypes.js";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus.js";
import { extractStaffTokenClaims } from "../../../lib/denteRequestHeaders.js";
import { readDenteStaffToken } from "../../../lib/safeLocalStorage.js";
import {
	CashRegisterNetworkError,
	isCashRegisterNetworkFailure,
	fetchClinicFiscalMeta,
	fetchCashRecentOperations,
	queuePaymentOfflineFallback,
	submitInstallmentContractApi,
	submitCashboxPaymentApi,
	toggleCashboxShiftApi,
	printFiscalXReportApi,
	buildPaymentPayload,
} from "./cashRegisterApi.js";

export interface AppliedDmsSplitKopecks {
	readonly totalDueKopecks: bigint;
	readonly dmsKopecks: bigint;
	readonly patientKopecks: bigint;
	readonly insurerName?: string | undefined;
	readonly letterNumber?: string | undefined;
	readonly letterId?: string | undefined;
}

// Соответствует server permission: "settings.read" (clinicProfileRoutes.ts:89-91, permissionMatrix.ts).
const CLINIC_FISCAL_READ_ROLES = new Set<string>([
	"owner",
	"director",
	"admin",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"senior_nurse",
	"system_admin",
]);

function canFetchClinicFiscalMeta(): boolean {
	const role = extractStaffTokenClaims(readDenteStaffToken()).role;
	if (!role) return true;
	return CLINIC_FISCAL_READ_ROLES.has(role);
}

function parseKopeckBigIntField(rec: Record<string, unknown>, key: string): bigint | undefined {
	const value = rec[key];
	if (typeof value === "bigint") return value >= 0n ? value : 0n;
	if (typeof value === "number" && Number.isFinite(value)) {
		return value > 0 ? BigInt(Math.round(value)) : 0n;
	}
	if (typeof value === "string" && /^\d+$/.test(value.trim())) {
		return BigInt(value.trim());
	}
	return undefined;
}

function parseRubFieldAsKopecks(rec: Record<string, unknown>, key: string): bigint | undefined {
	const value = rec[key];
	if (typeof value === "number" && Number.isFinite(value)) {
		return value > 0 ? BigInt(rublesToKopecks(value)) : 0n;
	}
	return undefined;
}

export function computePastDebtKopecksFromInvoices(
	rawPayload: unknown,
	exclude?: {
		readonly currentInvoiceId?: string | undefined;
		readonly currentVisitId?: string | undefined;
	},
): bigint {
	const unwrapped = unwrapApiEnvelope(rawPayload);
	const candidates: unknown = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.invoices)
			? unwrapped.invoices
			: isPlainRecord(rawPayload) && Array.isArray(rawPayload.invoices)
				? rawPayload.invoices
				: isPlainRecord(rawPayload) && Array.isArray(rawPayload.data)
					? rawPayload.data
					: [];

	if (!Array.isArray(candidates)) return 0n;

	const excludedInvoiceId = exclude?.currentInvoiceId?.trim();
	const excludedVisitId = exclude?.currentVisitId?.trim();
	let totalDebtKopecks = 0n;

	for (const entry of candidates) {
		if (!isPlainRecord(entry)) continue;
		const id = typeof entry.id === "string" ? entry.id.trim() : "";
		if (excludedInvoiceId && id === excludedInvoiceId) continue;

		const visitId = typeof entry.visitId === "string" ? entry.visitId.trim() : "";
		if (!excludedInvoiceId && excludedVisitId && visitId === excludedVisitId) continue;

		const status = typeof entry.status === "string" ? entry.status.trim() : "";
		if (status && status !== "issued" && status !== "partially_paid") {
			continue;
		}

		const remainingKop = parseKopeckBigIntField(entry, "remainingAmountKopecks");
		if (remainingKop !== undefined) {
			totalDebtKopecks += remainingKop;
			continue;
		}

		const totalKop = parseKopeckBigIntField(entry, "totalAmountKopecks");
		if (totalKop !== undefined) {
			const paidKop = parseKopeckBigIntField(entry, "paidAmountKopecks") ?? 0n;
			totalDebtKopecks += totalKop > paidKop ? totalKop - paidKop : 0n;
			continue;
		}

		const remainingRubKop = parseRubFieldAsKopecks(entry, "remainingAmountRub");
		if (remainingRubKop !== undefined) {
			totalDebtKopecks += remainingRubKop;
			continue;
		}

		const totalRubKop = parseRubFieldAsKopecks(entry, "totalAmountRub");
		if (totalRubKop !== undefined) {
			const paidRubKop = parseRubFieldAsKopecks(entry, "paidAmountRub") ?? 0n;
			totalDebtKopecks += totalRubKop > paidRubKop ? totalRubKop - paidRubKop : 0n;
		}
	}

	return totalDebtKopecks;
}

export async function fetchPatientPastDebtKopecks(
	patientId: string,
	options?: {
		readonly currentInvoiceId?: string | undefined;
		readonly currentVisitId?: string | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly fetchFn?: typeof fetch | undefined;
	},
): Promise<bigint> {
	const trimmedPatientId = patientId.trim();
	if (!trimmedPatientId || trimmedPatientId === "pat-walkin") {
		return 0n;
	}
	if (!options?.fetchFn && typeof fetch !== "function") {
		return 0n;
	}

	const payload = await fetchInvoicesKeysetPage({
		patientId: trimmedPatientId,
		status: "pending",
		limit: 100,
		...(options?.fetchFn ? { fetchFn: options.fetchFn } : {}),
	});
	return computePastDebtKopecksFromInvoices(payload, {
		currentInvoiceId: options?.currentInvoiceId,
		currentVisitId: options?.currentVisitId,
	});
}

export function usePatientPastDebtKopecks(params: {
	readonly patientId?: string | undefined;
	readonly currentInvoiceId?: string | undefined;
	readonly currentVisitId?: string | undefined;
	readonly explicitPastDebtKopecks?: bigint | undefined;
	readonly enabled?: boolean | undefined;
	readonly fetchFn?: typeof fetch | undefined;
}): bigint {
	const {
		patientId,
		currentInvoiceId,
		currentVisitId,
		explicitPastDebtKopecks,
		enabled = true,
		fetchFn,
	} = params;

	const [loadedDebt, setLoadedDebt] = useState<{
		readonly key: string;
		readonly debtKopecks: bigint;
	} | null>(null);

	const lookupKey = `${patientId ?? ""}:${currentInvoiceId ?? ""}:${currentVisitId ?? ""}`;

	useEffect(() => {
		if (
			explicitPastDebtKopecks !== undefined ||
			!enabled ||
			!patientId ||
			patientId === "pat-walkin" ||
			(!fetchFn && typeof fetch !== "function")
		) {
			return;
		}
		const controller = new AbortController();
		void fetchPatientPastDebtKopecks(patientId, {
			currentInvoiceId,
			currentVisitId,
			signal: controller.signal,
			fetchFn,
		})
			.then((debtKopecks) => {
				if (controller.signal.aborted) return;
				setLoadedDebt({ key: lookupKey, debtKopecks });
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useCashRegisterStudioState] Не удалось загрузить прошлый долг пациента", err, {
					module: "Cashbox",
				});
			});
		return () => {
			controller.abort();
		};
	}, [
		explicitPastDebtKopecks,
		enabled,
		patientId,
		currentInvoiceId,
		currentVisitId,
		lookupKey,
		fetchFn,
	]);

	if (explicitPastDebtKopecks !== undefined) {
		return explicitPastDebtKopecks > 0n ? explicitPastDebtKopecks : 0n;
	}
	if (loadedDebt && loadedDebt.key === lookupKey) {
		return loadedDebt.debtKopecks;
	}
	return 0n;
}

export function useCashRegisterStudioState(props: CashRegisterStudioModalProps) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = clinicLocale.currencyCode;
	const effectiveLocale = clinicLocale.staffUiLocale;
	const moneyOpts = useMemo(
		() => ({ currencyCode: effectiveCurrency, locale: effectiveLocale }),
		[effectiveCurrency, effectiveLocale],
	);
	const moneyOptsRef = useRef(moneyOpts);
	moneyOptsRef.current = moneyOpts;
	const zeroLabel = formatMinorDisplayMoney(0n, { ...moneyOpts, trimWholeFraction: true });
	const {
		isOpen, initialTab = "checkout", mode = "studio", shiftNumber = 1,
		cashierFullName = "", clinicLegalName, kktRegNumber: propKktRegNumber,
		ofdName: propOfdName, isShiftOpen: propIsShiftOpen,
		netRevenueKopecks: propNetRevenueKopecks,
		cashInDrawerKopecks: propCashDrawerKopecks,
		cardSumKopecks: propCardSumKopecks,
		sbpSumKopecks: propSbpSumKopecks,
		advanceOffsetKopecks: propAdvanceSumKopecks,
		patientDepositKopecks: propPatientDepositKopecks,
		patientFamilyBalanceKopecks: propPatientFamilyBalanceKopecks,
		totalDueKopecks: propTotalDueKopecks, amountKopecks: propAmountKopecks,
		initialWarranty100 = false, visitId: propVisitId, patientId: propPatientId,
		invoiceId: propInvoiceId, defaultMethod = "card", initialPaymentMethod,
		printFormat: initialPrintFormat = "tape_80mm", onClose,
	} = props;

	const rawBaseDueKopecks = useMemo(() => {
		if (propTotalDueKopecks !== undefined) return toKopecksBigInt(propTotalDueKopecks);
		if (propAmountKopecks !== undefined) return toKopecksBigInt(propAmountKopecks);
		return 0n;
	}, [propTotalDueKopecks, propAmountKopecks]);

	const initialCashDrawerKopecks = useMemo(() => toKopecksBigInt(propCashDrawerKopecks), [propCashDrawerKopecks]);
	const initialCardSumKopecks = useMemo(() => toKopecksBigInt(propCardSumKopecks), [propCardSumKopecks]);
	const initialSbpSumKopecks = useMemo(() => toKopecksBigInt(propSbpSumKopecks), [propSbpSumKopecks]);
	const initialAdvanceSumKopecks = useMemo(() => toKopecksBigInt(propAdvanceSumKopecks), [propAdvanceSumKopecks]);
	const [loadedPatientBalance, setLoadedPatientBalance] = useState<{
		readonly patientId: string;
		readonly personalAdvanceKopecks: bigint;
		readonly familyAvailableKopecks: bigint;
		readonly familyGroupId: string | null;
		readonly familyName: string | null;
	} | null>(null);
	const [balanceReloadNonce, setBalanceReloadNonce] = useState(0);

	const refreshPatientBalance = useCallback(() => {
		setBalanceReloadNonce((prev) => prev + 1);
	}, []);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function" || !propPatientId || propPatientId === "pat-walkin") return;
		if (
			balanceReloadNonce === 0 &&
			propPatientDepositKopecks !== undefined &&
			propPatientFamilyBalanceKopecks !== undefined
		) {
			return;
		}
		const controller = new AbortController();
		void fetchPatientBalanceApi(propPatientId, { signal: controller.signal })
			.then((balance) => {
				if (controller.signal.aborted) return;
				setLoadedPatientBalance({
					patientId: propPatientId,
					personalAdvanceKopecks: BigInt(balance.personalAdvanceKopecks),
					familyAvailableKopecks: BigInt(balance.familyWallet.availableToPatientKopecks),
					familyGroupId: balance.familyWallet.familyGroupId,
					familyName: balance.familyWallet.familyName,
				});
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useCashRegisterStudioState] Не удалось загрузить баланс аванса пациента", err, { module: "Cashbox" });
			});
		return () => {
			controller.abort();
		};
	}, [isOpen, propPatientId, propPatientDepositKopecks, propPatientFamilyBalanceKopecks, balanceReloadNonce]);

	const patientDepositKopecks = useMemo(
		() =>
			loadedPatientBalance && loadedPatientBalance.patientId === propPatientId
				? loadedPatientBalance.personalAdvanceKopecks
				: propPatientDepositKopecks !== undefined
					? toKopecksBigInt(propPatientDepositKopecks)
					: 0n,
		[propPatientDepositKopecks, loadedPatientBalance, propPatientId],
	);
	const patientFamilyBalanceKopecks = useMemo(
		() =>
			loadedPatientBalance && loadedPatientBalance.patientId === propPatientId
				? loadedPatientBalance.familyAvailableKopecks
				: propPatientFamilyBalanceKopecks !== undefined
					? toKopecksBigInt(propPatientFamilyBalanceKopecks)
					: 0n,
		[propPatientFamilyBalanceKopecks, loadedPatientBalance, propPatientId],
	);
	const patientFamilyGroupId =
		loadedPatientBalance && loadedPatientBalance.patientId === propPatientId
			? loadedPatientBalance.familyGroupId
			: null;
	const patientFamilyGroupName =
		loadedPatientBalance && loadedPatientBalance.patientId === propPatientId
			? loadedPatientBalance.familyName
			: null;

	const [clinicFiscalMeta, setClinicFiscalMeta] = useState<{ kktRegNumber: string; ofdName: string } | null>(null);
	const [fiscalMetaError, setFiscalMetaError] = useState<string | null>(null);

	const loadClinicFiscalMeta = useCallback(async (isCancelledRef?: { current: boolean }) => {
		if (typeof fetch !== "function" || (propKktRegNumber?.trim() && propOfdName?.trim())) return;
		setFiscalMetaError(null);
		if (!canFetchClinicFiscalMeta()) {
			if (!isCancelledRef?.current) {
				setClinicFiscalMeta({
					kktRegNumber: KKT_UNCONFIGURED_LABEL,
					ofdName: OFD_UNCONFIGURED_LABEL,
				});
			}
			return;
		}
		try {
			const meta = await fetchClinicFiscalMeta();
			if (!isCancelledRef?.current) setClinicFiscalMeta(meta);
		} catch (err: unknown) {
			if (isCancelledRef?.current) return;
			const msg = err instanceof Error && err.message.trim()
				? err.message
				: "Не удалось загрузить настройки ККТ и ОФД";
			clientLogger.warn("[useCashRegisterStudioState] Ошибка чтения настроек ККТ", err, { module: "Cashbox" });
			setClinicFiscalMeta(null);
			setFiscalMetaError(msg);
		}
	}, [propKktRegNumber, propOfdName]);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function" || (propKktRegNumber?.trim() && propOfdName?.trim())) return;
		const isCancelledRef = { current: false };
		void loadClinicFiscalMeta(isCancelledRef);
		return () => { isCancelledRef.current = true; };
	}, [isOpen, propKktRegNumber, propOfdName, loadClinicFiscalMeta]);

	const effectiveKktRegNumber =
		propKktRegNumber?.trim() ||
		clinicFiscalMeta?.kktRegNumber ||
		(fiscalMetaError ? "Ошибка загрузки ККТ" : KKT_UNCONFIGURED_LABEL);
	const effectiveOfdName = propOfdName?.trim()
		? resolveOfdDisplayName(propOfdName)
		: (clinicFiscalMeta?.ofdName || (fiscalMetaError ? "Ошибка загрузки ОФД" : OFD_UNCONFIGURED_LABEL));

	const [customBaseDueKopecks, setCustomBaseDueKopecks] = useState<bigint | null>(null);
	const [appliedDmsSplit, setAppliedDmsSplit] = useState<AppliedDmsSplitKopecks | null>(null);
	const baseDueKopecks = customBaseDueKopecks ?? rawBaseDueKopecks;

	const normalizedTab: CashRegisterStudioTab =
		mode === "shift" || initialTab === "shift" || initialTab === "reconciliation" || initialTab === "drawer"
			? "shift"
			: initialTab === "tape" || initialTab === "history"
				? "tape"
				: "checkout";

	const [activeTab, setActiveTab] = useState<CashRegisterStudioTab>(normalizedTab);
	const [liveShiftState, setLiveShiftState] = useState<{
		readonly isShiftOpen: boolean;
		readonly shiftNumber?: number | undefined;
	} | null>(null);
	const [isShiftActive, setIsShiftActive] = useState<boolean>(propIsShiftOpen ?? false);
	useEffect(() => {
		if (propIsShiftOpen !== undefined) {
			setIsShiftActive(propIsShiftOpen);
			return;
		}
		if (!isOpen || typeof fetch !== "function") return;
		const controller = new AbortController();
		void fetchCashboxShiftRawRequest({ signal: controller.signal })
			.then(async (res) => {
				if (!res.ok || controller.signal.aborted) return;
				const raw: unknown = await res.json();
				const unwrapped = unwrapApiEnvelope(raw);
				const snap = isPlainRecord(unwrapped) ? unwrapped : isPlainRecord(raw) ? raw : null;
				if (!snap || controller.signal.aborted) return;
				const openOnServer = snap.hasOpenShift === true;
				const serverShiftNumber =
					typeof snap.shiftNumber === "number" && Number.isFinite(snap.shiftNumber) && snap.shiftNumber > 0
						? snap.shiftNumber
						: undefined;
				setLiveShiftState({
					isShiftOpen: openOnServer,
					...(serverShiftNumber !== undefined ? { shiftNumber: serverShiftNumber } : {}),
				});
				setIsShiftActive(openOnServer);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[useCashRegisterStudioState] Не удалось проверить статус кассовой смены", err, {
					module: "Cashbox",
				});
			});
		return () => controller.abort();
	}, [isOpen, propIsShiftOpen]);
	const shiftStatusLoaded = propIsShiftOpen !== undefined || liveShiftState !== null;
	const effectiveShiftNumber = liveShiftState?.shiftNumber ?? shiftNumber;
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [isCopied, setIsCopied] = useState<boolean>(false);

	const initialMethod = initialPaymentMethod ?? defaultMethod;
	const [method, setMethod] = useState<CashboxTenderType>(initialMethod);
	const [isWarranty, setIsWarranty] = useState<boolean>(initialWarranty100);
	const [discountPercent, setDiscountPercent] = useState<number>(initialWarranty100 ? 100 : 0);
	const [payerType, setPayerType] = useState<ClientPayerType>("physical_person");
	const [buyerInn, setBuyerInn] = useState<string>("");
	const [cashReceivedKopecks, setCashReceivedKopecks] = useState<bigint>(baseDueKopecks);
	const [fiscalize, setFiscalize] = useState<boolean>(true);
	const [printFormat, setPrintFormat] = useState<string>(initialPrintFormat);
	const [countedCashInput, setCountedCashInput] = useState<string>(() => formatMinorUnitsForInput(initialCashDrawerKopecks, effectiveCurrency));
	const [installmentMonths, setInstallmentMonths] = useState<3 | 6 | 12>(6);
	const [certificateNumber, setCertificateNumber] = useState<string>("");

	const [splitCashKopecks, setSplitCashKopecks] = useState<bigint>(0n);
	const [splitCardKopecks, setSplitCardKopecks] = useState<bigint>(baseDueKopecks);
	const [splitSbpKopecks, setSplitSbpKopecks] = useState<bigint>(0n);
	const [splitDepositKopecks, setSplitDepositKopecks] = useState<bigint>(0n);
	const [splitBonusKopecks, setSplitBonusKopecks] = useState<bigint>(0n);
	const [splitCertKopecks, setSplitCertKopecks] = useState<bigint>(0n);
	const [splitCashReceivedKopecks, setSplitCashReceivedKopecks] = useState<bigint>(0n);

	const resetCheckoutDraft = useCallback((options?: { readonly preserveActiveTab?: boolean }) => {
		if (!options?.preserveActiveTab) {
			setActiveTab(normalizedTab);
		}
		setErrorMessage(null);
		setCustomBaseDueKopecks(null);
		setAppliedDmsSplit(null);
		setMethod(initialMethod);
		setIsWarranty(initialWarranty100);
		setDiscountPercent(initialWarranty100 ? 100 : 0);
		setPayerType("physical_person");
		setBuyerInn("");
		setCashReceivedKopecks(rawBaseDueKopecks);
		setFiscalize(true);
		setPrintFormat(initialPrintFormat);
		setCountedCashInput(formatMinorUnitsForInput(initialCashDrawerKopecks, effectiveCurrency));
		setInstallmentMonths(6);
		setCertificateNumber("");
		setSplitCashKopecks(0n);
		setSplitCardKopecks(rawBaseDueKopecks);
		setSplitSbpKopecks(0n);
		setSplitDepositKopecks(0n);
		setSplitBonusKopecks(0n);
		setSplitCertKopecks(0n);
		setSplitCashReceivedKopecks(0n);
	}, [normalizedTab, initialMethod, initialWarranty100, rawBaseDueKopecks, initialPrintFormat, initialCashDrawerKopecks, effectiveCurrency]);

	const handleClose = useCallback(() => {
		resetCheckoutDraft();
		onClose();
	}, [resetCheckoutDraft, onClose]);

	const prevContextKeyRef = useRef(`${propPatientId ?? ""}:${propInvoiceId ?? ""}`);
	const prevInvoiceIdRef = useRef(propInvoiceId ?? "");
	useEffect(() => {
		const nextInvoiceId = propInvoiceId ?? "";
		const nextKey = `${propPatientId ?? ""}:${nextInvoiceId}`;
		if (prevContextKeyRef.current !== nextKey) {
			const invoiceChanged = prevInvoiceIdRef.current !== nextInvoiceId;
			prevContextKeyRef.current = nextKey;
			prevInvoiceIdRef.current = nextInvoiceId;
			resetCheckoutDraft({ preserveActiveTab: !invoiceChanged });
		}
	}, [propPatientId, propInvoiceId, resetCheckoutDraft]);

	const wasOpenRef = useRef(isOpen);
	useEffect(() => {
		if (wasOpenRef.current && !isOpen) resetCheckoutDraft();
		wasOpenRef.current = isOpen;
	}, [isOpen, resetCheckoutDraft]);

	useEffect(() => {
		const handleKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape" && isOpen) handleClose(); };
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, handleClose]);

	const isWarrantyCase = isWarranty || method === "warranty";
	const discountKopecks = isWarrantyCase ? baseDueKopecks : BigInt(calculatePercentDiscountKopecks(baseDueKopecks, discountPercent));
	const effectiveTotalKopecks = isWarrantyCase ? 0n : baseDueKopecks - discountKopecks;

	const prevEffectiveTotalRef = useRef<bigint>(effectiveTotalKopecks);
	useEffect(() => {
		const prevTotal = prevEffectiveTotalRef.current;
		if (prevTotal !== effectiveTotalKopecks) {
			prevEffectiveTotalRef.current = effectiveTotalKopecks;
			if (
				method === "split" &&
				splitCashKopecks === 0n &&
				splitSbpKopecks === 0n &&
				splitDepositKopecks === 0n &&
				splitBonusKopecks === 0n &&
				splitCertKopecks === 0n &&
				splitCardKopecks === prevTotal
			) {
				setSplitCardKopecks(effectiveTotalKopecks);
			}
		}
	}, [
		effectiveTotalKopecks,
		method,
		splitCardKopecks,
		splitCashKopecks,
		splitSbpKopecks,
		splitDepositKopecks,
		splitBonusKopecks,
		splitCertKopecks,
	]);

	const changeResult = useMemo(
		() => calculateExactCashChangeKopecks(cashReceivedKopecks, effectiveTotalKopecks, moneyOpts),
		[cashReceivedKopecks, effectiveTotalKopecks, moneyOpts],
	);

	const appliedDmsKopecks = appliedDmsSplit ? appliedDmsSplit.dmsKopecks : 0n;
	const totalSplitAllocatedKopecks = splitCashKopecks + splitCardKopecks + splitSbpKopecks + splitDepositKopecks + splitBonusKopecks + splitCertKopecks + (method === "split" ? appliedDmsKopecks : 0n);
	const splitDiffKopecks = effectiveTotalKopecks - totalSplitAllocatedKopecks;
	const isSplitBalanced = splitDiffKopecks === 0n;

	useEffect(() => {
		const readKopeckInput = (rec: Record<string, unknown>, key: string): bigint | number | string | undefined => {
			const val = rec[key];
			return typeof val === "bigint" || typeof val === "number" || typeof val === "string" ? val : undefined;
		};
		const readNumberField = (rec: Record<string, unknown>, key: string): number | undefined => {
			const val = rec[key];
			return typeof val === "number" && Number.isFinite(val) ? val : undefined;
		};
		const readStringField = (rec: Record<string, unknown>, key: string): string | undefined => {
			const val = rec[key];
			return typeof val === "string" ? val : undefined;
		};
		return onClinicEvent("cashbox:apply-split", (rawDetail) => {
			if (!isPlainRecord(rawDetail)) return;
			const patientKopecks = readKopeckInput(rawDetail, "patientKopecks");
			const dmsKopecks = readKopeckInput(rawDetail, "dmsKopecks");
			const totalDueKopecks = readKopeckInput(rawDetail, "totalDueKopecks");
			const patientRub = readNumberField(rawDetail, "patientRub");
			const patientCopayRub = readNumberField(rawDetail, "patientCopayRub");
			const dmsRub = readNumberField(rawDetail, "dmsRub");
			const totalDueRub = readNumberField(rawDetail, "totalDueRub");
			const patientCashRub = readNumberField(rawDetail, "patientCashRub");
			const patientCardRub = readNumberField(rawDetail, "patientCardRub");
			const patientMethod = readStringField(rawDetail, "patientMethod");
			const insurerName = readStringField(rawDetail, "insurerName");
			const letterNumber = readStringField(rawDetail, "letterNumber");
			const letterId = readStringField(rawDetail, "letterId");

			const copayKop = patientKopecks !== undefined ? toKopecksBigInt(patientKopecks) : toKopecksBigInt(null, patientRub ?? patientCopayRub ?? 0);
			const dmsKop = dmsKopecks !== undefined ? toKopecksBigInt(dmsKopecks) : toKopecksBigInt(null, dmsRub ?? 0);
			const totalKop = totalDueKopecks !== undefined ? toKopecksBigInt(totalDueKopecks) : totalDueRub !== undefined ? toKopecksBigInt(null, totalDueRub) : copayKop + dmsKop;

			setCustomBaseDueKopecks(totalKop);
			setAppliedDmsSplit({ totalDueKopecks: totalKop, dmsKopecks: dmsKop, patientKopecks: copayKop, insurerName, letterNumber, letterId });

			if (copayKop > 0n && dmsKop > 0n) {
				setMethod("split");
				if (patientCashRub !== undefined && patientCardRub !== undefined && (patientCashRub > 0 || patientCardRub > 0)) {
					const patCashKop = rubToKopecks(patientCashRub);
					setSplitCashKopecks(patCashKop);
					setSplitCardKopecks(rubToKopecks(patientCardRub));
					setCashReceivedKopecks(patCashKop);
				} else if (patientMethod === "cash") {
					setSplitCashKopecks(copayKop);
					setSplitCardKopecks(0n);
					setCashReceivedKopecks(copayKop);
				} else {
					setSplitCardKopecks(copayKop);
					setSplitCashKopecks(0n);
					setCashReceivedKopecks(0n);
				}
			} else if (copayKop === 0n && dmsKop > 0n) {
				setMethod("insurance");
				setSplitCashKopecks(0n);
				setSplitCardKopecks(0n);
				setCashReceivedKopecks(0n);
			} else if (patientMethod === "cash") {
				setMethod("cash");
				setCashReceivedKopecks(copayKop);
				setSplitCashKopecks(copayKop);
				setSplitCardKopecks(0n);
			} else {
				setMethod("card");
				setSplitCardKopecks(copayKop);
				setSplitCashKopecks(0n);
				setCashReceivedKopecks(0n);
			}
			setSplitSbpKopecks(0n);
			setSplitDepositKopecks(0n);
			setActiveTab("checkout");
			showToast(`Применен сплит ДМС: страховая ${formatMinorDisplayMoney(dmsKop, moneyOptsRef.current)}, к доплате ${formatMinorDisplayMoney(copayKop, moneyOptsRef.current)}`, "success");
		});
	}, []);

	const splitCashChange = useMemo(() => {
		if (splitCashReceivedKopecks <= 0n || splitCashKopecks <= 0n) return null;
		return calculateExactCashChangeKopecks(splitCashReceivedKopecks, splitCashKopecks, moneyOpts);
	}, [splitCashReceivedKopecks, splitCashKopecks, moneyOpts]);

	const handleBalanceSplit = useCallback((field: "cash" | "card" | "sbp" | "deposit" | "bonus" | "certificate") => {
		const map = { cash: splitCashKopecks, card: splitCardKopecks, sbp: splitSbpKopecks, deposit: splitDepositKopecks, bonus: splitBonusKopecks, certificate: splitCertKopecks };
		const target = map[field] + splitDiffKopecks;
		const safeTarget = target > 0n ? target : 0n;
		if (field === "cash") { setSplitCashKopecks(safeTarget); setSplitCashReceivedKopecks(safeTarget); }
		else if (field === "card") setSplitCardKopecks(safeTarget);
		else if (field === "sbp") setSplitSbpKopecks(safeTarget);
		else if (field === "deposit") setSplitDepositKopecks(safeTarget);
		else if (field === "bonus") setSplitBonusKopecks(safeTarget);
		else setSplitCertKopecks(safeTarget);
	}, [splitCashKopecks, splitCardKopecks, splitSbpKopecks, splitDepositKopecks, splitBonusKopecks, splitCertKopecks, splitDiffKopecks]);

	const [recentOperations, setRecentOperations] = useState<FiscalTapeOperationItem[]>([]);
	const [recentOperationsError, setRecentOperationsError] = useState<string | null>(null);

	const loadRecentOperations = useCallback(async (isCancelledRef?: { current: boolean }) => {
		if (typeof fetch !== "function") return;
		setRecentOperationsError(null);
		try {
			const ops = await fetchCashRecentOperations();
			if (!isCancelledRef?.current) setRecentOperations(ops);
		} catch (err: unknown) {
			if (isCancelledRef?.current) return;
			const msg = err instanceof Error && err.message.trim()
				? err.message
				: "Не удалось загрузить ленту операций кассы";
			clientLogger.warn("[useCashRegisterStudioState] Ошибка чтения операций кассы", err, { module: "Cashbox" });
			setRecentOperations([]);
			setRecentOperationsError(msg);
		}
	}, []);

	useEffect(() => {
		if (!isOpen || typeof fetch !== "function") return;
		const isCancelledRef = { current: false };
		void loadRecentOperations(isCancelledRef);
		return () => { isCancelledRef.current = true; };
	}, [isOpen, isShiftActive, loadRecentOperations]);

	const totalShiftKopecks = initialCashDrawerKopecks + initialCardSumKopecks + initialSbpSumKopecks + initialAdvanceSumKopecks;
	const calculatedNetRevenueKopecks = useMemo(
		() => propNetRevenueKopecks !== undefined
			? toKopecksBigInt(propNetRevenueKopecks)
			: totalShiftKopecks,
		[propNetRevenueKopecks, totalShiftKopecks],
	);

	const clinicTimezone = useEffectiveClinicTimezone();
	const tapeText = useMemo(() => generateFiscalTapeText({
		shiftNumber, cashierFullName, clinicLegalName, kktRegNumber: effectiveKktRegNumber,
		ofdName: effectiveOfdName, netRevenueKopecks: calculatedNetRevenueKopecks,
		cashInDrawerKopecks: initialCashDrawerKopecks, cardSumKopecks: initialCardSumKopecks,
		sbpSumKopecks: initialSbpSumKopecks, advanceOffsetKopecks: initialAdvanceSumKopecks,
		operations: recentOperations, width: printFormat === "tape_58mm" ? "tape_58mm" : "tape_80mm",
		clinicTimezone,
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
	}), [shiftNumber, cashierFullName, clinicLegalName, effectiveKktRegNumber, effectiveOfdName, calculatedNetRevenueKopecks, initialCashDrawerKopecks, initialCardSumKopecks, initialSbpSumKopecks, initialAdvanceSumKopecks, recentOperations, printFormat, clinicTimezone, effectiveCurrency, effectiveLocale]);

	const notifyPaymentSuccess = useCallback((result: Record<string, unknown>) => {
		if (props.onSuccess) {
			props.onSuccess(result);
		} else {
			props.onPaymentComplete?.();
		}
		props.onConfirmPayment?.(result);
		handleClose();
	}, [props, handleClose]);

	const handleExecutePayment = useCallback(async (sbpResult?: SbpPaymentSuccessResult) => {
		if (isSubmitting) return;
		setErrorMessage(null);

		// When webhook or `/api/fiscal/sbp-status` (`confirm_manual`) already settled the SBP payment,
		// NEVER fire a second `POST /api/cashbox/payments` (prevents double charge & false 409 invoice_already_paid).
		if (sbpResult?.alreadyRecorded) {
			const safeEffectiveTotalKop = isWarranty || effectiveTotalKopecks === 0n
				? 0
				: requireSafeKopecksNumber(effectiveTotalKopecks, "effectiveTotalKopecks");
			emitClinicEvent("cashbox:refresh");
			showToast(
				`Оплата ${formatMinorDisplayMoney(effectiveTotalKopecks, moneyOpts)} по СБП получена, чек в очереди`,
				"success",
			);
			notifyPaymentSuccess({
				success: true,
				alreadyRecorded: true,
				paymentId: sbpResult.paymentId,
				operationId: sbpResult.operationId,
				amountKopecks: safeEffectiveTotalKop,
				effectiveTotalRub: kopecksToRubles(safeEffectiveTotalKop),
				method: "sbp",
				clientMutationId: `sbp:${sbpResult.operationId}`,
				visitId: propVisitId || props.visitId || undefined,
			});
			return;
		}

		setIsSubmitting(true);

		const isWarrantyCaseFinal = isWarranty || effectiveTotalKopecks === 0n;
		const clientMutationId = sbpResult?.operationId
			? `sbp:${sbpResult.operationId}`
			: generateUuidV7();
		const effectiveVisitId = propVisitId || props.visitId || undefined;
		const isRetailSale = !props.patientId || props.patientId === "pat-walkin";

		const resolvedCashierName = cashierFullName.trim();
		const offlineArgs = {
			patientId: props.patientId, patientName: props.patientName, visitId: effectiveVisitId, invoiceId: props.invoiceId,
			effectiveTotalKopecks, isWarrantyCaseFinal, method, splitCashKopecks, splitCardKopecks, splitSbpKopecks,
			splitDepositKopecks, splitBonusKopecks, splitCertKopecks, certificateNumber, serviceTitle: props.serviceTitle,
			cashierFullName: resolvedCashierName, doctorFullName: props.doctorFullName, patientPhone: props.patientPhone, fiscalize, clientMutationId,
		};

		if (typeof navigator !== "undefined" && !navigator.onLine) {
			try {
				const offlineResult = await queuePaymentOfflineFallback(offlineArgs);
				if (offlineResult.fiscalStatus === "failed") {
					showToast(
						"Платёж сохранён в очереди, но чек не вышел и не попал в очередь печати. Проверьте кассу и напечатайте чек вручную.",
						"warning",
						8000,
					);
				} else {
					showToast("Платёж сохранён в локальной очереди кассы. Будет синхронизирован с сервером при восстановлении связи", "info", 7000);
				}
				notifyPaymentSuccess(offlineResult);
				return;
			} catch (err) {
				clientLogger.warn("[useCashRegisterStudioState] Офлайн-очередь недоступна", err, { module: "Cashbox" });
			}
		}

		if (method === "installment" && !isWarrantyCaseFinal) {
			if (isRetailSale || !props.patientId) {
				setIsSubmitting(false);
				showToast("Оформление рассрочки возможно только для зарегистрированного пациента клиники.", "error");
				return;
			}
			try {
				const { contract } = await submitInstallmentContractApi({
					patientId: props.patientId, invoiceId: props.invoiceId, visitId: effectiveVisitId,
					effectiveTotalKopecks, installmentMonths, clientMutationId,
				});
				showToast(`Договор рассрочки ${contract?.contractNumber || ""} на ${installmentMonths} мес. оформлен`, "success");
				const safeEffectiveTotalKop = requireSafeKopecksNumber(effectiveTotalKopecks, "effectiveTotalKopecks");
				notifyPaymentSuccess({
					success: true, amountKopecks: safeEffectiveTotalKop,
					effectiveTotalRub: kopecksToRubles(safeEffectiveTotalKop),
					method: "installment", clientMutationId, visitId: effectiveVisitId, contract,
				});
				return;
			} catch (err: unknown) {
				const msg = err instanceof Error ? err.message : "Не удалось оформить договор рассрочки";
				setErrorMessage(msg);
				showToast(msg, "error");
				return;
			} finally {
				setIsSubmitting(false);
			}
		}

		const payload = buildPaymentPayload({
			patientId: props.patientId, visitId: effectiveVisitId, invoiceId: props.invoiceId, isRetailSale,
			isWarrantyCaseFinal, effectiveTotalKopecks, method, cashierFullName: resolvedCashierName, payerType, buyerInn, printFormat,
			clientMutationId, splitCashKopecks, splitCardKopecks, splitSbpKopecks, splitDepositKopecks,
			splitBonusKopecks, splitCertKopecks, certificateNumber,
			dmsKopecks: appliedDmsSplit?.dmsKopecks, dmsLetterId: appliedDmsSplit?.letterId,
		});

		try {
			const safeEffectiveTotalKop = isWarrantyCaseFinal
				? 0
				: requireSafeKopecksNumber(effectiveTotalKopecks, "effectiveTotalKopecks");
			const paymentResult = await submitCashboxPaymentApi({
				payload, clientMutationId,
				fallbackResult: {
					success: true, amountKopecks: safeEffectiveTotalKop,
					effectiveTotalRub: isWarrantyCaseFinal ? 0 : kopecksToRubles(safeEffectiveTotalKop),
					method, clientMutationId, visitId: effectiveVisitId,
				},
			});
			showToast(
				isWarrantyCaseFinal ? `Гарантийный расчёт оформлен (${zeroLabel})` : `Оплата принята: ${formatMinorDisplayMoney(effectiveTotalKopecks, moneyOpts)}`,
				"success",
			);
			notifyPaymentSuccess(paymentResult);
		} catch (err: unknown) {
			const status = err instanceof CashRegisterNetworkError ? err.status : (typeof err === "object" && err !== null && "status" in err && typeof err.status === "number" ? err.status : undefined);
			if (isCashRegisterNetworkFailure(err, status)) {
				try {
					const offlineResult = await queuePaymentOfflineFallback(offlineArgs);
					if (offlineResult.fiscalStatus === "failed") {
						showToast(
							"Платёж сохранён в очереди, но чек не вышел и не попал в очередь печати. Проверьте кассу и напечатайте чек вручную.",
							"warning",
							8000,
						);
					} else {
						showToast("Платёж сохранён в локальной очереди кассы. Будет синхронизирован с сервером при восстановлении связи", "info", 7000);
					}
					notifyPaymentSuccess(offlineResult);
					return;
				} catch (queueErr) {
					clientLogger.warn("[useCashRegisterStudioState] Ошибка записи офлайн-платежа", queueErr, { module: "Cashbox" });
				}
			}
			const errorMsg = err instanceof Error ? err.message : "Ошибка связи с сервером кассы. Платёж не проведён.";
			setErrorMessage(errorMsg);
			showToast(errorMsg, "error", 5000);
		} finally {
			setIsSubmitting(false);
		}
	}, [isSubmitting, isWarranty, effectiveTotalKopecks, method, certificateNumber, splitCashKopecks, splitCardKopecks, splitSbpKopecks, splitDepositKopecks, splitBonusKopecks, splitCertKopecks, props, propVisitId, cashierFullName, payerType, buyerInn, printFormat, appliedDmsSplit, installmentMonths, fiscalize, notifyPaymentSuccess, moneyOpts, zeroLabel]);

	const handleToggleShift = useCallback(async () => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		const resolvedCashierName = cashierFullName.trim() || undefined;
		try {
			if (isShiftActive) {
				const closeFn = props.onCloseShiftAction || props.onCloseShift;
				if (closeFn) await closeFn();
				else await toggleCashboxShiftApi("close", resolvedCashierName);
				setIsShiftActive(false);
				emitClinicEvent("cashbox:refresh");
				showToast(`Кассовая смена №${effectiveShiftNumber} закрыта, Z-отчёт сформирован`, "success");
			} else {
				const openFn = props.onOpenShiftAction || props.onOpenShift;
				if (openFn) await openFn();
				else await toggleCashboxShiftApi("open", resolvedCashierName);
				setIsShiftActive(true);
				emitClinicEvent("cashbox:refresh");
				showToast(`Кассовая смена №${effectiveShiftNumber} открыта`, "success");
			}
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Ошибка при изменении статуса кассовой смены", "error");
		} finally {
			setIsSubmitting(false);
		}
	}, [isSubmitting, isShiftActive, props, cashierFullName, effectiveShiftNumber]);

	const handlePrintXReport = useCallback(async () => {
		try {
			const fn = props.onPrintXReportAction || props.onPrintXReport;
			if (fn) {
				await fn();
			} else {
				await printFiscalXReportApi(cashierFullName.trim() || undefined);
			}
			showToast(`X-отчёт смены №${shiftNumber} сформирован`, "info");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось сформировать X-отчёт", "error");
		}
	}, [props, cashierFullName, shiftNumber]);

	const COPY_FEEDBACK_RESET_MS = 2000;
	const copyTimerRef = useRef<number | null>(null);
	useEffect(() => {
		return () => {
			if (copyTimerRef.current !== null) {
				window.clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, []);

	const handleCopyTape = useCallback(() => {
		void copyToClinicClipboard(tapeText).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать чековую ленту в буфер обмена", "error");
				return;
			}
			setIsCopied(true);
			showToast("Чековая лента скопирована в буфер обмена", "info");
			if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
			copyTimerRef.current = window.setTimeout(() => {
				copyTimerRef.current = null;
				setIsCopied(false);
			}, COPY_FEEDBACK_RESET_MS);
		});
	}, [tapeText]);

	return {
		baseDueKopecks, rawBaseDueKopecks, setCustomBaseDueKopecks, effectiveTotalKopecks, patientDepositKopecks, patientFamilyBalanceKopecks,
		patientFamilyGroupId, patientFamilyGroupName, refreshPatientBalance, recentOperations,
		initialCashDrawerKopecks, initialCardSumKopecks, initialSbpSumKopecks, initialAdvanceSumKopecks,
		calculatedNetRevenueKopecks, effectiveKktRegNumber, effectiveOfdName, activeTab, setActiveTab,
		fiscalMetaError, retryLoadFiscalMeta: () => { void loadClinicFiscalMeta(); },
		recentOperationsError, retryLoadRecentOperations: () => { void loadRecentOperations(); },
		isShiftActive, shiftStatusLoaded, effectiveShiftNumber, isSubmitting, errorMessage, setErrorMessage, isCopied, method, setMethod,
		isWarranty, setIsWarranty, discountPercent, setDiscountPercent, payerType, setPayerType,
		buyerInn, setBuyerInn, cashReceivedKopecks, setCashReceivedKopecks, fiscalize, setFiscalize,
		printFormat, setPrintFormat, countedCashInput, setCountedCashInput, installmentMonths, setInstallmentMonths,
		certificateNumber, setCertificateNumber, splitCashKopecks, setSplitCashKopecks, splitCardKopecks, setSplitCardKopecks,
		splitSbpKopecks, setSplitSbpKopecks, splitDepositKopecks, setSplitDepositKopecks, splitBonusKopecks, setSplitBonusKopecks,
		splitCertKopecks, setSplitCertKopecks, splitCashReceivedKopecks, setSplitCashReceivedKopecks,
		changeResult, isSplitBalanced, splitDiffKopecks, splitCashChange, tapeText, appliedDmsSplit,
		handleBalanceSplit, handleExecutePayment, handleToggleShift, handlePrintXReport, handleCopyTape, handleClose,
	};
}
