import type { SterilizerEquipmentStatus } from "@dental/shared";
import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteDateInput, DenteInput, DenteSelect } from "../../ui";
import type { SterilizerFormData } from "./types.js";

const STERILIZER_STATUSES: readonly SterilizerEquipmentStatus[] = [
	"active",
	"in_maintenance",
	"decommissioned",
];

export interface SterilizerMaintenanceDatesGridProps {
	readonly formData: SterilizerFormData;
	readonly onFieldChange: <K extends keyof SterilizerFormData>(field: K, value: SterilizerFormData[K]) => void;
}

export function SterilizerMaintenanceDatesGrid({
	formData,
	onFieldChange,
}: SterilizerMaintenanceDatesGridProps) {
	return (
		<div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem" }}>
			<DenteSelect
				id="sterilizer-status-select"
				label="Текущий рабочий статус"
				value={formData.status}
				onChange={(val) => {
					if (isStringUnionValue(val, STERILIZER_STATUSES)) {
						onFieldChange("status", val);
					}
				}}
				options={[
					{ value: "active", label: "В работе (допущен к стерилизации)" },
					{ value: "in_maintenance", label: "На техобслуживании / Ремонте (ТО)" },
					{ value: "decommissioned", label: "Списан / Выведен из эксплуатации" },
				]}
			/>

			<DenteDateInput
				id="sterilizer-verification-input"
				label="Дата очередной поверки датчиков"
				value={formData.verificationExpiryDate}
				onChange={(val) => onFieldChange("verificationExpiryDate", val)}
			/>

			<DenteDateInput
				id="sterilizer-nextmaint-input"
				label="Дата следующего планового ТО"
				value={formData.nextMaintenanceDate}
				onChange={(val) => onFieldChange("nextMaintenanceDate", val)}
			/>

			<DenteDateInput
				id="sterilizer-lastmaint-input"
				label="Дата последнего проведенного ТО"
				value={formData.lastMaintenanceDate}
				onChange={(val) => onFieldChange("lastMaintenanceDate", val)}
			/>

			<div style={{ gridColumn: "1 / -1" }}>
				<DenteInput
					id="sterilizer-notes-input"
					label="Сервисная организация, номер договора ТО и примечания"
					type="text"
					value={formData.notes}
					onChange={(e) => onFieldChange("notes", e.target.value)}
					placeholder="ООО «МедСервисТехника», договор №ТО-2026/04 от 12.01.2026..."
				/>
			</div>
		</div>
	);
}
