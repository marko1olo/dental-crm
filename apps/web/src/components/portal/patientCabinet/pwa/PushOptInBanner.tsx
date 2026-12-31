import React from "react";
import { AlertCircle, Bell, BellOff, BellRing, Download, Smartphone, X } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { ClinicGetAppInfo, PortalInstallEnvironment } from "../../../../services/pwa/patientPushService";

export interface PushOptInBannerProps {
	readonly clinicName: string;
	readonly appInfo: ClinicGetAppInfo | null;
	readonly env: PortalInstallEnvironment;
	readonly isSubscribed: boolean;
	readonly isBusy: boolean;
	readonly isDismissed: boolean;
	readonly statusError: string | null;
	readonly onEnablePush: () => void;
	readonly onDisablePush: () => void;
	readonly onOpenInstallGuide: () => void;
	readonly onDismiss: () => void;
}

export const PushOptInBanner: React.FC<PushOptInBannerProps> = ({
	clinicName,
	appInfo,
	env,
	isSubscribed,
	isBusy,
	isDismissed,
	statusError,
	onEnablePush,
	onDisablePush,
	onOpenInstallGuide,
	onDismiss,
}) => {
	if (isDismissed && !isSubscribed) {
		return null;
	}

	const isPermissionDenied = env.notificationPermission === "denied";
	const needsIosInstall = env.isIosSafari && !env.isStandalone;
	const cleanClinicName = clinicName.trim();
	const showAndroidAppLink =
		env.isAndroid &&
		Boolean(appInfo?.rustoreUrl || appInfo?.apkDownloadReady);

	return (
		<section
			className="pc-card"
			data-testid="push-opt-in-banner"
			aria-label="Уведомления о визите и приложение клиники"
		>
			<div className="flex items-start justify-between gap-3">
				<div className="flex items-start gap-3 min-w-0">
					<div className="w-10 h-10 rounded-xl bg-[var(--pc-primary-light)] text-[var(--pc-accent-text)] flex items-center justify-center shrink-0 overflow-hidden">
						{appInfo?.icon180Url ? (
							<img
								src={appInfo.icon180Url}
								alt={cleanClinicName || "Логотип клиники"}
								className="w-full h-full object-cover"
							/>
						) : isSubscribed ? (
							<BellRing className="w-5 h-5" />
						) : needsIosInstall ? (
							<Smartphone className="w-5 h-5" />
						) : (
							<Bell className="w-5 h-5" />
						)}
					</div>

					<div className="min-w-0">
						<h4 className="m-0 text-sm font-bold text-[var(--pc-text-main)] leading-snug">
							{isSubscribed
								? "Уведомления о визите включены"
								: needsIosInstall
									? cleanClinicName
										? `Установите приложение «${cleanClinicName}» на экран`
										: "Установите приложение клиники на экран"
									: isPermissionDenied
										? "Уведомления отключены в браузере"
										: "Уведомления о визите"}
						</h4>
						<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)] leading-relaxed">
							{isSubscribed
								? "Пришлём бережное напоминание о времени приёма — без диагнозов и лишних деталей."
								: needsIosInstall
									? "Добавьте иконку клиники на главный экран, чтобы получать напоминания о визитах и быстро открывать кабинет."
									: isPermissionDenied
										? "Разрешите показ уведомлений в настройках сайта, чтобы не пропустить запись на приём."
										: "Напомним о ближайшем визите вовремя. На экране блокировки отображается только дата и время."}
						</p>
						{statusError && (
							<p className="m-0 mt-1 text-xs font-medium text-[var(--pc-warning-fg)] flex items-center gap-1.5">
								<AlertCircle className="w-3.5 h-3.5 shrink-0" />
								<span>{statusError}</span>
							</p>
						)}
					</div>
				</div>

				{!isSubscribed && (
					<DenteButton
						variant="ghost"
						size="sm"
						className="pc-close-btn !w-9 !h-9 max-md:!w-11 max-md:!h-11 !px-0 shrink-0"
						onClick={onDismiss}
						aria-label="Скрыть предложение"
						data-testid="push-opt-in-dismiss"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-2 pt-1">
				{isSubscribed ? (
					<DenteButton
						variant="secondary"
						size="md"
						loading={isBusy}
						leftIcon={<BellOff className="w-4 h-4 shrink-0" />}
						onClick={onDisablePush}
						data-testid="push-opt-in-disable-btn"
					>
						Отключить уведомления
					</DenteButton>
				) : needsIosInstall ? (
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<Smartphone className="w-4 h-4 shrink-0" />}
						onClick={onOpenInstallGuide}
						data-testid="push-opt-in-ios-guide-btn"
					>
						Установить на экран
					</DenteButton>
				) : isPermissionDenied ? (
					<DenteButton
						variant="secondary"
						size="md"
						leftIcon={<Smartphone className="w-4 h-4 shrink-0" />}
						onClick={onOpenInstallGuide}
						data-testid="push-opt-in-help-btn"
					>
						Как включить уведомления
					</DenteButton>
				) : (
					<>
						<DenteButton
							variant="secondary"
							size="md"
							loading={isBusy}
							leftIcon={<Bell className="w-4 h-4 shrink-0" />}
							onClick={onEnablePush}
							data-testid="push-opt-in-enable-btn"
						>
							Включить уведомления о визите
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							leftIcon={<Smartphone className="w-4 h-4 shrink-0" />}
							onClick={onOpenInstallGuide}
							data-testid="push-opt-in-open-guide-btn"
						>
							Установить приложение
						</DenteButton>
					</>
				)}

				{showAndroidAppLink && appInfo?.rustoreUrl && (
					<a
						href={appInfo.rustoreUrl}
						target="_blank"
						rel="noopener noreferrer"
						className="dente-ui-btn inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium border border-[var(--pc-border)] bg-[var(--pc-bg)] text-[var(--pc-text-main)] no-underline max-md:min-h-[44px]"
					>
						<Download className="w-3.5 h-3.5 shrink-0" />
						<span>Открыть в RuStore</span>
					</a>
				)}
			</div>
		</section>
	);
};

export default PushOptInBanner;
