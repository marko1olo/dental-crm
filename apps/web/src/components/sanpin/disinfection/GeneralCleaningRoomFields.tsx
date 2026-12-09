import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteDateInput, DenteInput, DenteSelect } from "../../ui";
import type { DisinfectionApplicationMethod, DisinfectionRoomType } from "./disinfectionTypes.js";

const ROOM_TYPES: readonly DisinfectionRoomType[] = [
	"surgical",
	"therapeutic",
	"orthopedic",
	"sterilization_cso",
	"xray",
];

const APPLICATION_METHODS: readonly DisinfectionApplicationMethod[] = [
	"wiping",
	"spraying",
];

interface GeneralCleaningRoomFieldsProps {
	roomType: DisinfectionRoomType;
	onRoomChange: (type: DisinfectionRoomType) => void;
	roomName: string;
	setRoomName: (name: string) => void;
	logDate: string;
	setLogDate: (date: string) => void;
	treatedAreaM2: number;
	setTreatedAreaM2: (area: number) => void;
	applicationMethod: DisinfectionApplicationMethod;
	setApplicationMethod: (method: DisinfectionApplicationMethod) => void;
}

export function GeneralCleaningRoomFields(p: GeneralCleaningRoomFieldsProps) {
	return (
		<>
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<DenteSelect
					label="Тип кабинета"
					value={p.roomType}
					onChange={(val) => {
						if (isStringUnionValue(val, ROOM_TYPES)) {
							p.onRoomChange(val);
						}
					}}
					options={[
						{ value: "surgical", label: "Хирургия / Операционная" },
						{ value: "therapeutic", label: "Терапевтический кабинет" },
						{ value: "orthopedic", label: "Ортопедический кабинет" },
						{ value: "sterilization_cso", label: "ЦСО (Стерилизационная)" },
						{ value: "xray", label: "Рентген-кабинет" },
					]}
				/>

				<DenteInput
					label="Наименование кабинета"
					type="text"
					value={p.roomName}
					onChange={(e) => p.setRoomName(e.target.value)}
					required
				/>

				<DenteDateInput
					label="Дата проведения"
					value={p.logDate}
					onChange={p.setLogDate}
					required
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteInput
					label="Обрабатываемая площадь пола и стен (м²)"
					type="number"
					step="0.1"
					min={1}
					max={200}
					value={p.treatedAreaM2}
					onChange={(e) => p.setTreatedAreaM2(parseFloat(e.target.value) || 0)}
					className="font-extrabold"
					required
				/>

				<DenteSelect
					label="Способ применения"
					value={p.applicationMethod}
					onChange={(val) => {
						if (isStringUnionValue(val, APPLICATION_METHODS)) {
							p.setApplicationMethod(val);
						}
					}}
					options={[
						{ value: "wiping", label: "Двукратное протирание ветошью (100 мл/м²)" },
						{ value: "spraying", label: "Орошение гидропультом / распылителем (200 мл/м²)" },
					]}
				/>
			</div>
		</>
	);
}
