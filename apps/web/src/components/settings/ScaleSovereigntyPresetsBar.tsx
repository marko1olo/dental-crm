/**
 * apps/web/src/components/settings/ScaleSovereigntyPresetsBar.tsx
 *
 * 1-Click Quick Launch Scale Presets («Начать за 3 минуты»).
 * Обеспечивает мгновенный старт и переключение масштаба:
 *  1. Одиночный врач (1 кресло / Субаренда) — ноль лишней бюрократии.
 *  2. Малая клиника (2–3 кресла, 1 администратор) — оптимум с кассой и складом.
 *  3. Сетевая клиника (Филиалы, колл-центр, КТ) — полный масштаб с протоколами.
 *
 * Mandate 8b: Строго <= 800 строк (текущий объем ~220 строк).
 * Mandate 8d: Ноль мультяшных эмодзи (строго Lucide иконки).
 * Mandate 8e / 8s: Scale Sovereignty (от одного кресла до сети клиник без тупиков).
 */

import {
	Building2,
	CheckCircle2,
	Flame,
	Layers,
	Loader2,
	Network,
	Sparkles,
	User,
} from "lucide-react";
import { useState } from "react";
import { DenteButton } from "../ui";
import {
	applyWorkspacePreset,
	saveWorkspaceFlags,
	useWorkspaceProfileStore,
	type WorkspaceFeatureFlags,
} from "../../hooks/useWorkspaceProfile";
import { actionFailureToast } from "../../lib/panelStateText";
import { showToast } from "../GlobalToast";
import { useShallow } from "zustand/react/shallow";

export interface ScalePresetOption {
	id: "solo_therapist" | "family_clinic" | "enterprise";
	title: string;
	subtitle: string;
	badge: string;
	icon: React.ComponentType<{ size?: number; className?: string }>;
	color: string;
	targetAudience: string;
	chairsCount: string;
	keyFeatures: string[];
	excludedFeatures?: string[];
	customFlags: Partial<WorkspaceFeatureFlags>;
}

export const SCALE_PRESETS: ScalePresetOption[] = [
	{
		id: "solo_therapist",
		title: "Соло-врач (1 кресло)",
		subtitle: "Аренда кресла / Частный кабинет",
		badge: "Быстрый старт",
		icon: User,
		color: "hsl(210 85% 55%)",
		targetAudience: "Врач на аренде, частный кабинет, приём без ассистента",
		chairsCount: "1 кресло",
		keyFeatures: [
			"Приём пациентов и зубная формула",
			"Быстрый расчёт и планы лечения",
			"Медицинская карта и печать согласий",
			"Минималистичный календарь без деления по креслам",
		],
		excludedFeatures: [
			"Без склада и списаний МДЛП",
			"Без зарплатных ведомостей",
			"Без воронки маркетинга и лидов",
			"Базовый режим",
		],
		customFlags: {
			hasAssistants: false,
			hasMultipleChairs: false,
			hasDentalLab: false,
			hasInsuranceCoPay: false,
			hasPayrollModule: false,
			hasMarketingModule: false,
			hasAnalyticsModule: false,
			hasInventoryModule: false,
			hasOrthodontics: false,
			hasGnathology: false,
			hasTasks: false,
			hasCsoScanner: false,
			hasLeadsKanban: false,
			hasOmnichannel: false,
			hasClinicalRules: false,
			hasEngineeringStatus: false,
			numberOfDoctors: 1,
		},
	},
	{
		id: "family_clinic",
		title: "Небольшая клиника (2–3 кресла)",
		subtitle: "2–3 установки + 1 администратор",
		badge: "Оптимум для клиники",
		icon: Building2,
		color: "hsl(155 75% 42%)",
		targetAudience: "Семейная стоматология, общий приём с ассистентом",
		chairsCount: "2–3 кресла",
		keyFeatures: [
			"Сетка расписания по креслам и врачам",
			"Касса и расчеты с пациентами",
			"Складской учет материалов и остатков",
			"Зарплаты и комиссии персонала",
			"WhatsApp и SMS напоминания о визитах",
		],
		excludedFeatures: [
			"Без сложных колл-центров",
			"Без многофилиальной маршрутизации",
		],
		customFlags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			numberOfDoctors: 4,
		},
	},
	{
		id: "enterprise",
		title: "Стоматологический центр",
		subtitle: "Филиалы, колл-центр, КТ / PACS",
		badge: "Полный масштаб",
		icon: Network,
		color: "hsl(265 80% 62%)",
		targetAudience: "Крупные медцентры, сеть отделений, холдинги",
		chairsCount: "4+ кресел, филиалы",
		keyFeatures: [
			"Многофилиальная структура и колл-центр",
			"Стерилизационная (штрихкоды лотков)",
			"Воронка лидов (Канбан CRM)",
			"Строгие клинические протоколы и аудит",
			"Лабораторные наряд-заказы и трекинг",
		],
		customFlags: {
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasGnathology: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasCsoScanner: true,
			hasLeadsKanban: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			hasEngineeringStatus: true,
			numberOfDoctors: 10,
		},
	},
];

export function ScaleSovereigntyPresetsBar() {
	const store = useWorkspaceProfileStore(useShallow((s) => s));
	const [applyingId, setApplyingId] = useState<string | null>(null);

	const activePresetId =
		store.workspacePreset === "solo"
			? "solo_therapist"
			: store.workspacePreset === "clinic"
				? "family_clinic"
				: store.workspacePreset;

	const handleApplyPreset = async (preset: ScalePresetOption) => {
		setApplyingId(preset.id);
		try {
			// 1. Применяем пресет на сервере
			const extraData: {
				numberOfChairs?: number;
				numberOfDoctors?: number;
				hasPediatricMode?: boolean;
			} = {
				numberOfChairs: preset.id === "solo_therapist" ? 1 : 3,
			};
			if (preset.customFlags.numberOfDoctors !== undefined) {
				extraData.numberOfDoctors = preset.customFlags.numberOfDoctors;
			}
			if (preset.customFlags.hasPediatricMode !== undefined) {
				extraData.hasPediatricMode = preset.customFlags.hasPediatricMode;
			}
			await applyWorkspacePreset(preset.id, extraData);

			// 2. Явно синхронизируем специфичные флаги (включая клинические правила и статус)
			await saveWorkspaceFlags({
				...preset.customFlags,
				workspacePreset: preset.id,
			});

			showToast(
				`Масштаб клиники переключён: «${preset.title}»`,
				"success",
			);
		} catch (error) {
			const errStatus =
				typeof error === "object" &&
				error !== null &&
				"status" in error &&
				typeof error.status === "number"
					? error.status
					: null;
			showToast(
				actionFailureToast(
					"Ошибка переключения масштаба",
					errStatus,
				),
				"error",
			);
		} finally {
			setApplyingId(null);
		}
	};

	return (
		<div className="mb-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 sm:p-5">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-[var(--line)]">
				<div className="flex items-center gap-2.5">
					<div className="w-8 h-8 shrink-0 rounded-xl bg-[var(--paper-card)] border border-[var(--line-subtle)] text-[var(--primary-text)] flex items-center justify-center">
						<Sparkles size={18} />
					</div>
					<div>
						<h3 className="m-0 text-base font-semibold text-[var(--ink)] flex items-center gap-2">
							Быстрый запуск под масштаб клиники
							<span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--line-subtle)]">
								Быстрый выбор
							</span>
						</h3>
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Выберите профиль — интерфейс мгновенно адаптируется, скрыв
							неактуальные разделы
						</p>
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
				{SCALE_PRESETS.map((preset) => {
					const Icon = preset.icon;
					const isActive = activePresetId === preset.id;
					const isApplying = applyingId === preset.id;

					return (
						<div
							key={preset.id}
							className={`relative flex flex-col justify-between p-4 rounded-xl border transition-all ${
								isActive
									? "bg-[var(--paper-card)] border-[var(--primary)] shadow-xs"
									: "bg-[var(--paper-card)] border-[var(--line)] hover:border-[var(--line-strong)]"
							}`}
						>
							<div>
								<div className="flex items-start justify-between gap-2 mb-2.5">
									<div className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
										<Icon size={18} />
									</div>
									<span
										className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
											isActive
												? "bg-[var(--teal-fill)] text-[var(--on-teal)] font-semibold"
												: "bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-[var(--ink-muted)]"
										}`}
									>
										{isActive ? "Активный профиль" : preset.badge}
									</span>
								</div>

								<h4 className="m-0 text-sm font-bold text-[var(--ink)] mb-0.5">
									{preset.title}
								</h4>
								<div className="text-xs text-[var(--ink-muted)] font-medium mb-2">
									{preset.subtitle}
								</div>

								<div className="mb-3 text-[11px] text-[var(--ink)] bg-[var(--paper-soft)] border border-[var(--line-subtle)] p-2.5 rounded-xl leading-snug">
									<strong>Назначение:</strong> {preset.targetAudience}
								</div>

								<div className="space-y-1 mb-3 text-xs">
									<div className="text-[11px] font-semibold text-[var(--ink-muted)] mb-1">
										Включено:
									</div>
									{preset.keyFeatures.map((feat) => (
										<div
											key={feat}
											className="flex items-start gap-1.5 text-[var(--ink)] text-[11px] leading-snug"
										>
											<CheckCircle2
												size={13}
												className="text-[var(--primary-text)] shrink-0 mt-0.5"
											/>
											<span>{feat}</span>
										</div>
									))}
								</div>

								{preset.excludedFeatures && (
									<div className="space-y-1 mb-4 text-xs opacity-75">
										<div className="text-[11px] font-semibold text-[var(--ink-muted)] mb-1">
											Скрыто для чистоты:
										</div>
										{preset.excludedFeatures.map((feat) => (
											<div
												key={feat}
												className="flex items-start gap-1.5 text-[var(--ink-muted)] text-[11px] leading-snug"
											>
												<span className="text-[var(--ink-muted)] font-bold shrink-0">
													—
												</span>
												<span>{feat}</span>
											</div>
										))}
									</div>
								)}
							</div>

							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => void handleApplyPreset(preset)}
								disabled={isActive || isApplying}
								className={`w-full mt-2 ${
									isActive
										? "text-[var(--primary-text)] opacity-80"
										: "border-[var(--primary)]/40 text-[var(--primary-text)] hover:bg-[var(--teal-soft)]"
								}`}
							>
								{isApplying ? (
									<>
										<Loader2 size={14} className="w-4 h-4 animate-spin" />
										<span>Применение...</span>
									</>
								) : isActive ? (
									<>
										<CheckCircle2 size={14} className="w-4 h-4 text-[var(--primary-text)]" />
										<span>Активен</span>
									</>
								) : (
									<>
										<Flame size={14} className="w-4 h-4" />
										<span>Включить профиль</span>
									</>
								)}
							</DenteButton>
						</div>
					);
				})}
			</div>
		</div>
	);
}
