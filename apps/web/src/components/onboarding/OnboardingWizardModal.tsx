import React from "react";
import { ArrowRight, CalendarDays, ClipboardCheck, ShieldCheck, Sparkles, X, Zap } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { RapidLaunchWizard } from "./RapidLaunchWizard";
import { AuthArtBackground } from "../auth/AuthArtBackground";
import { showToast } from "../GlobalToast";
import {
	WizardClinicStep,
	WizardDoneStep,
	WizardIntroStep,
	WizardLegalStep,
	WizardRoleStep,
	WizardSourcesStep,
	WizardStepperNav,
	WizardTeamStep,
	WizardTelegramStep,
} from "./wizard";
import type {
	ClinicProfileDraft,
	DocumentFactoryGroup,
	OnboardingStepItem,
	OnboardingWizardModalProps,
	StaffScheduleDraft,
	TelegramPostVisitCheckupDelayField,
	TelegramVisualCardField,
	UiLanguageOption,
	WeekdayOption,
} from "./wizard";

export type {
	OnboardingStepItem,
	WeekdayOption,
	UiLanguageOption,
	TelegramPostVisitCheckupDelayField,
	TelegramVisualCardField,
	DocumentFactoryGroup,
	StaffScheduleDraft,
	ClinicProfileDraft,
	OnboardingWizardModalProps,
};

export function renderOnboardingWizardTree(
	props: OnboardingWizardModalProps,
	showRapidWizard: boolean,
	setShowRapidWizard: (val: boolean) => void,
) {
	const {
		currentOnboardingIndex, onboardingSteps, legalReadinessPercent,
		continueOnboardingInDraftMode, moveOnboardingTo, onboardingStep,
		onboardingReadyToFinish, onboardingFinishGuidanceId, dashboard,
		clinicProfileDraft, updateClinicProfileDraft, newStaffName,
		setNewStaffName, newStaffRole, addStaffMember, staffRoleLabels,
		newChairName, setNewChairName, addChair, onboardingBlockingIssues,
		dismissOnboarding: onDismissOnboarding, saveClinicProfileFromDraft,
		clinicProfileSaveState, previousOnboardingStep, nextOnboardingStep,
	} = props;

	if (showRapidWizard) {
		return (
			<RapidLaunchWizard
				isModal={true}
				onClose={() => setShowRapidWizard(false)}
				onFinished={onDismissOnboarding ?? (() => {})}
				onSkipped={onDismissOnboarding ?? (() => {})}
			/>
		);
	}

	const dismissOnboarding = () => {
		if (!onboardingReadyToFinish) {
			showToast(
				"Настройки сохранены в черновике. Профиль клиники можно дополнить в любой момент в разделе «Настройки».",
				"success",
				4000,
			);
			if (typeof continueOnboardingInDraftMode === "function") {
				void continueOnboardingInDraftMode();
			} else {
				void saveClinicProfileFromDraft?.();
				onDismissOnboarding?.();
			}
			return;
		}
		onDismissOnboarding?.();
	};

	const handleAddStaff = () => {
		const staffList = dashboard?.clinicSettings?.staff ?? [];
		let staffName = newStaffName?.trim?.() ?? "";
		if (!staffName) {
			const activeDoctor = staffList.find((s) => s.role === "doctor" && s.fullName)?.fullName;
			const role = newStaffRole ?? "doctor";
			staffName = activeDoctor || (role === "doctor" ? "Врач-терапевт" : (staffRoleLabels?.[role] || "Врач-терапевт"));
			setNewStaffName(staffName);
			showToast("Введите ФИО сотрудника или выберите стандартную роль", "info");
		}
		if (typeof addStaffMember === "function") addStaffMember(newStaffRole ?? "doctor", staffName);
	};

	const handleAddChair = () => {
		const currentChairs = dashboard?.clinicSettings?.chairs ?? [];
		let chairName = newChairName?.trim?.() ?? "";
		if (!chairName) {
			chairName = `Кресло ${currentChairs.length + 1}`;
			setNewChairName(chairName);
		}
		if (typeof addChair === "function") addChair(chairName);
	};

	const renderActiveStep = () => {
		switch (onboardingStep) {
			case "intro": return <WizardIntroStep />;
			case "role": return <WizardRoleStep {...props} />;
			case "clinic": return <WizardClinicStep {...props} />;
			case "legal": return <WizardLegalStep {...props} />;
			case "team": {
				const teamProps = { ...props, handleAddStaff, handleAddChair };
				return <WizardTeamStep {...teamProps} />;
			}
			case "sources": return <WizardSourcesStep {...props} />;
			case "telegram": return <WizardTelegramStep {...props} />;
			case "done": return <WizardDoneStep {...props} />;
			default: return null;
		}
	};

	return (
		<div className="onboarding-overlay" role="dialog" aria-modal="true" aria-label="Первичная настройка клиники">
			<AuthArtBackground overlayAlpha={0.38} settings={{ pack: "dental-epic", dynamicByTimeOfDay: true }} />
			<section className="onboarding-shell animate-fade-in-up" aria-label="Первичная настройка клиники">
				<div className="onboarding-head">
					<div>
						<p className="eyebrow">Первое открытие</p>
						<h2>Настройка новой клиники и рабочего места врача</h2>
						<p>
							Можно начать прием сразу. Юридические поля, импорт и Telegram
							остаются в настройке и не мешают диктовке, расписанию и карточке пациента.
						</p>
					</div>
					<div className="onboarding-head-aside">
						<div className="onboarding-score">
							<span>
								{Math.min(
									Math.max(1, currentOnboardingIndex + 1),
									onboardingSteps?.length || 5,
								)}
								/{onboardingSteps?.length || 5}
							</span>
							<strong>
								{Number.isFinite(legalReadinessPercent)
									? Math.round(legalReadinessPercent)
									: 0}
								%
							</strong>
							<small>готовность документов</small>
						</div>
						<DenteButton
							variant="ghost"
							size="sm"
							className="onboarding-head-close-btn"
							type="button"
							onClick={dismissOnboarding}
							title="Скрыть мастер настройки"
							aria-label="Скрыть мастер настройки"
						>
							<X size={18} aria-hidden="true" />
						</DenteButton>
					</div>
				</div>
				<section className="onboarding-fast-start" aria-label="Быстрый старт работы">
					<div>
						<strong>Рабочий вход без мастера</strong>
						<span>
							Черновики приема сохраняются. Документы и налоговые формы сами
							покажут, каких реквизитов не хватает.
						</span>
					</div>
					<DenteButton
						variant="secondary"
						size="md"
						className="secondary-button onboarding-fast-oneclick-btn"
						type="button"
						onClick={() => {
							if (!clinicProfileDraft.clinicName?.trim()) {
								updateClinicProfileDraft("clinicName", "Стоматология ДЕНТЕ");
							}
							showToast("Клиника запущена с базовыми настройками (соло-врач, 1 кресло)", "success");
							void continueOnboardingInDraftMode("schedule");
						}}
						title="Мгновенный запуск клиники с базовыми настройками (соло-врач, 1 кресло)"
					>
						<Zap aria-hidden="true" /> Быстрый старт (соло-врач)
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						className="secondary-button onboarding-rapid-wizard-btn"
						type="button"
						onClick={() => setShowRapidWizard(true)}
						title="3-шаговый экспресс-мастер быстрого запуска клиники за 60 секунд"
					>
						<Sparkles aria-hidden="true" /> Экспресс-мастер (3 шага / 60 сек)
					</DenteButton>
					<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void continueOnboardingInDraftMode("visit")}>
						<ClipboardCheck aria-hidden="true" /> Открыть прием
					</DenteButton>
					<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void continueOnboardingInDraftMode("schedule")}>
						<CalendarDays aria-hidden="true" /> Расписание
					</DenteButton>
					<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void moveOnboardingTo("legal")}>
						<ShieldCheck aria-hidden="true" /> Реквизиты
					</DenteButton>
				</section>

				<WizardStepperNav {...props} />

				{renderActiveStep()}

				{!onboardingReadyToFinish ? (
					<p className="onboarding-blocker onboarding-action-guidance" id={onboardingFinishGuidanceId} role="status" aria-live="polite">
						Для полного профиля заполните: {onboardingBlockingIssues.join(", ")}.
						Завершение сейчас сохранит настройки в черновике.
					</p>
				) : null}
				<div className="onboarding-actions">
					<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={dismissOnboarding}>
						Скрыть
					</DenteButton>
					{!onboardingReadyToFinish ? (
						<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void continueOnboardingInDraftMode()}>
							Продолжить в черновике
						</DenteButton>
					) : null}
					<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void saveClinicProfileFromDraft()} disabled={false}>
						<ShieldCheck aria-hidden="true" /> {clinicProfileSaveState === "saving" ? "Сохраняю" : "Сохранить профиль"}
					</DenteButton>
					{previousOnboardingStep ? (
						<DenteButton variant="secondary" size="md" className="secondary-button" type="button" onClick={() => void moveOnboardingTo(previousOnboardingStep.id)}>
							Назад
						</DenteButton>
					) : null}
					{nextOnboardingStep ? (
						<DenteButton variant="primary" size="md" className="primary-button" type="button" onClick={() => void moveOnboardingTo(nextOnboardingStep.id)}>
							Дальше <ArrowRight aria-hidden="true" />
						</DenteButton>
					) : (
						<DenteButton variant="primary" size="md" className="primary-button" type="button" onClick={dismissOnboarding} aria-describedby={!onboardingReadyToFinish ? onboardingFinishGuidanceId : undefined}>
							Завершить настройку
						</DenteButton>
					)}
				</div>
			</section>
		</div>
	);
}

export function OnboardingWizardModal(props: OnboardingWizardModalProps) {
	const [hookShowRapidWizard, setHookShowRapidWizard] = React.useState<boolean>(Boolean(props.initialShowRapidWizard));
	const showRapidWizard = props.showRapidWizard !== undefined ? props.showRapidWizard : hookShowRapidWizard;
	const setShowRapidWizard = (val: boolean) => {
		if (props.onToggleRapidWizard) {
			props.onToggleRapidWizard(val);
		} else {
			setHookShowRapidWizard(val);
		}
	};
	return renderOnboardingWizardTree(props, showRapidWizard, setShowRapidWizard);
}
