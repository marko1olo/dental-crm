import React from "react";
import { Calendar, Plus, Clock } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import type { SickLeaveFormState } from "../sickLeaveElnEngine";
import { IncapacityPeriodCard } from "./IncapacityPeriodCard";

interface Props {
	formState: SickLeaveFormState;
	setFormState: React.Dispatch<React.SetStateAction<SickLeaveFormState>>;
	handleAddPeriod: () => void;
	handleRemovePeriod: (index: number) => void;
	handlePeriodDateChange: (index: number, field: 'dateFrom' | 'dateTo', value: string) => void;
	onQuickSetDays?: ((days: number) => void) | undefined;
}

export function IncapacityPeriodsTable({
	formState,
	setFormState,
	handleAddPeriod,
	handleRemovePeriod,
	handlePeriodDateChange,
	onQuickSetDays
}: Props) {
	const handleFioChange = (index: number, fio: string) => {
		const existing = formState.periods[index];
		if (!existing) return;
		const updated = [...formState.periods];
		updated[index] = { ...existing, doctorFio: fio };
		setFormState((prev) => ({ ...prev, periods: updated }));
	};

	const handleRoleChange = (index: number, role: 'attending' | 'vk_member') => {
		const existing = formState.periods[index];
		if (!existing) return;
		const updated = [...formState.periods];
		updated[index] = { ...existing, doctorRole: role };
		setFormState((prev) => ({ ...prev, periods: updated }));
	};

	return (
		<div className="sick-leave-section">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<h4 className="sick-leave-section-title">
					<Calendar size={16} />
					Периоды освобождения от работы
				</h4>
				<div className="flex items-center gap-1.5 flex-wrap">
					{onQuickSetDays && (
						<div className="flex items-center gap-1 text-xs text-[var(--ink-muted)] mr-2">
							<Clock size={13} />
							<span>Быстрый срок:</span>
							{[3, 5, 10, 14].map((d) => (
								<DenteButton
									key={d}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onQuickSetDays(d)}
								>
									{d} дн.
								</DenteButton>
							))}
						</div>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="sick-leave-add-period-btn"
						onClick={handleAddPeriod}
						leftIcon={<Plus className="w-3.5 h-3.5" />}
					>
						Добавить продление
					</DenteButton>
				</div>
			</div>

			<div className="sick-leave-periods-list">
				{formState.periods.map((period, index) => (
					<IncapacityPeriodCard
						key={period.id}
						period={period}
						index={index}
						totalPeriods={formState.periods.length}
						onRemove={handleRemovePeriod}
						onDateChange={handlePeriodDateChange}
						onFioChange={handleFioChange}
						onRoleChange={handleRoleChange}
					/>
				))}
			</div>
		</div>
	);
}
