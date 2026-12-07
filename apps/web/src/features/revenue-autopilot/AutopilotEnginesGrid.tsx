import React from "react";
import {
	CalendarClock,
	FileCheck2,
	Gift,
	PhoneMissed,
	ShieldCheck,
	SlidersHorizontal,
	TimerReset,
} from "lucide-react";
import { DenteBadge, DenteButton } from "../../components/ui";
import {
	CIRCUIT_SETTING_KEYS,
	type AutopilotCircuitKey,
	type AutopilotOverviewDto,
	type CallIntelligenceItemDto,
	type NpsFeedbackItemDto,
} from "./revenueAutopilotContracts";

export interface AutopilotEnginesGridProps {
	readonly isSoloDoctor: boolean;
	readonly circuits: Readonly<Record<AutopilotCircuitKey, boolean>>;
	readonly overview: AutopilotOverviewDto;
	readonly npsItems: readonly NpsFeedbackItemDto[];
	readonly calls: readonly CallIntelligenceItemDto[];
	readonly togglingKey: string | null;
	readonly onToggleCircuit: (circuit: AutopilotCircuitKey, nextEnabled: boolean) => void;
	readonly onOpenSettings: () => void;
}

interface CircuitDescriptor {
	readonly key: AutopilotCircuitKey;
	readonly title: string;
	readonly description: string;
	readonly metricLabel: string;
	readonly icon: React.ReactNode;
}

export const AutopilotEnginesGrid: React.FC<AutopilotEnginesGridProps> = ({
	isSoloDoctor,
	circuits,
	overview,
	npsItems,
	calls,
	togglingKey,
	onToggleCircuit,
	onOpenSettings,
}) => {
	const activeSequencesCount = overview.sequencesByStatus
		.filter((s) => s.status === "active" || s.status === "snoozed")
		.reduce((sum, s) => sum + s.count, 0);

	const openOffersCount = overview.offersByStatus
		.filter((s) => s.status === "open" || s.status === "awaiting_approval")
		.reduce((sum, s) => sum + s.count, 0);

	const claimedOffersCount = overview.offersByStatus
		.filter((s) => s.status === "claimed")
		.reduce((sum, s) => sum + s.count, 0);

	const pendingShieldCount = npsItems.filter(
		(n) => (n.rating <= 3 || n.shieldOutcome === "escalated_private") && !n.resolvedAt,
	).length;

	const missedOrLostCallsCount = calls.filter(
		(c) => c.rescueStatus !== "booked" && c.rescueStatus !== "dismissed",
	).length;

	const descriptors: readonly CircuitDescriptor[] = [
		{
			key: "plan_hunter",
			title: isSoloDoctor ? "Сопровождение планов" : "Зависшие планы и этапы",
			description: isSoloDoctor
				? "Помощник доктора деликатно напоминает о согласованных планах и визитах."
				: "Автоматические напоминания по открытым сметам, фиксации цены и этапам.",
			metricLabel: `В работе: ${activeSequencesCount}`,
			icon: <FileCheck2 className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			key: "gap_filler",
			title: "Заполнение окон отмен",
			description: isSoloDoctor
				? "При отмене записи автоматически приглашает пациентов из листа ожидания."
				: "Подбирает кандидатов из листа ожидания и сдвигает визиты на освободившееся время.",
			metricLabel: `Активно: ${openOffersCount} · Занято: ${claimedOffersCount}`,
			icon: <TimerReset className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			key: "noshow_cascade",
			title: "Подтверждения и неявки",
			description: "Адаптивный каскад подтверждений визита за 48ч, 24ч и 3ч до приёма.",
			metricLabel: "Защита расписания",
			icon: <CalendarClock className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			key: "reputation_shield",
			title: "Служба заботы (1–5★)",
			description: "Негативные оценки остаются внутри клиники, довольные получают ссылку на карты.",
			metricLabel:
				pendingShieldCount > 0
					? `Ожидают звонка: ${pendingShieldCount}`
					: `Оценок: ${npsItems.length}`,
			icon: <ShieldCheck className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			key: "telephony_rescue",
			title: isSoloDoctor ? "Пропущенные звонки" : "Звонки и пропущенные",
			description: isSoloDoctor
				? "Пока вы на приёме, пациент за минуту получает ссылку на онлайн-запись."
				: "Перехват пропущенных звонков и готовые черновики ответа со свободными окнами.",
			metricLabel: `К возврату: ${missedOrLostCallsCount}`,
			icon: <PhoneMissed className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
		{
			key: "birthday_loyalty",
			title: "Плановые осмотры и подарки",
			description: "Гарантийные осмотры, напоминания о профгигиене и поздравления с днём рождения.",
			metricLabel: "С согласия пациента",
			icon: <Gift className="w-4 h-4 text-[var(--primary)]" aria-hidden="true" />,
		},
	];

	return (
		<section
			aria-label="Контуры автопилота выручки"
			className="dente-autopilot-engines-grid"
			data-testid="autopilot-engines-grid"
		>
			{descriptors.map((item) => {
				const enabled = circuits[item.key];
				const settingKey = CIRCUIT_SETTING_KEYS[item.key];
				const isBusy = togglingKey === settingKey;
				return (
					<article
						key={item.key}
						className="dente-autopilot-engine-tile"
						data-testid={`autopilot-engine-${item.key}`}
					>
						<div className="space-y-2">
							<div className="flex items-start justify-between gap-2">
								<div className="flex items-center gap-2 min-w-0">
									<span className="w-7 h-7 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-center shrink-0">
										{item.icon}
									</span>
									<h3 className="m-0 text-sm font-semibold text-[var(--ink)] leading-snug">
										{item.title}
									</h3>
								</div>

								<label
									className="dente-autopilot-switch-hit shrink-0 cursor-pointer"
									title={enabled ? "Отключить контур" : "Включить контур"}
								>
									<input
										type="checkbox"
										role="switch"
										aria-label={item.title}
										checked={enabled}
										disabled={isBusy}
										onChange={() => onToggleCircuit(item.key, !enabled)}
										data-testid={`engine-toggle-${item.key}`}
										className="sr-only"
									/>
									<span
										aria-hidden="true"
										className={[
											"dente-autopilot-switch-track",
											enabled ? "dente-autopilot-switch-track--on" : "",
										].join(" ")}
									>
										<span className="dente-autopilot-switch-thumb" />
									</span>
								</label>
							</div>

							<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
								{item.description}
							</p>
						</div>

						<div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
							<DenteBadge tone={enabled ? "info" : "neutral"}>
								{item.metricLabel}
							</DenteBadge>
							<DenteButton
								variant="ghost"
								size="sm"
								type="button"
								onClick={onOpenSettings}
								data-testid={`engine-settings-btn-${item.key}`}
								leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />}
							>
								Настроить
							</DenteButton>
						</div>
					</article>
				);
			})}
		</section>
	);
};
