import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	calculatePartialRefund,
	generate54FzIncomeReturnQrPayload,
	type PartialRefundCalculationResult,
	type RefundableInvoiceItem,
	type RefundReasonCategory,
} from "@dental/shared";
import { multiplyKopecksFractional, rublesToKopecks, toExactKopecks } from "@dental/shared/money";
import { generateUuidV7 } from "@dental/shared";
import {
	previewRefundByItems,
	type RefundByItemsPreviewResponse,
} from "../../../cashbox/v3F1F2CashboxApi.js";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../../lib/apiResponseHandler";
import { showToast } from "../../../GlobalToast";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { createCashboxRefundResponseApi } from "../../../../services/patientsApi";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { StaffActionAuditService } from "../../../../services/audit/staffActionAuditService";
import {
	DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING,
	KktLanPrinterService,
} from "../../../../services/hardware/kktLanPrinter";
import type {
	RefundClinicInfo,
	RefundFiscalInfo,
	RefundPaymentMethod,
	RefundServiceItem,
	RefundServiceModalProps,
	RefundTabMode,
} from "./types";
import { DEFAULT_CLINIC_INFO, DEFAULT_FALLBACK_SERVICES } from "./refundConstants";
import { buildRefundFiscalPayload, mapServicesToRefundableItems } from "./refundUtils";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
	const value = Reflect.get(record, key);
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readOptionalStringOrNumber(record: Record<string, unknown>, key: string): string | undefined {
	const value = Reflect.get(record, key);
	if (typeof value === "string" && value.length > 0) return value;
	if (typeof value === "number" && Number.isFinite(value)) return String(value);
	return undefined;
}

export interface BuildCashboxRefundRequestBodyParams {
	readonly clientMutationId: string;
	readonly originalPaymentId?: string | undefined;
	readonly invoiceId: string;
	readonly patientId: string;
	readonly cashBoxId?: string | undefined;
	readonly cashierFullName?: string | undefined;
	readonly selectedItemIds: ReadonlySet<string>;
	readonly totalRefundRub: number;
	readonly paymentMethod: RefundPaymentMethod;
	readonly reasonText: string;
}

export function computeRefundItemAmountKopecks(priceRub: number, quantity: number): number {
	const safeUnitKop = rublesToKopecks(Number.isFinite(priceRub) && priceRub > 0 ? priceRub : 0);
	const safeQty = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;
	return multiplyKopecksFractional(toExactKopecks(safeUnitKop), safeQty);
}

export function buildCashboxRefundRequestBody(params: BuildCashboxRefundRequestBodyParams) {
	const {
		clientMutationId,
		originalPaymentId,
		invoiceId,
		patientId,
		cashBoxId,
		cashierFullName,
		selectedItemIds,
		totalRefundRub,
		paymentMethod,
		reasonText,
	} = params;

	const isPaymentUuid = UUID_REGEX.test(originalPaymentId || "");
	const isInvoiceUuid = UUID_REGEX.test(invoiceId || "");
	const isPatientUuid = UUID_REGEX.test(patientId || "");
	const isCashBoxUuid = UUID_REGEX.test(cashBoxId || "");
	const selectedUuidItemIds = Array.from(selectedItemIds).filter((id) => UUID_REGEX.test(id));
	const methodLabel =
		paymentMethod === "cash"
			? "наличные"
			: paymentMethod === "sbp"
				? "СБП (QR)"
				: paymentMethod === "advance_deposit"
					? "авансовый депозит"
					: "безналично (карта)";

	return {
		...(isPaymentUuid && originalPaymentId ? { paymentId: originalPaymentId } : {}),
		...(isInvoiceUuid && invoiceId ? { invoiceId } : {}),
		...(isPatientUuid && patientId ? { patientId } : {}),
		...(isCashBoxUuid && cashBoxId ? { cashBoxId } : {}),
		...(selectedUuidItemIds.length > 0 ? { refundedItemIds: selectedUuidItemIds } : {}),
		amountRub: totalRefundRub,
		method: paymentMethod,
		reasonText: `${reasonText} [Способ возврата: ${methodLabel}]`.slice(0, 500),
		...(cashierFullName?.trim() ? { cashierFullName: cashierFullName.trim() } : {}),
		clientMutationId,
	};
}

export interface ExecuteCashboxRefundResult {
	readonly ok: boolean;
	readonly isOffline: boolean;
	readonly finalFnSerial?: string | undefined;
	readonly finalDocNumber?: string | undefined;
	readonly finalFiscalSign?: string | undefined;
	readonly finalOfdUrl?: string | undefined;
	readonly finalQueueId?: string | undefined;
	readonly needsLedgerReconciliation?: boolean | undefined;
	readonly fiscalWarning?: string | undefined;
	readonly errorMessage?: string | undefined;
}

export async function executeCashboxRefundApiCall(
	params: BuildCashboxRefundRequestBodyParams & { readonly fnSerial?: string | undefined },
): Promise<ExecuteCashboxRefundResult> {
	const refundCashboxPayload = buildCashboxRefundRequestBody(params);

	const res = await createCashboxRefundResponseApi(refundCashboxPayload, {
		idempotencyKey: params.clientMutationId,
	});

	if (res.ok) {
		const rawData: unknown = unwrapApiEnvelope(await res.json());
		const resData = isPlainRecord(rawData) ? rawData : {};
		const status = readOptionalString(resData, "status");
		const isOffline = status === "hardware_offline";
		const finalQueueId =
			readOptionalString(resData, "fiscalReceiptQueueId") ||
			readOptionalString(resData, "refundQueueId") ||
			readOptionalString(resData, "queueId") ||
			params.clientMutationId;
		const finalFnSerial = readOptionalString(resData, "fnSerial") || params.fnSerial || undefined;
		const finalDocNumber =
			readOptionalStringOrNumber(resData, "fiscalDocumentNumber") ||
			readOptionalString(resData, "fiscalReceiptNumber");
		const finalFiscalSign = readOptionalString(resData, "fiscalSign");
		const finalOfdUrl = readOptionalString(resData, "ofdVerificationUrl");
		const needsLedgerReconciliation = resData.needsLedgerReconciliation === true;
		const fiscalWarning =
			readOptionalString(resData, "fiscalWarning")?.trim() ||
			(needsLedgerReconciliation ? DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING : undefined);
		return {
			ok: true,
			isOffline,
			finalFnSerial,
			finalDocNumber,
			finalFiscalSign,
			finalOfdUrl,
			finalQueueId,
			...(needsLedgerReconciliation ? { needsLedgerReconciliation: true } : {}),
			...(fiscalWarning ? { fiscalWarning } : {}),
		};
	}

	let errMsg = `Не удалось оформить возврат (HTTP ${res.status})`;
	let errData: unknown = null;
	try {
		errData = await res.json();
		errMsg = extractErrorMessageFromPayload(errData, errMsg, res.status);
	} catch (parseErr) {
		clientLogger.warn("[useRefundServiceModalController] Error JSON parse failed", {
			status: res.status,
			error: String(parseErr),
		}, { module: "Finance" });
	}
	clientLogger.warn("[useRefundServiceModalController] cashbox refund returned error status", {
		status: res.status,
		errData,
	}, { module: "Finance" });
	return {
		ok: false,
		isOffline: false,
		errorMessage: errMsg,
	};
}

export function useRefundServiceModalController(props: RefundServiceModalProps) {
	const {
		invoiceId,
		invoiceNumber,
		patientId,
		patientName,
		patientPhone: _patientPhone,
		cashBoxId,
		originalPaymentId,
		originalReceiptNumber,
		originalFiscalSign,
		fnSerial,
		cashierFullName,
		doctorName = "",
		doctorCommissionPct = 0,
		services = [],
		clinicInfo: propsClinicInfo,
		onRefundSuccess,
	} = props;
	const resolvedCashierName = cashierFullName?.trim() || undefined;

	const isDemo = isDemoShowcaseMode();
	const rawServices: readonly RefundServiceItem[] = useMemo(() => {
		if (services && services.length > 0) return services;
		if (isDemo) return DEFAULT_FALLBACK_SERVICES;
		return [];
	}, [services, isDemo]);

	const [selectedItemIds, setSelectedItemIds] = useState<Set<string>>(
		() => (rawServices[0]?.id ? new Set([rawServices[0].id]) : new Set()),
	);
	const [reasonCategory, setReasonCategory] = useState<RefundReasonCategory>("warranty_case");
	const [customReason, setCustomReason] = useState("");
	const [paymentMethod, setPaymentMethod] = useState<RefundPaymentMethod>("card");
	const [isProcessing, setIsProcessing] = useState(false);
	const [completedResult, setCompletedResult] = useState<PartialRefundCalculationResult | null>(null);
	const [fiscalInfo, setFiscalInfo] = useState<RefundFiscalInfo | null>(null);
	const [activeTab, setActiveTab] = useState<RefundTabMode>("form");
	const [itemPreview, setItemPreview] = useState<RefundByItemsPreviewResponse | null>(null);
	const [itemPreviewLoading, setItemPreviewLoading] = useState(false);
	const [itemPreviewError, setItemPreviewError] = useState<string | null>(null);
	const [previewRetryTick, setPreviewRetryTick] = useState(0);
	const [lastRefundMutationId, setLastRefundMutationId] = useState<string | null>(null);
	const wasOpenRef = useRef(props.isOpen);

	const resetDraft = useCallback(() => {
		setSelectedItemIds(rawServices[0]?.id ? new Set([rawServices[0].id]) : new Set());
		setReasonCategory("warranty_case");
		setCustomReason("");
		setPaymentMethod("card");
		setIsProcessing(false);
		setCompletedResult(null);
		setFiscalInfo(null);
		setActiveTab("form");
		setItemPreview(null);
		setItemPreviewLoading(false);
		setItemPreviewError(null);
		setLastRefundMutationId(null);
	}, [rawServices]);

	useEffect(() => {
		if (wasOpenRef.current && !props.isOpen) {
			resetDraft();
		}
		wasOpenRef.current = props.isOpen;
	}, [props.isOpen, resetDraft]);

	const effectivePaymentId = props.originalPaymentId || props.paymentId || "";
	const selectedAllocationItems = useMemo(() => {
		const list: Array<{ allocationId: string; refundAmountKopecks: number }> = [];
		for (const srv of rawServices) {
			if (!selectedItemIds.has(srv.id)) continue;
			const allocId = srv.allocationId ?? (UUID_REGEX.test(srv.id) ? srv.id : "");
			if (!UUID_REGEX.test(allocId)) continue;
			const amountKop = computeRefundItemAmountKopecks(srv.priceRub, srv.quantity);
			if (amountKop > 0) {
				list.push({ allocationId: allocId, refundAmountKopecks: amountKop });
			}
		}
		return list;
	}, [rawServices, selectedItemIds]);

	const allocationRequestKey = selectedAllocationItems
		.map((i) => `${i.allocationId}:${i.refundAmountKopecks}`)
		.join("|");

	const retryItemPreview = useCallback(() => {
		setPreviewRetryTick((t) => t + 1);
	}, []);

	useEffect(() => {
		if (
			typeof fetch !== "function" ||
			!props.isOpen ||
			!UUID_REGEX.test(effectivePaymentId) ||
			selectedAllocationItems.length === 0
		) {
			setItemPreview(null);
			setItemPreviewError(null);
			setItemPreviewLoading(false);
			return;
		}
		let cancelled = false;
		const timer = window.setTimeout(async () => {
			setItemPreviewLoading(true);
			setItemPreviewError(null);
			try {
				const previewRes = await previewRefundByItems({
					paymentId: effectivePaymentId,
					items: selectedAllocationItems,
				});
				if (!cancelled) {
					setItemPreview(previewRes);
				}
			} catch (err: unknown) {
				if (!cancelled) {
					setItemPreviewError(
						err instanceof Error
							? err.message
							: "Не удалось получить предметный расчёт возврата",
					);
				}
			} finally {
				if (!cancelled) {
					setItemPreviewLoading(false);
				}
			}
		}, 120);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [props.isOpen, effectivePaymentId, allocationRequestKey, previewRetryTick, selectedAllocationItems]);

	const refundableItems: RefundableInvoiceItem[] = useMemo(() => {
		return mapServicesToRefundableItems(rawServices, doctorName, doctorCommissionPct);
	}, [rawServices, doctorName, doctorCommissionPct]);

	const calculation: PartialRefundCalculationResult = useMemo(() => {
		const requests = Array.from(selectedItemIds).map((id) => ({
			itemId: id,
			quantityToRefund: 1,
		}));

		return calculatePartialRefund({
			invoiceId,
			invoiceNumber,
			patientId,
			patientName,
			cashierFullName: resolvedCashierName ?? "",
			paymentMethod,
			items: refundableItems,
			refundRequests: requests,
			reasonCategory,
			customReasonDetailsRu: customReason,
			defaultDoctorCommissionPct: doctorCommissionPct,
		});
	}, [
		invoiceId,
		invoiceNumber,
		patientId,
		patientName,
		resolvedCashierName,
		paymentMethod,
		refundableItems,
		selectedItemIds,
		reasonCategory,
		customReason,
		doctorCommissionPct,
	]);

	const toggleSelectItem = (id: string) => {
		setSelectedItemIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) {
				next.delete(id);
			} else {
				next.add(id);
			}
			return next;
		});
	};

	const handleExecuteRefund = async () => {
		if (selectedItemIds.size === 0 || rawServices.length === 0) {
			showToast("Выберите хотя бы одну позицию для возврата средств.", "warning");
			return;
		}
		setIsProcessing(true);

		const clientMutationId = generateUuidV7();
		setLastRefundMutationId(clientMutationId);

		const { reasonText } = buildRefundFiscalPayload({
			clientMutationId,
			patientId,
			originalPaymentId,
			invoiceId,
			invoiceNumber,
			originalReceiptNumber,
			originalFiscalSign,
			paymentMethod,
			reasonCategory,
			customReason,
			cashierFullName: resolvedCashierName,
			calculation,
		});

		let finalFnSerial: string | undefined = fnSerial || undefined;
		let finalDocNumber: string | undefined = undefined;
		let finalFiscalSign: string | undefined = undefined;
		let finalOfdUrl: string | undefined = undefined;
		let finalQueueId: string | undefined = undefined;
		let isOffline = false;
		let needsLedgerReconciliation = false;
		let fiscalWarning: string | undefined = undefined;

		let refundSucceeded = false;

		try {
			const apiResult = await executeCashboxRefundApiCall({
				clientMutationId,
				originalPaymentId,
				invoiceId,
				patientId,
				cashBoxId,
				cashierFullName: resolvedCashierName,
				selectedItemIds,
				totalRefundRub: calculation.totalRefundRub,
				paymentMethod,
				reasonText,
				fnSerial,
			});

			if (apiResult.ok) {
				refundSucceeded = true;
				isOffline = apiResult.isOffline;
				finalQueueId = apiResult.finalQueueId;
				finalFnSerial = apiResult.finalFnSerial;
				finalDocNumber = apiResult.finalDocNumber;
				finalFiscalSign = apiResult.finalFiscalSign;
				finalOfdUrl = apiResult.finalOfdUrl;
				needsLedgerReconciliation = apiResult.needsLedgerReconciliation === true;
				fiscalWarning = apiResult.fiscalWarning;

				if (needsLedgerReconciliation) {
					showToast(
						fiscalWarning || DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING,
						"warning",
						9000,
					);
				} else if (isOffline) {
					showToast("Касса временно недоступна: чек возврата поставили в очередь печати", "warning");
				} else {
					showToast(`Чек возврата №${finalDocNumber || "б/н"} напечатан`, "success");
				}
				StaffActionAuditService.logPaymentRefund({
					patientId,
					billId: invoiceId,
					amountKopecks: calculation.totalRefundKop,
					reason: reasonText || "Возврат услуги",
					paymentMethod,
				});
			} else {
				showToast(apiResult.errorMessage || "Не удалось оформить возврат", "error");
			}
		} catch (fetchErr) {
			clientLogger.warn("[useRefundServiceModalController] Network error during refund fiscalization", fetchErr, {
				module: "Finance",
			});
			const msg =
				fetchErr instanceof Error && fetchErr.message.trim()
					? fetchErr.message
					: "Сетевая ошибка при оформлении возврата. Проверьте соединение и повторите попытку.";
			showToast(msg, "error");
		} finally {
			if (refundSucceeded) {
				setFiscalInfo({
					fnSerial: finalFnSerial,
					fiscalDocNumber: finalDocNumber,
					fiscalSign: finalFiscalSign,
					ofdUrl: finalOfdUrl,
					queueId: finalQueueId,
					isOfflineBuffered: isOffline,
					...(needsLedgerReconciliation ? { needsLedgerReconciliation: true } : {}),
					...(fiscalWarning ? { fiscalWarning } : {}),
				});
				setCompletedResult(calculation);
				setActiveTab("receipt");
				if (onRefundSuccess) {
					onRefundSuccess(calculation);
				}
			}
			setIsProcessing(false);
		}
	};

	const clinicInfo: RefundClinicInfo = propsClinicInfo ?? (
		isDemo
			? DEFAULT_CLINIC_INFO
			: {
					name: "Медицинская клиника",
					inn: "",
					kpp: "",
					address: "",
				}
	);

	const hasRealFiscalData = Boolean(
		fiscalInfo &&
		fiscalInfo.fnSerial &&
		fiscalInfo.fiscalDocNumber &&
		fiscalInfo.fiscalSign &&
		!fiscalInfo.isOfflineBuffered,
	);

	const receiptQrPayload =
		completedResult && hasRealFiscalData && fiscalInfo?.fnSerial && fiscalInfo?.fiscalDocNumber && fiscalInfo?.fiscalSign
			? generate54FzIncomeReturnQrPayload({
					result: completedResult,
					fnSerial: fiscalInfo.fnSerial,
					fdNumber: fiscalInfo.fiscalDocNumber,
					fpdNumber: fiscalInfo.fiscalSign,
				})
			: "";

	const handlePrintFiscalRefundReceipt = useCallback(async () => {
		if (!hasRealFiscalData && completedResult && !isDemo && lastRefundMutationId) {
			const { refundPayload } = buildRefundFiscalPayload({
				clientMutationId: lastRefundMutationId,
				patientId,
				originalPaymentId,
				invoiceId,
				invoiceNumber,
				originalReceiptNumber,
				originalFiscalSign,
				paymentMethod,
				reasonCategory,
				customReason,
				cashierFullName: resolvedCashierName,
				calculation,
			});
			const printResult = await KktLanPrinterService.printRefundReceipt(refundPayload);
			if (printResult.success && (printResult.fnSerial || printResult.fiscalDocNum || printResult.fiscalSign)) {
				const warningText =
					printResult.fiscalWarning?.trim() ||
					(printResult.needsLedgerReconciliation === true
						? DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING
						: undefined);
				setFiscalInfo((prev) => ({
					fnSerial: printResult.fnSerial ?? prev?.fnSerial,
					fiscalDocNumber: printResult.fiscalDocNum ?? prev?.fiscalDocNumber,
					fiscalSign: printResult.fiscalSign ?? prev?.fiscalSign,
					ofdUrl: printResult.ofdVerificationUrl ?? prev?.ofdUrl,
					queueId: printResult.queueId ?? prev?.queueId,
					isOfflineBuffered: false,
					...(printResult.needsLedgerReconciliation === true
						? { needsLedgerReconciliation: true }
						: prev?.needsLedgerReconciliation === true
							? { needsLedgerReconciliation: true }
							: {}),
					...(warningText ? { fiscalWarning: warningText } : prev?.fiscalWarning ? { fiscalWarning: prev.fiscalWarning } : {}),
				}));
				if (printResult.needsLedgerReconciliation === true || warningText) {
					showToast(warningText || DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING, "warning", 9000);
				} else {
					showToast("Чек возврата напечатан на кассе", "success");
				}
			} else if (printResult.needsLedgerReconciliation === true || printResult.fiscalWarning) {
				const warningText =
					printResult.fiscalWarning?.trim() || DEFAULT_FISCAL_LEDGER_RECONCILIATION_WARNING;
				setFiscalInfo((prev) => ({
					fnSerial: printResult.fnSerial ?? prev?.fnSerial,
					fiscalDocNumber: printResult.fiscalDocNum ?? prev?.fiscalDocNumber,
					fiscalSign: printResult.fiscalSign ?? prev?.fiscalSign,
					ofdUrl: printResult.ofdVerificationUrl ?? prev?.ofdUrl,
					queueId: printResult.queueId ?? prev?.queueId,
					isOfflineBuffered: prev?.isOfflineBuffered ?? false,
					needsLedgerReconciliation: true,
					fiscalWarning: warningText,
				}));
				showToast(warningText, "warning", 9000);
			} else if (printResult.error) {
				showToast(printResult.error, "warning");
			}
		}
		if (typeof window !== "undefined" && typeof window.print === "function") {
			window.print();
		}
	}, [
		hasRealFiscalData,
		completedResult,
		isDemo,
		lastRefundMutationId,
		patientId,
		originalPaymentId,
		invoiceId,
		invoiceNumber,
		originalReceiptNumber,
		originalFiscalSign,
		paymentMethod,
		reasonCategory,
		customReason,
		resolvedCashierName,
		calculation,
	]);

	return {
		isDemo,
		rawServices,
		selectedItemIds,
		reasonCategory,
		setReasonCategory,
		customReason,
		setCustomReason,
		paymentMethod,
		setPaymentMethod,
		isProcessing,
		completedResult,
		fiscalInfo,
		activeTab,
		setActiveTab,
		refundableItems,
		calculation,
		itemPreview,
		itemPreviewLoading,
		itemPreviewError,
		retryItemPreview,
		toggleSelectItem,
		resetDraft,
		handleExecuteRefund,
		handlePrintFiscalRefundReceipt,
		clinicInfo,
		hasRealFiscalData,
		receiptQrPayload,
	};
}
