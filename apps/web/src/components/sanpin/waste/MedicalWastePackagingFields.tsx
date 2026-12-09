import type {
	MedicalWasteDisinfectionMethod,
	MedicalWasteOperationType,
	MedicalWastePackageType,
} from "@dental/shared";
import React from "react";
import { isStringUnionValue } from "../../../utils/typeGuards";
import { DenteInput, DenteSelect } from "../../ui";

const WASTE_PACKAGE_TYPES: readonly MedicalWastePackageType[] = [
	"yellow_bag",
	"yellow_sharps_container",
	"white_bag",
	"hazard_g_container",
];

const WASTE_DISINFECTION_METHODS: readonly MedicalWasteDisinfectionMethod[] = [
	"chemical_soaking",
	"steam_autoclave",
	"none_centralized",
];

export interface WastePackagingFieldsProps {
	formOpType: MedicalWasteOperationType;
	formPackageType: MedicalWastePackageType;
	setFormPackageType: (v: MedicalWastePackageType) => void;
	formPackageCount: number;
	setFormPackageCount: (v: number) => void;
	formWeightKg: number;
	setFormWeightKg: (v: number) => void;
	formDisinfection: MedicalWasteDisinfectionMethod;
	setFormDisinfection: (v: MedicalWasteDisinfectionMethod) => void;
	formDisposalCompany: string;
	setFormDisposalCompany: (v: string) => void;
	formActNo: string;
	setFormActNo: (v: string) => void;
}

export function MedicalWastePackagingFields(p: WastePackagingFieldsProps) {
	return (
		<>
			<div className="sanpin-form-row">
				<DenteSelect
					label="Тип упаковочной тары"
					value={p.formPackageType}
					onChange={(val) => {
						if (isStringUnionValue(val, WASTE_PACKAGE_TYPES)) {
							p.setFormPackageType(val);
						}
					}}
					options={[
						{ value: "yellow_bag", label: "Желтый пакет Класса Б" },
						{ value: "yellow_sharps_container", label: "Желтый контейнер игл" },
						{ value: "white_bag", label: "Белый пакет Класса А" },
						{ value: "hazard_g_container", label: "Контейнер Класса Г" },
					]}
				/>

				<DenteInput
					label="Кол-во упаковок (шт)"
					type="number"
					min={1}
					required
					value={p.formPackageCount}
					onChange={(e) => p.setFormPackageCount(parseInt(e.target.value) || 1)}
				/>
			</div>

			<div className="sanpin-form-row">
				<DenteInput
					label="Масса отходов (кг)"
					type="number"
					step="0.01"
					min={0.01}
					required
					value={p.formWeightKg}
					onChange={(e) => p.setFormWeightKg(parseFloat(e.target.value) || 0)}
				/>

				<DenteSelect
					label="Метод обеззараживания"
					value={p.formDisinfection}
					onChange={(val) => {
						if (isStringUnionValue(val, WASTE_DISINFECTION_METHODS)) {
							p.setFormDisinfection(val);
						}
					}}
					options={[
						{ value: "chemical_soaking", label: "Химическое замачивание в дезрастворе" },
						{ value: "steam_autoclave", label: "Аппаратное (автоклавирование)" },
						{ value: "none_centralized", label: "Централизованный вывоз" },
					]}
				/>
			</div>

			{p.formOpType === "transfer_to_disposal_company" && (
				<div className="sanpin-form-row">
					<DenteInput
						label="Утилизирующая организация"
						type="text"
						required
						value={p.formDisposalCompany}
						onChange={(e) => p.setFormDisposalCompany(e.target.value)}
					/>

					<DenteInput
						label="Номер акта передачи"
						type="text"
						required
						value={p.formActNo}
						onChange={(e) => p.setFormActNo(e.target.value)}
					/>
				</div>
			)}
		</>
	);
}
