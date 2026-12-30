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
					label="Автоклав"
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
					label="Номер цикла"
					type="text"
					value={cycleNumber}
					onChange={(e) => onCycleNumberChange(e.target.value)}
				/>
			</div>

			<div className="hw-field-group">
				<DenteSelect
					label="Тип упаковки"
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
							label: "Комбинированный пакет · 60 сут.",
						},
						{
							value: "paper_double",
							label: "Двойная бумажная упаковка · 50 сут.",
						},
						{
							value: "paper_single",
							label: "Одинарная бумажная упаковка · 20 сут.",
						},
					]}
				/>
			</div>

			<div className="hw-field-group">
				<DenteInput
					label="Ответственный сотрудник"
					type="text"
					placeholder="ФИО сотрудника"
					value={responsibleStaff}
					onChange={(e) => onResponsibleStaffChange(e.target.value)}
				/>
			</div>
		</div>
	);
};
