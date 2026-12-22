import type { Dashboard, Patient } from "@dental/shared";
import React, { useEffect, useRef, useState } from "react";
import type { PatientListFeatureSalience } from "./patientListFeatureSalience";
import { featureDistinguishes } from "./patientListFeatureSalience";
import { PatientMasterRow } from "./masterListModules/PatientMasterRow";
import { PatientMasterEmptyState } from "./masterListModules/PatientMasterEmptyState";
import { PatientMasterPagination } from "./masterListModules/PatientMasterPagination";
import { DenteVirtualList } from "../ui/index.js";

export interface PatientsMasterListProps {
	readonly patients: Patient[];
	readonly selectedPatientId: string | null;
	readonly onSelectPatient: (patientId: string) => void;
	readonly patientInsightById?: Map<string, Dashboard["patientInsights"][number]>;
	readonly patientInsightRiskLabels?: Record<string, string>;
	readonly featureSalience: PatientListFeatureSalience;
	readonly money: (amountRub: number) => string;
	readonly pagination: {
		visibleItems: Patient[];
		displayedCount: number;
		totalCount: number;
		hasMore: boolean;
		loadMore: (step?: number) => void;
		loadAll: () => void;
	};
	readonly onOpenVisit: (patient: Patient) => void;
	readonly onBookAppointment: (patient: Patient) => void;
	readonly onOpenPatientCard: (patient: Patient) => void;
	readonly onOpenCreatePatient: () => void;
	readonly onClearSearch: () => void;
	readonly query: string;
}

export function PatientsMasterList({
	patients, selectedPatientId, onSelectPatient, patientInsightById,
	patientInsightRiskLabels, featureSalience, money, pagination,
	onOpenVisit, onBookAppointment, onOpenPatientCard, onOpenCreatePatient,
	onClearSearch, query,
}: PatientsMasterListProps) {
	const [rowMenuPatientId, setRowMenuPatientId] = useState<string | null>(null);
	const rowMenuRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const handleClickOutside = (e: MouseEvent) => {
			if (rowMenuRef.current && e.target instanceof Node && !rowMenuRef.current.contains(e.target)) {
				setRowMenuPatientId(null);
			}
		};
		if (rowMenuPatientId) document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [rowMenuPatientId]);

	if (patients.length === 0) {
		return (
			<div className="patient-list max-md:gap-2 max-md:flex-1 max-md:h-full hidden md:flex">
				<PatientMasterEmptyState
					query={query}
					onOpenCreatePatient={onOpenCreatePatient}
					onClearSearch={onClearSearch}
				/>
			</div>
		);
	}

	return (
		<div className="patient-list max-md:gap-2 max-md:flex-1 max-md:h-full hidden md:flex flex-col min-h-0">
			<DenteVirtualList
				items={patients}
				itemHeightPx={88}
				containerHeightPx={640}
				getItemKey={(patient) => patient.id}
				className="flex-1 min-h-0"
				listClassName="flex flex-col gap-1.5"
				dataTestId="patients-virtual-master-list"
				renderItem={(patient) => {
					const insight = patientInsightById?.get(patient.id);
					const isSelected = selectedPatientId === patient.id;
					const riskDistinguishes = insight
						? featureDistinguishes(insight.riskLevel, featureSalience.prevailingRiskLevel)
						: false;
					const nextActionDistinguishes = insight
						? featureDistinguishes(insight.nextBestAction, featureSalience.prevailingNextAction)
						: false;

					return (
						<PatientMasterRow
							patient={patient}
							isSelected={isSelected}
							insight={insight}
							riskDistinguishes={riskDistinguishes}
							nextActionDistinguishes={nextActionDistinguishes}
							patientInsightRiskLabels={patientInsightRiskLabels}
							money={money}
							isRowMenuOpen={rowMenuPatientId === patient.id}
							rowMenuRef={rowMenuRef}
							onToggleRowMenu={() => setRowMenuPatientId((prev) => (prev === patient.id ? null : patient.id))}
							onCloseRowMenu={() => setRowMenuPatientId(null)}
							onSelectPatient={onSelectPatient}
							onOpenVisit={onOpenVisit}
							onBookAppointment={onBookAppointment}
							onOpenPatientCard={onOpenPatientCard}
						/>
					);
				}}
				footer={
					<PatientMasterPagination
						displayedCount={patients.length}
						totalCount={pagination.totalCount}
					/>
				}
			/>
		</div>
	);
}

export default PatientsMasterList;
