import React from "react";
import { ShieldCheck, Tag } from "lucide-react";
import { DenteSegmented } from "../../../ui";
import type { LabelPresetType } from "./printerTypes.js";

interface Props {
	activePreset: LabelPresetType;
	onPresetChange: (preset: LabelPresetType) => void;
}

export const PrinterHeaderAndTabs: React.FC<Props> = ({ activePreset, onPresetChange }) => {
	return (
		<div
			style={{
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				justifyContent: "space-between",
				gap: "12px",
				padding: "12px 14px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "8px",
			}}
		>
			<div className="min-w-0">
				<div style={{ fontWeight: 600, fontSize: "13px", color: "var(--ink)" }}>
					Принтеры этикеток
				</div>
				<div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "2px" }}>
					Печать этикеток для стерилизации и пробирок плазмолифтинга
				</div>
			</div>

			<DenteSegmented<LabelPresetType>
				ariaLabel="Тип этикетки"
				size="sm"
				value={activePreset}
				onChange={onPresetChange}
				options={[
					{
						value: "kraft_sanpin",
						label: "Стерилизация упаковок",
						shortLabel: "Стерилизация",
						icon: <ShieldCheck size={14} />,
						testId: "label-tab-sanpin",
					},
					{
						value: "prp_tube",
						label: "Пробирки плазмолифтинга",
						shortLabel: "Пробирки",
						icon: <Tag size={14} />,
						testId: "label-tab-prp",
					},
				]}
			/>
		</div>
	);
};
