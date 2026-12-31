import { useCallback, useEffect, useRef, useState } from "react";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { probePortalManifestApi } from "../../../../services/portalApi";
import {
	type ClinicGetAppInfo,
	type PortalInstallEnvironment,
	detectPortalInstallEnvironment,
	enablePatientWebPush,
	fetchClinicGetAppInfo,
	getActivePatientPushEndpoint,
	resolvePortalClinicSlug,
	syncClinicPwaHeadMeta,
	unsubscribePatientWebPush,
	unsubscribePatientWebPushOnLogout,
} from "../../../../services/pwa/patientPushService";

export interface UsePortalPwaPushInput {
	readonly clinicSlug?: string | null | undefined;
	readonly organizationId?: string | null | undefined;
	readonly clinicName?: string | undefined;
	readonly portalToken?: string | null | undefined;
	readonly onShowToast?: ((msg: string) => void) | undefined;
}

export interface UsePortalPwaPushState {
	readonly clinicSlug: string | null;
	readonly clinicName: string;
	readonly appInfo: ClinicGetAppInfo | null;
	readonly env: PortalInstallEnvironment;
	readonly isSubscribed: boolean;
	readonly isBusy: boolean;
	readonly isDismissed: boolean;
	readonly isGuideOpen: boolean;
	readonly statusError: string | null;
	readonly openGuide: () => void;
	readonly closeGuide: () => void;
	readonly dismissBanner: () => void;
	readonly enablePush: () => Promise<void>;
	readonly disablePush: () => Promise<void>;
	readonly revokePushOnLogout: () => Promise<void>;
}

function readDismissedFlag(slug: string | null): boolean {
	if (typeof window === "undefined") return false;
	const key = `dente_portal_push_banner_dismissed:${slug ?? "default"}`;
	try {
		return window.localStorage.getItem(key) === "1";
	} catch (err) {
		clientLogger.warn("[usePortalPwaPush] localStorage read failed", { error: String(err) });
		return false;
	}
}

export function resolvePortalPwaClinicName(
	appInfo: Pick<ClinicGetAppInfo, "appName"> | null | undefined,
	inputClinicName?: string | null | undefined,
): string {
	return appInfo?.appName?.trim() || inputClinicName?.trim() || "";
}

export function usePortalPwaPush(input: UsePortalPwaPushInput): UsePortalPwaPushState {
	const clinicSlug = resolvePortalClinicSlug({
		explicitSlug: input.clinicSlug,
		organizationId: input.organizationId,
	});
	const [env, setEnv] = useState<PortalInstallEnvironment>(() => detectPortalInstallEnvironment());
	const [appInfo, setAppInfo] = useState<ClinicGetAppInfo | null>(null);
	const [isSubscribed, setIsSubscribed] = useState(false);
	const [isBusy, setIsBusy] = useState(false);
	const [isGuideOpen, setIsGuideOpen] = useState(false);
	const [statusError, setStatusError] = useState<string | null>(null);
	const [isDismissed, setIsDismissed] = useState<boolean>(() => readDismissedFlag(clinicSlug));
	const lastTokenRef = useRef<string | null>(input.portalToken ?? null);

	useEffect(() => {
		const prevToken = lastTokenRef.current;
		const nextToken = input.portalToken ?? null;
		lastTokenRef.current = nextToken;
		if (prevToken && !nextToken) {
			void unsubscribePatientWebPushOnLogout({
				clinicSlug,
				portalToken: prevToken,
			});
			setIsSubscribed(false);
		}
	}, [clinicSlug, input.portalToken]);

	useEffect(() => {
		setEnv(detectPortalInstallEnvironment());
		setIsDismissed(readDismissedFlag(clinicSlug));
	}, [clinicSlug]);

	useEffect(() => {
		if (!clinicSlug || typeof window === "undefined") return;
		const controller = new AbortController();
		void (async () => {
			const result = await fetchClinicGetAppInfo(clinicSlug, controller.signal);
			if (controller.signal.aborted) return;
			if (result.ok && result.data) {
				setAppInfo(result.data);
				syncClinicPwaHeadMeta(result.data);
			}
			const existingEndpoint = await getActivePatientPushEndpoint(clinicSlug);
			if (!controller.signal.aborted) {
				setIsSubscribed(Boolean(existingEndpoint));
			}
		})();
		return () => {
			controller.abort();
		};
	}, [clinicSlug]);

	const dismissBanner = useCallback(() => {
		setIsDismissed(true);
		if (typeof window !== "undefined") {
			const key = `dente_portal_push_banner_dismissed:${clinicSlug ?? "default"}`;
			try {
				window.localStorage.setItem(key, "1");
			} catch (err) {
				clientLogger.warn("[usePortalPwaPush] localStorage write failed", { error: String(err) });
			}
		}
	}, [clinicSlug]);

	const enablePush = useCallback(async () => {
		if (isBusy) return;
		const currentEnv = detectPortalInstallEnvironment();
		setEnv(currentEnv);

		if (currentEnv.isIosSafari && !currentEnv.isStandalone) {
			setIsGuideOpen(true);
			return;
		}

		if (!clinicSlug) {
			setStatusError("Клиника пока не настроила адрес уведомлений.");
			return;
		}
		if (!input.portalToken) {
			const msg = "Войдите в личный кабинет по номеру телефона, чтобы получать уведомления о визитах.";
			setStatusError(msg);
			input.onShowToast?.(msg);
			return;
		}

		setIsBusy(true);
		setStatusError(null);
		try {
			const manifestOk = await probePortalManifestApi(clinicSlug);
			if (!manifestOk) {
				clientLogger.warn("[usePortalPwaPush] Manifest probe failed", { clinicSlug });
			}

			const vapidPublicKey =
				appInfo?.vapidPublicKey && appInfo.vapidPublicKey.trim().length > 0
					? appInfo.vapidPublicKey.trim()
					: null;

			const result = await enablePatientWebPush({
				clinicSlug,
				portalToken: input.portalToken,
				vapidPublicKey,
			});

			setEnv(detectPortalInstallEnvironment());
			if (result.ok) {
				setIsSubscribed(true);
				setIsGuideOpen(false);
				input.onShowToast?.("Уведомления о визите включены.");
			} else {
				const errText = result.error ?? "Не удалось включить уведомления.";
				setStatusError(errText);
				input.onShowToast?.(errText);
			}
		} catch (err) {
			clientLogger.warn("[usePortalPwaPush] enablePush failed", { error: String(err) });
			setStatusError("Не удалось подключить уведомления о визите.");
		} finally {
			setIsBusy(false);
		}
	}, [appInfo?.vapidPublicKey, clinicSlug, input, isBusy]);

	const disablePush = useCallback(async () => {
		if (isBusy) return;
		if (!input.portalToken) {
			setIsSubscribed(false);
			return;
		}
		setIsBusy(true);
		setStatusError(null);
		try {
			const result = await unsubscribePatientWebPush({
				clinicSlug,
				portalToken: input.portalToken,
			});
			if (result.ok) {
				setIsSubscribed(false);
				input.onShowToast?.("Уведомления о визите отключены.");
			} else {
				const errText = result.error ?? "Не удалось отключить уведомления.";
				setStatusError(errText);
				input.onShowToast?.(errText);
			}
		} finally {
			setIsBusy(false);
		}
	}, [clinicSlug, input, isBusy]);

	const revokePushOnLogout = useCallback(async () => {
		if (!input.portalToken) return;
		await unsubscribePatientWebPushOnLogout({
			clinicSlug,
			portalToken: input.portalToken,
		});
		setIsSubscribed(false);
	}, [clinicSlug, input.portalToken]);

	const clinicName = resolvePortalPwaClinicName(appInfo, input.clinicName);

	return {
		clinicSlug,
		clinicName,
		appInfo,
		env,
		isSubscribed,
		isBusy,
		isDismissed,
		isGuideOpen,
		statusError,
		openGuide: () => setIsGuideOpen(true),
		closeGuide: () => setIsGuideOpen(false),
		dismissBanner,
		enablePush,
		disablePush,
		revokePushOnLogout,
	};
}
