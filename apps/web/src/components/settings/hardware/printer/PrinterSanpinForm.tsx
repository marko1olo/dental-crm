import React from "react";
import { DenteInput, DenteSelect } from "../../../ui";
import type { PackageType } from "./printerTypes.js";

interface Props {
	autoclaveName: string;
	sterilizationMode: string;
	cycleNumber: string;
	packageType: PackageType;
	responsibleStaff: string;
	onAutoclaveNameChange: (val: string) => void;
	onSterilizationModeChange: (val: string) => void;
	onCycleNumberChange: (val: string) => void;
	onPackageTypeChange: (val: PackageType) => void;
	onResponsibleStaffChange: (val: string) => void;
}

export const PrinterSanpinForm: React.FC<Props> = ({
	autoclaveName,
	sterilizationMode,
	cycleNumber,
	packageType,
	responsibleStaff,
	onAutoclaveNameChange,
	onSterilizationModeChange,
	onCycleNumberChange,
	onPackageTypeChange,
	onResponsibleStaffChange,
}) => {
	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
				gap: "12px",
			}}
		>
			<div className="hw-field-group">
				<DenteInput
					label="Стерилизатор / Автоклав"
					type="text"
					value={autoclaveName}
					onChange={(e) => onAutoclaveNameChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Режим стерилизации"
					type="text"
					value={sterilizationMode}
					onChange={(e) => onSterilizationModeChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Номер цикла / партии"
					type="text"
					value={cycleNumber}
					onChange={(e) => onCycleNumberChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteSelect
					label="Тип упаковки (Срок стерильности)"
					value={packageType}
					onChange={(val) => {
						if (
							val === "combined_heat_seal" ||
							val === "paper_double" ||
							val === "paper_single"
						) {
							onPackageTypeChange(val);
						}
					}}
					options={[
						{
							value: "combined_heat_seal",
							label: "Комбинированный пакет (термосварка) — 60 суток",
						},
						{
							value: "paper_double",
							label: "Двойной крафт-пакет со скрепками — 50 суток",
						},
						{
							value: "paper_single",
							label: "Одинарный бумажный крафт-пакет — 20 суток",
						},
					]}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Ответственный сотрудник"
					type="text"
					placeholder="Например: фамилия и инициалы медсестры"
					value={responsibleStaff}
					onChange={(e) => onResponsibleStaffChange(e.target.value)}
				/>
			</div>
		</div>
	);
};
