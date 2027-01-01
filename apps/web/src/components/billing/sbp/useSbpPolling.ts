/**
 * apps/web/src/components/billing/sbp/useSbpPolling.ts
 *
 * SBP QR lifecycle: request the QR from the server, count down its TTL, poll the
 * server for the payment status, and let the cashier confirm manually.
 *
 * Honest-contour rules:
 * - The QR comes from `POST /api/sbp/generate-qr` (real NSPK payload). No QR is
 *   drawn while the server has not answered — an invented link cannot be paid.
 * - Status is checked against `GET /api/sbp/status/:operationId`, which looks up
 *   the real payments table by `clientMutationId = sbp:<operationId>`.
 * - Manual confirmation does NOT invent a paid state by itself: it reports the
 *   operation id upward so the caller records the payment through the real
 *   payments API with `clientMutationId = sbp:<operationId>`. After that the
 *   status route finds the payment — the loop closes on the database.
 *
 * Strictly <= 120 lines per Mandate 8b.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { generateUuidV7, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney.js";
import { unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { playTactileEarcon } from "../../../lib/chairsideErgonomics.js";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { showToast } from "../../GlobalToast.js";
import { copySbpUrlToClipboard, fetchSbpDynamicQr, type SbpDynamicQrPayloadData } from "../sbpQrEngine.js";
import type { SbpDynamicQrCardProps } from "./sbpTypes.js";

const sbpStatusResponseSchema = z.object({
	found: z.boolean().optional(),
	status: z.string().nullable().optional(),
});

const fiscalSbpStatusResponseSchema = z
	.object({
		success: z.boolean().optional(),
		paid: z.boolean().optional(),
		status: z.string().nullable().optional(),
		paymentId: z.string().nullable().optional(),
		message: z.string().optional(),
	})
	.passthrough();

export interface FiscalSbpStatusResult {
	readonly ok: boolean;
	readonly statusCode: number;
	readonly paid: boolean;
	readonly status: string | null;
	readonly paymentId: string | null;
	readonly errorMessage?: string | undefined;
}

export async function fetchFiscalSbpStatus(params: {
	readonly orderId: string;
	readonly invoiceId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<FiscalSbpStatusResult> {
	const query = new URLSearchParams({ orderId: params.orderId });
	if (params.invoiceId) {
		query.set("invoiceId", params.invoiceId);
	}
	const res = await fetch(`/api/fiscal/sbp-status?${query.toString()}`, {
		credentials: "same-origin",
		headers: denteClinicalReadHeaders(),
		...(params.signal ? { signal: params.signal } : {}),
	});
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn("fetchFiscalSbpStatus response parse failed", { error: String(parseErr) }, { module: "Billing" });
	}
	const parsed = fiscalSbpStatusResponseSchema.safeParse(unwrapApiEnvelope(raw));
	const data = parsed.success ? parsed.data : null;
	return {
		ok: res.ok,
		statusCode: res.status,
		paid: Boolean(data?.paid || isTerminalPaidSbpStatus(data?.status)),
		status: data?.status ?? null,
		paymentId: data?.paymentId ?? null,
		...(data?.message ? { errorMessage: data.message } : {}),
	};
}

export async function confirmFiscalSbpManual(params: {
	readonly orderId: string;
	readonly qrId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly signal?: AbortSignal | undefined;
}): Promise<FiscalSbpStatusResult> {
	const mutationId = generateUuidV7();
	const res = await fetch("/api/fiscal/sbp-status", {
		method: "POST",
		credentials: "same-origin",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": mutationId,
		}),
		body: JSON.stringify({
			orderId: params.orderId,
			...(params.qrId ? { qrId: params.qrId } : {}),
			...(params.invoiceId ? { invoiceId: params.invoiceId } : {}),
			action: "confirm_manual",
		}),
		...(params.signal ? { signal: params.signal } : {}),
	});
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.warn("confirmFiscalSbpManual response parse failed", { error: String(parseErr) }, { module: "Billing" });
	}
	const parsed = fiscalSbpStatusResponseSchema.safeParse(unwrapApiEnvelope(raw));
	const data = parsed.success ? parsed.data : null;
	return {
		ok: res.ok,
		statusCode: res.status,
		paid: Boolean(data?.paid || isTerminalPaidSbpStatus(data?.status)),
		status: data?.status ?? null,
		paymentId: data?.paymentId ?? null,
		...(data?.message ? { errorMessage: data.message } : {}),
	};
}

export const PAID_SBP_STATUSES = new Set([
	"PAID",
	"DEPOSITED",
	"SETTLED",
	"CONFIRMED",
	"paid",
	"success",
	"deposited",
]);

export const REJECTED_SBP_STATUSES = new Set([
	"failed",
	"FAILED",
	"expired",
	"EXPIRED",
	"cancelled",
	"CANCELLED",
	"refunded",
	"REFUNDED",
	"voided",
	"VOIDED",
]);

export function isTerminalPaidSbpStatus(remoteStatus: string | undefined | null): boolean {
	if (!remoteStatus) return false;
	return PAID_SBP_STATUSES.has(remoteStatus.trim());
}

export function resolveSbpManualCheckMessage(remoteStatus: string | undefined | null): string {
	if (remoteStatus && REJECTED_SBP_STATUSES.has(remoteStatus.trim())) {
		return "Платёж СБП отклонён или просрочен — сформируйте новый QR";
	}
	return "Оплата банком ещё не подтверждена";
}

export function useSbpPolling(
	props: SbpDynamicQrCardProps & {
		readonly currencyCode?: WorldCurrencyCode | undefined;
		readonly locale?: string | undefined;
	},
) {
	const {
		sumRub, orderId, invoiceId, patientId, patientName, clinicLegalName,
		ttlSeconds = 300, onPaymentSuccess, hideManualConfirm = false,
		currencyCode, locale,
	} = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const [status, setStatus] = useState<"loading" | "awaiting" | "paid" | "expired" | "unavailable">("loading");
	const [secondsLeft, setSecondsLeft] = useState<number>(ttlSeconds);
	const [isCopied, setIsCopied] = useState<boolean>(false);
	const [qrIteration, setQrIteration] = useState<number>(0);
	const [isCheckingSbp, setIsCheckingSbp] = useState<boolean>(false);
	const [sbpCheckMessage, setSbpCheckMessage] = useState<string | null>(null);
	const [qrData, setQrData] = useState<SbpDynamicQrPayloadData | null>(null);
	const [qrErrorRu, setQrErrorRu] = useState<string | null>(null);
	// Идемпотентная операция живёт, пока QR на экране; при смене пациента/счёта/суммы или «Обновить» создаётся новая.
	const operationIdRef = useRef<string>(generateUuidV7());
	const contextKey = `${patientId ?? ""}|${invoiceId ?? ""}|${orderId ?? ""}|${sumRub}`;
	const lastContextKeyRef = useRef<string>(contextKey);
	const mountedRef = useRef<boolean>(true);
	const qrAbortRef = useRef<AbortController | null>(null);
	const pollAbortRef = useRef<AbortController | null>(null);
	const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const clearFeedbackTimer = useCallback(() => {
		if (feedbackTimerRef.current !== null) {
			clearTimeout(feedbackTimerRef.current);
			feedbackTimerRef.current = null;
		}
	}, []);

	const scheduleFeedbackClear = useCallback(() => {
		clearFeedbackTimer();
		feedbackTimerRef.current = setTimeout(() => {
			feedbackTimerRef.current = null;
			if (mountedRef.current) setSbpCheckMessage(null);
		}, 3500);
	}, [clearFeedbackTimer]);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			qrAbortRef.current?.abort();
			pollAbortRef.current?.abort();
			clearFeedbackTimer();
			if (copyTimerRef.current !== null) {
				clearTimeout(copyTimerRef.current);
				copyTimerRef.current = null;
			}
		};
	}, [clearFeedbackTimer]);

	const loadQr = useCallback(async () => {
		if (lastContextKeyRef.current !== contextKey) {
			lastContextKeyRef.current = contextKey;
			operationIdRef.current = generateUuidV7();
			setSbpCheckMessage(null);
		}
		qrAbortRef.current?.abort();
		pollAbortRef.current?.abort();
		const ac = new AbortController();
		qrAbortRef.current = ac;

		setStatus("loading");
		setQrErrorRu(null);
		const result = await fetchSbpDynamicQr({
			sumRub,
			orderId,
			invoiceId,
			patientId,
			patientName,
			clinicLegalName,
			ttlSeconds,
			operationId: operationIdRef.current,
			signal: ac.signal,
		});
		if (!mountedRef.current || ac.signal.aborted) return;
		if (result.qr) {
			setQrData(result.qr);
			setSecondsLeft(result.qr.ttlSeconds);
			setStatus("awaiting");
		} else {
			setQrData(null);
			setQrErrorRu(result.errorRu);
			setStatus("unavailable");
		}
	}, [contextKey, sumRub, orderId, invoiceId, patientId, patientName, clinicLegalName, ttlSeconds]);

	useEffect(() => {
		void loadQr();
	}, [loadQr, qrIteration]);

	const handleConfirmPayment = useCallback((resolvedPaymentId?: string, alreadyRecorded = false) => {
		if (!qrData || status === "paid" || !mountedRef.current) return;
		setStatus("paid");
		playTactileEarcon("pay");
		const formattedSum = formatMajorDisplayMoney(sumRub, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
		showToast(
			alreadyRecorded
				? `Оплата ${formattedSum} по СБП получена, чек в очереди`
				: `Оплата ${formattedSum} по СБП проведена`,
			"success",
		);
		onPaymentSuccess?.({
			operationId: qrData.operationId,
			paymentId: resolvedPaymentId || qrData.operationId,
			sumRub,
			method: "sbp",
			timestampIso: new Date().toISOString(),
			alreadyRecorded,
		});
	}, [qrData, status, sumRub, effectiveCurrency, effectiveLocale, onPaymentSuccess]);

	const pollSbpStatus = useCallback(async (manual = false): Promise<boolean> => {
		if (!qrData || status === "paid") return false;
		pollAbortRef.current?.abort();
		const ac = new AbortController();
		pollAbortRef.current = ac;
		if (manual) setIsCheckingSbp(true);
		try {
			let remoteStatus: string | null | undefined = null;
			const res = await fetch(`/api/sbp/status/${encodeURIComponent(qrData.operationId)}`, {
				credentials: "same-origin",
				headers: denteClinicalReadHeaders(),
				signal: ac.signal,
			});
			if (!mountedRef.current || ac.signal.aborted) return false;
			if (res.ok) {
				let json: z.infer<typeof sbpStatusResponseSchema> | null = null;
				try {
					const raw: unknown = await res.json();
					const parsed = sbpStatusResponseSchema.safeParse(unwrapApiEnvelope(raw));
					if (parsed.success) {
						json = parsed.data;
					} else {
						clientLogger.warn("useSbpPolling unexpected status response shape", parsed.error, {
							module: "Billing",
						});
					}
				} catch (parseErr: unknown) {
					clientLogger.warn("useSbpPolling response parse failed", { error: String(parseErr) });
				}
				remoteStatus = json?.status?.trim();
				if (json?.found && isTerminalPaidSbpStatus(remoteStatus)) {
					setSbpCheckMessage(null);
					handleConfirmPayment(undefined, true);
					return true;
				}
			}

			const fiscalStatus = await fetchFiscalSbpStatus({
				orderId: qrData.operationId,
				invoiceId,
				signal: ac.signal,
			});
			if (!mountedRef.current || ac.signal.aborted) return false;
			if (fiscalStatus.ok && fiscalStatus.paid) {
				setSbpCheckMessage(null);
				handleConfirmPayment(fiscalStatus.paymentId ?? undefined, true);
				return true;
			}

			if (manual) {
				const effectiveStatus = remoteStatus || fiscalStatus.status;
				if (res.ok || fiscalStatus.ok) {
					setSbpCheckMessage(resolveSbpManualCheckMessage(effectiveStatus));
				} else {
					setSbpCheckMessage("Не удалось проверить статус оплаты в банке");
				}
				scheduleFeedbackClear();
			}
		} catch (pollErr: unknown) {
			if (ac.signal.aborted || !mountedRef.current) return false;
			clientLogger.warn("useSbpPolling status check failed", pollErr, { module: "Billing" });
			if (manual) {
				setSbpCheckMessage("Нет связи с сервером — повторите проверку");
				scheduleFeedbackClear();
			}
		} finally {
			if (manual && mountedRef.current) setIsCheckingSbp(false);
		}
		return false;
	}, [qrData, status, invoiceId, handleConfirmPayment, scheduleFeedbackClear]);

	useEffect(() => {
		if (status !== "awaiting") return;
		const timer = setInterval(() => {
			setSecondsLeft((prev) => {
				if (prev <= 1) {
					setStatus("expired");
					return 0;
				}
				return prev - 1;
			});
		}, 1000);
		return () => clearInterval(timer);
	}, [status]);

	useEffect(() => {
		if (status !== "awaiting") return;
		const pollInterval = setInterval(() => { void pollSbpStatus(false); }, 3000);
		return () => clearInterval(pollInterval);
	}, [status, pollSbpStatus]);

	const handleManualConfirmation = useCallback(async () => {
		if (hideManualConfirm || !qrData || status === "paid") return;
		const alreadyPaid = await pollSbpStatus(true);
		if (alreadyPaid || !mountedRef.current) return;

		setIsCheckingSbp(true);
		try {
			const confirmRes = await confirmFiscalSbpManual({
				orderId: qrData.operationId,
				...(orderId ? { qrId: orderId } : {}),
				...(invoiceId ? { invoiceId } : {}),
			});
			if (!mountedRef.current) return;
			if (confirmRes.ok && confirmRes.paid) {
				setSbpCheckMessage(null);
				handleConfirmPayment(confirmRes.paymentId ?? undefined, true);
				return;
			}
			if (confirmRes.errorMessage) {
				setSbpCheckMessage(confirmRes.errorMessage);
				scheduleFeedbackClear();
			}
		} catch (confirmErr: unknown) {
			if (!mountedRef.current) return;
			clientLogger.warn("useSbpPolling manual confirm failed", confirmErr, { module: "Billing" });
			setSbpCheckMessage("Не удалось подтвердить оплату СБП на сервере");
			scheduleFeedbackClear();
		} finally {
			if (mountedRef.current) setIsCheckingSbp(false);
		}
	}, [hideManualConfirm, qrData, status, orderId, invoiceId, pollSbpStatus, handleConfirmPayment, scheduleFeedbackClear]);

	const handleCopyLink = async () => {
		if (!qrData) return;
		const ok = await copySbpUrlToClipboard(qrData.nspkUrl);
		if (ok && mountedRef.current) {
			setIsCopied(true);
			if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(() => {
				copyTimerRef.current = null;
				if (mountedRef.current) setIsCopied(false);
			}, 2500);
			showToast("Ссылка СБП скопирована в буфер", "info");
		}
	};

	const handleRefreshQr = () => {
		operationIdRef.current = generateUuidV7();
		setQrIteration((prev) => prev + 1);
	};

	return {
		status, secondsLeft, isCopied, isCheckingSbp, sbpCheckMessage, qrData, qrErrorRu,
		handleConfirmPayment, pollSbpStatus, handleManualConfirmation, handleCopyLink, handleRefreshQr,
	};
}
