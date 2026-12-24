import React, { useRef, useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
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
	const [areaDraft, setAreaDraft] = useState<string>(String(p.treatedAreaM2));
	const [areaError, setAreaError] = useState<string | undefined>(undefined);
	const [lastAreaProp, setLastAreaProp] = useState<number>(p.treatedAreaM2);
	const committedAreaRef = useRef<number>(p.treatedAreaM2);

	if (p.treatedAreaM2 !== lastAreaProp) {
		setLastAreaProp(p.treatedAreaM2);
		if (p.treatedAreaM2 !== committedAreaRef.current) {
			committedAreaRef.current = p.treatedAreaM2;
			setAreaDraft(String(p.treatedAreaM2));
			setAreaError(undefined);
		}
	}

	const handleAreaChange = (raw: string) => {
		setAreaDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed < 1 || parsed > 200) {
			setAreaError("Укажите площадь от 1 до 200 м², например 32,5.");
			return;
		}
		setAreaError(undefined);
		committedAreaRef.current = parsed;
		p.setTreatedAreaM2(parsed);
	};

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
					type="text"
					inputMode="decimal"
					value={areaDraft}
					error={areaError}
					onChange={(e) => handleAreaChange(e.target.value)}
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
