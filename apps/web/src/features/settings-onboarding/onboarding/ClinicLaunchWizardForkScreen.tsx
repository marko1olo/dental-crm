import React from "react";
import { ArrowRight, CalendarDays, Database, Mic, Sparkles } from "lucide-react";
import { AuthArtBackground } from "../../../components/auth/AuthArtBackground";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteMoney,
	DenteStatusBanner,
} from "../../../components/ui";
import type { OnboardingV2AiPreviewResponse } from "./onboardingV2Types";

export interface ClinicLaunchWizardForkScreenProps {
	readonly aiPromptText: string;
	readonly onChangeAiPromptText: (value: string) => void;
	readonly onRunAiPreview: () => void;
	readonly isAiPreviewLoading: boolean;
	readonly aiPreviewError: string | null;
	readonly aiPreviewResult: OnboardingV2AiPreviewResponse | null;
	readonly onEditAiPreviewInWizard: () => void;
	readonly onApplyAiPreview: () => void;
	readonly isApplyingAi: boolean;
	readonly submitError?: string | null | undefined;
	readonly onRetrySubmit?: (() => void) | undefined;
	readonly onStartStepByStep: () => void;
	readonly onOpenOmniMigrator: () => void;
	readonly onQuickInstantStart: () => void;
	readonly isQuickStarting: boolean;
	readonly detectedLegacyCrmName: string | null;
	readonly activeTopologyLabel?: string | undefined;
	readonly onOpenTopologyStep?: (() => void) | undefined;
	readonly isVoiceListening?: boolean | undefined;
	readonly onVoiceTrigger?: (() => void) | undefined;
}

export const ClinicLaunchWizardForkScreen: React.FC<ClinicLaunchWizardForkScreenProps> = ({
	aiPromptText,
	onChangeAiPromptText,
	onRunAiPreview,
	isAiPreviewLoading,
	aiPreviewError,
	aiPreviewResult,
	onEditAiPreviewInWizard,
	onApplyAiPreview,
	isApplyingAi,
	submitError = null,
	onRetrySubmit,
	onStartStepByStep,
	onOpenOmniMigrator,
	onQuickInstantStart,
	isQuickStarting,
	detectedLegacyCrmName,
	activeTopologyLabel,
	onOpenTopologyStep,
	isVoiceListening = false,
	onVoiceTrigger,
}) => {
	return (
		<div className="space-y-4 min-w-0" data-testid="clinic-launch-fork-screen">
			<DenteStatusBanner
				tone="warning"
				message={submitError}
				actionLabel={submitError && onRetrySubmit ? "Повторить запуск" : undefined}
				onAction={submitError && onRetrySubmit ? onRetrySubmit : undefined}
			/>
			<div className="relative rounded-2xl border border-[var(--line)] overflow-hidden p-4 sm:p-5 bg-[var(--paper-soft)]">
				<AuthArtBackground surfaceVariant="portal_header" overlayAlpha={0.35} />
				<div className="relative z-10 rounded-xl bg-[var(--glass-panel,var(--paper-strong))] border border-[var(--glass-border,var(--line))] backdrop-blur-md p-3.5 sm:p-4 space-y-1">
					<div className="text-sm font-semibold text-[var(--ink)]">
						Добро пожаловать в DENTE
					</div>
					<p className="m-0 text-xs sm:text-sm text-[var(--ink-2)] leading-relaxed">
						Выберите удобный способ подготовки рабочего пространства. Расписание и карта пациента
						доступны сразу, без обязательной анкеты.
					</p>
				</div>
			</div>

			<DenteCard
				padding="md"
				title="Настройка по тексту"
				subtitle="Опишите название, город, количество кресел и врачей — разберём черновик по тексту перед сохранением"
				headerActions={<DenteBadge tone="accent">Черновик</DenteBadge>}
			>
				<div className="space-y-3">
					<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
						<DenteInput
							label="Описание клиники или кабинета"
							placeholder="Например: Клиника ДентЛайн в Самаре, ИНН 6316000001, 3 кресла, с 9 до 20"
							value={aiPromptText}
							onChange={(e) => onChangeAiPromptText(e.target.value)}
							onClear={aiPromptText ? () => onChangeAiPromptText("") : undefined}
							voiceContext="onboarding_ai_prompt"
							onVoiceTrigger={onVoiceTrigger ? () => onVoiceTrigger() : undefined}
							isVoiceListening={isVoiceListening}
							leftIcon={<Sparkles className="w-4 h-4 shrink-0" />}
							data-testid="clinic-launch-ai-prompt-input"
						/>
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onRunAiPreview}
							loading={isAiPreviewLoading}
							className="shrink-0 max-md:w-full"
							data-testid="clinic-launch-ai-preview-btn"
							leftIcon={onVoiceTrigger ? undefined : <Mic className="w-4 h-4 shrink-0" />}
						>
							Собрать план
						</DenteButton>
					</div>

					<DenteStatusBanner
						tone="warning"
						message={aiPreviewError}
						actionLabel={aiPreviewError ? "Повторить" : undefined}
						onAction={aiPreviewError ? onRunAiPreview : undefined}
					/>

					{aiPreviewResult ? (
						<div
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-3"
							data-testid="clinic-launch-ai-preview-card"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="min-w-0">
									<div className="text-sm font-semibold text-[var(--ink)] break-words">
										{aiPreviewResult.clinicName}
									</div>
									<div className="text-xs text-[var(--ink-muted)]">
										Часовой пояс: {aiPreviewResult.timezone} · Кресел: {aiPreviewResult.chairsCount} · Смен на 30 дней: {aiPreviewResult.shifts30DaysCount}
									</div>
									<div className="text-xs text-[var(--ink-muted)] mt-0.5">
										Черновик разобран по тексту — проверьте название, часовой пояс и сотрудников перед сохранением.
									</div>
								</div>
								<DenteBadge tone="success">Предпросмотр готов</DenteBadge>
							</div>

							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-[var(--ink-2)]">
								<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5">
									<div className="font-medium text-[var(--ink)] mb-1">Кабинеты</div>
									<div className="text-[var(--ink-muted)]">
										{aiPreviewResult.chairs.join(", ")}
									</div>
								</div>
								<div className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2.5">
									<div className="font-medium text-[var(--ink)] mb-1">
										Стартовые услуги ({aiPreviewResult.servicesCount})
									</div>
									<div className="space-y-1">
										{aiPreviewResult.services.slice(0, 3).map((svc) => (
											<div key={svc.code} className="flex items-center justify-between gap-2">
												<span className="truncate">{svc.title}</span>
												<DenteMoney kopecks={svc.basePriceKopecks} size="xs" />
											</div>
										))}
									</div>
								</div>
							</div>

							<div className="flex flex-wrap items-center justify-end gap-2">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={onEditAiPreviewInWizard}
									data-testid="clinic-launch-ai-edit-btn"
								>
									Подправить вручную
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={onApplyAiPreview}
									loading={isApplyingAi}
									data-testid="clinic-launch-ai-apply-btn"
								>
									Применить план
								</DenteButton>
							</div>
						</div>
					) : null}
				</div>
			</DenteCard>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteCard
					padding="md"
					interactive
					title="Перенести готовую базу"
					subtitle="Импорт пациентов, расписания и прайса из другой МИС или таблиц Excel"
					headerActions={
						detectedLegacyCrmName ? (
							<DenteBadge tone="info">Найдена {detectedLegacyCrmName}</DenteBadge>
						) : undefined
					}
				>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onOpenOmniMigrator}
						leftIcon={<Database className="w-4 h-4 shrink-0" />}
						className="w-full"
						data-testid="clinic-launch-migrator-btn"
					>
						Открыть перенос данных
					</DenteButton>
				</DenteCard>

				<DenteCard
					padding="md"
					interactive
					title="Начать приём сразу"
					subtitle="Одно кресло, базовый график и готовый приём без заполнения анкет"
				>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onQuickInstantStart}
						loading={isQuickStarting}
						leftIcon={<CalendarDays className="w-4 h-4 shrink-0" />}
						className="w-full justify-center"
						data-testid="clinic-launch-instant-start-btn"
					>
						Открыть расписание сразу
					</DenteButton>
				</DenteCard>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--ink-muted)]">
				<span>
					{activeTopologyLabel
						? `Режим компьютера: ${activeTopologyLabel}`
						: "Пошаговая настройка занимает до 3 минут и редактируется в любой момент."}
				</span>
				<div className="flex items-center gap-1.5">
					{onOpenTopologyStep ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onOpenTopologyStep}
							data-testid="clinic-launch-open-topology-btn"
						>
							Режим сети
						</DenteButton>
					) : null}
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onStartStepByStep}
						rightIcon={<ArrowRight className="w-3.5 h-3.5 shrink-0" />}
						data-testid="clinic-launch-manual-link-btn"
					>
						По шагам
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
