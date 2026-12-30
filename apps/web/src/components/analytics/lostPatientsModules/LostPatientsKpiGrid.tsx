import React from "react";
import { ShieldCheck, TrendingUp, Users } from "lucide-react";
import { formatKopecksHumanRu } from "@dental/shared";
import type { LostPatientsKpis } from "./lostPatientTypes";
import "../styles/analyticsStudio.css";

interface LostPatientsKpiGridProps {
	readonly kpis: LostPatientsKpis;
}

export function LostPatientsKpiGrid({ kpis }: LostPatientsKpiGridProps) {
	return (
		<div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 mb-4">
			<div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
				<div className="flex items-center justify-between text-xs text-[var(--muted)] mb-1">
					<span className="flex items-center gap-1.5">
						<Users className="w-3.5 h-3.5 text-[var(--teal-text)]" />
						В зоне риска
					</span>
					<span className="font-semibold text-[var(--warn-fg)]">
						{kpis.totalRiskPatients} чел
					</span>
				</div>
				<div className="text-xs text-[var(--muted)] flex items-center justify-between">
					<span>6+м: {kpis.due6mCount}</span>
					<span>12+м: {kpis.overdue12mCount}</span>
					<span>24+м: {kpis.critical24mCount}</span>
				</div>
			</div>

			<div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
				<div className="flex items-center justify-between text-xs text-[var(--muted)] mb-1">
					<span className="flex items-center gap-1.5">
						<ShieldCheck className="w-3.5 h-3.5 text-[var(--ok-fg)]" />
						Повторные визиты 6 мес.
					</span>
					<span
						className={
							kpis.sanRecall6m >= 65
								? "studio-badge-norm-optimal"
								: kpis.sanRecall6m > 0
									? "studio-badge-norm-reserve"
									: "px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
						}
					>
						{kpis.sanRecall6m >= 65 ? "Норма" : kpis.sanRecall6m > 0 ? "Внимание" : "—"}
					</span>
				</div>
				<div className="text-base font-bold text-[var(--ink)]">
					{kpis.sanRecall6m}% <span className="text-xs font-normal text-[var(--muted)]">возврат на гигиену</span>
				</div>
			</div>

			<div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
				<div className="flex items-center justify-between text-xs text-[var(--muted)] mb-1">
					<span className="flex items-center gap-1.5">
						<TrendingUp className="w-3.5 h-3.5 text-[var(--ok-fg)]" />
						Контроль имплантов 12 мес.
					</span>
					<span
						className={
							kpis.implRecall12m >= 60
								? "studio-badge-norm-optimal"
								: kpis.implRecall12m > 0
									? "studio-badge-norm-reserve"
									: "px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
						}
					>
						{kpis.implRecall12m >= 60 ? "Норма" : kpis.implRecall12m > 0 ? "Внимание" : "—"}
					</span>
				</div>
				<div className="text-base font-bold text-[var(--ink)]">
					{kpis.implRecall12m}% <span className="text-xs font-normal text-[var(--muted)]">контроль остеоинтеграции</span>
				</div>
			</div>

			<div className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]">
				<div className="flex items-center justify-between text-xs text-[var(--muted)] mb-1">
					<span className="flex items-center gap-1.5">
						<TrendingUp className="w-3.5 h-3.5 text-[var(--teal-text)]" />
						Потенциал возврата
					</span>
					<span className="font-semibold text-[var(--ok-fg)]">
						{kpis.totalRiskPatients} визитов
					</span>
				</div>
				<div className="text-base font-bold text-[var(--ink)]">
					{formatKopecksHumanRu(kpis.estimatedRecallRevenueKopecks)}
				</div>
			</div>
		</div>
	);
}
