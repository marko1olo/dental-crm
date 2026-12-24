import type { BactericidalDeviceType } from "@dental/shared";
import React, { useRef, useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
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
	const [volumeDraft, setVolumeDraft] = useState<string>(String(newRoomVolume));
	const [volumeError, setVolumeError] = useState<string | undefined>(undefined);
	const [lastVolumeProp, setLastVolumeProp] = useState<number>(newRoomVolume);
	const committedVolumeRef = useRef<number>(newRoomVolume);

	const [hoursDraft, setHoursDraft] = useState<string>(String(newMaxHours));
	const [hoursError, setHoursError] = useState<string | undefined>(undefined);
	const [lastHoursProp, setLastHoursProp] = useState<number>(newMaxHours);
	const committedHoursRef = useRef<number>(newMaxHours);

	if (newRoomVolume !== lastVolumeProp) {
		setLastVolumeProp(newRoomVolume);
		if (newRoomVolume !== committedVolumeRef.current) {
			committedVolumeRef.current = newRoomVolume;
			setVolumeDraft(String(newRoomVolume));
			setVolumeError(undefined);
		}
	}
	if (newMaxHours !== lastHoursProp) {
		setLastHoursProp(newMaxHours);
		if (newMaxHours !== committedHoursRef.current) {
			committedHoursRef.current = newMaxHours;
			setHoursDraft(String(newMaxHours));
			setHoursError(undefined);
		}
	}

	const handleVolumeChange = (raw: string) => {
		setVolumeDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed <= 0) {
			setVolumeError("Укажите объём в м³ больше нуля, например 45,5.");
			return;
		}
		setVolumeError(undefined);
		committedVolumeRef.current = parsed;
		setNewRoomVolume(parsed);
	};

	const handleHoursChange = (raw: string) => {
		setHoursDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || !Number.isInteger(parsed) || parsed <= 0) {
			setHoursError("Укажите ресурс ламп целым числом часов, например 8 000.");
			return;
		}
		setHoursError(undefined);
		committedHoursRef.current = parsed;
		setNewMaxHours(parsed);
	};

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
					type="text"
					inputMode="decimal"
					required
					value={volumeDraft}
					error={volumeError}
					onChange={(e) => handleVolumeChange(e.target.value)}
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
				type="text"
				inputMode="numeric"
				required
				value={hoursDraft}
				error={hoursError}
				onChange={(e) => handleHoursChange(e.target.value)}
				hint="Стандарт для безозоновых ламп Philips TUV / Osram: 8000-9000 часов"
			/>
		</div>
	);
}
