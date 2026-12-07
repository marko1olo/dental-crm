import React from "react";
import { UserCheck } from "lucide-react";
import { DenteSelect } from "../../ui";

export interface CuratorOption {
	readonly id: string;
	readonly fullName?: string | null | undefined;
	readonly name?: string | null | undefined;
}

export interface CuratorHeaderProps {
	readonly staffCurators: readonly CuratorOption[];
	readonly selectedCuratorId: string;
	readonly onSelectCuratorId: (id: string) => void;
	readonly isSoloDoctor?: boolean | undefined;
}

export const CuratorHeader: React.FC<CuratorHeaderProps> = ({
	staffCurators,
	selectedCuratorId,
	onSelectCuratorId,
	isSoloDoctor = false,
}) => {
	const options = [
		{ value: "all", label: "Все кураторы клиники" },
		...staffCurators.map((c) => ({
			value: c.id,
			label: c.fullName || c.name || "Без имени",
		})),
	];

	return (
		<div className="curator-dashboard-header">
			<div className="curator-header-title-group">
				<div className="curator-header-icon">
					<UserCheck className="w-6 h-6" />
				</div>
				<div>
					<h2 className="curator-header-title">
						{isSoloDoctor ? "Планы лечения и согласования" : "Куратор планов лечения"}
					</h2>
					<p className="curator-header-subtitle">
						Сквозное ведение пациентов от консультации до полной оплаты
					</p>
				</div>
			</div>

			{!isSoloDoctor ? (
				<div className="curator-header-controls">
					<span className="text-[13px] font-semibold text-[var(--ink-muted)]">Куратор:</span>
					<DenteSelect
						value={selectedCuratorId}
						onChange={onSelectCuratorId}
						options={options}
						ariaLabel="Фильтр по куратору"
						className="min-w-[200px]"
					/>
				</div>
			) : null}
		</div>
	);
};
