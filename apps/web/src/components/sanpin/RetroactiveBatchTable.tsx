import React, { useMemo } from "react";
import { Check, Edit3, Trash2, X } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import type { RetroactiveDayRecord } from "./retroactiveSanpinEngine";

export interface RetroactiveBatchTableProps {
	readonly filteredDays: RetroactiveDayRecord[];
	readonly editingDayId: string | null;
	readonly editFormData: Partial<RetroactiveDayRecord>;
	readonly setEditFormData: React.Dispatch<React.SetStateAction<Partial<RetroactiveDayRecord>>>;
	readonly onStartEditing: (day: RetroactiveDayRecord) => void;
	readonly onSaveEditing: (dayId: string) => void;
	readonly onCancelEditing: () => void;
	readonly onRequestDeleteDay: (dayId: string) => void;
	readonly onConfirmDeleteDay: (dayId: string) => void;
	readonly onCancelDeleteDay: () => void;
	readonly pendingDeleteDayId: string | null;
}

export function RetroactiveBatchTable({
	filteredDays,
	editingDayId,
	editFormData,
	setEditFormData,
	onStartEditing,
	onSaveEditing,
	onCancelEditing,
	onRequestDeleteDay,
	onConfirmDeleteDay,
	onCancelDeleteDay,
	pendingDeleteDayId,
}: RetroactiveBatchTableProps) {
	const columns = useMemo<readonly DenteVirtualColumn<RetroactiveDayRecord>[]>(() => {
		const upd = <K extends keyof RetroactiveDayRecord>(field: K, val: RetroactiveDayRecord[K]) =>
			setEditFormData((prev) => ({ ...prev, [field]: val }));

		return [
			{
				key: "num",
				header: "№",
				widthClass: "w-10",
				align: "center",
				render: (_day, idx) => (
					<span className="text-[var(--ink-muted)] tabular-nums">{idx + 1}</span>
				),
			},
			{
				key: "date",
				header: "Дата / День",
				widthClass: "min-w-[115px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="date"
							value={editFormData.date || day.date}
							onChange={(e) => upd("date", e.target.value)}
							className="h-8 text-xs"
						/>
					) : (
						<div>
							<strong>{day.date}</strong>
							<div className={`text-xs ${day.isWorkingDay ? "text-[var(--ink-muted)]" : "text-[var(--bad-fg)]"}`}>
								{day.dayOfWeekRu} {!day.isWorkingDay && "(Выходной)"}
							</div>
						</div>
					),
			},
			{
				key: "cabinets",
				header: "Кабинеты",
				widthClass: "min-w-[140px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="text"
							value={editFormData.cabinetsListRu ?? day.cabinetsListRu}
							onChange={(e) => upd("cabinetsListRu", e.target.value)}
							className="h-8 text-xs"
						/>
					) : (
						<span className="text-xs">{day.cabinetsListRu}</span>
					),
			},
			{
				key: "trays",
				header: "Лотков / Приемов",
				widthClass: "min-w-[115px]",
				render: (day) =>
					editingDayId === day.id ? (
						<div className="flex gap-1">
							<DenteInput
								type="number"
								value={editFormData.traysProcessedCount ?? day.traysProcessedCount}
								onChange={(e) => upd("traysProcessedCount", Number(e.target.value))}
								className="h-8 text-xs w-16"
								title="Лотков"
							/>
							<DenteInput
								type="number"
								value={editFormData.visitsCount ?? day.visitsCount}
								onChange={(e) => upd("visitsCount", Number(e.target.value))}
								className="h-8 text-xs w-16"
								title="Приемов"
							/>
						</div>
					) : day.isWorkingDay ? (
						<div>
							<strong>{day.traysProcessedCount}</strong> лотков
							<div className="text-xs text-[var(--ink-muted)]">{day.visitsCount} приемов</div>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "pso",
				header: "Очистка (Азопирам)",
				widthClass: "min-w-[125px]",
				render: (day) =>
					editingDayId === day.id ? (
						<div className="flex flex-col gap-1">
							<DenteInput
								type="number"
								value={editFormData.psoSampleCount ?? day.psoSampleCount}
								onChange={(e) => upd("psoSampleCount", Number(e.target.value))}
								className="h-8 text-xs w-16"
								aria-label="Выборка проб"
							/>
							<DenteBadge tone="success">Азопирам отр.</DenteBadge>
						</div>
					) : day.isWorkingDay ? (
						<div className="space-y-0.5">
							<DenteBadge tone="success">{day.psoSampleCount} проб (Отр.)</DenteBadge>
							<div className="text-[11px] text-[var(--ink-muted)]">{day.psoDetergent}</div>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "autoclave",
				header: "Автоклавирование",
				widthClass: "min-w-[140px]",
				render: (day) =>
					editingDayId === day.id ? (
						<div className="flex flex-col gap-1">
							<DenteInput
								type="number"
								value={editFormData.autoclaveCyclesCount ?? day.autoclaveCyclesCount}
								onChange={(e) => upd("autoclaveCyclesCount", Number(e.target.value))}
								className="h-8 text-xs w-16"
								aria-label="Циклов автоклава"
							/>
							<span className="text-[11px] text-[var(--ink-muted)]">134°C / 5 точек ОК</span>
						</div>
					) : day.isWorkingDay ? (
						<div>
							<strong>{day.autoclaveCyclesCount}</strong> циклов
							<div className="text-xs text-[var(--ink-muted)]">134°C (5 точек ОК)</div>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">Консервация</span>
					),
			},
			{
				key: "uv",
				header: "Рециркуляторы",
				widthClass: "min-w-[110px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="number"
							step="0.5"
							value={editFormData.recirculatorOperatingHours ?? day.recirculatorOperatingHours}
							onChange={(e) => upd("recirculatorOperatingHours", Number(e.target.value))}
							className="h-8 text-xs w-20"
						/>
					) : day.isWorkingDay ? (
						<span>{day.recirculatorOperatingHours} ч</span>
					) : (
						<span className="text-[var(--ink-muted)]">0 ч</span>
					),
			},
			{
				key: "cleaning",
				header: "Уборка",
				widthClass: "min-w-[130px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="text"
							value={editFormData.cleaningTypeRu ?? day.cleaningTypeRu}
							onChange={(e) => upd("cleaningTypeRu", e.target.value)}
							className="h-8 text-xs"
						/>
					) : (
						<div className="space-y-0.5">
							<div className="text-xs">{day.cleaningTypeRu}</div>
							{day.isGeneralCleaningDay && <DenteBadge tone="accent">Генеральная</DenteBadge>}
						</div>
					),
			},
			{
				key: "status",
				header: "Статус",
				widthClass: "min-w-[105px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteBadge tone="success" icon={<Check strokeWidth={1.75} />}>
							Норма
						</DenteBadge>
					) : day.sanpinCompliance100 ? (
						<DenteBadge tone="success" icon={<Check strokeWidth={1.75} />}>
							100% Норма
						</DenteBadge>
					) : (
						<DenteBadge tone="danger">Замечание</DenteBadge>
					),
			},
			{
				key: "stamp",
				header: "Штамп ЭЦП",
				widthClass: "min-w-[125px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="text"
							value={editFormData.nurseFullName ?? day.nurseFullName}
							onChange={(e) => upd("nurseFullName", e.target.value)}
							className="h-8 text-xs"
						/>
					) : (
						<div>
							<div className="text-xs font-semibold">{day.nurseFullName}</div>
							<div
								className="text-[11px] font-mono text-[var(--ink-muted)] truncate max-w-[110px]"
								title={day.electronicStampHash}
							>
								{day.electronicStampHash.slice(0, 18)}...
							</div>
						</div>
					),
			},
			{
				key: "actions",
				header: "Действия",
				align: "center",
				widthClass: "min-w-[90px]",
				render: (day) => {
					if (editingDayId === day.id) {
						return (
							<div className="flex gap-1 justify-center">
								<DenteButton
									type="button"
									variant="primary"
									size="sm"
									onClick={() => onSaveEditing(day.id)}
									leftIcon={<Check strokeWidth={1.75} />}
									title="Сохранить"
									aria-label="Сохранить"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onCancelEditing}
									leftIcon={<X strokeWidth={1.75} />}
									title="Отмена"
									aria-label="Отмена"
								/>
							</div>
						);
					}
					if (pendingDeleteDayId === day.id) {
						return (
							<div className="flex items-center gap-1 justify-center">
								<span className="text-xs text-[var(--bad-fg)] font-semibold">Удалить?</span>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={() => onConfirmDeleteDay(day.id)}
								>
									Да
								</DenteButton>
								<DenteButton type="button" variant="secondary" size="sm" onClick={onCancelDeleteDay}>
									Нет
								</DenteButton>
							</div>
						);
					}
					return (
						<div className="flex gap-1 justify-center">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onStartEditing(day)}
								leftIcon={<Edit3 className="text-[var(--primary)]" strokeWidth={1.75} />}
								title="Редактировать смену"
								aria-label="Редактировать смену"
							/>
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								onClick={() => onRequestDeleteDay(day.id)}
								leftIcon={<Trash2 strokeWidth={1.75} />}
								title="Удалить смену (с подтверждением)"
								aria-label="Удалить смену"
							/>
						</div>
					);
				},
			},
		];
	}, [
		editingDayId,
		editFormData,
		setEditFormData,
		onStartEditing,
		onSaveEditing,
		onCancelEditing,
		onRequestDeleteDay,
		onConfirmDeleteDay,
		onCancelDeleteDay,
		pendingDeleteDayId,
	]);

	return (
		<DenteVirtualTable
			rows={filteredDays}
			columns={columns}
			getRowKey={(day) => day.id}
			rowHeightPx={62}
			containerHeightPx={460}
			ariaLabel="Ведомость реестров за период"
			emptyState={
				<DenteEmptyState
					title="Записи не найдены"
					description="Нажмите «Заполнить все журналы стерилизации за период» для расчета."
				/>
			}
		/>
	);
}

export { RetroactiveDisplayRow } from "./retroactive/RetroactiveDisplayRow";
export { RetroactiveEditingRow } from "./retroactive/RetroactiveEditingRow";
