/**
 * ClinicalDiagnosesAndProcedures.tsx — ICD-10 diagnoses & 804n procedures lists
 */

import React from "react";
import { Plus, Trash2 } from "lucide-react";
import type { EgiszDiagnosisItem, EgiszProcedureItem } from "../../egiszRemdEngine";
import { IcdDiagnosesWidget } from "../../../visit/IcdDiagnosesWidget";
import { DenteButton } from "../../../ui";

export interface ClinicalDiagnosesAndProceduresProps {
	readonly patientId?: string | undefined;
	readonly diagnoses: readonly EgiszDiagnosisItem[];
	readonly onAddDiagnosis: () => void;
	readonly onRemoveDiagnosis: (index: number) => void;
	readonly procedures: readonly EgiszProcedureItem[];
	readonly onAddProcedure: () => void;
	readonly onRemoveProcedure: (index: number) => void;
}

export const ClinicalDiagnosesAndProcedures: React.FC<ClinicalDiagnosesAndProceduresProps> = ({
	patientId,
	diagnoses,
	onAddDiagnosis,
	onRemoveDiagnosis,
	procedures,
	onAddProcedure,
	onRemoveProcedure,
}) => {
	return (
		<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5">
				<div className="flex items-center justify-between gap-2 mb-2">
					<div className="text-sm font-semibold text-[var(--ink)]">
						Клинические диагнозы (МКБ-10)
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onAddDiagnosis}
						leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Добавить
					</DenteButton>
				</div>

				{diagnoses.map((diag, idx) => (
					<div
						key={idx}
						className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--line)] text-[13px]"
					>
						<div className="min-w-0">
							<span className="font-semibold text-[var(--primary)]">{diag.icd10Code}</span> &bull; {diag.icd10Name}
							{diag.tooth ? ` (Зуб ${diag.tooth})` : ""}
						</div>
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={() => onRemoveDiagnosis(idx)}
							aria-label="Удалить диагноз"
							leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
						/>
					</div>
				))}

				<div className={diagnoses.length > 0 ? "mt-3" : "mt-1"}>
					<IcdDiagnosesWidget {...(patientId ? { patientId } : {})} />
				</div>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5">
				<div className="flex items-center justify-between gap-2 mb-2">
					<div className="text-sm font-semibold text-[var(--ink)]">
						Оказанные медицинские услуги
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onAddProcedure}
						leftIcon={<Plus className="w-3.5 h-3.5" strokeWidth={1.75} />}
					>
						Добавить
					</DenteButton>
				</div>

				{procedures.map((proc, idx) => (
					<div
						key={idx}
						className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--line)] text-[13px]"
					>
						<div className="min-w-0">
							<span className="font-semibold text-[var(--primary)]">{proc.code}</span> &bull; {proc.name}
							{proc.tooth ? ` (Зуб ${proc.tooth})` : ""}
						</div>
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={() => onRemoveProcedure(idx)}
							aria-label="Удалить услугу"
							leftIcon={<Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />}
						/>
					</div>
				))}
			</div>
		</div>
	);
};
