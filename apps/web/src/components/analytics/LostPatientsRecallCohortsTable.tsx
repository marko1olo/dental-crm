/**
 * Таблица когортного анализа возвращаемости (Recall 6/12 месяцев) на <DenteVirtualTable>.
 */

import React, { useMemo } from "react";
import { CalendarCheck2 } from "lucide-react";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	calculateRecallRates,
	type CohortTreatmentCategory,
	type RecallCohortData,
} from "./analyticsWidgetData.js";

const CATEGORY_LABELS: Readonly<Record<CohortTreatmentCategory, string>> = {
	sanitation: "Санация полости рта",
	implantation: "Имплантация",
	orthodontics: "Ортодонтия",
	general_therapy: "Терапия и эндодонтия",
};

function resolveCategoryLabel(cohort: RecallCohortData): string {
	return cohort.categoryLabel || CATEGORY_LABELS[cohort.category] || cohort.category;
}

export interface LostPatientsRecallCohortsTableProps {
	readonly recallCohorts: RecallCohortData[];
}

function getToneBadge(
	tone: "ok" | "warn" | "bad" | string,
	totalPatients: number,
): {
	readonly tone: "neutral" | "success" | "warning" | "danger";
	readonly label: string;
} {
	if (totalPatients <= 0) return { tone: "neutral", label: "Нет записей" };
	if (tone === "ok") return { tone: "success", label: "В норме" };
	if (tone === "warn") return { tone: "warning", label: "Внимание" };
	return { tone: "danger", label: "Отток" };
}

function resolveDisplayRevenueKopecks(cohort: RecallCohortData): number | null {
	if (cohort.totalPatients <= 0) return null;
	if (!isDemoShowcaseMode() && cohort.recallRevenueKopecks === 0) return null;
	return cohort.recallRevenueKopecks;
}

export const LostPatientsRecallCohortsTable: React.FC<
	LostPatientsRecallCohortsTableProps
> = ({ recallCohorts }) => {
	const columns = useMemo<readonly DenteVirtualColumn<RecallCohortData>[]>(
		() => [
			{
				key: "cohort",
				header: "Когорта (Месяц)",
				render: (cohort) => (
					<span className="font-semibold text-[var(--ink)]">
						{cohort.cohortMonth || cohort.cohortLabel || cohort.cohortKey}
					</span>
				),
			},
			{
				key: "category",
				header: "Профиль лечения",
				render: (cohort) => (
					<DenteBadge tone="neutral">
						{resolveCategoryLabel(cohort)}
					</DenteBadge>
				),
			},
			{
				key: "total",
				header: "Пациентов",
				align: "center",
				render: (cohort) => (
					<span className="font-semibold tabular-nums">{cohort.totalPatients}</span>
				),
			},
			{
				key: "rate6m",
				header: "Возврат 6 мес",
				align: "center",
				render: (cohort) => {
					const rates = calculateRecallRates(cohort);
					return (
						<span
							className={
								rates.rate6m >= 65
									? "font-semibold text-[var(--ok-fg)] tabular-nums"
									: rates.rate6m > 0
										? "font-semibold text-[var(--warn-fg)] tabular-nums"
										: "text-[var(--ink-muted)] tabular-nums"
							}
						>
							{rates.rate6m}% ({cohort.returned6m})
						</span>
					);
				},
			},
			{
				key: "rate12m",
				header: "Возврат 12 мес",
				align: "center",
				render: (cohort) => {
					const rates = calculateRecallRates(cohort);
					return (
						<span
							className={
								rates.rate12m >= 60
									? "font-semibold text-[var(--ok-fg)] tabular-nums"
									: rates.rate12m > 0
										? "font-semibold text-[var(--warn-fg)] tabular-nums"
										: "text-[var(--ink-muted)] tabular-nums"
							}
						>
							{rates.rate12m}% ({cohort.returned12m})
						</span>
					);
				},
			},
			{
				key: "revenue",
				header: "Выручка возврата",
				align: "right",
				render: (cohort) => (
					<DenteMoney
						kopecks={resolveDisplayRevenueKopecks(cohort)}
						size="sm"
						emphasize="positive"
					/>
				),
			},
			{
				key: "status",
				header: "Состояние",
				align: "center",
				render: (cohort) => {
					const rates = calculateRecallRates(cohort);
					const badge = getToneBadge(rates.healthTone, cohort.totalPatients);
					return (
						<DenteBadge tone={badge.tone} dot={cohort.totalPatients > 0}>
							{badge.label}
						</DenteBadge>
					);
				},
			},
		],
		[],
	);

	return (
		<DenteVirtualTable
			rows={recallCohorts}
			columns={columns}
			getRowKey={(cohort) =>
				`${cohort.cohortMonth || cohort.cohortLabel || cohort.cohortKey}-${cohort.category}`
			}
			rowHeightPx={52}
			containerHeightPx={460}
			ariaLabel="Когортный анализ возвращаемости"
			emptyState={
				<DenteEmptyState
					icon={<CalendarCheck2 className="w-10 h-10" strokeWidth={1.5} />}
					title="Когортных данных пока не накоплено"
					description="Данные по возвращаемости формируются автоматически по завершённым планам лечения."
				/>
			}
			renderMobileCard={(cohort) => {
				const rates = calculateRecallRates(cohort);
				const badge = getToneBadge(rates.healthTone, cohort.totalPatients);
				return (
					<div className="space-y-2 min-w-0">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0 flex-1">
								<div className="text-sm font-semibold text-[var(--ink)] truncate">
									{cohort.cohortMonth || cohort.cohortLabel || cohort.cohortKey}
								</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{resolveCategoryLabel(cohort)} · {cohort.totalPatients} пац.
								</div>
							</div>
							<DenteBadge tone={badge.tone} dot={cohort.totalPatients > 0}>
								{badge.label}
							</DenteBadge>
						</div>
						<div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--line-subtle)] text-xs">
							<div>
								<span className="text-[11px] text-[var(--ink-muted)] block">6 мес</span>
								<span className="font-semibold tabular-nums">
									{rates.rate6m}% ({cohort.returned6m})
								</span>
							</div>
							<div>
								<span className="text-[11px] text-[var(--ink-muted)] block">12 мес</span>
								<span className="font-semibold tabular-nums">
									{rates.rate12m}% ({cohort.returned12m})
								</span>
							</div>
							<div className="text-right">
								<span className="text-[11px] text-[var(--ink-muted)] block">Выручка</span>
								<DenteMoney
									kopecks={resolveDisplayRevenueKopecks(cohort)}
									size="xs"
									emphasize="positive"
								/>
							</div>
						</div>
					</div>
				);
			}}
		/>
	);
};
