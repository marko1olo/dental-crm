/**
 * DENTE Dental CRM — Shift Staff & Chair Selector
 * Doctor, Optional Assistant & Chair Selection (Mandates 8e, 8n)
 */

import React, { useMemo } from "react";
import { DenteSelect } from "../../../../ui";
import { MEDICAL_STAFF_ROLES, type StaffMember } from "../../doctorShiftRosterPresets";
import type { FlatChairItem } from "../types";

export interface ShiftStaffSelectorProps {
	staffList: StaffMember[];
	flatChairsList: FlatChairItem[];
	selectedDocId: string;
	onSelectDocId: (docId: string) => void;
	selectedChairKey: string;
	onSelectChairKey: (chairKey: string) => void;
	selectedAssistantId?: string;
	onSelectAssistantId?: (asstId: string) => void;
}

export const ShiftStaffSelector: React.FC<ShiftStaffSelectorProps> = ({
	staffList,
	flatChairsList,
	selectedDocId,
	onSelectDocId,
	selectedChairKey,
	onSelectChairKey,
	selectedAssistantId = "",
	onSelectAssistantId,
}) => {
	const doctorOptions = useMemo(
		() =>
			staffList
				.filter((s) => s.isDoctor)
				.map((doc) => ({
					value: doc.id,
					label: `${doc.fullName} (${MEDICAL_STAFF_ROLES[doc.role]?.nameRu || "Врач"})`,
				})),
		[staffList],
	);

	const assistantOptions = useMemo(
		() => [
			{ value: "", label: "Без ассистента (соло-приём)" },
			...staffList
				.filter((s) => s.isAssistant)
				.map((asst) => ({ value: asst.id, label: asst.fullName })),
		],
		[staffList],
	);

	const chairOptions = useMemo(
		() =>
			flatChairsList.map((item) => ({
				value: `${item.cabinetId}::${item.chairId}`,
				label: `${item.cabinetName} — ${item.chairName}`,
			})),
		[flatChairsList],
	);

	return (
		<div className="flex flex-col gap-3">
			<DenteSelect
				id="popover-doctor-select"
				testId="popover-doctor-select"
				label="Врач / Специалист"
				value={selectedDocId}
				onChange={onSelectDocId}
				options={doctorOptions}
				searchable={doctorOptions.length > 6}
			/>

			{onSelectAssistantId && (
				<DenteSelect
					id="popover-assistant-select"
					testId="popover-assistant-select"
					label="Ассистент (опционально)"
					value={selectedAssistantId}
					onChange={onSelectAssistantId}
					options={assistantOptions}
				/>
			)}

			<DenteSelect
				id="popover-chair-select"
				testId="popover-chair-select"
				label="Кабинет и Кресло"
				value={selectedChairKey}
				onChange={onSelectChairKey}
				options={chairOptions}
			/>
		</div>
	);
};
