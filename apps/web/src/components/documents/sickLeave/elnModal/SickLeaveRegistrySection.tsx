import React from "react";
import { Building2 } from "lucide-react";
import { DenteCard, DenteVirtualTable, type DenteVirtualColumn } from "../../../ui/index.js";
import type { SickLeaveRegistryEntry } from "../sickLeaveElnEngine";

export interface SickLeaveRegistrySectionProps {
	entry: SickLeaveRegistryEntry;
}

export function SickLeaveRegistrySection({ entry }: SickLeaveRegistrySectionProps) {
	const columns: DenteVirtualColumn<SickLeaveRegistryEntry>[] = [
		{
			key: "entryNumber",
			header: "№ и Дата",
			widthClass: "w-28",
			render: (row) => (
				<div className="text-xs">
					<strong>№ {row.entryNumber}</strong>
					<div className="text-[var(--ink-muted)]">{row.date}</div>
				</div>
			),
		},
		{
			key: "patient",
			header: "Пациент и СНИЛС",
			render: (row) => (
				<div className="text-xs">
					<strong>{row.patientFio}</strong>
					<div className="text-[var(--ink-muted)]">{row.birthDate} · СНИЛС: {row.snils}</div>
					<div className="text-[var(--ink-muted)]">Карта: {row.medicalCardNumber}</div>
				</div>
			),
		},
		{
			key: "diagnosis",
			header: "Диагноз МКБ-10",
			render: (row) => (
				<div className="text-xs">
					<strong>{row.icd10}</strong>
					<div className="text-[var(--ink-muted)]">{row.diagnosis}</div>
				</div>
			),
		},
		{
			key: "eln",
			header: "Номер ЭЛН и срок",
			render: (row) => (
				<div className="text-xs">
					<strong>ЭЛН № {row.sickLeaveNumber}</strong>
					<div className="text-[var(--ink-muted)]">{row.incapacityPeriodText}</div>
				</div>
			),
		},
		{
			key: "reason",
			header: "Обоснование",
			render: (row) => (
				<div className="text-xs">
					<div className="text-[var(--ink-muted)]">{row.vkReason}</div>
					<div className="mt-1 font-semibold">{row.vkDecisionText}</div>
				</div>
			),
		},
		{
			key: "sign",
			header: "Подпись",
			widthClass: "w-36",
			render: (row) => (
				<div className="text-xs">
					Врач: <strong>{row.chairpersonSign}</strong>
				</div>
			),
		},
	];

	return (
		<div className="sick-leave-body">
			<div className="sick-leave-section">
				<h4 className="sick-leave-section-title flex items-center gap-2">
					<Building2 size={16} />
					<span>Реестр листков нетрудоспособности и справок</span>
				</h4>
				<DenteVirtualTable
					rows={[entry]}
					columns={columns}
					getRowKey={(row) => `${row.entryNumber}-${row.sickLeaveNumber}`}
					ariaLabel="Реестр листков нетрудоспособности"
					renderMobileCard={(row) => (
						<DenteCard padding="sm" className="space-y-1.5">
							<div className="flex items-center justify-between gap-2 text-xs">
								<strong>ЭЛН № {row.sickLeaveNumber}</strong>
								<span className="text-[var(--ink-muted)]">№ {row.entryNumber} · {row.date}</span>
							</div>
							<div className="text-xs font-semibold text-[var(--ink)]">{row.patientFio}</div>
							<div className="text-xs text-[var(--ink-muted)]">{row.icd10} — {row.diagnosis}</div>
							<div className="text-xs text-[var(--ink-muted)]">{row.incapacityPeriodText} · Врач: {row.chairpersonSign}</div>
						</DenteCard>
					)}
				/>
			</div>
		</div>
	);
}
