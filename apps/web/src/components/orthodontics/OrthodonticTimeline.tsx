/**
 * @dental/web/components/orthodontics/OrthodonticTimeline.tsx
 *
 * DENTE Dental CRM — Канонический таймлайн этапов ортодонтического лечения (Мандаты 8b, 8e, 8am).
 * Прозрачный график активаций дуг, смены лигатур, ношения эластиков и контрольных визитов.
 */

import React, { useCallback, useEffect, useState } from "react";
import { Check, Clock, Calendar, Activity } from "lucide-react";
import { normalizeDateOnlyString } from "@dental/shared";
import {
	addCalendarMonthsInClinicTz,
	addCalendarMonthsYmd,
	formatInClinicTz,
	getClinicDayBoundsUtc,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	fetchPatientOrthoActivationsApi,
	type OrthoActivationRecord,
} from "../../services/orthodonticsApi";
import { DenteButton } from "../ui/DenteButton";

export interface OrthodonticTimelineStage {
	readonly month: number;
	readonly title: string;
	readonly archwireSummary: string;
	readonly elasticsSummary?: string;
	readonly isCompleted: boolean;
	readonly isCurrent: boolean;
	readonly plannedDate?: string;
}

export interface OrthodonticTimelineProps {
	readonly patientId?: string | undefined;
	readonly currentMonth: number;
	readonly totalMonths: number;
	readonly stages?: readonly OrthodonticTimelineStage[] | undefined;
	readonly applianceCategory?: ("brackets" | "aligners" | "plate") | undefined;
	readonly startDate?: string | undefined;
	readonly onSelectMonth?: ((month: number) => void) | undefined;
}

const YMD_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Formats an orthodontic activation date as YYYY-MM-DD without shifting ISO timestamps
 * across UTC boundaries or mutating pure YYYY-MM-DD calendar dates.
 */
export function formatOrthoActivationDate(
	activationDate: string,
	clinicTimezone?: string | null | undefined,
): string {
	const trimmed = activationDate.trim();
	if (!trimmed) return "—";
	if (YMD_ONLY_RE.test(trimmed)) {
		return normalizeDateOnlyString(trimmed) ?? trimmed;
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10);
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "YYYY-MM-DD");
}

export function formatPlannedStageDate(
	startDateIso: string | undefined,
	monthOffset: number,
	clinicTimezone?: string | null,
): string {
	const tz = resolveClinicTimeZone(clinicTimezone);
	const wholeOffset = Number.isFinite(monthOffset) ? Math.trunc(monthOffset) : 0;
	let target: Date;

	if (typeof startDateIso === "string") {
		const trimmed = startDateIso.trim();
		const normalizedYmd = YMD_ONLY_RE.test(trimmed) ? normalizeDateOnlyString(trimmed) : null;
		if (normalizedYmd) {
			const targetYmd = addCalendarMonthsYmd(normalizedYmd, wholeOffset);
			target = getClinicDayBoundsUtc(targetYmd, tz).startUtc;
		} else {
			const base = new Date(trimmed);
			const validBase = Number.isNaN(base.getTime()) ? new Date() : base;
			target = addCalendarMonthsInClinicTz(validBase, wholeOffset, tz);
		}
	} else {
		target = addCalendarMonthsInClinicTz(new Date(), wholeOffset, tz);
	}

	return new Intl.DateTimeFormat("ru-RU", {
		month: "short",
		year: "numeric",
		timeZone: tz,
	}).format(target);
}

export const OrthodonticTimeline: React.FC<OrthodonticTimelineProps> = ({
	patientId,
	currentMonth,
	totalMonths,
	stages,
	applianceCategory = "brackets",
	startDate,
	onSelectMonth,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
	const [activations, setActivations] = useState<readonly OrthoActivationRecord[]>([]);
	const [activationsError, setActivationsError] = useState<string | null>(null);

	const loadActivations = useCallback(
		async (signal?: AbortSignal) => {
			if (!patientId || patientId === "demo-patient") {
				setActivations([]);
				setActivationsError(null);
				return;
			}
			try {
				const list = await fetchPatientOrthoActivationsApi(
					patientId,
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				setActivations(list);
				setActivationsError(null);
			} catch (err: unknown) {
				if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[OrthodonticTimeline] Failed to load ortho activations", err);
				setActivationsError(
					err instanceof Error ? err.message : "Не удалось загрузить журнал активаций.",
				);
			}
		},
		[patientId],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadActivations(controller.signal);
		return () => controller.abort();
	}, [loadActivations]);
	const defaultStages: readonly OrthodonticTimelineStage[] = React.useMemo(() => {
		if (stages && stages.length > 0) return stages;

		const normalizedTotalMonths = Number.isFinite(totalMonths) ? Math.trunc(totalMonths) : 0;

		if (applianceCategory === "aligners") {
			const finalAlignerMonth = Math.max(12, normalizedTotalMonths);
			return [
				{
					month: 1,
					title: "Диагностика, 3D-сетап и фиксация аттачментов",
					archwireSummary: "Каппы серии 1 (шаги 1–4, 22 ч/сутки)",
					isCompleted: currentMonth > 1,
					isCurrent: currentMonth === 1,
					plannedDate: formatPlannedStageDate(startDate, 0, clinicTimezone),
				},
				{
					month: 3,
					title: "Контроль трекинга и выдача партии 2",
					archwireSummary: "Каппы серии 2 (шаги 5–8, смена раз в 14 дней)",
					isCompleted: currentMonth > 3,
					isCurrent: currentMonth === 3,
					plannedDate: formatPlannedStageDate(startDate, 2, clinicTimezone),
				},
				{
					month: 6,
					title: "Сепарация (IPR) и партия 3",
					archwireSummary: "Каппы серии 3 (шаги 9–14, контроль смыкания)",
					elasticsSummary: "Тяги по показаниям",
					isCompleted: currentMonth > 6,
					isCurrent: currentMonth === 6,
					plannedDate: formatPlannedStageDate(startDate, 5, clinicTimezone),
				},
				{
					month: 10,
					title: "Финишная юстировка контактов",
					archwireSummary: "Каппы серии 4 (шаги 15–20, детализация)",
					isCompleted: currentMonth > 10,
					isCurrent: currentMonth === 10,
					plannedDate: formatPlannedStageDate(startDate, 9, clinicTimezone),
				},
				{
					month: finalAlignerMonth,
					title: "Снятие аттачментов и ретенция",
					archwireSummary: "Ретенционные каппы на ночь + несъёмный ретейнер",
					isCompleted: currentMonth > finalAlignerMonth,
					isCurrent: currentMonth === finalAlignerMonth,
					plannedDate: formatPlannedStageDate(startDate, finalAlignerMonth - 1, clinicTimezone),
				},
			];
		}

		if (applianceCategory === "plate") {
			const finalPlateMonth = Math.max(8, normalizedTotalMonths);
			return [
				{
					month: 1,
					title: "Припасовка пластинки и активация винта",
					archwireSummary: "Съёмный аппарат с винтом (1/4 оборота в 5–7 дней)",
					isCompleted: currentMonth > 1,
					isCurrent: currentMonth === 1,
					plannedDate: formatPlannedStageDate(startDate, 0, clinicTimezone),
				},
				{
					month: 2,
					title: "Контроль трансверзального расширения",
					archwireSummary: "Контроль прилегания базиса и окклюзионных накладок",
					isCompleted: currentMonth > 2,
					isCurrent: currentMonth === 2,
					plannedDate: formatPlannedStageDate(startDate, 1, clinicTimezone),
				},
				{
					month: 4,
					title: "Коррекция вестибулярной дуги",
					archwireSummary: "Активация кламмеров и пружин аппарата",
					isCompleted: currentMonth > 4,
					isCurrent: currentMonth === 4,
					plannedDate: formatPlannedStageDate(startDate, 3, clinicTimezone),
				},
				{
					month: 6,
					title: "Стабилизация ширины зубных рядов",
					archwireSummary: "Фиксация расширяющего винта композитом",
					isCompleted: currentMonth > 6,
					isCurrent: currentMonth === 6,
					plannedDate: formatPlannedStageDate(startDate, 5, clinicTimezone),
				},
				{
					month: finalPlateMonth,
					title: "Ретенционный период аппарата",
					archwireSummary: "Ночное ношение пластинки для закрепления результата",
					isCompleted: currentMonth > finalPlateMonth,
					isCurrent: currentMonth === finalPlateMonth,
					plannedDate: formatPlannedStageDate(startDate, finalPlateMonth - 1, clinicTimezone),
				},
			];
		}

		// Брекет-система (по умолчанию): динамический расчет этапов от даты начала лечения
		const finalBracketMonth = Math.max(16, normalizedTotalMonths);
		return [
			{
				month: 1,
				title: "Нивелирование и выравнивание",
				archwireSummary: "NiTi .014 (ВЧ + НЧ)",
				isCompleted: currentMonth > 1,
				isCurrent: currentMonth === 1,
				plannedDate: formatPlannedStageDate(startDate, 0, clinicTimezone),
			},
			{
				month: 2,
				title: "Круглые термоактивные дуги",
				archwireSummary: "CuNiTi .016 (ВЧ + НЧ)",
				isCompleted: currentMonth > 2,
				isCurrent: currentMonth === 2,
				plannedDate: formatPlannedStageDate(startDate, 1, clinicTimezone),
			},
			{
				month: 4,
				title: "Переход на прямоугольные дуги",
				archwireSummary: "CuNiTi 16×22 (ВЧ + НЧ)",
				elasticsSummary: "Класс II (Fox 3.5 oz)",
				isCompleted: currentMonth > 4,
				isCurrent: currentMonth === 4,
				plannedDate: formatPlannedStageDate(startDate, 3, clinicTimezone),
			},
			{
				month: 8,
				title: "Стальные дуги и закрытие промежутков",
				archwireSummary: "Сталь SS 19×25 + цепочка",
				isCompleted: currentMonth > 8,
				isCurrent: currentMonth === 8,
				plannedDate: formatPlannedStageDate(startDate, 7, clinicTimezone),
			},
			{
				month: 14,
				title: "Юстировка и детализация окклюзии",
				archwireSummary: "TMA 19×25 изгибы I–III порядка",
				elasticsSummary: "Коробочные тяги",
				isCompleted: currentMonth > 14,
				isCurrent: currentMonth === 14,
				plannedDate: formatPlannedStageDate(startDate, 13, clinicTimezone),
			},
			{
				month: finalBracketMonth,
				title: "Снятие аппаратуры и ретенция",
				archwireSummary: "Нереверсивный ретейнер 33–43 + капы",
				isCompleted: currentMonth > finalBracketMonth,
				isCurrent: currentMonth === finalBracketMonth,
				plannedDate: formatPlannedStageDate(startDate, finalBracketMonth - 1, clinicTimezone),
			},
		];
	}, [stages, applianceCategory, startDate, currentMonth, totalMonths, clinicTimezone]);

	return (
		<div className="ortho-card" data-testid="orthodontic-timeline">
			<div className="flex items-center justify-between">
				<div className="flex items-center gap-2">
					<Calendar className="w-4 h-4 text-[var(--primary-text)]" />
					<h4 className="text-sm font-bold text-[var(--ink)]">
						Клинический план активаций ({currentMonth} из {totalMonths} мес.)
					</h4>
				</div>
				<span className="text-xs text-[var(--ink-muted)]">
					Курс ~{Math.round((totalMonths / 12) * 10) / 10} года
				</span>
			</div>

			<div className="flex flex-col gap-2 pt-1">
				{defaultStages.map((stage) => {
					const isDone = stage.isCompleted;
					const isNow = stage.isCurrent;

					return (
						<div
							key={stage.month}
							onClick={() => onSelectMonth && onSelectMonth(stage.month)}
							className={`p-2.5 rounded-lg border flex items-center justify-between gap-3 text-xs transition-all ${
								isNow
									? "bg-[var(--teal-surface)] border-[var(--primary)] shadow-xs"
									: isDone
									? "bg-[var(--paper-strong)] border-[var(--line)] opacity-80"
									: "bg-[var(--paper)] border-[var(--line)] opacity-60"
							} ${onSelectMonth ? "cursor-pointer hover:border-[var(--primary)]" : ""}`}
						>
							<div className="flex items-center gap-2.5 min-w-0">
								<div
									className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-[10px] font-bold ${
										isDone
											? "bg-[var(--primary)] text-[var(--primary-fg)]"
											: isNow
											? "border-2 border-[var(--primary)] text-[var(--primary-text)] bg-[var(--paper-strong)]"
											: "border border-[var(--line)] text-[var(--ink-muted)] bg-[var(--paper-strong)]"
									}`}
								>
									{isDone ? <Check className="w-3.5 h-3.5" /> : stage.month}
								</div>

								<div className="min-w-0">
									<div className="flex items-center gap-2">
										<span className={`font-semibold truncate ${isNow ? "text-[var(--primary-text)] font-bold" : "text-[var(--ink)]"}`}>
											Месяц {stage.month}: {stage.title}
										</span>
										{isNow && (
											<span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--primary)] text-[var(--primary-fg)] font-bold">
												Текущий
											</span>
										)}
									</div>
									<div className="text-[11px] text-[var(--ink-muted)] flex items-center gap-2 flex-wrap">
										{stage.plannedDate && (
											<span className="font-medium text-[var(--ink)] bg-[var(--paper-soft)] px-1.5 py-0.5 rounded border border-[var(--line)]">
												{stage.plannedDate}
											</span>
										)}
										<span>{stage.archwireSummary}</span>
										{stage.elasticsSummary && (
											<span className="text-[var(--primary-text)] font-medium">· {stage.elasticsSummary}</span>
										)}
									</div>
								</div>
							</div>

							<div className="shrink-0 flex items-center text-[var(--ink-muted)]">
								{isDone ? (
									<span className="text-[10px] font-medium text-[var(--success-ink)]">Выполнено</span>
								) : isNow ? (
									<span className="text-[10px] font-bold text-[var(--primary-text)] flex items-center gap-1">
										<Activity className="w-3 h-3" /> Приём
									</span>
								) : (
									<span className="text-[10px] text-[var(--ink-muted)] flex items-center gap-1">
										<Clock className="w-3 h-3" /> План
									</span>
								)}
							</div>
						</div>
					);
				})}
			</div>
			{activationsError ? (
				<div className="pt-2 border-t border-[var(--line)] flex items-center justify-between gap-2 text-xs text-[var(--danger-ink,var(--ink))]">
					<span>{activationsError}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadActivations()}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{activations.length > 0 ? (
				<div
					data-testid="ortho-saved-activations-list"
					className="pt-2 border-t border-[var(--line)] space-y-1.5 text-xs"
				>
					<div className="font-semibold text-[var(--ink)]">
						Выполненные активации из карты ({activations.length})
					</div>
					<ul className="m-0 p-0 list-none space-y-1">
						{activations.slice(0, 8).map((act) => (
							<li
								key={act.id}
								className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
							>
								<span className="text-[var(--ink)] font-medium">
									{act.upperWireSpec || act.lowerWireSpec
										? [act.upperWireSpec, act.lowerWireSpec].filter(Boolean).join(" / ")
										: act.alignerStepNumber !== null
											? `Элайнеры, шаг ${act.alignerStepNumber}`
											: "Плановая активация"}
									{act.notes ? ` · ${act.notes}` : ""}
								</span>
								<span className="text-[var(--ink-muted)] font-mono shrink-0">
									{formatOrthoActivationDate(act.activationDate, clinicTimezone)}
								</span>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
};

export default OrthodonticTimeline;
