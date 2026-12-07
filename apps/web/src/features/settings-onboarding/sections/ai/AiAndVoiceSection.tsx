import {
	Bot,
	Brain,
	CalendarClock,
	CheckCircle2,
	Link2,
	Lock,
	Mic,
	ShieldCheck,
	Sliders,
	Sparkles,
} from "lucide-react";
import React, { useState } from "react";
import type { DoctorClinicalStyleProfileDto } from "@dental/shared";
import { CopilotSettingsMemoryTab } from "../../../../components/copilot/settings/CopilotSettingsMemoryTab";
import { DoctorVoiceStyleCard } from "./DoctorVoiceStyleCard";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSegmented,
	DenteSelect,
} from "../../../../components/ui";
import {
	useCopilotStore,
	type AiTrustLevel,
} from "../../../../store/copilotStore";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

type AiConfiguratorSubView = "main" | "skills_rules" | "connections" | "tasks";

interface ClinicSkillItem {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly defaultEnabled: boolean;
}

const CLINICAL_SKILLS: readonly ClinicSkillItem[] = [
	{
		id: "soap_autofill",
		title: "Структурирование дневника приёма",
		description: "Заполнение жалоб, объективного статуса и рекомендаций из голосовой диктовки.",
		defaultEnabled: true,
	},
	{
		id: "icd10_suggest",
		title: "Подбор диагнозов по МКБ-10",
		description: "Автоматическая подсказка стоматологических кодов при описании зуба.",
		defaultEnabled: true,
	},
	{
		id: "treatment_estimate",
		title: "Черновики планов и смет лечения",
		description: "Формирование предварительной стоимости по действующему прейскуранту клиники.",
		defaultEnabled: true,
	},
	{
		id: "allergy_guard",
		title: "Контроль аллергий и стоп-факторов",
		description: "Тихое предупреждение при выборе анестетика или материала у чувствительного пациента.",
		defaultEnabled: true,
	},
];

interface ScheduledClinicTask {
	readonly id: string;
	readonly title: string;
	readonly scheduleLabel: string;
	readonly description: string;
	readonly defaultActive: boolean;
}

const DEFAULT_SCHEDULED_TASKS: readonly ScheduledClinicTask[] = [
	{
		id: "morning_brief",
		title: "Утренняя сводка приёмов врачу",
		scheduleLabel: "Каждый рабочий день в 08:30",
		description: "Список запланированных пациентов, отметки о снимках и прошлые аллергии.",
		defaultActive: true,
	},
	{
		id: "unsigned_notes",
		title: "Контроль незавершённых протоколов",
		scheduleLabel: "После завершения смены в 20:00",
		description: "Мягкое напоминание о дневниках приёма, требующих проверки врача.",
		defaultActive: true,
	},
	{
		id: "backup_integrity",
		title: "Проверка готовности резервных копий",
		scheduleLabel: "Ежедневно в 23:00",
		description: "Автоматическая проверка сохранности архива базы и уведомление администратора при сбое.",
		defaultActive: false,
	},
];

export interface AiAndVoiceSectionProps {
	readonly resolvedSubTab: string;
	readonly getEffectiveSettingValue?: ((key: string) => unknown) | undefined;
	readonly onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
	readonly renderRegistryList: () => React.ReactNode;
	readonly initialStyleProfile?: DoctorClinicalStyleProfileDto | null | undefined;
}

function parsePrivacyMode(val: unknown): "disabled" | "rf_only" | "anonymized_cloud" {
	if (val === "disabled" || val === "rf_only" || val === "anonymized_cloud") {
		return val;
	}
	return "anonymized_cloud";
}

function parseSttPriority(val: unknown): string {
	if (typeof val === "string" && val.length > 0) return val;
	return "gemini_live";
}

/**
 * Домен 8 (S4-B): Центр ИИ-ассистента, 152-ФЗ приватности, голосовой диктовки,
 * навыков/правил, подключений и автозаданий (без технического жаргона).
 */
export const AiAndVoiceSection: React.FC<AiAndVoiceSectionProps> = ({
	resolvedSubTab,
	getEffectiveSettingValue,
	onChangeRegistryValue,
	renderRegistryList,
	initialStyleProfile = null,
}) => {
	const [subView, setSubView] = useState<AiConfiguratorSubView>("main");
	const [enabledSkills, setEnabledSkills] = useState<Readonly<Record<string, boolean>>>(() =>
		Object.fromEntries(CLINICAL_SKILLS.map((s) => [s.id, s.defaultEnabled])),
	);
	const [enabledTasks, setEnabledTasks] = useState<Readonly<Record<string, boolean>>>(() =>
		Object.fromEntries(DEFAULT_SCHEDULED_TASKS.map((t) => [t.id, t.defaultActive])),
	);

	const trustLevel = useCopilotStore((s) => s.settings.trustLevel);
	const setTrustLevel = useCopilotStore((s) => s.setTrustLevel);
	const expandToStudio = useCopilotStore((s) => s.expandToStudio);
	const memoryFactsCount = useCopilotStore((s) => s.memoryFacts.length);

	const privacyMode = parsePrivacyMode(
		getEffectiveSettingValue?.("ai.privacy.compliance_mode") ??
			getEffectiveSettingValue?.("ai.privacy.mode"),
	);
	const stripPhiRaw =
		getEffectiveSettingValue?.("ai.privacy.mask_patient_phi") ??
		getEffectiveSettingValue?.("ai.privacy.strip_phi");
	const stripPhi = typeof stripPhiRaw === "boolean" ? stripPhiRaw : true;
	const sttPriority = parseSttPriority(
		getEffectiveSettingValue?.("ai.voice.stt_provider") ??
			getEffectiveSettingValue?.("ai.voice.stt_priority"),
	);
	const monthlyQuotaRaw =
		getEffectiveSettingValue?.("ai.llm.monthly_token_budget") ??
		getEffectiveSettingValue?.("ai.copilot.monthly_budget_limit");
	const monthlyQuota = typeof monthlyQuotaRaw === "number" ? monthlyQuotaRaw : 1_000_000;

	const handleTrustChange = (next: string) => {
		if (next === "confirm_all" || next === "balanced" || next === "autonomous") {
			const typed: AiTrustLevel = next;
			setTrustLevel(typed);
			onChangeRegistryValue?.("ai.copilot.trust_level", typed);
			showToast("Уровень самостоятельности ассистента обновлён", "success");
		}
	};

	const handleSkillToggle = (id: string) => {
		setEnabledSkills((prev) => ({ ...prev, [id]: !prev[id] }));
		showToast("Правило навыка ассистента обновлено", "info");
	};

	const handleTaskToggle = (id: string) => {
		setEnabledTasks((prev) => ({ ...prev, [id]: !prev[id] }));
		showToast("Расписание автозадания обновлено", "info");
	};

	if (resolvedSubTab === "parameters") {
		return (
			<div className="space-y-6" data-testid="settings-domain-ai-parameters">
				<DenteCard padding="md" className="space-y-4">
					<div className="flex items-center gap-2">
						<Lock className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h3 className="text-base font-semibold text-[var(--ink)] m-0">
							Защищённые ключи сервисов ИИ и речи
						</h3>
					</div>
					<div className="space-y-3">
						<ClinicSecretVaultInput
							secretKey="ai.llm.gemini_api_key"
							providerGroup="ai"
							label="Основной ключ интеллектуального ассистента и анализа снимков"
							placeholder="Введите собственный ключ доступа"
						/>
						<ClinicSecretVaultInput
							secretKey="ai.llm.groq_api_key"
							providerGroup="ai"
							label="Резервный ключ быстрого формирования сводок"
							placeholder="Введите резервный ключ"
						/>
						<ClinicSecretVaultInput
							secretKey="ai.voice.speechkit_api_key"
							providerGroup="ai"
							label="Ключ голосового шлюза в РФ"
							placeholder="Введите ключ распознавания речи"
						/>
					</div>
				</DenteCard>

				<ConnectionTesterCard target="ai_voice" />
				{renderRegistryList()}
			</div>
		);
	}

	return (
		<div className="space-y-4" data-testid="settings-domain-ai">
			<DenteCard padding="md">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-start gap-3">
						<div className="w-10 h-10 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center text-[var(--primary)] shrink-0">
							<Bot className="w-5 h-5" aria-hidden="true" />
						</div>
						<div>
							<h3 className="text-base font-semibold text-[var(--ink)] m-0">
								Клинический ассистент и диктовка
							</h3>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Единое управление приватностью, ключами доступа, голосом у кресла и правилами врача.
							</p>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						onClick={expandToStudio}
						data-testid="ai-open-assistant-drawer-btn"
						className="max-sm:min-h-[44px] w-full sm:w-auto shrink-0"
						leftIcon={<Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>Открыть ассистента</span>
					</DenteButton>
				</div>

				<div className="mt-4 dente-ai-tabs-bar">
					<DenteSegmented
						size="sm"
						ariaLabel="Подразделы центра ассистента"
						value={subView}
						onChange={(val) => {
							if (
								val === "main" ||
								val === "skills_rules" ||
								val === "connections" ||
								val === "tasks"
							) {
								setSubView(val);
							}
						}}
						options={[
							{ value: "main", label: "Основные", testId: "ai-tab-main" },
							{ value: "skills_rules", label: "Навыки и правила", shortLabel: "Навыки", testId: "ai-tab-skills" },
							{ value: "connections", label: "Разделы", testId: "ai-tab-connections" },
							{ value: "tasks", label: "Задания", testId: "ai-tab-tasks" },
						]}
					/>
				</div>
			</DenteCard>

			{subView === "main" ? (
				<div className="space-y-4">
					<DoctorVoiceStyleCard initialProfile={initialStyleProfile} />

					<DenteCard padding="md" className="space-y-4" data-testid="ai-152fz-privacy-card">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex items-center gap-2">
								<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Режим приватности и защиты данных
								</h4>
							</div>
							<DenteBadge tone={privacyMode === "disabled" ? "neutral" : "success"}>
								{privacyMode === "disabled"
									? "Отключён"
									: privacyMode === "rf_only"
										? "Контур РФ"
										: "Обезличенная обработка"}
							</DenteBadge>
						</div>

						<div className="dente-ai-tabs-bar">
							<DenteSegmented
								size="sm"
								ariaLabel="Режим обработки данных ассистентом"
								value={privacyMode}
								onChange={(val) => {
									onChangeRegistryValue?.("ai.privacy.compliance_mode", val);
								}}
								options={[
									{ value: "disabled", label: "Отключён", testId: "ai-privacy-disabled" },
									{ value: "rf_only", label: "Только РФ", testId: "ai-privacy-rf" },
									{ value: "anonymized_cloud", label: "Обезличенный", testId: "ai-privacy-cloud" },
								]}
							/>
						</div>

						<button
							type="button"
							role="switch"
							aria-checked={stripPhi}
							data-testid="ai-strip-phi-toggle"
							onClick={() =>
								onChangeRegistryValue?.("ai.privacy.mask_patient_phi", !stripPhi)
							}
							className={[
								"w-full p-3 rounded-xl border text-left flex items-center justify-between gap-3 cursor-pointer transition-colors max-sm:min-h-[44px]",
								stripPhi
									? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
									: "border-[var(--line)] bg-[var(--paper-soft)]",
							].join(" ")}
						>
							<div>
								<div className="text-sm font-medium text-[var(--ink)]">
									Автоматически скрывать ФИО, телефоны и номера карт
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									Перед отправкой текстового запроса персональные данные заменяются на обезличенные метки.
								</div>
							</div>
							<DenteBadge tone={stripPhi ? "success" : "warning"}>
								{stripPhi ? "Включено" : "Выключено"}
							</DenteBadge>
						</button>
					</DenteCard>

					<ConnectionTesterCard target="ai_voice" compact />

					<DenteCard padding="md" className="space-y-4">
						<div className="flex items-center gap-2">
							<Mic className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
								Голосовая диктовка и собственные ключи клиники
							</h4>
						</div>

						<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
							<label className="block space-y-1">
								<span className="text-xs font-medium text-[var(--ink-muted)]">
									Основной способ распознавания речи
								</span>
								<DenteSelect
									ariaLabel="Способ распознавания речи"
									value={sttPriority}
									onChange={(val) =>
										onChangeRegistryValue?.("ai.voice.stt_provider", val)
									}
									options={[
										{ value: "gemini_live", label: "Потоковая диктовка (основная)" },
										{ value: "yandex_speechkit", label: "Российский голосовой шлюз" },
										{ value: "whisper_local", label: "Локальный сервер клиники" },
										{ value: "browser_fallback", label: "Резервный ввод браузера" },
									]}
								/>
							</label>

							<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2">
								<div>
									<div className="text-xs font-medium text-[var(--ink-muted)]">
										Месячный лимит запросов клиники
									</div>
									<div className="text-sm font-semibold text-[var(--ink)] mt-0.5">
										{monthlyQuota.toLocaleString("ru-RU")} единиц
									</div>
								</div>
								<DenteBadge tone="success">Активно</DenteBadge>
							</div>
						</div>

						<ClinicSecretVaultInput
							secretKey="ai.llm.gemini_api_key"
							providerGroup="ai"
							label="Ключ облачного ассистента и анализа снимков"
							description="Хранится в зашифрованном сейфе клиники без отображения после сохранения."
						/>

						<ClinicSecretVaultInput
							secretKey="ai.voice.speechkit_api_key"
							providerGroup="ai"
							label="Ключ голосового шлюза РФ (для защиты данных)"
							description="Используется при выборе локального или российского контура диктовки."
						/>
					</DenteCard>

					<DenteCard padding="md" className="space-y-4">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<div className="flex items-center gap-2">
								<Sliders className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
									Уровень доверия и клиническая память врача
								</h4>
							</div>
							<DenteBadge tone="neutral">
								Запомнено правил: {memoryFactsCount}
							</DenteBadge>
						</div>

						<div className="dente-ai-tabs-bar">
							<DenteSegmented
								size="sm"
								ariaLabel="Уровень самостоятельности ассистента"
								value={trustLevel}
								onChange={handleTrustChange}
								options={[
									{ value: "confirm_all", label: "Всегда спрашивать", shortLabel: "Спрашивать" },
									{ value: "balanced", label: "Сбалансированный", shortLabel: "Баланс" },
									{ value: "autonomous", label: "Быстрая запись", shortLabel: "Быстро" },
								]}
							/>
						</div>

						<CopilotSettingsMemoryTab onOpenFullMemory={expandToStudio} />
					</DenteCard>
				</div>
			) : null}

			{subView === "skills_rules" ? (
				<DenteCard padding="md" className="space-y-3" data-testid="ai-skills-rules-panel">
					<div className="flex items-center gap-2">
						<Brain className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Активные навыки и клинические правила ассистента
						</h4>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Настройте, какие клинические задачи ассистент может предлагать у кресла врача.
					</p>
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
						{CLINICAL_SKILLS.map((skill) => {
							const enabled = Boolean(enabledSkills[skill.id]);
							return (
								<button
									key={skill.id}
									type="button"
									aria-pressed={enabled}
									onClick={() => handleSkillToggle(skill.id)}
									className={[
										"p-3.5 rounded-xl border text-left cursor-pointer transition-colors max-sm:min-h-[44px]",
										enabled
											? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
											: "border-[var(--line)] bg-[var(--paper-soft)]",
									].join(" ")}
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-sm font-semibold text-[var(--ink)]">
											{skill.title}
										</span>
										<DenteBadge tone={enabled ? "success" : "neutral"}>
											{enabled ? "Активен" : "Выключен"}
										</DenteBadge>
									</div>
									<p className="text-xs text-[var(--ink-muted)] m-0 mt-1">
										{skill.description}
									</p>
								</button>
							);
						})}
					</div>
				</DenteCard>
			) : null}

			{subView === "connections" ? (
				<DenteCard padding="md" className="space-y-3" data-testid="ai-connections-panel">
					<div className="flex items-center gap-2">
						<Link2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Подключённые разделы клиники
						</h4>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Внутренние разделы подключаются автоматически согласно правам вашей роли.
					</p>
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
						{[
							"Медкарта и одонтограмма",
							"Расписание и кресла",
							"Прейскурант и смета",
							"Склад и техкарты",
							"Рентген и снимки",
							"Касса и возвраты",
						].map((moduleLabel) => (
							<div
								key={moduleLabel}
								className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2"
							>
								<span className="text-xs font-medium text-[var(--ink)]">
									{moduleLabel}
								</span>
								<CheckCircle2 className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							</div>
						))}
					</div>
				</DenteCard>
			) : null}

			{subView === "tasks" ? (
				<DenteCard padding="md" className="space-y-3" data-testid="ai-scheduled-tasks-panel">
					<div className="flex items-center gap-2">
						<CalendarClock className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Регулярные автозадания клиники
						</h4>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Выполняются по часовому поясу клиники без отвлечения врача во время приёма.
					</p>
					<div className="space-y-2.5">
						{DEFAULT_SCHEDULED_TASKS.map((task) => {
							const active = Boolean(enabledTasks[task.id]);
							return (
								<div
									key={task.id}
									className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
								>
									<div className="space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<span className="text-sm font-semibold text-[var(--ink)]">
												{task.title}
											</span>
											<DenteBadge tone="neutral">{task.scheduleLabel}</DenteBadge>
										</div>
										<p className="text-xs text-[var(--ink-muted)] m-0">
											{task.description}
										</p>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => handleTaskToggle(task.id)}
										className="max-sm:min-h-[44px] shrink-0"
									>
										{active ? "Отключить" : "Включить"}
									</DenteButton>
								</div>
							);
						})}
					</div>
				</DenteCard>
			) : null}

			{renderRegistryList()}
		</div>
	);
};
