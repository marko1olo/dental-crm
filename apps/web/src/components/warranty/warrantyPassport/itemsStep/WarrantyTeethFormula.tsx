import { Award, Baby, ChevronDown, ChevronUp } from "lucide-react";
import React, { useState } from "react";
import type { WarrantyItem } from "../../warrantyEngine.js";
import {
	DECIDUOUS_LOWER_LEFT_TEETH,
	DECIDUOUS_LOWER_RIGHT_TEETH,
	DECIDUOUS_UPPER_LEFT_TEETH,
	DECIDUOUS_UPPER_RIGHT_TEETH,
	LOWER_LEFT_TEETH,
	LOWER_RIGHT_TEETH,
	UPPER_LEFT_TEETH,
	UPPER_RIGHT_TEETH,
} from "../constants";
import { DenteButton, DenteSegmented } from "../../../ui";

export interface WarrantyTeethFormulaProps {
	selectedTeeth: string[];
	items: WarrantyItem[];
	onToggleTooth: (tooth: string) => void;
}

export const WarrantyTeethFormula: React.FC<WarrantyTeethFormulaProps> = ({
	selectedTeeth,
	items,
	onToggleTooth,
}) => {
	const hasDeciduousItems = items.some((it) => {
		const num = Number.parseInt(it.toothNumber.replace(/\D/g, ""), 10);
		return num >= 51 && num <= 85;
	});

	const [dentition, setDentition] = useState<"permanent" | "deciduous">(
		hasDeciduousItems ? "deciduous" : "permanent",
	);
	const [mobileJaw, setMobileJaw] = useState<"upper" | "lower">("upper");
	const [showMobileFormula, setShowMobileFormula] = useState(false);

	const renderToothButton = (t: string) => {
		const cleanTooth = t.replace(".", "");
		const isSel = selectedTeeth.some((st) => st.replace(".", "") === cleanTooth);
		const hasW = items.some((it) => it.toothNumber.replace(".", "") === cleanTooth);
		return (
			<DenteButton
				key={cleanTooth}
				variant={isSel ? "secondary" : "ghost"}
				size="sm"
				className={`!px-1.5 !min-w-[34px] max-md:!min-w-[44px] max-md:!min-h-[44px] font-mono tabular-nums ${
					isSel
						? "border-[var(--primary)] bg-[var(--paper-soft)] shadow-xs text-[var(--ink)]"
						: hasW
							? "border border-[var(--primary)]/40 text-[var(--primary)]"
							: "border border-[var(--line)]"
				}`}
				onClick={() => onToggleTooth(cleanTooth)}
				title={`Зуб ${cleanTooth}`}
			>
				{cleanTooth}
			</DenteButton>
		);
	};

	const upperRight = dentition === "permanent" ? UPPER_RIGHT_TEETH : DECIDUOUS_UPPER_RIGHT_TEETH;
	const upperLeft = dentition === "permanent" ? UPPER_LEFT_TEETH : DECIDUOUS_UPPER_LEFT_TEETH;
	const lowerRight = dentition === "permanent" ? LOWER_RIGHT_TEETH : DECIDUOUS_LOWER_RIGHT_TEETH;
	const lowerLeft = dentition === "permanent" ? LOWER_LEFT_TEETH : DECIDUOUS_LOWER_LEFT_TEETH;

	return (
		<div className="warranty-card-section">
			<div className="warranty-section-header" style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", justifyContent: "space-between" }}>
				<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
					<Award size={16} />
					<h4 style={{ margin: 0, fontSize: "0.875rem", fontWeight: 600 }}>
						1. Зубы в гарантийном паспорте (FDI):
					</h4>
				</div>
				<span className="warranty-label truncate min-w-0">
					Выбрано: {selectedTeeth.length > 0 ? selectedTeeth.map((st) => st.replace(".", "")).join(", ") : "нет"}
				</span>
			</div>

			<div className="md:hidden mb-2">
				<DenteButton
					variant="secondary"
					size="sm"
					className="w-full justify-between max-md:min-h-[44px]"
					onClick={() => setShowMobileFormula((prev) => !prev)}
					rightIcon={showMobileFormula ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
				>
					{showMobileFormula ? "Скрыть зубную формулу" : "Выбрать зубы на формуле"}
				</DenteButton>
			</div>

			<div className={showMobileFormula ? "block space-y-2" : "hidden md:block space-y-2"}>
				<DenteSegmented<"permanent" | "deciduous">
					ariaLabel="Выбор прикуса"
					size="sm"
					value={dentition}
					onChange={setDentition}
					options={[
						{ value: "permanent", label: "Постоянные (11–48)" },
						{ value: "deciduous", label: "Молочные (51–85)", icon: <Baby className="w-3.5 h-3.5" strokeWidth={1.75} /> },
					]}
				/>

				<div className="mb-2 sm:hidden">
					<DenteSegmented<"upper" | "lower">
						ariaLabel="Челюсть"
						size="sm"
						value={mobileJaw}
						onChange={setMobileJaw}
						options={[
							{ value: "upper", label: "Верхняя (ВЧ)" },
							{ value: "lower", label: "Нижняя (НЧ)" },
						]}
					/>
				</div>

				<div className="warranty-teeth-formula">
				{/* Верхняя челюсть */}
				<div className={`warranty-arch-row ${mobileJaw === "upper" ? "" : "!hidden sm:!flex"}`}>
					{upperRight.map(renderToothButton)}
					<div className="warranty-arch-divider" />
					{upperLeft.map(renderToothButton)}
				</div>

				{/* Нижняя челюсть */}
				<div className={`warranty-arch-row ${mobileJaw === "lower" ? "" : "!hidden sm:!flex"}`}>
					{lowerRight.map(renderToothButton)}
					<div className="warranty-arch-divider" />
					{lowerLeft.map(renderToothButton)}
				</div>
			</div>
			</div>
		</div>
	);
};
