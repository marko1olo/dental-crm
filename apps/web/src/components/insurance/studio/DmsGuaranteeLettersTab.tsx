import React from "react";
import type { DmsGuaranteeLetter } from "@dental/shared";
import { Plus } from "lucide-react";
import { DenteButton, DenteInput } from "../../ui";
import { DmsGuaranteeLetterLifecycleTools } from "./DmsGuaranteeLetterLifecycleTools.js";

export interface DmsGuaranteeLettersTabProps {
	readonly availableInsurers: ReadonlyArray<{ id: string; shortNameRu: string }>;
	readonly selectedInsurerId: string;
	readonly onSelectInsurerId: (id: string) => void;
	readonly newLetterNumber: string;
	readonly onChangeNewLetterNumber: (num: string) => void;
	readonly newLetterLimitRub: number;
	readonly onChangeNewLetterLimitRub: (limit: number) => void;
	readonly onAddLetter: () => void;
	readonly patientId?: string | undefined;
	readonly patientFullName?: string | undefined;
	readonly patientPolicyNumber?: string | undefined;
	readonly selectedInsurerTitle?: string | undefined;
	readonly selectedLetter?: DmsGuaranteeLetter | undefined;
	readonly onLetterMutated?: (() => void) | undefined;
}

export const DmsGuaranteeLettersTab: React.FC<DmsGuaranteeLettersTabProps> = ({
	availableInsurers,
	selectedInsurerId,
	onSelectInsurerId,
	newLetterNumber,
	onChangeNewLetterNumber,
	newLetterLimitRub,
	onChangeNewLetterLimitRub,
	onAddLetter,
	patientId = "",
	patientFullName = "",
	patientPolicyNumber,
	selectedInsurerTitle = "Страховая компания",
	selectedLetter,
	onLetterMutated,
}) => {
	return (
		<div className="flex flex-col gap-4">
			<div className="text-xs font-semibold text-[var(--ink)]">
				Выберите страховую компанию РФ:
			</div>
			<div className="flex flex-wrap gap-2">
				{availableInsurers.map((ins) => {
					const active = selectedInsurerId === ins.id;
					return (
						<DenteButton
							key={ins.id}
							variant={active ? "secondary" : "ghost"}
							size="sm"
							onClick={() => onSelectInsurerId(ins.id)}
							className={active ? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]" : ""}
						>
							{ins.shortNameRu}
						</DenteButton>
					);
				})}
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col gap-3">
				<div className="text-sm font-semibold text-[var(--ink)]">
					Прикрепить новое гарантийное письмо
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteInput
						label="Номер гарантийного письма"
						type="text"
						value={newLetterNumber}
						onChange={(e) => onChangeNewLetterNumber(e.target.value)}
					/>
					<DenteInput
						label="Лимит покрытия (₽)"
						type="number"
						value={newLetterLimitRub}
						onChange={(e) => onChangeNewLetterLimitRub(Number(e.target.value) || 0)}
					/>
				</div>
				<div>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onAddLetter}
						leftIcon={<Plus className="w-4 h-4" strokeWidth={1.75} />}
					>
						Прикрепить гарантийное письмо
					</DenteButton>
				</div>
			</div>

			<DmsGuaranteeLetterLifecycleTools
				patientId={patientId}
				patientFullName={patientFullName}
				patientPolicyNumber={patientPolicyNumber}
				selectedInsurerKey={selectedInsurerId}
				selectedInsurerTitle={selectedInsurerTitle}
				selectedLetter={selectedLetter}
				onLetterMutated={onLetterMutated}
			/>
		</div>
	);
};

DmsGuaranteeLettersTab.displayName = "DmsGuaranteeLettersTab";
