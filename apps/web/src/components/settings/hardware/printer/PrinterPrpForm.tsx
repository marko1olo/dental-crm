import React from "react";
import { DenteInput } from "../../../ui";

interface Props {
	patientName: string;
	tubeVolume: string;
	clinicRoom: string;
	onPatientNameChange: (val: string) => void;
	onTubeVolumeChange: (val: string) => void;
	onClinicRoomChange: (val: string) => void;
}

export const PrinterPrpForm: React.FC<Props> = ({
	patientName,
	tubeVolume,
	clinicRoom,
	onPatientNameChange,
	onTubeVolumeChange,
	onClinicRoomChange,
}) => {
	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
				gap: "12px",
			}}
		>
			<div className="hw-field-group">
				<DenteInput
					label="ФИО пациента"
					type="text"
					placeholder="Укажите ФИО пациента"
					value={patientName}
					onChange={(e) => onPatientNameChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Тип и объем пробирки"
					type="text"
					value={tubeVolume}
					onChange={(e) => onTubeVolumeChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Кабинет / Назначение"
					type="text"
					value={clinicRoom}
					onChange={(e) => onClinicRoomChange(e.target.value)}
				/>
			</div>
		</div>
	);
};
