import React from "react";
import { Trash2 } from "lucide-react";
import { DenteButton, DenteDateInput, DenteInput, DenteSelect } from "../../../ui/index.js";
import { IncapacityPeriod, calculateDaysBetween, formatDateRu } from "../sickLeaveElnEngine";

interface Props {
	period: IncapacityPeriod;
	index: number;
	totalPeriods: number;
	onRemove: (index: number) => void;
	onDateChange: (index: number, field: 'dateFrom' | 'dateTo', value: string) => void;
	onFioChange: (index: number, fio: string) => void;
	onRoleChange: (index: number, role: 'attending' | 'vk_member') => void;
}

export function IncapacityPeriodCard({
	period,
	index,
	totalPeriods,
	onRemove,
	onDateChange,
	onFioChange,
	onRoleChange
}: Props) {
	const pDays = calculateDaysBetween(period.dateFrom, period.dateTo);

	return (
		<div className="sick-leave-period-card">
			<div className="sick-leave-period-header">
				<span>Период №{index + 1}: с {formatDateRu(period.dateFrom)} по {formatDateRu(period.dateTo)} ({pDays} кал. дн.)</span>
				{totalPeriods > 1 && (
					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						onClick={() => onRemove(index)}
						className="sick-leave-delete-period-btn"
						title="Удалить период"
						aria-label="Удалить период"
						leftIcon={<Trash2 className="w-4 h-4" />}
					/>
				)}
			</div>
			<div className="sick-leave-grid-4">
				<div className="sick-leave-field">
					<DenteDateInput
						mode="date"
						label="Дата с"
						value={period.dateFrom}
						onChange={(val) => onDateChange(index, "dateFrom", val)}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteDateInput
						mode="date"
						label="Дата по"
						value={period.dateTo}
						onChange={(val) => onDateChange(index, "dateTo", val)}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteInput
						type="text"
						label="Врач"
						value={period.doctorFio}
						placeholder="Лечащий врач"
						onChange={(e) => onFioChange(index, e.target.value)}
					/>
				</div>
				<div className="sick-leave-field">
					<DenteSelect
						label="Полномочие"
						options={[
							{ value: "attending", label: "Лечащий врач" },
							{ value: "vk_member", label: "Согласовано с главным врачом" },
						]}
						value={period.doctorRole}
						onChange={(val) => onRoleChange(index, val === "vk_member" ? "vk_member" : "attending")}
					/>
				</div>
			</div>
		</div>
	);
}
