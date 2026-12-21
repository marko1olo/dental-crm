import { useCallback, useEffect, useState } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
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
	const [secondsLeft, setSecondsLeft] = useState<number>(60);
	const [connectedPhone, setConnectedPhone] = useState<string | null>(null);
	const [deviceModel, setDeviceModel] = useState<string | null>(null);
	const [isPairingCodeMode, setIsPairingCodeMode] = useState(false);
	const [phoneInput, setPhoneInput] = useState("");
	const [isQrLoading, setIsQrLoading] = useState(false);

	// WABA State
	const [wabaAccountIdDraft, setWabaAccountIdDraft] = useState("");
	const [isTestingWaba, setIsTestingWaba] = useState(false);
	const [wabaTestResult, setWabaTestResult] = useState<WabaTestResult | null>(null);

	// Webhook URL
	const webhookUrl = serverBaseUrl
		? `${serverBaseUrl}/api/whatsapp/webhook`
		: typeof window !== "undefined"
			? `${window.location.origin}/api/whatsapp/webhook`
			: "https://clinic.example.com/api/whatsapp/webhook";

	const copyWebhook = useCallback(() => {
		void copyToClinicClipboard(webhookUrl).then((copied) => {
			showToast(
				copied ? "Webhook URL скопирован" : "Не удалось скопировать Webhook URL",
				copied ? "info" : "warning",
			);
		});
	}, [webhookUrl]);

	// Запуск / Обновление QR-сессии
	const startQrSession = useCallback(
		async (force = false) => {
			setIsQrLoading(true);
			try {
				const res = await startWhatsappQrSessionRaw({
					phone: isPairingCodeMode ? phoneInput : null,
					forceRefresh: force,
				});

				if (res.ok && isPlainRecord(res.data)) {
					const data = res.data;
					if (typeof data.qrDataUrl === "string") setQrDataUrl(data.qrDataUrl);
					if (typeof data.pairingCode === "string" || data.pairingCode === null) {
						setPairingCode(data.pairingCode);
					}
					setSecondsLeft(typeof data.expiresInSeconds === "number" ? data.expiresInSeconds : 60);
					if (data.status === "authenticated" && typeof data.connectedPhone === "string") {
						setConnectedPhone(data.connectedPhone);
					}
				}
			} catch (err) {
				clientLogger.warn("[useWhatsappPanelState] startQrSession failed", err);
				setSecondsLeft(60);
			} finally {
				setIsQrLoading(false);
			}
		},
		[isPairingCodeMode, phoneInput],
	);

	// Проверка статуса QR-сессии
	const fetchQrStatus = useCallback(async () => {
		try {
			const res = await fetchWhatsappQrStatusRaw();
			if (res.ok && isPlainRecord(res.data)) {
				const data = res.data;
				if (data.status === "authenticated" && typeof data.connectedPhone === "string") {
					setConnectedPhone(data.connectedPhone);
					setDeviceModel(
						typeof data.deviceModel === "string"
							? data.deviceModel
							: "WhatsApp Web Multi-Device",
					);
				} else if (data.status === "qr_ready") {
					if (typeof data.secondsLeft === "number") setSecondsLeft(data.secondsLeft);
					if (typeof data.qrDataUrl === "string") setQrDataUrl(data.qrDataUrl);
					if (typeof data.pairingCode === "string") setPairingCode(data.pairingCode);
				}
			}
		} catch (err) {
			clientLogger.warn("[useWhatsappPanelState] fetchQrStatus failed", err);
		}
	}, []);

	useEffect(() => {
		void fetchQrStatus();
		void startQrSession();
	}, [fetchQrStatus, startQrSession]);

	useEffect(() => {
		if (connectedPhone) return;
		const timer = setInterval(() => {
			setSecondsLeft((prev) => {
				if (prev <= 1) {
					void startQrSession(true);
					return 60;
				}
				return prev - 1;
			});
		}, 1000);
		return () => clearInterval(timer);
	}, [connectedPhone, startQrSession]);

	const handleDisconnectQr = useCallback(async () => {
		try {
			await disconnectWhatsappQrSession();
			setConnectedPhone(null);
			setDeviceModel(null);
			showToast("Рабочий телефон отвязан от клиники", "info");
			void startQrSession(true);
		} catch (err) {
			clientLogger.warn("[useWhatsappPanelState] disconnect QR failed", err);
			setConnectedPhone(null);
			void startQrSession(true);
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
		setTimeout(() => {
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
