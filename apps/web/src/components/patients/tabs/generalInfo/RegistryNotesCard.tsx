import React from "react";
import { Tag } from "lucide-react";
import { DenteButton, DenteTextarea } from "../../../ui";
import { REGISTRY_SERVICE_TAGS } from "./constants";
import type { PatientGeneralInfo, PatientGeneralInfoUpdateFn } from "./types";

interface RegistryNotesCardProps {
	patient?: PatientGeneralInfo | null | undefined;
	onUpdatePatient?: PatientGeneralInfoUpdateFn | undefined;
	disabled?: boolean | undefined;
	onToggleServiceTag: (tag: string) => void;
}

export const RegistryNotesCard: React.FC<RegistryNotesCardProps> = ({
	patient, onUpdatePatient, disabled = false, onToggleServiceTag,
}) => {
	return (
		<div className="p-3 bg-[var(--paper)] rounded-xl border border-[var(--glass-border)] shadow-2xs flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-1 flex-wrap">
				<div className="flex items-center gap-1.5">
					<Tag className="w-3.5 h-3.5 text-[var(--warn-fg)] shrink-0" aria-hidden="true" />
					<span className="text-xs font-bold text-[var(--ink)]">Служебная заметка для регистратуры:</span>
				</div>
				<span className="text-[10px] text-[var(--muted)] font-medium">Администраторы</span>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				{REGISTRY_SERVICE_TAGS.map((tag) => {
					const active = Array.isArray(patient?.serviceAlertTags) && patient.serviceAlertTags.includes(tag);
					return (
						<DenteButton
							key={tag} type="button" variant="secondary" size="sm" aria-pressed={active}
							className={`h-auto! min-h-[44px] sm:h-7! sm:min-h-[28px] text-[11px] px-2 font-semibold gap-1 ${
								active ? "bg-[var(--warn-bg)]! hover:bg-[var(--warn-bg)]! text-[var(--warn-fg)]! border-[var(--warn-border)]! shadow-2xs font-bold" : ""
							}`}
							onClick={() => onToggleServiceTag(tag)} data-testid={`chip-service-tag-${tag}`} disabled={disabled}
						>
							<span>{tag}</span>
						</DenteButton>
					);
				})}
			</div>

			<DenteTextarea
				rows={2}
				className="text-xs"
				value={patient?.registryNotes ?? patient?.notes ?? ""}
				onChange={(e) => {
					onUpdatePatient?.("registryNotes", e.target.value);
					onUpdatePatient?.("notes", e.target.value);
				}}
				placeholder="Особые пожелания по времени, конфликтность, звонки с напоминанием..."
				disabled={disabled} data-testid="textarea-registry-notes"
			/>
		</div>
	);
};
