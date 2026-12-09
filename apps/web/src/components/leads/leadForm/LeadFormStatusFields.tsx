/**
 * DENTE Dental CRM — Lead Form Status and Drop Reason Fields
 * Mandate 8b (<= 120 lines)
 */

import React from "react";
import { LEAD_STATUS_VALUES, type Lead } from "../../../store/leadsStore";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteSelect } from "../../ui/DenteSelect";

interface LeadFormStatusFieldsProps {
	editForm: Partial<Lead>;
	setEditForm: React.Dispatch<React.SetStateAction<Partial<Lead>>>;
	fieldStyle: React.CSSProperties;
	rowStyle: React.CSSProperties;
}

export const LeadFormStatusFields: React.FC<LeadFormStatusFieldsProps> = ({
	editForm,
	setEditForm,
	rowStyle,
}) => {
	return (
		<>
			<div style={rowStyle}>
				<DenteSelect
					id="edit-lead-status"
					label="Статус в воронке"
					value={editForm.status || "new"}
					onChange={(val) => {
						if (!isStringUnionValue(val, LEAD_STATUS_VALUES)) return;
						setEditForm({
							...editForm,
							status: val,
						});
					}}
					options={[
						{ value: "new", label: "Новые заявки" },
						{ value: "contacted", label: "В обработке / Звонок" },
						{ value: "consult_booked", label: "Записаны на приём" },
						{ value: "showed_up", label: "Дошли до клиники" },
						{ value: "no_answer", label: "Недозвон" },
						{ value: "trash", label: "Архив / Нецелевой" },
					]}
				/>
			</div>
			{editForm.status === "trash" && (
				<div style={rowStyle}>
					<DenteSelect
						id="edit-lead-drop-reason"
						label="Причина срыва / отказа"
						value={editForm.dropReason || "Дорого"}
						onChange={(val) =>
							setEditForm({ ...editForm, dropReason: val })
						}
						options={[
							{ value: "Дорого", label: "Дорого" },
							{ value: "Далеко / Неудобная локация", label: "Далеко / Неудобная локация" },
							{ value: "Передумал / Неактуально", label: "Передумал / Неактуально" },
							{ value: "Дубль обращения", label: "Дубль обращения" },
							{ value: "Другое", label: "Другое" },
						]}
					/>
				</div>
			)}
		</>
	);
};
