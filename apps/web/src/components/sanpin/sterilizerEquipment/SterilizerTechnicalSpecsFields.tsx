import type { SterilizerDeviceClass, SterilizationDeviceType } from "@dental/shared";
import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteDateInput, DenteInput, DenteSelect } from "../../ui";
import type { SterilizerFormData } from "./types.js";

const DEVICE_TYPES: readonly SterilizationDeviceType[] = [
	"autoclave_steam",
	"dry_heat",
	"plasma",
	"gas_eo",
];

const DEVICE_CLASSES: readonly SterilizerDeviceClass[] = [
	"autoclave_class_b",
	"autoclave_class_s",
	"autoclave_class_n",
	"dry_heat_air",
	"plasma",
];

export interface SterilizerTechnicalSpecsFieldsProps {
	readonly formData: SterilizerFormData;
	readonly onFieldChange: <K extends keyof SterilizerFormData>(field: K, value: SterilizerFormData[K]) => void;
}

export function SterilizerTechnicalSpecsFields({ formData, onFieldChange }: SterilizerTechnicalSpecsFieldsProps) {
	return (
		<>
			<DenteSelect
				id="sterilizer-devicetype-select"
				label="Тип стерилизации"
				value={formData.deviceType}
				onChange={(val) => {
					if (isStringUnionValue(val, DEVICE_TYPES)) {
						onFieldChange("deviceType", val);
					}
				}}
				options={[
					{ value: "autoclave_steam", label: "Паровой автоклав (водяной пар под давлением)" },
					{ value: "dry_heat", label: "Воздушный сухожаровой шкаф (горячий воздух)" },
					{ value: "plasma", label: "Плазменный стерилизатор (низкотемпературный)" },
					{ value: "gas_eo", label: "Газовый стерилизатор (этиленоксидный)" },
				]}
			/>

			<DenteSelect
				id="sterilizer-deviceclass-select"
				label="Класс аппарата (стандарт EN 13060)"
				value={formData.deviceClass}
				onChange={(val) => {
					if (isStringUnionValue(val, DEVICE_CLASSES)) {
						onFieldChange("deviceClass", val);
					}
				}}
				options={[
					{ value: "autoclave_class_b", label: "Класс B (фракционированный вакуум / полые изделия)" },
					{ value: "autoclave_class_s", label: "Класс S (стоматологические наконечники)" },
					{ value: "autoclave_class_n", label: "Класс N (неупакованные сплошные изделия)" },
					{ value: "dry_heat_air", label: "Воздушный сухожар (180°C / 60 мин)" },
					{ value: "plasma", label: "Плазменный класс" },
				]}
			/>

			<DenteInput
				id="sterilizer-chamber-input"
				label="Объем камеры (литров) *"
				type="number"
				step="0.5"
				min={0.5}
				max={500}
				value={formData.chamberVolumeLiters}
				onChange={(e) => onFieldChange("chamberVolumeLiters", Number(e.target.value))}
				required
			/>

			<DenteInput
				id="sterilizer-room-input"
				label="Кабинет / Помещение размещения *"
				type="text"
				value={formData.locationRoom}
				onChange={(e) => onFieldChange("locationRoom", e.target.value)}
				placeholder="ЦСО (Стерилизационная)"
				required
			/>

			<DenteDateInput
				id="sterilizer-commissioning-input"
				label="Дата ввода в эксплуатацию"
				value={formData.commissioningDate}
				onChange={(val) => onFieldChange("commissioningDate", val)}
			/>
		</>
	);
}
