/**
 * TopBarNotices — Системные уведомления, демо-баннер и ошибки (Мандат 8b, <= 120 строк).
 */

import React, { type Dispatch, type SetStateAction } from "react";
import { AlertTriangle, Bot, Rocket } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { isDemoShowcaseMode, disableDemoShowcaseMode } from "../../../lib/demoMode";
import { clearOfflineClinicCaches } from "../../../services/offline/offlineStorage";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageRemoveItem } from "../../../lib/safeLocalStorage";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useClinicShellStore } from "../../../store/useClinicShellStore";
import { useRealtimeSyncAndToastStore } from "../../../store/useRealtimeSyncAndToastStore";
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
		disableDemoShowcaseMode();
		clearOfflineClinicCaches();
		safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
		safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
		if (redirectUrl) {
			navigateClinicHash(redirectUrl);
			window.location.reload();
		} else {
			window.location.href = window.location.pathname;
		}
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
							<strong>Клиника ещё не настроена?</strong> Переименуйте её в настройках или пройдите быструю настройку.
						</p>
					</div>
					<DenteButton variant="secondary" size="sm" className="banner-btn" type="button" onClick={reopenOnboarding}>
						Пройти настройку
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						className="banner-btn"
						type="button"
						onClick={() => setDefaultClinicNoticeHidden?.(true)}
						aria-label="Скрыть подсказку"
					>
						Скрыть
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
						Понятно
					</DenteButton>
				</section>
			) : null}

			{!error && uiPreferencesSyncError ? (
				<section className="app-notice" role="alert" aria-live="assertive">
					<AlertTriangle aria-hidden="true" />
					<p>{uiPreferencesSyncError}</p>
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => setUiPreferencesSyncError?.(null)}>
						Понятно
					</DenteButton>
				</section>
			) : null}

			{!error && !uiPreferencesSyncError && telegramHandoffNotice ? (
				<section className="app-notice telegram-handoff-notice" role="status" aria-live="polite">
					<Bot aria-hidden="true" />
					<p>
						Открыто из Telegram: <strong>{telegramHandoffNotice.title}</strong>. {telegramHandoffNotice.detail}
					</p>
					<DenteButton variant="secondary" size="sm" type="button" onClick={() => setTelegramHandoffNotice?.(null)}>
						Понятно
					</DenteButton>
				</section>
			) : null}
		</>
	);
});
