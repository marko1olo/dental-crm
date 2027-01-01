/**
 * StaffRoleCommissionCard.tsx
 *
 * Карточки базовых ставок и моделей мотивации по ключевым ролям персонала клиники.
 * Соответствует Apple HIG & Delimited Tile Cards:
 * - Четкие границы 1px solid var(--line)
 * - Непрозрачная основа var(--paper)
 * - Типографическая иерархия без капслока
 */

import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Award, Briefcase, Clock, Users } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	getStaffRoleBenchmarks,
	type StaffRoleBenchmark,
} from "./staffCommissionsTypes";

function getRoleIcon(roleKey: string) {
	switch (roleKey) {
		case "doctor":
			return <Award size={15} className="text-[var(--primary-text)] shrink-0" />;
		case "assistant":
			return <Clock size={15} className="text-blue-600 dark:text-blue-400 shrink-0" />;
		case "treatment_coordinator":
			return <Briefcase size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />;
		default:
			return <Users size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />;
	}
}

export interface StaffRoleCommissionCardProps {
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const StaffRoleCommissionCard: React.FC<StaffRoleCommissionCardProps> = ({
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const benchmarks = getStaffRoleBenchmarks(
		currencyCode ?? clinicLocale.currencyCode,
		locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale),
	);
	return (
		<div
			className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] mb-4"
			data-testid="staff-role-commission-benchmarks"
		>
			<div className="flex items-center justify-between gap-2 mb-2.5">
				<div>
					<h5 className="m-0 text-xs font-bold text-[var(--ink)]">
						Отраслевые стандарты оплаты труда стоматологического персонала
					</h5>
					<p className="m-0 text-[11px] text-[var(--muted)]">
						Рекомендуемые модели начисления вознаграждений по категориям сотрудников в РФ
					</p>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
				{benchmarks.map((bench: StaffRoleBenchmark) => (
					<div
						key={bench.roleKey}
						className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col justify-between shadow-2xs hover:border-[var(--line-strong)] transition-colors min-h-[72px] min-w-0"
						data-testid={`benchmark-card-${bench.roleKey}`}
					>
						<div className="min-w-0">
							<div className="flex flex-wrap items-start justify-between gap-1.5 mb-1.5 min-w-0">
								<span className="font-bold text-xs text-[var(--ink)] flex items-center gap-1.5 min-w-0">
									{getRoleIcon(bench.roleKey)}
									<span>{bench.title}</span>
								</span>
								<span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-[var(--primary-soft)] text-[var(--primary-text)] whitespace-normal break-words max-w-full leading-tight">
									{bench.typicalRate}
								</span>
							</div>
							<span className="text-xs font-medium text-[var(--ink)] block">
								{bench.payModel}
							</span>
						</div>
						<span className="text-xs text-[var(--ink-muted)] block mt-1.5 leading-snug">
							{bench.note}
						</span>
					</div>
				))}
			</div>
		</div>
	);
};
