import React from "react";
import { Bell, CheckCircle2, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";

export interface IosInstallGuideSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly clinicName: string;
	readonly iconUrl?: string | undefined;
	readonly isStandalone?: boolean | undefined;
	readonly steps?: readonly string[] | undefined;
	readonly onEnableNotifications?: (() => void) | undefined;
	readonly isBusy?: boolean | undefined;
}

const DEFAULT_IOS_STEPS: readonly string[] = [
	"Откройте страницу клиники в браузере Safari на вашем iPhone или iPad.",
	"Нажмите кнопку «Поделиться» в нижней панели экрана.",
	"Выберите пункт «На экран «Домой»» и нажмите «Добавить».",
];

export const IosInstallGuideSheet: React.FC<IosInstallGuideSheetProps> = ({
	isOpen,
	onClose,
	clinicName,
	iconUrl,
	isStandalone = false,
	steps,
	onEnableNotifications,
	isBusy = false,
}) => {
	if (!isOpen) return null;

	const resolvedSteps = steps && steps.length > 0 ? steps : DEFAULT_IOS_STEPS;
	const cleanClinicName = clinicName.trim();

	return (
		<div
			className="pc-sheet-overlay"
			data-testid="ios-install-guide-sheet"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label={cleanClinicName ? `Установка приложения «${cleanClinicName}»` : "Установка приложения клиники"}
		>
			<div
				className="pc-sheet-window"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="pc-sheet-handle-bar">
					<div className="pc-sheet-handle" />
				</div>

				<div className="flex items-start justify-between gap-3">
					<div className="flex items-center gap-3 min-w-0">
						<div
							className="w-12 h-12 rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-surface)] flex items-center justify-center shrink-0 overflow-hidden"
						>
							{iconUrl ? (
								<img
									src={iconUrl}
									alt={cleanClinicName || "Логотип клиники"}
									className="w-full h-full object-cover"
								/>
							) : (
								<Smartphone className="w-6 h-6 text-[var(--pc-accent-text)]" />
							)}
						</div>
						<div className="min-w-0">
							<h3 className="m-0 text-base font-bold text-[var(--pc-text-main)] leading-snug">
								Установить приложение клиники на экран
							</h3>
							<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
								{cleanClinicName ? `${cleanClinicName} · ` : ""}Быстрый доступ к визитам и планам лечения
							</p>
						</div>
					</div>

					<DenteButton
						variant="ghost"
						size="sm"
						className="pc-close-btn !w-11 !h-11 md:!w-9 md:!h-9 !px-0 shrink-0"
						onClick={onClose}
						aria-label="Закрыть"
						data-testid="ios-install-guide-close"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				</div>

				<div className="space-y-2.5 mt-1">
					<div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] p-3 flex items-start gap-3">
						<div className="w-8 h-8 rounded-lg bg-[var(--pc-primary-light)] text-[var(--pc-accent-text)] flex items-center justify-center shrink-0 font-bold text-sm">
							1
						</div>
						<div className="text-sm text-[var(--pc-text-main)] leading-snug">
							<div className="font-semibold flex items-center gap-1.5">
								<Share className="w-4 h-4 text-[var(--pc-accent-text)] shrink-0" />
								<span>Нажмите «Поделиться» внизу экрана</span>
							</div>
							<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
								{resolvedSteps[1] ?? resolvedSteps[0]}
							</p>
						</div>
					</div>

					<div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] p-3 flex items-start gap-3">
						<div className="w-8 h-8 rounded-lg bg-[var(--pc-primary-light)] text-[var(--pc-accent-text)] flex items-center justify-center shrink-0 font-bold text-sm">
							2
						</div>
						<div className="text-sm text-[var(--pc-text-main)] leading-snug">
							<div className="font-semibold flex items-center gap-1.5">
								<PlusSquare className="w-4 h-4 text-[var(--pc-accent-text)] shrink-0" />
								<span>Выберите «На экран «Домой»»</span>
							</div>
							<p className="m-0 mt-0.5 text-xs text-[var(--pc-text-muted)]">
								{resolvedSteps[2] ?? "Подтвердите добавление иконки, затем откройте кабинет с главного экрана."}
							</p>
						</div>
					</div>

					<div className="rounded-xl border border-[var(--pc-border)] bg-[var(--pc-surface)] p-3 flex items-start gap-3">
						<div className="w-8 h-8 rounded-lg bg-[var(--pc-primary-light)] text-[var(--pc-accent-text)] flex items-center justify-center shrink-0">
							<Bell className="w-4 h-4" />
						</div>
						<div className="text-xs text-[var(--pc-text-muted)] leading-relaxed">
							<strong className="text-[var(--pc-text-main)] block">
								Уведомления без медицинской тайны
							</strong>
							После добавления на экран вы сможете получать бережные напоминания о времени визита — без диагнозов и лишних деталей на экране блокировки.
						</div>
					</div>
				</div>

				<div className="pt-1">
					{isStandalone && onEnableNotifications ? (
						<DenteButton
							variant="primary"
							size="lg"
							fullWidth
							loading={isBusy}
							leftIcon={<Bell className="w-4 h-4 shrink-0" />}
							onClick={onEnableNotifications}
							data-testid="ios-guide-enable-push-btn"
						>
							Включить уведомления о визите
						</DenteButton>
					) : (
						<DenteButton
							variant="primary"
							size="lg"
							fullWidth
							leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
							onClick={onClose}
							data-testid="ios-guide-done-btn"
						>
							Понятно
						</DenteButton>
					)}
				</div>
			</div>
		</div>
	);
};

export default IosInstallGuideSheet;
