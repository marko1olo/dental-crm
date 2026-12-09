import type { BactericidalDeviceType } from "@dental/shared";
import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteInput, DenteSelect } from "../../ui";

const BACTERICIDAL_DEVICE_TYPES: readonly BactericidalDeviceType[] = [
	"recirculator_closed",
	"irradiator_open",
	"combined",
];

export interface BactericidalAddEquipmentFormFieldsProps {
	readonly newRoomName: string;
	readonly setNewRoomName: (val: string) => void;
	readonly newRoomVolume: number;
	readonly setNewRoomVolume: (val: number) => void;
	readonly newDeviceBrand: string;
	readonly setNewDeviceBrand: (val: string) => void;
	readonly newSerialNumber: string;
	readonly setNewSerialNumber: (val: string) => void;
	readonly newDeviceType: BactericidalDeviceType;
	readonly setNewDeviceType: (val: BactericidalDeviceType) => void;
	readonly newMaxHours: number;
	readonly setNewMaxHours: (val: number) => void;
}

export function BactericidalAddEquipmentFormFields({
	newRoomName,
	setNewRoomName,
	newRoomVolume,
	setNewRoomVolume,
	newDeviceBrand,
	setNewDeviceBrand,
	newSerialNumber,
	setNewSerialNumber,
	newDeviceType,
	setNewDeviceType,
	newMaxHours,
	setNewMaxHours,
}: BactericidalAddEquipmentFormFieldsProps) {
	return (
		<div className="sanpin-modal-body space-y-3">
			<DenteInput
				label="Помещение / Кабинет"
				type="text"
				required
				value={newRoomName}
				onChange={(e) => setNewRoomName(e.target.value)}
				placeholder="Кабинет хирургии / Стерилизационная"
			/>

			<div className="sanpin-form-row">
				<DenteInput
					label="Объем помещения (V, м³)"
					type="number"
					step="0.1"
					required
					value={newRoomVolume}
					onChange={(e) => setNewRoomVolume(parseFloat(e.target.value) || 0)}
				/>

				<DenteSelect
					label="Тип облучателя"
					value={newDeviceType}
					onChange={(val) => {
						if (isStringUnionValue(val, BACTERICIDAL_DEVICE_TYPES)) {
							setNewDeviceType(val);
						}
					}}
					options={[
						{ value: "recirculator_closed", label: "Рециркулятор закрытого типа (в присутствии людей)" },
						{ value: "irradiator_open", label: "Облучатель открытого типа (только без людей)" },
						{ value: "combined", label: "Комбинированный" },
					]}
				/>
			</div>

			<div className="sanpin-form-row">
				<DenteInput
					label="Марка / модель аппарата"
					type="text"
					required
					value={newDeviceBrand}
					onChange={(e) => setNewDeviceBrand(e.target.value)}
					placeholder="Дезар-4 / Кронт / Сибэст"
				/>

				<DenteInput
					label="Заводской номер"
					type="text"
					required
					value={newSerialNumber}
					onChange={(e) => setNewSerialNumber(e.target.value)}
				/>
			</div>

			<DenteInput
				label="Паспортный ресурс ламп (ч)"
				type="number"
				required
				value={newMaxHours}
				onChange={(e) => setNewMaxHours(parseInt(e.target.value) || 8000)}
				hint="Стандарт для безозоновых ламп Philips TUV / Osram: 8000-9000 часов"
			/>
		</div>
	);
}
