import type { MedicalWasteClass, MedicalWasteOperationType } from "@dental/shared";
import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteInput, DenteSelect } from "../../ui";

const WASTE_OP_TYPES: readonly MedicalWasteOperationType[] = [
	"accumulation",
	"disinfection_on_site",
	"transfer_to_disposal_company",
];

const WASTE_CLASSES: readonly MedicalWasteClass[] = [
	"class_A",
	"class_B",
	"class_G",
	"class_V",
];

export interface WasteClassFieldsProps {
	formOpType: MedicalWasteOperationType;
	setFormOpType: (v: MedicalWasteOperationType) => void;
	formWasteClass: MedicalWasteClass;
	onWasteClassChange: (c: MedicalWasteClass) => void;
	formDescription: string;
	setFormDescription: (v: string) => void;
}

export function MedicalWasteClassFields(p: WasteClassFieldsProps) {
	return (
		<>
			<div className="sanpin-form-row">
				<DenteSelect
					label="Тип операции"
					value={p.formOpType}
					onChange={(val) => {
						if (isStringUnionValue(val, WASTE_OP_TYPES)) {
							p.setFormOpType(val);
						}
					}}
					options={[
						{ value: "accumulation", label: "Накопление / Образование отходов в кабинете" },
						{ value: "disinfection_on_site", label: "Обеззараживание на месте в клинике" },
						{ value: "transfer_to_disposal_company", label: "Вывоз специализированной компанией" },
					]}
				/>

				<DenteSelect
					label="Класс отходов"
					value={p.formWasteClass}
					onChange={(val) => {
						if (isStringUnionValue(val, WASTE_CLASSES)) {
							p.onWasteClassChange(val);
						}
					}}
					options={[
						{ value: "class_B", label: "Класс Б — Эпидемически опасные (Желтый цвет)" },
						{ value: "class_A", label: "Класс А — Безопасные (Белый цвет)" },
						{ value: "class_G", label: "Класс Г — Токсичные (Ртутные лампы, дезсредства)" },
						{ value: "class_V", label: "Класс В — Чрезвычайно опасные (Красный цвет)" },
					]}
				/>
			</div>

			<DenteInput
				label="Описание состава отходов"
				type="text"
				required
				value={p.formDescription}
				onChange={(e) => p.setFormDescription(e.target.value)}
			/>
		</>
	);
}
