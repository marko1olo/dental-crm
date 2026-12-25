import { useCallback, useRef, useState } from "react";
import { sanitizeSignatureSvg } from "@dental/shared";
import { isPlainRecord } from "../../../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../../../services/logging/clientLogger";
import {
	createPortalSbpQrApi,
	fetchPortalPaymentStatusApi,
} from "../../../../../services/portalApi.js";

function isSbpBankMember(val: unknown): val is SbpBankMember {
	return (
		isPlainRecord(val) &&
		typeof Reflect.get(val, "id") === "string" &&
		typeof Reflect.get(val, "nameRu") === "string" &&
		typeof Reflect.get(val, "schemaPrefix") === "string" &&
		typeof Reflect.get(val, "brandColorHex") === "string" &&
		typeof Reflect.get(val, "popular") === "boolean"
	);
}

function isSbpQrPayload(val: unknown): val is SbpQrPayload {
	if (!isPlainRecord(val)) return false;
	const banks = Reflect.get(val, "availableBanks");
	return (
		typeof Reflect.get(val, "qrId") === "string" &&
		typeof Reflect.get(val, "invoiceNumber") === "string" &&
		typeof Reflect.get(val, "amountRub") === "number" &&
		typeof Reflect.get(val, "amountKopecks") === "number" &&
		typeof Reflect.get(val, "recipientLegalName") === "string" &&
		typeof Reflect.get(val, "recipientInn") === "string" &&
		typeof Reflect.get(val, "recipientAccount") === "string" &&
		typeof Reflect.get(val, "bankBic") === "string" &&
		typeof Reflect.get(val, "paymentPurpose") === "string" &&
		typeof Reflect.get(val, "sbpNspkPayloadString") === "string" &&
		typeof Reflect.get(val, "qrSvg") === "string" &&
		typeof Reflect.get(val, "expiresAtIso") === "string" &&
		Array.isArray(banks) &&
		banks.every(isSbpBankMember)
	);
}
import {
	generateSbpQrPayload,
	type PatientInvoiceItem,
	type PatientPersonalCabinetData,
	type SbpBankMember,
	type SbpQrPayload,
} from "../../patientCabinetEngine.js";

export function useCabinetSbpState(
	setData: React.Dispatch<React.SetStateAction<PatientPersonalCabinetData>>,
	onInvoicePaid?: (inv: PatientInvoiceItem) => void,
	clinicInfo?: PatientPersonalCabinetData["clinicInfo"],
) {
	const [activeSbpInvoice, setActiveSbpInvoice] = useState<PatientInvoiceItem | null>(null);
	const [activeSbpPayload, setActiveSbpPayload] = useState<SbpQrPayload | null>(null);
	const [isCheckingSbpStatus, setIsCheckingSbpStatus] = useState(false);
	const [sbpStatusMessage, setSbpStatusMessage] = useState<string | null>(null);
	const inFlightSbpCheckRef = useRef(false);

	const handleStartSbpPayment = useCallback(async (invoice: PatientInvoiceItem) => {
		setActiveSbpInvoice(invoice);
		setActiveSbpPayload(null);
		setIsCheckingSbpStatus(false);
		setSbpStatusMessage("Генерация платёжного QR-кода СБП...");

		const tryLocalFallback = (serverErrorMessage?: string) => {
			const legalName = clinicInfo?.legalName || clinicInfo?.nameRu;
			const inn = clinicInfo?.inn;
			if (legalName && inn) {
				try {
					const fallbackPayload = generateSbpQrPayload(invoice, {
						legalName,
						inn,
					});
					setActiveSbpPayload(fallbackPayload);
					setSbpStatusMessage(null);
					return;
				} catch (err) {
					clientLogger.warn("[useCabinetSbpState] Local SBP QR generation fallback failed:", err);
				}
			}
			setActiveSbpPayload(null);
			setSbpStatusMessage(
				serverErrorMessage ||
					"Банковские реквизиты клиники для приёма платежей через СБП не настроены. Обратитесь к администратору клиники.",
			);
		};

		try {
			const raw = await createPortalSbpQrApi({
				invoiceId: invoice.id,
				amountRub: invoice.remainingAmountRub > 0 ? invoice.remainingAmountRub : invoice.totalAmountRub,
			});
			const rawSbp = Reflect.get(raw, "sbpPayload");
			if (isSbpQrPayload(rawSbp)) {
				const sanitizedQrSvg = sanitizeSignatureSvg(rawSbp.qrSvg);
				if (sanitizedQrSvg) {
					setActiveSbpPayload({ ...rawSbp, qrSvg: sanitizedQrSvg });
					setSbpStatusMessage(null);
					return;
				}
			}
			const rawMsg = Reflect.get(raw, "message");
			tryLocalFallback(typeof rawMsg === "string" ? rawMsg : undefined);
		} catch (err) {
			clientLogger.warn("[useCabinetSbpState] create-sbp-qr request failed", { error: String(err) });
			tryLocalFallback(err instanceof Error ? err.message : undefined);
		}
	}, [clinicInfo]);

	const handleCheckSbpPaymentStatus = useCallback(async () => {
		if (!activeSbpInvoice || inFlightSbpCheckRef.current) return;
		inFlightSbpCheckRef.current = true;
		setIsCheckingSbpStatus(true);
		setSbpStatusMessage("Запрос подтверждения транзакции в шлюзе НСПК...");
		try {
			const statusObj = await fetchPortalPaymentStatusApi(
				activeSbpInvoice.id,
				activeSbpInvoice.invoiceNumber,
			);
			const isPaid = Boolean(
				statusObj &&
					(Reflect.get(statusObj, "isPaid") === true ||
						Reflect.get(statusObj, "paid") === true ||
						Reflect.get(statusObj, "status") === "paid"),
			);
			if (statusObj && isPaid) {
				const rawPaidAtIso = Reflect.get(statusObj, "paidAtIso");
				const rawPaidAt = Reflect.get(statusObj, "paidAt");
				const rawFiscalNum = Reflect.get(statusObj, "fiscalReceiptNumber");
				const rawFiscalId = Reflect.get(statusObj, "fiscalReceiptId");
				const updatedInvoice: PatientInvoiceItem = {
					...activeSbpInvoice,
					status: "paid",
					paidAmountRub: activeSbpInvoice.totalAmountRub,
					remainingAmountRub: 0,
					paidAtIso:
						(typeof rawPaidAtIso === "string" && rawPaidAtIso) ||
						(typeof rawPaidAt === "string" && rawPaidAt) ||
						new Date().toISOString(),
					paymentMethod: "sbp",
					fiscalReceiptNumber:
						(typeof rawFiscalNum === "string" && rawFiscalNum) ||
						(typeof rawFiscalId === "string" && rawFiscalId) ||
						`ФД-${activeSbpInvoice.invoiceNumber}`,
				};
				setData((prev) => ({
					...prev,
					invoices: prev.invoices.map((inv) => (inv.id === updatedInvoice.id ? updatedInvoice : inv)),
				}));
				onInvoicePaid?.(updatedInvoice);
				setSbpStatusMessage("Оплата успешно зачислена! Кассовый чек отправлен.");
				setActiveSbpInvoice(null);
				setActiveSbpPayload(null);
				return;
			}
			setSbpStatusMessage("Платёж через СБП пока не поступил от банка. Ожидается проведение транзакции.");
		} catch (err) {
			clientLogger.warn("[useCabinetSbpState] SBP status poll failed", err);
			setSbpStatusMessage("Не удалось связаться со шлюзом СБП. Повторите попытку через несколько секунд.");
		} finally {
			inFlightSbpCheckRef.current = false;
			setIsCheckingSbpStatus(false);
		}
	}, [activeSbpInvoice, onInvoicePaid, setData]);

	const handleOpenBankApp = useCallback((bank: SbpBankMember) => {
		if (!activeSbpPayload || !activeSbpPayload.qrId) return;
		const encodedQrId = encodeURIComponent(activeSbpPayload.qrId);
		const targetUrl =
			bank.id === "sbp_generic" || bank.schemaPrefix === "https://qr.nspk.ru/"
				? activeSbpPayload.sbpNspkPayloadString || `https://qr.nspk.ru/${encodedQrId}`
				: bank.schemaPrefix.includes(activeSbpPayload.qrId) || bank.schemaPrefix.includes(encodedQrId)
					? bank.schemaPrefix
					: `${bank.schemaPrefix}${encodedQrId}`;
		setSbpStatusMessage(`Переход в приложение ${bank.nameRu}...`);
		window.open(targetUrl, "_blank", "noopener,noreferrer");
	}, [activeSbpPayload]);

	return {
		activeSbpInvoice, setActiveSbpInvoice,
		activeSbpPayload, setActiveSbpPayload,
		isCheckingSbpStatus, setIsCheckingSbpStatus,
		sbpStatusMessage, setSbpStatusMessage,
		handleStartSbpPayment, handleCheckSbpPaymentStatus, handleOpenBankApp,
	};
}
