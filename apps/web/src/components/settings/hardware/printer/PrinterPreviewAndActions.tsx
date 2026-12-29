import React from "react";
import { Eye } from "lucide-react";
import type { LabelPresetType } from "./printerTypes.js";
import { PrinterLabelPreviewBox } from "./PrinterLabelPreviewBox.js";

interface Props {
	activePreset: LabelPresetType;
	labelSize: string;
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

export const PrinterPreviewAndActions: React.FC<Props> = (props) => {
	const { labelSize } = props;
	const formattedSize = labelSize.replace("x", "×");

	return (
		<div
			style={{
				display: "flex",
				flexWrap: "wrap",
				gap: "16px",
				alignItems: "flex-start",
				padding: "14px",
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: "8px",
			}}
		>
			<div style={{ flex: 1, minWidth: "240px" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600, marginBottom: "8px" }}>
					<Eye size={13} />
					<span>Макет этикетки ({formattedSize} мм)</span>
				</div>
				<PrinterLabelPreviewBox {...props} />
			</div>

			<div className="text-xs text-[var(--ink-secondary)] max-w-[260px] self-center leading-relaxed">
				Подходит для маркировки упаковок в стерилизационной.
			</div>
		</div>
	);
};
