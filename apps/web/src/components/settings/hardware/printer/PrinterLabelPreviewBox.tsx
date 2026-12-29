import React from "react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import type { LabelPresetType } from "./printerTypes.js";

interface Props {
	activePreset: LabelPresetType;
	autoclaveName: string;
	sterilizationMode: string;
	cycleNumber: string;
	responsibleStaff: string;
	validityDays: number;
	expirationDate: Date;
	patientName: string;
	tubeVolume: string;
	clinicRoom: string;
	now: Date;
	clinicTimezone?: string | null | undefined;
}

export const PrinterLabelPreviewBox: React.FC<Props> = ({
	activePreset,
	autoclaveName,
	sterilizationMode,
	cycleNumber,
	responsibleStaff,
	validityDays,
	expirationDate,
	patientName,
	tubeVolume,
	clinicRoom,
	now,
	clinicTimezone,
}) => {
	const isSanpin = activePreset === "kraft_sanpin";
	const tz = resolveClinicTimeZone(clinicTimezone);
	const formattedNow = formatInClinicTz(now, tz, "DD.MM.YYYY HH:mm");
	const formattedExpiry = formatInClinicTz(expirationDate, tz, "DD.MM.YYYY");

	return (
		<div
			data-testid="label-preview-box"
			style={{
				padding: "10px",
				background: "var(--paper-strong)",
				color: "var(--ink)",
				border: "1px dashed var(--line)",
				borderRadius: "4px",
				fontFamily: "monospace",
				fontSize: "11px",
				lineHeight: "1.4",
				maxWidth: "280px",
				boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
			}}
		>
			<div style={{ textAlign: "center", fontWeight: "bold", borderBottom: "1px solid var(--line-strong)", paddingBottom: "2px", marginBottom: "4px" }}>
				{isSanpin ? "СТЕРИЛЬНО" : "ПРОБИРКА ПЛАЗМОЛИФТИНГА"}
			</div>

			{isSanpin ? (
				<>
					<div>Оборудование: {autoclaveName}</div>
					<div>Режим: {sterilizationMode}</div>
					<div>Цикл: №{cycleNumber}</div>
					<div>Дата: {formattedNow}</div>
					<div>Годен до: <strong>{formattedExpiry}</strong> ({validityDays} сут.)</div>
					{responsibleStaff.trim() ? (
						<div>Ответственный: {responsibleStaff.trim()}</div>
					) : null}
					<div style={{ textAlign: "center", marginTop: "6px", fontWeight: "bold", letterSpacing: "1px" }}>
						*ПАРТИЯ-{cycleNumber}*
					</div>
				</>
			) : (
				<>
					<div>Пациент: <strong>{patientName}</strong></div>
					<div>Материал: {tubeVolume}</div>
					<div>Кабинет: {clinicRoom}</div>
					<div>Забор: {formattedNow}</div>
					<div style={{ textAlign: "center", marginTop: "6px", fontWeight: "bold", letterSpacing: "1px" }}>
						*TUBE-{cycleNumber}*
					</div>
				</>
			)}
		</div>
	);
};
