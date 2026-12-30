import React from "react";
import { Check } from "lucide-react";
import {
	computeWcagContrastRatio,
	normalizeHexColor,
} from "../../../odontogram/odontogramPaletteUtils";
import { DenteButton, DenteInput, DenteSelect, DenteSwitch } from "../../../ui";

const CHAIR_INK_DARK = "#0b1110";
const CHAIR_INK_LIGHT = "#ffffff";

export function pickChairMarkerInk(
	bgHex: string | null | undefined,
): "#0b1110" | "#ffffff" {
	const normalized = bgHex ? normalizeHexColor(bgHex) : null;
	if (!normalized) return CHAIR_INK_DARK;
	const darkContrast = computeWcagContrastRatio(normalized, CHAIR_INK_DARK);
	const lightContrast = computeWcagContrastRatio(normalized, CHAIR_INK_LIGHT);
	return darkContrast >= lightContrast ? CHAIR_INK_DARK : CHAIR_INK_LIGHT;
}

export const CHAIR_PALETTE = [
	{ name: "Лаванда", value: "#AEA7D3" },
	{ name: "Небо (Терапия)", value: "#91B9E9" },
	{ name: "Мята (Гигиена)", value: "#7EC8BA" },
	{ name: "Коралл (Хирургия)", value: "#FFB5A7" },
	{ name: "Песок (Ортопедия)", value: "#FCD581" },
	{ name: "Медицинский тил", value: "#0d9488" },
];

interface ClinicChairEditFormFieldsProps {
	name: string;
	setName: (val: string) => void;
	room: string;
	setRoom: (val: string) => void;
	color: string;
	setColor: (val: string) => void;
	specialization: string;
	setSpecialization: (val: string) => void;
	isActive: boolean;
	setIsActive: React.Dispatch<React.SetStateAction<boolean>>;
	specialtyLabels: Record<string, string>;
}

export const ClinicChairEditFormFields: React.FC<ClinicChairEditFormFieldsProps> = ({
	name, setName, room, setRoom, color, setColor,
	specialization, setSpecialization, isActive, setIsActive, specialtyLabels,
}) => {
	return (
		<>
			<DenteInput
				id="chair-name-input"
				type="text"
				label="Название установки / кресла"
				value={name}
				onChange={(e) => setName(e.target.value)}
				required
				placeholder="Например: Кабинет №1 (Терапия)"
			/>

			<DenteInput
				id="chair-room-input"
				type="text"
				label="Кабинет или этаж"
				value={room}
				onChange={(e) => setRoom(e.target.value)}
				placeholder="Кабинет 104, 2 этаж"
			/>

			<DenteSelect
				id="chair-spec-select"
				label="Специализация"
				value={specialization}
				onChange={setSpecialization}
				options={[
					{ value: "", label: "Универсальное кресло (Все приёмы)" },
					...Object.entries(specialtyLabels).map(([key, label]) => ({
						value: key,
						label,
					})),
				]}
			/>

			<div>
				<span className="block text-xs font-semibold text-[var(--ink)] mb-1.5">Цвет маркера в расписании</span>
				<div className="flex items-center gap-2 flex-wrap">
					{CHAIR_PALETTE.map((c) => {
						const markerInk = pickChairMarkerInk(c.value);
						return (
							<DenteButton
								key={c.value}
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setColor(c.value)}
								className={`w-7 h-7 p-0 rounded-full border border-[var(--line-strong)] ${color === c.value ? "ring-2 ring-offset-2 ring-[var(--primary)] scale-110" : "opacity-85 hover:opacity-100"}`}
								style={{ backgroundColor: c.value, color: markerInk }}
								title={c.name}
								aria-label={c.name}
							>
								{color === c.value && (
									<Check size={14} style={{ color: markerInk }} aria-hidden="true" />
								)}
							</DenteButton>
						);
					})}
				</div>
			</div>

			<div className="pt-2 border-t border-[var(--line)]">
				<DenteSwitch
					checked={isActive}
					onCheckedChange={setIsActive}
					label="Статус установки"
					description={isActive ? "Активно в расписании" : "Скрыто из выбора для новых визитов"}
					ariaLabel="Активность кресла"
				/>
			</div>
		</>
	);
};
