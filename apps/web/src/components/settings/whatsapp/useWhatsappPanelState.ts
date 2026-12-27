import { useCallback, useEffect, useRef, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import { buildWhatsappWebhookUrl } from "../../../services/communicationsApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	settingsRequestRawResult,
} from "../../../services/settingsApi.js";
import {
	disconnectWhatsappQrSession,
	fetchWhatsappQrStatusRaw,
	startWhatsappQrSessionRaw,
} from "../../../features/settings-onboarding/sections/integrations/integrationsApi.js";
import { showToast } from "../../GlobalToast.js";
import { copyToClinicClipboard } from "../../ui";
import type { GatewayMode, QrProvider, WabaTestResult } from "./types.js";

export const DEFAULT_WA_QR_NOT_CONFIGURED_MESSAGE =
	"Подключение по QR не настроено — используйте Wazzup24, Green-API или официальный WhatsApp Business.";

function extractQrNotConfiguredMessage(status: number, data: unknown): string | null {
	const rec = isPlainRecord(data) ? data : null;
	const isNotConfigured =
		status === 503 ||
		rec?.error === "WHATSAPP_QR_GATEWAY_NOT_CONFIGURED" ||
		rec?.status === "not_configured";
	if (!isNotConfigured) return null;
	if (rec && typeof rec.message === "string" && rec.message.trim().length > 0) {
		return rec.message.trim();
	}
	return DEFAULT_WA_QR_NOT_CONFIGURED_MESSAGE;
}

export interface UseWhatsappPanelStateParams {
	phoneNumberIdDraft: string;
	accessTokenDraft: string;
	serverBaseUrl?: string | undefined;
}

export function useWhatsappPanelState({
	phoneNumberIdDraft,
	accessTokenDraft,
	serverBaseUrl,
}: UseWhatsappPanelStateParams) {
	const [cleanSavedNotice, setCleanSavedNotice] = useState(false);
	const [gatewayMode, setGatewayMode] = useState<GatewayMode>("cloud_api");
	const [qrProvider, setQrProvider] = useState<QrProvider>("green_api");
	const [openQrStep, setOpenQrStep] = useState<number | null>(1);

	// QR Hub States
	const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
	const [pairingCode, setPairingCode] = useState<string | null>(null);
	const [secondsLeft, setSecondsLeft] = useState<number>(0);
	const [connectedPhone, setConnectedPhone] = useState<string | null>(null);
	const [deviceModel, setDeviceModel] = useState<string | null>(null);
	const [isPairingCodeMode, setIsPairingCodeMode] = useState(false);
	const [phoneInput, setPhoneInput] = useState("");
	const [isQrLoading, setIsQrLoading] = useState(false);
	const [qrNotConfiguredMessage, setQrNotConfiguredMessage] = useState<string | null>(null);
	const [qrError, setQrError] = useState<string | null>(null);

	const isPairingCodeModeRef = useRef(isPairingCodeMode);
	const phoneInputRef = useRef(phoneInput);
	const cleanSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const hasInitializedQrRef = useRef(false);

	useEffect(() => {
		isPairingCodeModeRef.current = isPairingCodeMode;
	}, [isPairingCodeMode]);

	useEffect(() => {
		phoneInputRef.current = phoneInput;
	}, [phoneInput]);

	useEffect(() => {
		return () => {
			if (cleanSavedTimerRef.current) {
				clearTimeout(cleanSavedTimerRef.current);
				cleanSavedTimerRef.current = null;
			}
		};
	}, []);

	// WABA State
	const [wabaAccountIdDraft, setWabaAccountIdDraft] = useState("");
	const [isTestingWaba, setIsTestingWaba] = useState(false);
	const [wabaTestResult, setWabaTestResult] = useState<WabaTestResult | null>(null);

	// Адрес входящих событий
	const webhookUrl = buildWhatsappWebhookUrl(serverBaseUrl);

	const copyWebhook = useCallback(() => {
		void copyToClinicClipboard(webhookUrl).then((copied) => {
			showToast(
				copied
					? "Адрес входящих событий скопирован"
					: "Не удалось скопировать адрес входящих событий",
				copied ? "info" : "warning",
			);
		});
	}, [webhookUrl]);

	// Запуск / обновление QR-сессии (без автоповторов при 503 not_configured)
	const startQrSession = useCallback(async (force = false) => {
		setIsQrLoading(true);
		setQrError(null);
		try {
			const res = await startWhatsappQrSessionRaw({
				phone: isPairingCodeModeRef.current ? phoneInputRef.current : null,
				forceRefresh: force,
			});

			const notConfiguredMsg = extractQrNotConfiguredMessage(res.status, res.data);
			if (notConfiguredMsg) {
				setQrDataUrl(null);
				setPairingCode(null);
				setSecondsLeft(0);
				setQrNotConfiguredMessage(notConfiguredMsg);
				return;
			}

			if (res.ok && isPlainRecord(res.data)) {
				const data = res.data;
				setQrNotConfiguredMessage(null);
				if (typeof data.qrDataUrl === "string") setQrDataUrl(data.qrDataUrl);
				if (typeof data.pairingCode === "string" || data.pairingCode === null) {
					setPairingCode(data.pairingCode);
				}
				setSecondsLeft(
					typeof data.expiresInSeconds === "number" && data.expiresInSeconds > 0
						? data.expiresInSeconds
						: 0,
				);
				if (data.status === "authenticated" && typeof data.connectedPhone === "string") {
					setConnectedPhone(data.connectedPhone);
				}
				return;
			}

			const errMsg =
				isPlainRecord(res.data) && typeof res.data.message === "string" && res.data.message.trim()
					? res.data.message.trim()
					: "Не удалось получить QR-код — попробуйте позже или выберите официальный WhatsApp Business.";
			clientLogger.warn("[useWhatsappPanelState] startQrSession returned non-OK", {
				status: res.status,
			});
			setQrDataUrl(null);
			setSecondsLeft(0);
			setQrError(errMsg);
		} catch (err) {
			clientLogger.warn("[useWhatsappPanelState] startQrSession failed", err);
			setQrDataUrl(null);
			setSecondsLeft(0);
			setQrError("Не удалось связаться с сервером WhatsApp. Проверьте соединение и нажмите «Повторить».");
		} finally {
			setIsQrLoading(false);
		}
	}, []);

	// Проверка статуса QR-сессии
	const fetchQrStatus = useCallback(async (): Promise<"authenticated" | "qr_ready" | "not_configured" | "other"> => {
		try {
			const res = await fetchWhatsappQrStatusRaw();
			const notConfiguredMsg = extractQrNotConfiguredMessage(res.status, res.data);
			if (notConfiguredMsg) {
				setQrDataUrl(null);
				setPairingCode(null);
				setSecondsLeft(0);
				setQrError(null);
				setQrNotConfiguredMessage(notConfiguredMsg);
				return "not_configured";
			}
			if (res.ok && isPlainRecord(res.data)) {
				const data = res.data;
				if (data.status === "authenticated" && typeof data.connectedPhone === "string") {
					setQrNotConfiguredMessage(null);
					setQrError(null);
					setConnectedPhone(data.connectedPhone);
					setDeviceModel(
						typeof data.deviceModel === "string"
							? data.deviceModel
							: "WhatsApp Web Multi-Device",
					);
					return "authenticated";
				}
				if (data.status === "qr_ready") {
					setQrNotConfiguredMessage(null);
					setQrError(null);
					if (typeof data.secondsLeft === "number") setSecondsLeft(data.secondsLeft);
					if (typeof data.qrDataUrl === "string") setQrDataUrl(data.qrDataUrl);
					if (typeof data.pairingCode === "string") setPairingCode(data.pairingCode);
					return "qr_ready";
				}
			}
		} catch (err) {
			clientLogger.warn("[useWhatsappPanelState] fetchQrStatus failed", err);
		}
		return "other";
	}, []);

	useEffect(() => {
		void fetchQrStatus();
	}, [fetchQrStatus]);

	useEffect(() => {
		if (gatewayMode !== "qr_gateway" || hasInitializedQrRef.current) return;
		hasInitializedQrRef.current = true;
		void (async () => {
			const status = await fetchQrStatus();
			if (status === "other") {
				await startQrSession();
			}
		})();
	}, [gatewayMode, fetchQrStatus, startQrSession]);

	useEffect(() => {
		if (
			gatewayMode !== "qr_gateway" ||
			connectedPhone ||
			qrNotConfiguredMessage ||
			qrError ||
			!qrDataUrl
		) {
			return;
		}
		const timer = setInterval(() => {
			setSecondsLeft((prev) => {
				if (prev <= 1) {
					void startQrSession(true);
					return 0;
				}
				return prev - 1;
			});
		}, 1000);
		return () => clearInterval(timer);
	}, [gatewayMode, connectedPhone, qrNotConfiguredMessage, qrError, qrDataUrl, startQrSession]);

	const handleDisconnectQr = useCallback(async () => {
		try {
			await disconnectWhatsappQrSession();
			setConnectedPhone(null);
			setDeviceModel(null);
			setQrDataUrl(null);
			setSecondsLeft(0);
			showToast("Рабочий телефон отвязан от клиники", "info");
			await startQrSession(true);
		} catch (err) {
			clientLogger.warn("[useWhatsappPanelState] disconnect QR failed", err);
			showToast("Не удалось отвязать рабочий телефон. Проверьте связь и повторите.", "warning");
		}
	}, [startQrSession]);

	const handleSimulateScan = useCallback(async () => {
		await fetchQrStatus();
	}, [fetchQrStatus]);

	const handleTestWaba = useCallback(async () => {
		setIsTestingWaba(true);
		setWabaTestResult(null);
		try {
			const res = await settingsRequestRawResult("POST", "/api/whatsapp/waba/test", {
				phoneNumberId: phoneNumberIdDraft.trim() || undefined,
				accessToken: accessTokenDraft.trim() || undefined,
			});
			const data = isPlainRecord(res.data) ? res.data : {};
			if (res.ok && data.ok === true) {
				setWabaTestResult({
					ok: true,
					...(typeof data.verifiedName === "string"
						? { verifiedName: data.verifiedName }
						: {}),
					...(typeof data.displayPhoneNumber === "string"
						? { displayPhoneNumber: data.displayPhoneNumber }
						: {}),
					...(typeof data.qualityRating === "string"
						? { qualityRating: data.qualityRating }
						: {}),
					...(typeof data.message === "string" ? { message: data.message } : {}),
				});
				showToast("Связь с Meta Graph API подтверждена", "success");
			} else {
				const errMsg =
					typeof data.message === "string"
						? data.message
						: "Ошибка авторизации в Meta Graph API";
				setWabaTestResult({
					ok: false,
					message: errMsg,
				});
				showToast("Ошибка подключения к Meta", "error");
			}
		} catch (err) {
			setWabaTestResult({
				ok: false,
				message: `Сеть недоступна: ${String(err)}`,
			});
		} finally {
			setIsTestingWaba(false);
		}
	}, [accessTokenDraft, phoneNumberIdDraft]);

	const triggerCleanSavedToast = useCallback(() => {
		setCleanSavedNotice(true);
		if (cleanSavedTimerRef.current) {
			clearTimeout(cleanSavedTimerRef.current);
		}
		cleanSavedTimerRef.current = setTimeout(() => {
			cleanSavedTimerRef.current = null;
			setCleanSavedNotice(false);
		}, 2500);
	}, []);

	return {
		gatewayMode,
		setGatewayMode,
		qrProvider,
		setQrProvider,
		openQrStep,
		setOpenQrStep,
		qrDataUrl,
		pairingCode,
		secondsLeft,
		connectedPhone,
		deviceModel,
		isPairingCodeMode,
		setIsPairingCodeMode,
		phoneInput,
		setPhoneInput,
		isQrLoading,
		qrNotConfiguredMessage,
		qrError,
		wabaAccountIdDraft,
		setWabaAccountIdDraft,
		isTestingWaba,
		wabaTestResult,
		webhookUrl,
		copyWebhook,
		startQrSession,
		handleDisconnectQr,
		handleSimulateScan,
		handleTestWaba,
		cleanSavedNotice,
		triggerCleanSavedToast,
	};
}
