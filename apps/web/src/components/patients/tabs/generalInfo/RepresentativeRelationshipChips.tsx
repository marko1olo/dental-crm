import React from "react";
import { Users } from "lucide-react";
import { DenteButton } from "../../../ui";
import { REPRESENTATIVE_RELATIONSHIP_CATALOG } from "./constants";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface RepresentativeRelationshipChipsProps {
	patient?: PatientGeneralInfo | null | undefined;
	disabled?: boolean;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
}

export const RepresentativeRelationshipChips: React.FC<RepresentativeRelationshipChipsProps> = ({
	patient,
	disabled = false,
	onUpdatePatient,
}) => {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2">
					<Users className="w-4 h-4 text-[var(--teal-text)]" />
					<span className="font-bold text-xs text-[var(--ink)]">
						Статус представителя / Член семьи:
					</span>
				</div>
				{patient?.representativeType && (
					<span className="text-[11px] px-2.5 py-0.5 rounded-full font-bold border border-[var(--glass-border)] bg-[var(--paper-strong)] text-[var(--teal-text)]">
						{patient.representativeType}
					</span>
				)}
			</div>

			<div className="flex items-center gap-1.5 flex-wrap py-1 min-w-0">
				{REPRESENTATIVE_RELATIONSHIP_CATALOG.map((rep) => {
					const isSelected =
						patient?.representativeType === rep.nameRu ||
						patient?.representativeType === rep.code;
					return (
						<DenteButton
							key={rep.code}
							type="button"
							variant={isSelected ? "primary" : "secondary"}
							size="sm"
							data-testid={`chip-representative-${rep.code}`}
							aria-pressed={isSelected}
							className={`h-auto! min-h-[44px] md:h-7! md:min-h-[28px] px-2.5 text-xs font-semibold gap-1.5 shrink-0 whitespace-nowrap ${
								isSelected ? "shadow-2xs font-bold" : "hover:border-[var(--teal)]"
							}`}
							onClick={() => {
								if (disabled) return;
								onUpdatePatient?.("representativeType", isSelected ? "" : rep.nameRu);
							}}
							disabled={disabled}
							title={
								rep.isLegalRepresentative
									? `${rep.nameRu}: Законный представитель ребёнка (Право подписи согласий)`
									: `${rep.nameRu}: Член семьи (Для подписи согласий требуется доверенность)`
							}
						>
							<span>{rep.nameRu}</span>
							{rep.isLegalRepresentative && (
								<span
									className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
										isSelected
											? "bg-[var(--primary-strong)] text-[var(--primary-fg)]"
											: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]"
									}`}
								>
									согласие
								</span>
							)}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
