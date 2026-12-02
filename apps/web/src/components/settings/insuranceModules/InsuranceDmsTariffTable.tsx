/**
 * apps/web/src/components/settings/insuranceModules/InsuranceDmsTariffTable.tsx
 *
 * Tariff coefficients and discounts table for DMS Insurance Contracts relative to clinical service catalog.
 * Allows clinics to configure insurance price multipliers and category-specific co-pay rates.
 * Governed by Mandate 8b (<= 500 lines), Mandate 8e (Doctor Autonomy: non-blocking inline editing),
 * Mandate 8x (Clinical Terminology, No Bureaucratic Slang).
 */

import { Calculator, Percent } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { DenteBadge, DenteVirtualTable, type DenteVirtualColumn } from "../../ui";
import type { InsuranceContract } from "./insuranceContractsTypes";

interface InsuranceDmsTariffTableProps {
	contracts: InsuranceContract[];
	onUpdateContractMultiplier?: (contractId: string, multiplier: number) => void;
}

interface DefaultTariffRule {
	category: string;
	defaultCoveragePct: number;
	procedureSection: string;
}

const DMS_TARIFF_CATEGORIES: DefaultTariffRule[] = [
	{ category: "Терапевтическая стоматология (А16.07.002)", defaultCoveragePct: 100, procedureSection: "Кариес, пульпит, периодонтит" },
	{ category: "Хирургическая стоматология (А16.07.001)", defaultCoveragePct: 80, procedureSection: "Удаление, резекция, цистэктомия" },
	{ category: "Ортопедическая помощь (А16.07.004)", defaultCoveragePct: 50, procedureSection: "Коронки, вкладки, протезирование" },
	{ category: "Профессиональная гигиена (А16.07.051)", defaultCoveragePct: 100, procedureSection: "Air-Flow, ультразвук, фторирование" },
];

export const InsuranceDmsTariffTable: React.FC<InsuranceDmsTariffTableProps> = ({
	contracts,
}) => {
	const [activeContractId, setActiveContractId] = useState<string>(
		contracts[0]?.id ?? "",
	);

	if (contracts.length === 0) return null;

	const selectedContract =
		contracts.find((c) => c.id === activeContractId) ?? contracts[0];

	if (!selectedContract) return null;

	const rows = DMS_TARIFF_CATEGORIES.map((cat, idx) => ({
		...cat,
		coveragePct:
			idx === 0
				? selectedContract.coverageTherapyPct
				: idx === 1
					? selectedContract.coverageSurgeryPct
					: idx === 2
						? selectedContract.coverageOrthoPct
						: selectedContract.coverageHygienePct,
		franchise: selectedContract.patientFranchisePct ?? 0,
	}));

	type TariffRow = (typeof rows)[number];

	const columns: readonly DenteVirtualColumn<TariffRow>[] = [
		{
			key: "category",
			header: "Каталог процедур",
			render: (row) => <span className="font-medium text-[var(--ink)]">{row.category}</span>,
		},
		{
			key: "section",
			header: "Код услуги и раздел",
			render: (row) => <span className="text-[var(--muted)]">{row.procedureSection}</span>,
		},
		{
			key: "franchise",
			header: "Франшиза",
			align: "center",
			render: (row) =>
				row.franchise > 0 ? (
					<DenteBadge tone="warning">{row.franchise}%</DenteBadge>
				) : (
					<span className="text-[var(--muted)] text-xs">0%</span>
				),
		},
		{
			key: "coverage",
			header: "Покрытие ДМС",
			align: "right",
			render: (row) => (
				<span
					className={`inline-flex items-center gap-1 font-bold text-xs ${
						row.coveragePct > 0 ? "text-[var(--primary-text,var(--accent-text))]" : "text-[var(--muted)]"
					}`}
				>
					<Percent className="w-3 h-3 shrink-0" aria-hidden="true" />
					<span>{row.coveragePct}%</span>
				</span>
			),
		},
	];

	return (
		<div
			className="rounded-xl p-4 border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] mt-3"
			data-testid="insurance-dms-tariff-table"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap mb-3">
				<div>
					<h3 className="m-0 text-sm font-bold flex items-center gap-2 text-[var(--ink)]">
						<Calculator className="w-4 h-4 text-[var(--primary-text,var(--accent-text))] shrink-0" aria-hidden="true" />
						<span>Тарифные сетки ДМС по каталогу услуг</span>
					</h3>
					<p className="m-0 mt-0.5 text-xs text-[var(--muted)]">
						Коэффициенты покрытия и гарантийные лимиты для автоматического расчёта смет
					</p>
				</div>

				{contracts.length > 1 && (
					<div className="flex items-center gap-1.5 flex-wrap">
						<span className="text-xs text-[var(--muted)]">Договор:</span>
						<select
							aria-label="Выбор договора для просмотра тарифов"
							value={activeContractId}
							onChange={(e) => setActiveContractId(e.target.value)}
							className="h-9 px-2.5 text-xs rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)] outline-none"
							data-testid="select-tariff-contract"
						>
							{contracts.map((c) => (
								<option key={c.id} value={c.id}>
									{c.companyName}
								</option>
							))}
						</select>
					</div>
				)}
			</div>

			<DenteVirtualTable
				rows={rows}
				columns={columns}
				getRowKey={(row) => row.category}
				rowHeightPx={46}
				containerHeightPx={260}
				ariaLabel="Тарифные сетки ДМС"
				renderMobileCard={(row) => (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1 text-xs">
						<div className="flex items-start justify-between gap-2">
							<span className="font-medium text-[var(--ink)]">{row.category}</span>
							<span className="font-bold text-[var(--primary-text,var(--accent-text))]">{row.coveragePct}%</span>
						</div>
						<div className="text-[var(--muted)]">{row.procedureSection}</div>
					</div>
				)}
			/>
		</div>
	);
};
