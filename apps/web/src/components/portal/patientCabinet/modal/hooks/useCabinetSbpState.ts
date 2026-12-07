import { useCallback, useEffect, useRef, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { isPlainRecord } from "../../../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../../../services/logging/clientLogger";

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
	const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (closeTimerRef.current) {
				clearTimeout(closeTimerRef.current);
				closeTimerRef.current = null;
			}
		};
	}, []);

	const handleStartSbpPayment = useCallback(async (invoice: PatientInvoiceItem) => {
		setActiveSbpInvoice(invoice);
		setActiveSbpPayload(null);
		setIsCheckingSbpStatus(false);
		setSbpStatusMessage("Генерация платёжного QR-кода СБП...");

		const token = typeof window !== "undefined" ? localStorage.getItem("dente_portal_token") : null;
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		};
		if (token) headers.Authorization = `Bearer ${token}`;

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
			const res = await fetch("/api/portal/payments/create-sbp-qr", {
				method: "POST",
				headers,
				body: JSON.stringify({
					invoiceId: invoice.id,
					amountRub: invoice.remainingAmountRub > 0 ? invoice.remainingAmountRub : invoice.totalAmountRub,
				}),
			});

			let parsedPayload: SbpQrPayload | null = null;
			let serverMessage: string | undefined;
			try {
				const raw: unknown = await res.json();
				if (isPlainRecord(raw)) {
					const rawMsg = Reflect.get(raw, "message");
					if (typeof rawMsg === "string" && rawMsg) serverMessage = rawMsg;
					const rawSbp = Reflect.get(raw, "sbpPayload");
					if (isSbpQrPayload(rawSbp)) parsedPayload = rawSbp;
				}
			} catch (parseErr) {
				clientLogger.warn("[useCabinetSbpState] create-sbp-qr JSON parse failed", {
					status: res.status,
					error: String(parseErr),
				});
			}

			if (res.ok && parsedPayload) {
				setActiveSbpPayload(parsedPayload);
				setSbpStatusMessage(null);
				return;
			}
			tryLocalFallback(serverMessage);
		} catch (err) {
			clientLogger.warn("[useCabinetSbpState] create-sbp-qr request failed", { error: String(err) });
			tryLocalFallback();
		}
	}, [clinicInfo]);

	const handleCheckSbpPaymentStatus = useCallback(async () => {
		if (!activeSbpInvoice || inFlightSbpCheckRef.current) return;
		inFlightSbpCheckRef.current = true;
		setIsCheckingSbpStatus(true);
		setSbpStatusMessage("Запрос подтверждения транзакции в шлюзе НСПК...");
		try {
			const invoiceId = activeSbpInvoice.id;
			const invoiceNumber = activeSbpInvoice.invoiceNumber;
			const queryUrl = `/api/portal/payments/status?invoiceId=${encodeURIComponent(invoiceId)}&invoiceNumber=${encodeURIComponent(invoiceNumber)}`;

			const token = typeof window !== "undefined" ? localStorage.getItem("dente_portal_token") : null;
			const headers: Record<string, string> = { Accept: "application/json" };
			if (token) headers.Authorization = `Bearer ${token}`;

			const res = await fetch(queryUrl, { headers });
			if (res.ok) {
				let statusObj: Record<string, unknown> | null = null;
				try {
					const rawStatus: unknown = await res.json();
					if (isPlainRecord(rawStatus)) statusObj = rawStatus;
				} catch (parseErr) {
					clientLogger.warn("[useCabinetSbpState] payment status JSON parse failed", {
						error: String(parseErr),
					});
				}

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
					if (closeTimerRef.current) {
						clearTimeout(closeTimerRef.current);
					}
					closeTimerRef.current = setTimeout(() => {
						closeTimerRef.current = null;
						setActiveSbpInvoice(null);
						setActiveSbpPayload(null);
					}, 1500);
					return;
				}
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
