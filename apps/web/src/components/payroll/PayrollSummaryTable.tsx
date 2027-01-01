import React, { useMemo } from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { Calculator } from "lucide-react";
import { resolveConfiguredDoctorCommissionPercent, type DoctorPayrollSummary, type PayrollDoctorProfile } from "./payrollCatalogData";
import {
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";

export interface PayrollSummaryRow {
	readonly doctor: PayrollDoctorProfile;
	readonly summary: DoctorPayrollSummary;
}

export interface PayrollSummaryTableProps {
	readonly rows: readonly PayrollSummaryRow[];
	readonly hasOrders: boolean;
	readonly onSelectDoctorDetails: (doctorId: string) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const PayrollSummaryTable: React.FC<PayrollSummaryTableProps> = ({
	rows,
	hasOrders,
	onSelectDoctorDetails,
	currencyCode,
	locale,
}) => {
	const displayRows = hasOrders ? rows : [];

	const columns = useMemo<readonly DenteVirtualColumn<PayrollSummaryRow>[]>(
		() => [
			{
				key: "doctor",
				header: "Врач-специалист",
				render: ({ doctor }) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{doctor.name}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							{doctor.taxRegime === "self_employed" ? "Самозанятый (НПД)" : "Трудовой договор"}
						</div>
					</div>
				),
			},
			{
				key: "specialty",
				header: "Специальность",
				render: ({ doctor }) => <span className="text-[var(--ink-muted)]">{doctor.specialtyTitleRu}</span>,
			},
			{
				key: "gross",
				header: "Выручка кассы",
				align: "right",
				render: ({ summary }) => <DenteMoney kopecks={summary.totalGrossKopecks} currencyCode={currencyCode} locale={locale} size="xs" />,
			},
			{
				key: "lab",
				header: "ЗТЛ",
				align: "right",
				render: ({ summary }) =>
					summary.totalLabCostKopecks > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
							<span>−</span>
							<DenteMoney kopecks={summary.totalLabCostKopecks} currencyCode={currencyCode} locale={locale} size="xs" emphasize="debt" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "materials",
				header: "Материалы",
				align: "right",
				render: ({ summary }) =>
					summary.totalMaterialCostKopecks > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
							<span>−</span>
							<DenteMoney kopecks={summary.totalMaterialCostKopecks} currencyCode={currencyCode} locale={locale} size="xs" emphasize="debt" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "netBase",
				header: "Чистая база",
				align: "right",
				render: ({ summary }) => (
					<DenteMoney kopecks={summary.totalNetBaseKopecks} currencyCode={currencyCode} locale={locale} size="xs" className="font-semibold" />
				),
			},
			{
				key: "rate",
				header: "Ставка",
				align: "right",
				render: ({ doctor }) => (
					<span className="text-[var(--ink-muted)] font-mono tabular-nums">
						{doctor.payoutModel === "chair_rental"
							? "Аренда"
							: (() => {
									const pct = resolveConfiguredDoctorCommissionPercent(doctor);
									return pct !== null ? `${pct}%` : "Не задана";
								})()}
					</span>
				),
			},
			{
				key: "ndfl",
				header: "НДФЛ",
				align: "right",
				render: ({ summary }) =>
					summary.ndfl13TaxKopecks > 0 ? (
						<span className="inline-flex items-center gap-0.5 text-[var(--danger)]">
							<span>−</span>
							<DenteMoney kopecks={summary.ndfl13TaxKopecks} currencyCode={currencyCode} locale={locale} size="xs" emphasize="debt" />
						</span>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "payout",
				header: "К выплате",
				align: "right",
				render: ({ summary }) => (
					<DenteMoney
						kopecks={summary.payoutKopecks}
						currencyCode={currencyCode}
						locale={locale}
						size="xs"
						emphasize="positive"
						className="font-bold text-[var(--primary-text)]"
					/>
				),
			},
			{
				key: "action",
				header: "Действие",
				align: "center",
				render: ({ doctor }) => (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => onSelectDoctorDetails(doctor.id)}
						clinicalAutonomy
					>
						Детали
					</DenteButton>
				),
			},
		],
		[onSelectDoctorDetails, currencyCode, locale],
	);

	return (
		<DenteVirtualTable
			rows={displayRows}
			columns={columns}
			getRowKey={({ doctor }) => doctor.id}
			rowHeightPx={56}
			containerHeightPx={380}
			ariaLabel="Сводная ведомость врачей"
			emptyState={
				<DenteEmptyState
					icon={<Calculator className="w-8 h-8" />}
					title="Нет закрытых нарядов за выбранный период"
					description="Закройте приёмы и проведите оплату в кассе для расчёта начислений."
					className="max-sm:py-5 max-sm:px-4 max-sm:gap-1.5"
				/>
			}
			renderMobileCard={({ doctor, summary }) => (
				<div className="space-y-2">
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<div className="font-bold text-xs text-[var(--ink)] truncate">{doctor.name}</div>
							<div className="text-[11px] text-[var(--ink-muted)] truncate">
								{doctor.specialtyTitleRu}
							</div>
						</div>
						<DenteMoney
							kopecks={summary.payoutKopecks}
							currencyCode={currencyCode}
							locale={locale}
							size="sm"
							emphasize="positive"
							className="font-bold text-[var(--primary-text)]"
						/>
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)] pt-1.5 border-t border-[var(--line)]">
						<span className="inline-flex items-center gap-1">
							Выручка: <DenteMoney kopecks={summary.totalGrossKopecks} currencyCode={currencyCode} locale={locale} size="xs" />
						</span>
						{summary.totalLabCostKopecks > 0 && (
							<span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
								ЗТЛ: −<DenteMoney kopecks={summary.totalLabCostKopecks} currencyCode={currencyCode} locale={locale} size="xs" />
							</span>
						)}
						{summary.totalMaterialCostKopecks > 0 && (
							<span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
								Мат.: −<DenteMoney kopecks={summary.totalMaterialCostKopecks} currencyCode={currencyCode} locale={locale} size="xs" />
							</span>
						)}
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => onSelectDoctorDetails(doctor.id)}
							clinicalAutonomy
						>
							Детали
						</DenteButton>
					</div>
				</div>
			)}
		/>
	);
};
