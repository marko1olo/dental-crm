/**
 * TopBarNotices — Системные уведомления, демо-баннер и ошибки (Мандат 8b, <= 120 строк).
 */

import React, { type Dispatch, type SetStateAction } from "react";
import { AlertTriangle, Bot, Rocket } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { isDemoShowcaseMode, disableDemoShowcaseMode } from "../../../lib/demoMode";
import { clearOfflineClinicCaches } from "../../../services/offline/offlineStorage";
import { purgePatientClinicalCacheFromIdb } from "../../../services/offline/storage/idbClinicalCache";
import { clientLogger } from "../../../services/logging/clientLogger";
import { clearCachedAuthTokens } from "../../../lib/apiAuthFetch";
import { setApiCacheScope } from "../../../lib/apiCache/index";
import { resetRoleScopedClientState } from "../../../lib/chairsideSessionBarrier";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_PRIVACY_SHIELD_LOCKED_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
} from "../../../lib/safeLocalStorage";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useClinicShellStore } from "../../../store/useClinicShellStore";
import { useRealtimeSyncAndToastStore } from "../../../store/useRealtimeSyncAndToastStore";
import { useTranslation } from "../../../i18n";
import { DemoModeBanner } from "../../demo/DemoModeBanner";
import { DenteButton } from "../../ui";
import type { DenteTelegramHandoffTarget } from "../../../AppConstants";

export interface TopBarNoticesProps {
	clinicName?: string | undefined;
	currentView?: string | undefined;
	defaultClinicNoticeHidden?: boolean | undefined;
	setDefaultClinicNoticeHidden?: Dispatch<SetStateAction<boolean>> | undefined;
	reopenOnboarding?: (() => void) | undefined;
	error?: string | null | undefined;
	setError?: Dispatch<SetStateAction<string | null>> | undefined;
	uiPreferencesSyncError?: string | null | undefined;
	setUiPreferencesSyncError?: Dispatch<SetStateAction<string | null>> | undefined;
	telegramHandoffNotice?: DenteTelegramHandoffTarget | null | undefined;
	setTelegramHandoffNotice?: Dispatch<SetStateAction<DenteTelegramHandoffTarget | null>> | undefined;
}

export interface ClearDemoSessionDeps {
	readonly disableDemo?: (() => void) | undefined;
	readonly clearOfflineCaches?: (() => void) | undefined;
	readonly purgeIdbPhi?: (() => Promise<number>) | undefined;
	readonly removeStorageKey?: ((key: string) => void) | undefined;
	readonly resetClientState?: (() => Promise<void>) | undefined;
	readonly stripDemoUrlParams?: ((targetHash: string) => void) | undefined;
	readonly navigateHash?: ((hash: string) => void) | undefined;
	readonly dispatchAuthUpdated?: (() => void) | undefined;
	readonly logWarn?: ((message: string, err: unknown) => void) | undefined;
}

function defaultStripDemoUrlParams(): void {
	if (typeof window === "undefined" || !window.history || typeof window.history.replaceState !== "function") {
		return;
	}
	const pathname = window.location?.pathname || "/";
	const searchParams = new URLSearchParams(window.location?.search || "");
	if (!searchParams.has("demo") && !searchParams.has("showcase")) {
		return;
	}
	searchParams.delete("demo");
	searchParams.delete("showcase");
	const nextSearch = searchParams.toString();
	const currentHash = window.location?.hash || "";
	const nextUrl = `${pathname}${nextSearch ? `?${nextSearch}` : ""}${currentHash}`;
	window.history.replaceState(null, "", nextUrl);
}

async function defaultResetDemoClientState(): Promise<void> {
	clearCachedAuthTokens();
	setApiCacheScope(null);
	await resetRoleScopedClientState({
		nextRole: "assistant",
		resetSelectedPatient: true,
		navigate: () => {},
	});
}

export async function executeClearDemoSession(
	redirectUrl?: string,
	deps?: ClearDemoSessionDeps,
): Promise<void> {
	(deps?.disableDemo ?? disableDemoShowcaseMode)();
	(deps?.clearOfflineCaches ?? clearOfflineClinicCaches)();
	const removeKey = deps?.removeStorageKey ?? safeLocalStorageRemoveItem;
	removeKey(DENTE_CLINIC_TOKEN_KEY);
	removeKey(DENTE_STAFF_TOKEN_KEY);
	removeKey(DENTE_PRIVACY_SHIELD_LOCKED_KEY);
	removeKey("dente_session_locked");
	removeKey("dente_demo_active_role");
	try {
		await (deps?.purgeIdbPhi ?? purgePatientClinicalCacheFromIdb)();
	} catch (err: unknown) {
		const logWarn =
			deps?.logWarn ??
			((message: string, error: unknown) => {
				clientLogger.warn(message, error);
			});
		logWarn("[TopBarNotices] Failed to purge IDB clinical cache on demo exit:", err);
	}
	await (deps?.resetClientState ?? defaultResetDemoClientState)();
	const targetHash = redirectUrl || "#/auth/login";
	(deps?.stripDemoUrlParams ?? defaultStripDemoUrlParams)(targetHash);
	(deps?.navigateHash ?? ((hash: string) => {
		navigateClinicHash(hash, { replace: true });
	}))(targetHash);
	(deps?.dispatchAuthUpdated ?? (() => {
		if (typeof window !== "undefined") {
			window.dispatchEvent(new Event("dente:auth-updated"));
		}
	}))();
}

export const TopBarNotices = React.memo(function TopBarNotices({
	clinicName,
	currentView: currentViewProp,
	defaultClinicNoticeHidden: defaultClinicNoticeHiddenProp,
	setDefaultClinicNoticeHidden: setDefaultClinicNoticeHiddenProp,
	reopenOnboarding,
	error: errorProp,
	setError: setErrorProp,
	uiPreferencesSyncError: uiPreferencesSyncErrorProp,
	setUiPreferencesSyncError: setUiPreferencesSyncErrorProp,
	telegramHandoffNotice,
	setTelegramHandoffNotice,
}: TopBarNoticesProps) {
	const { t } = useTranslation("nav");
	const shellNoticeState = useClinicShellStore(
		useShallow((s) => ({
			currentView: s.currentView,
			defaultClinicNoticeHidden: s.defaultClinicNoticeHidden,
			setDefaultClinicNoticeHidden: s.setDefaultClinicNoticeHidden,
		})),
	);
	const syncErrorState = useRealtimeSyncAndToastStore(
		useShallow((s) => ({
			globalError: s.globalError,
			setGlobalError: s.setGlobalError,
			uiPreferencesSyncError: s.uiPreferencesSyncError,
			setUiPreferencesSyncError: s.setUiPreferencesSyncError,
		})),
	);

	const currentView = currentViewProp ?? shellNoticeState.currentView;
	const defaultClinicNoticeHidden =
		defaultClinicNoticeHiddenProp ?? shellNoticeState.defaultClinicNoticeHidden;
	const setDefaultClinicNoticeHidden =
		setDefaultClinicNoticeHiddenProp ?? shellNoticeState.setDefaultClinicNoticeHidden;
	const error = errorProp !== undefined ? errorProp : syncErrorState.globalError;
	const setError = setErrorProp ?? syncErrorState.setGlobalError;
	const uiPreferencesSyncError =
		uiPreferencesSyncErrorProp !== undefined
			? uiPreferencesSyncErrorProp
			: syncErrorState.uiPreferencesSyncError;
	const setUiPreferencesSyncError =
		setUiPreferencesSyncErrorProp ?? syncErrorState.setUiPreferencesSyncError;
	const clearDemoSession = (redirectUrl?: string) => {
		void executeClearDemoSession(redirectUrl);
	};

	const showDefaultClinicBanner =
		currentView === "shift" &&
		clinicName === "Стоматология, 1 кабинет" &&
		!defaultClinicNoticeHidden;

	return (
		<>
			{showDefaultClinicBanner && (
				<div className="default-clinic-banner" role="status">
					<div className="banner-content">
						<span className="banner-icon" aria-hidden="true">
							<Rocket className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
						</span>
						<p>
							<strong>{t("nav.topbarDefaultClinicTitle")}</strong> {t("nav.topbarDefaultClinicBody")}
						</p>
					</div>
					<DenteButton variant="secondary" size="sm" className="banner-btn" type="button" onClick={reopenOnboarding}>
						{t("nav.topbarDefaultClinicAction")}
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						className="banner-btn"
						type="button"
						onClick={() => setDefaultClinicNoticeHidden?.(true)}
						aria-label={t("nav.topbarHideHint")}
					>
						{t("common.hide")}
					</DenteButton>
				</div>
			)}

			{isDemoShowcaseMode() && (
				<DemoModeBanner
					onExitDemo={() => clearDemoSession()}
					onRegisterClinic={() => clearDemoSession("#/auth/register")}
				/>
			)}

			{error ? (
				<section className="app-notice" role="alert" aria-live="assertive">
					<AlertTriangle aria-hidden="true" />
					<p>{error}</p>
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => setError?.(null)}>
						{t("common.gotIt")}
					</DenteButton>
				</section>
			) : null}

			{!error && uiPreferencesSyncError ? (
				<section className="app-notice" role="alert" aria-live="assertive">
					<AlertTriangle aria-hidden="true" />
					<p>{uiPreferencesSyncError}</p>
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => setUiPreferencesSyncError?.(null)}>
						{t("common.gotIt")}
					</DenteButton>
				</section>
			) : null}

			{!error && !uiPreferencesSyncError && telegramHandoffNotice ? (
				<section className="app-notice telegram-handoff-notice" role="status" aria-live="polite">
					<Bot aria-hidden="true" />
					<p>
						{t("nav.topbarTelegramOpened", {
							title: telegramHandoffNotice.title,
							detail: telegramHandoffNotice.detail,
						})}
					</p>
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => setTelegramHandoffNotice?.(null)}>
						{t("common.gotIt")}
					</DenteButton>
				</section>
			) : null}
		</>
	);
});
