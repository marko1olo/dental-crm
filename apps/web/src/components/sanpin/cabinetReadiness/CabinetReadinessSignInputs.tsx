import React from "react";
import { DenteInput } from "../../ui";

export interface CabinetReadinessSignInputsProps {
	readonly nurseName: string;
	readonly setNurseName: (v: string) => void;
	readonly notes: string;
	readonly setNotes: (v: string) => void;
}

export function CabinetReadinessSignInputs({
	nurseName,
	setNurseName,
	notes,
	setNotes,
}: CabinetReadinessSignInputsProps) {
	return (
		<>
			<div style={{ flex: "1 1 220px", minWidth: 0 }}>
				<DenteInput
					label="ФИО ассистента / медсестры (опционально)"
					type="text"
					value={nurseName}
					onChange={(e) => setNurseName(e.target.value)}
					placeholder="Персонал клиники"
				/>
			</div>

			<div style={{ flex: "1.2 1 240px", minWidth: 0 }}>
				<DenteInput
					label="Примечания / Особые указания"
					type="text"
					value={notes}
					onChange={(e) => setNotes(e.target.value)}
					placeholder="например: стерильный набор имплантации"
				/>
			</div>
		</>
	);
}
