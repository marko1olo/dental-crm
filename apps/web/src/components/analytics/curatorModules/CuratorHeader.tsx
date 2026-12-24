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
			label: c.fullName?.trim() || c.name?.trim() || "Сотрудник (ФИО не заполнено)",
		})),
	];

	return (
		<div className="curator-dashboard-header max-sm:!p-2.5 max-sm:!gap-2">
			<div className="curator-header-title-group max-sm:!gap-2">
				<div className="curator-header-icon max-sm:hidden">
					<UserCheck className="w-6 h-6" />
				</div>
				<div className="min-w-0">
					<h2 className="curator-header-title max-sm:!text-sm">
						{isSoloDoctor ? "Планы лечения и согласования" : "Куратор планов лечения"}
					</h2>
					<p className="curator-header-subtitle max-sm:hidden">
						Сквозное ведение пациентов от консультации до полной оплаты
					</p>
				</div>
			</div>

			{!isSoloDoctor ? (
				<div className="curator-header-controls max-sm:w-full max-sm:!gap-2">
					<span className="text-[13px] font-semibold text-[var(--ink-muted)] max-sm:sr-only">Куратор:</span>
					<DenteSelect
						value={selectedCuratorId}
						onChange={onSelectCuratorId}
						options={options}
						ariaLabel="Фильтр по куратору"
						className="min-w-[200px] max-sm:min-w-0 max-sm:w-full"
					/>
				</div>
			) : null}
		</div>
	);
};
