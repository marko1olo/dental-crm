import type {
	MedicalWasteDisinfectionMethod,
	MedicalWasteOperationType,
	MedicalWastePackageType,
} from "@dental/shared";
import React, { useRef, useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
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
	const [pkgCountDraft, setPkgCountDraft] = useState<string>(String(p.formPackageCount));
	const [pkgCountError, setPkgCountError] = useState<string | undefined>(undefined);
	const [lastPkgCountProp, setLastPkgCountProp] = useState<number>(p.formPackageCount);
	const committedPkgCountRef = useRef<number>(p.formPackageCount);

	const [weightDraft, setWeightDraft] = useState<string>(String(p.formWeightKg));
	const [weightError, setWeightError] = useState<string | undefined>(undefined);
	const [lastWeightProp, setLastWeightProp] = useState<number>(p.formWeightKg);
	const committedWeightRef = useRef<number>(p.formWeightKg);

	if (p.formPackageCount !== lastPkgCountProp) {
		setLastPkgCountProp(p.formPackageCount);
		if (p.formPackageCount !== committedPkgCountRef.current) {
			committedPkgCountRef.current = p.formPackageCount;
			setPkgCountDraft(String(p.formPackageCount));
			setPkgCountError(undefined);
		}
	}
	if (p.formWeightKg !== lastWeightProp) {
		setLastWeightProp(p.formWeightKg);
		if (p.formWeightKg !== committedWeightRef.current) {
			committedWeightRef.current = p.formWeightKg;
			setWeightDraft(String(p.formWeightKg));
			setWeightError(undefined);
		}
	}

	const handlePackageCountChange = (raw: string) => {
		setPkgCountDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || !Number.isInteger(parsed) || parsed < 1) {
			setPkgCountError("Укажите целое число упаковок от 1.");
			return;
		}
		setPkgCountError(undefined);
		committedPkgCountRef.current = parsed;
		p.setFormPackageCount(parsed);
	};

	const handleWeightChange = (raw: string) => {
		setWeightDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed < 0.01) {
			setWeightError("Укажите массу от 0,01 кг, например 2,45.");
			return;
		}
		setWeightError(undefined);
		committedWeightRef.current = parsed;
		p.setFormWeightKg(parsed);
	};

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
					type="text"
					inputMode="numeric"
					required
					value={pkgCountDraft}
					error={pkgCountError}
					onChange={(e) => handlePackageCountChange(e.target.value)}
				/>
			</div>

			<div className="sanpin-form-row">
				<DenteInput
					label="Масса отходов (кг)"
					type="text"
					inputMode="decimal"
					required
					value={weightDraft}
					error={weightError}
					onChange={(e) => handleWeightChange(e.target.value)}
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
