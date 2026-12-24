import { CheckCircle2, PackageCheck, Scale, Sparkles } from "lucide-react";
import React, { useRef, useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { DenteBadge, DenteButton, DenteCard, DenteInput, DenteSelect } from "../../ui/index.js";
import {
	SANPIN_WASTE_PACKAGING_TYPES,
	type MedicalWasteClassId,
	type MedicalWastePackagingTypeId,
} from "./medicalWastePresets.js";

export interface MedicalWastePackagingAndScaleFormProps {
	readonly selectedClass: MedicalWasteClassId;
	readonly selectedPackaging: MedicalWastePackagingTypeId;
	readonly setSelectedPackaging: (p: MedicalWastePackagingTypeId) => void;
	readonly packageCount: number;
	readonly setPackageCount: (cnt: number) => void;
	readonly grossWeightInput: number;
	readonly setGrossWeightInput: (w: number) => void;
	readonly currentWeights: { grossKg: number; tareKg: number; netKg: number };
	readonly onApplyShiftDefault?: (() => void) | undefined;
	readonly onSelectClass?: ((c: MedicalWasteClassId) => void) | undefined;
}

export const MedicalWastePackagingAndScaleForm: React.FC<MedicalWastePackagingAndScaleFormProps> = ({
	selectedClass,
	selectedPackaging,
	setSelectedPackaging,
	packageCount,
	setPackageCount,
	grossWeightInput,
	setGrossWeightInput,
	onApplyShiftDefault,
	onSelectClass,
}) => {
	const [pkgCountDraft, setPkgCountDraft] = useState<string>(String(packageCount));
	const [pkgCountError, setPkgCountError] = useState<string | undefined>(undefined);
	const [lastPkgCountProp, setLastPkgCountProp] = useState<number>(packageCount);
	const committedPkgCountRef = useRef<number>(packageCount);

	const [weightDraft, setWeightDraft] = useState<string>(String(grossWeightInput));
	const [weightError, setWeightError] = useState<string | undefined>(undefined);
	const [lastWeightProp, setLastWeightProp] = useState<number>(grossWeightInput);
	const committedWeightRef = useRef<number>(grossWeightInput);

	if (packageCount !== lastPkgCountProp) {
		setLastPkgCountProp(packageCount);
		if (packageCount !== committedPkgCountRef.current) {
			committedPkgCountRef.current = packageCount;
			setPkgCountDraft(String(packageCount));
			setPkgCountError(undefined);
		}
	}
	if (grossWeightInput !== lastWeightProp) {
		setLastWeightProp(grossWeightInput);
		if (grossWeightInput !== committedWeightRef.current) {
			committedWeightRef.current = grossWeightInput;
			setWeightDraft(String(grossWeightInput));
			setWeightError(undefined);
		}
	}

	const handlePackageCountChange = (raw: string) => {
		setPkgCountDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || !Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
			setPkgCountError("Укажите целое число мест от 1 до 50.");
			return;
		}
		setPkgCountError(undefined);
		committedPkgCountRef.current = parsed;
		setPackageCount(parsed);
	};

	const handleGrossWeightChange = (raw: string) => {
		setWeightDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed <= 0) {
			setWeightError("Укажите массу в кг больше нуля, например 1,5.");
			return;
		}
		setWeightError(undefined);
		committedWeightRef.current = parsed;
		setGrossWeightInput(parsed);
	};

	const handleShiftDefaultClick = () => {
		if (onApplyShiftDefault) {
			onApplyShiftDefault();
			return;
		}
		if (onSelectClass) onSelectClass("class_B");
		setSelectedPackaging("yellow_bag");
		setPackageCount(1);
		setGrossWeightInput(1.5);
	};

	const handleClassQuickSelect = (cls: MedicalWasteClassId, defaultKg: number, defaultPkg: MedicalWastePackagingTypeId) => {
		if (onSelectClass) onSelectClass(cls);
		setSelectedPackaging(defaultPkg);
		setPackageCount(1);
		setGrossWeightInput(defaultKg);
	};

	const packagingOptions = SANPIN_WASTE_PACKAGING_TYPES
		.filter((p) => p.wasteClass === selectedClass)
		.map((pkg) => ({ value: pkg.id, label: `${pkg.nameRu} (${pkg.maxCapacityLiters} л)` }));

	return (
		<div className="flex flex-col gap-3">
			{/* Стандартный пресет смены (Мандаты 8e, 8n) */}
			<div className="p-3 rounded-xl border border-[var(--primary)] bg-[var(--primary)]/5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
				<div>
					<div className="font-semibold text-xs sm:text-sm text-[var(--ink)] flex items-center gap-1.5">
						<Sparkles size={16} className="text-[var(--primary)] shrink-0" />
						<span>Стандарт смены (учёт медотходов)</span>
					</div>
					<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Стандартная нормативная масса смены без поштучного взвешивания мелких расходников
					</div>
				</div>

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={handleShiftDefaultClick}
					data-testid="waste-shift-default-btn"
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
					title="Зарегистрировать отходы смены (Класс Б, 1 желтый пакет 10 л / 1.5 кг)"
					className="shrink-0"
				>
					Зарегистрировать отходы смены
				</DenteButton>
			</div>

			{/* Быстрые пресеты классов отходов */}
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
				<DenteCard
					as="div"
					interactive
					padding="sm"
					role="button"
					tabIndex={0}
					onClick={() => handleClassQuickSelect("class_B", 1.5, "yellow_bag")}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							handleClassQuickSelect("class_B", 1.5, "yellow_bag");
						}
					}}
					className={`flex flex-col gap-0.5 ${selectedClass === "class_B" ? "border-[var(--primary)] bg-[var(--primary)]/5" : ""}`}
				>
					<div className="flex items-center justify-between gap-2">
						<span className="font-semibold text-xs text-[var(--ink)]">Класс Б (1.5 кг)</span>
						<DenteBadge tone="warning">Опасные</DenteBadge>
					</div>
					<span className="text-[11px] text-[var(--ink-muted)]">1 жёлтый пакет 10 л • Вата, салфетки, перчатки</span>
				</DenteCard>

				<DenteCard
					as="div"
					interactive
					padding="sm"
					role="button"
					tabIndex={0}
					onClick={() => handleClassQuickSelect("class_A", 2.0, "white_bag")}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							handleClassQuickSelect("class_A", 2.0, "white_bag");
						}
					}}
					className={`flex flex-col gap-0.5 ${selectedClass === "class_A" ? "border-[var(--primary)] bg-[var(--primary)]/5" : ""}`}
				>
					<div className="flex items-center justify-between gap-2">
						<span className="font-semibold text-xs text-[var(--ink)]">Класс А (2.0 кг)</span>
						<DenteBadge tone="neutral">Неопасные</DenteBadge>
					</div>
					<span className="text-[11px] text-[var(--ink-muted)]">1 белый пакет 10 л • Бумага, картон, бытовые</span>
				</DenteCard>

				<DenteCard
					as="div"
					interactive
					padding="sm"
					role="button"
					tabIndex={0}
					onClick={() => handleClassQuickSelect("class_G", 0.5, "marked_container_class_g")}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							handleClassQuickSelect("class_G", 0.5, "marked_container_class_g");
						}
					}}
					className={`flex flex-col gap-0.5 ${selectedClass === "class_G" ? "border-[var(--primary)] bg-[var(--primary)]/5" : ""}`}
				>
					<div className="flex items-center justify-between gap-2">
						<span className="font-semibold text-xs text-[var(--ink)]">Класс Г (0.5 кг)</span>
						<DenteBadge tone="danger">Токсичные</DenteBadge>
					</div>
					<span className="text-[11px] text-[var(--ink-muted)]">1 контейнер • Лампы, просроченные препараты</span>
				</DenteCard>
			</div>

			{/* Параметры тары и веса */}
			<DenteCard padding="sm" className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[var(--paper-soft)]">
				<DenteSelect
					id="waste-packaging-select"
					label="Тип тары и упаковки"
					value={selectedPackaging}
					onChange={(val) => {
						if (SANPIN_WASTE_PACKAGING_TYPES.some((p) => p.id === val)) {
							setSelectedPackaging(val as MedicalWastePackagingTypeId);
						}
					}}
					options={packagingOptions}
				/>

				<DenteInput
					id="waste-package-count"
					type="text"
					inputMode="numeric"
					label="Количество мест (пакетов или баков)"
					value={pkgCountDraft}
					error={pkgCountError}
					onChange={(e) => handlePackageCountChange(e.target.value)}
					className="text-center font-semibold"
				/>

				<DenteInput
					id="waste-gross-weight"
					type="text"
					inputMode="decimal"
					label="Масса партии (кг)"
					value={weightDraft}
					error={weightError}
					onChange={(e) => handleGrossWeightChange(e.target.value)}
					placeholder="Вес в кг"
					leftIcon={<Scale className="w-4 h-4 text-[var(--primary)]" />}
					rightSlot={<span className="text-xs font-semibold text-[var(--ink-muted)]">кг</span>}
				/>
			</DenteCard>

			{/* Чистая сводка партии */}
			<DenteCard padding="sm" className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
				<div className="flex items-center gap-2">
					<PackageCheck size={16} className="text-[var(--primary)] shrink-0" />
					<span>
						Итого к сдаче: <strong className="text-[var(--ink)]">{grossWeightInput} кг</strong> ({packageCount} мест)
					</span>
				</div>
				<DenteBadge tone="success">Соответствует регламенту</DenteBadge>
			</DenteCard>
		</div>
	);
};
