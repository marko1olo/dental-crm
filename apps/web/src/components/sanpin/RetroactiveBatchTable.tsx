import React, { useCallback, useMemo, useState } from "react";
import { parseStrictFiniteNumber } from "@dental/shared";
import { Check, CheckSquare, Edit3, Trash2, X } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCheckbox,
	DenteDateInput,
	DenteEmptyState,
	DenteInput,
	DenteStatusBanner,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import type { RetroactiveDayRecord } from "./retroactiveSanpinEngine";
import {
	evaluateRetroactiveBatchSelection,
	formatIncompleteDaysNotice,
	type RetroactiveConfirmBatchResult,
} from "./retroactive/retroactiveBatchConfirm";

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
	readonly onConfirmSelectedDays?:
		| ((readyDays: readonly RetroactiveDayRecord[]) => Promise<RetroactiveConfirmBatchResult> | RetroactiveConfirmBatchResult)
		| undefined;
	readonly isConfirmingBatch?: boolean | undefined;
	readonly defaultSelectedIds?: readonly string[] | undefined;
}

interface BatchNoticeState {
	readonly tone: "info" | "warning" | "error" | "success";
	readonly message: string;
	readonly firstIncompleteDay?: RetroactiveDayRecord | undefined;
}

function parseNonNegativeInput(raw: string): number {
	const parsed = parseStrictFiniteNumber(raw);
	return parsed !== null && parsed >= 0 ? parsed : 0;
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
	onConfirmSelectedDays,
	isConfirmingBatch = false,
	defaultSelectedIds,
}: RetroactiveBatchTableProps) {
	const [selectedIds, setSelectedIds] = useState<Set<string>>(
		() => new Set(defaultSelectedIds ?? []),
	);
	const [batchNotice, setBatchNotice] = useState<BatchNoticeState | null>(null);

	const draftDays = useMemo(
		() => filteredDays.filter((day) => day.isWorkingDay && !day.isSavedToDb),
		[filteredDays],
	);

	const selectionAudit = useMemo(
		() => evaluateRetroactiveBatchSelection(filteredDays, selectedIds),
		[filteredDays, selectedIds],
	);

	const allDraftsSelected =
		draftDays.length > 0 && draftDays.every((day) => selectedIds.has(day.id));

	const toggleRowSelection = useCallback((dayId: string, checked: boolean) => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (checked) {
				next.add(dayId);
			} else {
				next.delete(dayId);
			}
			return next;
		});
		setBatchNotice(null);
	}, []);

	const toggleSelectAllDrafts = useCallback(() => {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (allDraftsSelected) {
				for (const day of draftDays) next.delete(day.id);
			} else {
				for (const day of draftDays) next.add(day.id);
			}
			return next;
		});
		setBatchNotice(null);
	}, [allDraftsSelected, draftDays]);

	const handleConfirmSelected = useCallback(async () => {
		if (selectionAudit.selectedDraftCount === 0) {
			setBatchNotice({
				tone: "warning",
				message: "Выберите хотя бы одну черновую смену для подтверждения параметров.",
			});
			return;
		}
		if (selectionAudit.readyDays.length === 0) {
			const firstIncomplete = selectionAudit.incompleteEntries[0]?.day;
			setBatchNotice({
				tone: "warning",
				message: formatIncompleteDaysNotice(selectionAudit.incompleteEntries),
				firstIncompleteDay: firstIncomplete,
			});
			return;
		}
		if (!onConfirmSelectedDays) {
			const firstIncomplete = selectionAudit.incompleteEntries[0]?.day;
			setBatchNotice({
				tone: selectionAudit.incompleteEntries.length > 0 ? "warning" : "info",
				message:
					selectionAudit.incompleteEntries.length > 0
						? formatIncompleteDaysNotice(selectionAudit.incompleteEntries)
						: `Готово к подтверждению: ${selectionAudit.readyDays.length} смен.`,
				firstIncompleteDay: firstIncomplete,
			});
			return;
		}

		const result = await onConfirmSelectedDays(selectionAudit.readyDays);
		const insertedSet = new Set(result.insertedDates);
		const incompleteSet = new Set(selectionAudit.incompleteEntries.map((e) => e.day.date));
		setSelectedIds((prev) => {
			const next = new Set(prev);
			for (const day of selectionAudit.readyDays) {
				if (insertedSet.has(day.date)) next.delete(day.id);
			}
			return next;
		});

		const firstIncomplete = selectionAudit.incompleteEntries[0]?.day;
		if (!result.ok) {
			setBatchNotice({
				tone: "error",
				message:
					result.errorMessage ||
					"Не удалось подтвердить выбранные смены — данные остались в черновике. Повторите попытку.",
				firstIncompleteDay: firstIncomplete,
			});
			return;
		}

		const parts: string[] = [];
		if (result.insertedDates.length > 0) {
			parts.push(`Подтверждено смен: ${result.insertedDates.length}`);
		}
		if (result.skippedDates.length > 0) {
			parts.push(`Уже были в журнале: ${result.skippedDates.length}`);
		}
		if (incompleteSet.size > 0) {
			parts.push(formatIncompleteDaysNotice(selectionAudit.incompleteEntries));
		}
		setBatchNotice({
			tone:
				incompleteSet.size > 0 || result.skippedDates.length > 0
					? "warning"
					: "success",
			message: parts.join(". ") || "Смены проверены.",
			firstIncompleteDay: firstIncomplete,
		});
	}, [onConfirmSelectedDays, selectionAudit]);

	const columns = useMemo<readonly DenteVirtualColumn<RetroactiveDayRecord>[]>(() => {
		const upd = <K extends keyof RetroactiveDayRecord>(field: K, val: RetroactiveDayRecord[K]) =>
			setEditFormData((prev) => ({ ...prev, [field]: val }));

		return [
			{
				key: "select",
				header: "Выбор",
				widthClass: "w-12",
				align: "center",
				render: (day) =>
					day.isWorkingDay && !day.isSavedToDb ? (
						<div className="flex items-center justify-center">
							<DenteCheckbox
								checked={selectedIds.has(day.id)}
								onCheckedChange={(checked) => toggleRowSelection(day.id, checked)}
								aria-label={`Выбрать смену ${day.date}`}
								data-testid={`select-autoclave-day-${day.date}`}
							/>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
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
						<DenteDateInput
							mode="date"
							value={editFormData.date || day.date}
							onChange={(val) => upd("date", val)}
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
				header: "Лотков / Приёмов",
				widthClass: "min-w-[115px]",
				render: (day) =>
					editingDayId === day.id ? (
						<div className="flex gap-1">
							<DenteInput
								type="number"
								value={editFormData.traysProcessedCount ?? day.traysProcessedCount}
								onChange={(e) => upd("traysProcessedCount", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-16"
								title="Лотков"
							/>
							<DenteInput
								type="number"
								value={editFormData.visitsCount ?? day.visitsCount}
								onChange={(e) => upd("visitsCount", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-16"
								title="Приёмов"
							/>
						</div>
					) : day.isWorkingDay ? (
						<div>
							<strong>{day.traysProcessedCount}</strong> лотков
							<div className="text-xs text-[var(--ink-muted)]">{day.visitsCount} приёмов</div>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">—</span>
					),
			},
			{
				key: "autoclave",
				header: "Циклы автоклава",
				widthClass: "min-w-[165px]",
				render: (day) =>
					editingDayId === day.id ? (
						<div className="flex flex-wrap gap-1">
							<DenteInput
								type="number"
								value={editFormData.autoclaveCyclesCount ?? day.autoclaveCyclesCount}
								onChange={(e) => upd("autoclaveCyclesCount", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-14"
								aria-label="Циклов автоклава"
								title="Циклов"
							/>
							<DenteInput
								type="number"
								value={editFormData.autoclaveTemperature ?? day.autoclaveTemperature}
								onChange={(e) => upd("autoclaveTemperature", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-16"
								aria-label="Температура, °C"
								title="Температура, °C"
							/>
							<DenteInput
								type="number"
								step="0.05"
								value={editFormData.autoclavePressure ?? day.autoclavePressure}
								onChange={(e) => upd("autoclavePressure", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-16"
								aria-label="Давление, бар"
								title="Давление, бар"
							/>
							<DenteInput
								type="number"
								value={editFormData.autoclaveDuration ?? day.autoclaveDuration}
								onChange={(e) => upd("autoclaveDuration", parseNonNegativeInput(e.target.value))}
								className="h-8 text-xs w-14"
								aria-label="Длительность, мин"
								title="Длительность, мин"
							/>
						</div>
					) : day.isWorkingDay ? (
						<div>
							<strong>{day.autoclaveCyclesCount}</strong> циклов
							<div className="text-xs text-[var(--ink-muted)]">
								{day.autoclaveTemperature > 0 ? `${day.autoclaveTemperature} °C` : "Параметры не заданы"}
								{day.autoclaveTemperature > 0 && day.autoclaveDuration > 0
									? ` · ${day.autoclaveDuration} мин`
									: ""}
							</div>
						</div>
					) : (
						<span className="text-[var(--ink-muted)]">Выходной</span>
					),
			},
			{
				key: "status",
				header: "Статус",
				widthClass: "min-w-[110px]",
				render: (day) =>
					day.isSavedToDb ? (
						<DenteBadge tone="success" icon={<Check strokeWidth={1.75} />}>
							{day.points5Passed ? "Подтверждено" : "Сохранено"}
						</DenteBadge>
					) : day.isWorkingDay ? (
						<DenteBadge tone="neutral">Черновик</DenteBadge>
					) : (
						<DenteBadge tone="neutral">Выходной</DenteBadge>
					),
			},
			{
				key: "nurse",
				header: "Ответственный",
				widthClass: "min-w-[130px]",
				render: (day) =>
					editingDayId === day.id ? (
						<DenteInput
							type="text"
							value={editFormData.nurseFullName ?? day.nurseFullName}
							onChange={(e) => upd("nurseFullName", e.target.value)}
							className="h-8 text-xs"
						/>
					) : (
						<div className="text-xs font-medium">{day.nurseFullName || "—"}</div>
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
									variant="secondary"
									size="sm"
									onClick={() => onSaveEditing(day.id)}
									leftIcon={<Check className="text-[var(--primary-text)]" strokeWidth={1.75} />}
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
								leftIcon={<Edit3 className="text-[var(--primary-text)]" strokeWidth={1.75} />}
								title="Редактировать смену"
								aria-label="Редактировать смену"
							/>
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								onClick={() => onRequestDeleteDay(day.id)}
								leftIcon={<Trash2 strokeWidth={1.75} />}
								title="Удалить смену"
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
		selectedIds,
		toggleRowSelection,
	]);

	return (
		<div className="flex flex-col gap-2.5">
			{draftDays.length > 0 ? (
				<div
					className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
					data-testid="retroactive-batch-confirm-toolbar"
				>
					<div className="flex flex-wrap items-center gap-3 min-w-0">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={toggleSelectAllDrafts}
							data-testid="btn-toggle-select-all-autoclave-drafts"
							className="h-11 min-h-[44px] md:h-9 md:min-h-0 px-2.5 text-sm md:text-xs font-medium whitespace-nowrap"
						>
							{allDraftsSelected
								? "Снять выбор"
								: `Выбрать все черновики (${draftDays.length})`}
						</DenteButton>
						<span className="text-xs text-[var(--ink-muted)] tabular-nums">
							Выбрано: {selectionAudit.selectedDraftCount} · Готово: {selectionAudit.readyDays.length}
							{selectionAudit.incompleteEntries.length > 0 ? (
								<span className="text-[var(--warn-fg)] font-medium">
									{` · Без параметров: ${selectionAudit.incompleteEntries.length}`}
								</span>
							) : null}
						</span>
					</div>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						loading={isConfirmingBatch}
						onClick={() => void handleConfirmSelected()}
						leftIcon={<CheckSquare className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						data-testid="btn-confirm-selected-autoclave-days"
						className="h-11 min-h-[44px] md:h-9 md:min-h-0 px-3.5 rounded-xl md:rounded-lg text-sm font-medium whitespace-nowrap shrink-0"
					>
						Подтвердить выбранные
					</DenteButton>
				</div>
			) : null}

			{batchNotice ? (
				<div data-testid="retroactive-batch-confirm-notice">
					<DenteStatusBanner
						tone={batchNotice.tone}
						message={batchNotice.message}
						action={
							batchNotice.firstIncompleteDay ? (
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										if (batchNotice.firstIncompleteDay) {
											onStartEditing(batchNotice.firstIncompleteDay);
										}
									}}
									data-testid="btn-edit-first-incomplete-autoclave-day"
									className="h-11 min-h-[44px] md:h-8 md:min-h-0 whitespace-nowrap"
								>
									Ввести параметры
								</DenteButton>
							) : undefined
						}
					/>
				</div>
			) : null}

			<DenteVirtualTable
				rows={filteredDays}
				columns={columns}
				getRowKey={(day) => day.id}
				rowHeightPx={62}
				containerHeightPx={460}
				ariaLabel="Ведомость реестров за период"
				emptyState={
					<DenteEmptyState
						title="Смены за период не добавлены"
						description="Выберите период и нажмите «Заполнить журналы стерилизации за период»."
					/>
				}
			/>
		</div>
	);
}
