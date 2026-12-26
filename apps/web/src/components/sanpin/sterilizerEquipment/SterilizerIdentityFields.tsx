import React from "react";
import { DenteInput } from "../../ui";
import type { SterilizerFormData } from "./types.js";

export interface SterilizerIdentityFieldsProps {
	readonly formData: SterilizerFormData;
	readonly onFieldChange: <K extends keyof SterilizerFormData>(field: K, value: SterilizerFormData[K]) => void;
}

export function SterilizerIdentityFields({
	formData,
	onFieldChange,
}: SterilizerIdentityFieldsProps) {
	return (
		<>
			<div style={{ gridColumn: "1 / -1" }}>
				<DenteInput
					id="sterilizer-name-input"
					label="Наименование аппарата в клинике *"
					type="text"
					value={formData.name}
					onChange={(e) => onFieldChange("name", e.target.value)}
					placeholder="Например: Паровой автоклав класса B (№1)"
					required
					className="font-semibold"
				/>
			</div>

			<DenteInput
				id="sterilizer-brand-input"
				label="Марка и модель аппарата *"
				type="text"
				value={formData.brandModel}
				onChange={(e) => onFieldChange("brandModel", e.target.value)}
				placeholder="Например: Паровой стерилизатор класса B, 23 л"
				required
			/>

			<DenteInput
				id="sterilizer-serial-input"
				label="Заводской серийный № (SN) *"
				type="text"
				value={formData.serialNumber}
				onChange={(e) => onFieldChange("serialNumber", e.target.value)}
				placeholder="Например: SN-2026-001"
				required
				className="font-mono"
			/>

			<DenteInput
				id="sterilizer-inventory-input"
				label="Инвентарный № клиники"
				type="text"
				value={formData.inventoryNumber}
				onChange={(e) => onFieldChange("inventoryNumber", e.target.value)}
				placeholder="ИНВ-00142"
				className="font-mono"
			/>
		</>
	);
}
