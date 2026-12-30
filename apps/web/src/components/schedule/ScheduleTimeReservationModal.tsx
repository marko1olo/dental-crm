import React, { useCallback, useEffect, useState } from "react";
import { Lock, Trash2, Clock } from "lucide-react";
import {
	extractWallTimePartsInTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	createScheduleTimeReservation,
	deleteScheduleTimeReservation,
	fetchScheduleTimeReservations,
} from "../../services/scheduleApi";
import { fromDateTimeLocalValue } from "../../utils/dateTimeUtils";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { showToast } from "../GlobalToast";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import {
	DenteButton,
	DenteDateInput,
	DenteInput,
	DenteSelect,
	ResponsiveModalSurface,
} from "../ui";

export type ScheduleTimeReservationItem = {
	id: string;
	organizationId: string;
	chairName: string;
	reservationType: "lunch" | "maintenance" | "meeting" | "sanitation" | "other" | string;
	startTime: string;
	endTime: string;
	bookingLocked: boolean;
	hatchingStyle: "diagonal_red" | "diagonal_amber" | "diagonal_slate" | string;
	note: string;
	createdAt: string;
};

export interface ScheduleTimeReservationModalProps {
	isOpen: boolean;
	onClose: () => void;
	defaultDateKey?: string | undefined;
	chairs?: readonly { id: string; name: string }[] | undefined;
	defaultChairName?: string | undefined;
	timezone?: string | undefined;
}

type ReservationPreset = {
	id: "lunch" | "meeting" | "maintenance" | "sanitation";
	label: string;
	defaultNote: string;
	hatchingStyle: "diagonal_amber" | "diagonal_slate" | "diagonal_red";
};

const RESERVATION_PRESETS: readonly ReservationPreset[] = [
	{
		id: "lunch",
		label: "Обед",
		defaultNote: "Обеденный перерыв",
		hatchingStyle: "diagonal_amber",
	},
	{
		id: "meeting",
		label: "Планёрка",
		defaultNote: "Утренняя планёрка врачей",
		hatchingStyle: "diagonal_slate",
	},
	{
		id: "maintenance",
		label: "Ремонт кресла",
		defaultNote: "Техобслуживание кресла",
		hatchingStyle: "diagonal_red",
	},
	{
		id: "sanitation",
		label: "Санобработка",
		defaultNote: "Дезинфекция и кварцевание",
		hatchingStyle: "diagonal_amber",
	},
];

function addMinutesToTimeStr(hm: string, deltaMinutes: number): string {
	const [hStr, mStr] = hm.split(":");
	const h = parseStrictFiniteNumber(hStr) ?? 9;
	const m = parseStrictFiniteNumber(mStr) ?? 0;
	const total = Math.max(0, Math.min(23 * 60 + 59, Math.trunc(h) * 60 + Math.trunc(m) + deltaMinutes));
	return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function formatReservationTimeRange(
	startTime: string,
	endTime: string,
	timezone?: string,
): string {
	const extractHm = (iso: string) => {
		const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso.trim());
		if (hasOffset) {
			const parts = extractWallTimePartsInTimeZone(iso, timezone);
			if (parts) return parts.hm;
		}
		const match = iso.match(/T(\d{2}:\d{2})/);
		if (match?.[1]) return match[1];
		const parts = extractWallTimePartsInTimeZone(iso, timezone);
		return parts ? parts.hm : iso.slice(0, 5);
	};
	return `${extractHm(startTime)} – ${extractHm(endTime)}`;
}

export function ScheduleTimeReservationModal({
	isOpen,
	onClose,
	defaultDateKey,
	chairs = [],
	defaultChairName,
	timezone,
}: ScheduleTimeReservationModalProps) {
	const initialDate = defaultDateKey && /^\d{4}-\d{2}-\d{2}$/.test(defaultDateKey)
		? defaultDateKey
		: todayDateKeyInTimeZone(timezone);

	const [reservationType, setReservationType] = useState<ReservationPreset["id"]>("lunch");
	const [hatchingStyle, setHatchingStyle] = useState<ReservationPreset["hatchingStyle"]>("diagonal_amber");
	const [note, setNote] = useState<string>("Обеденный перерыв");
	const [dateKey, setDateKey] = useState<string>(initialDate);
	const [startTime, setStartTime] = useState<string>("13:00");
	const [endTime, setEndTime] = useState<string>("14:00");
	const [chairName, setChairName] = useState<string>(defaultChairName || "Все кресла");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [isLoadingList, setIsLoadingList] = useState(false);
	const [dayReservations, setDayReservations] = useState<ScheduleTimeReservationItem[]>([]);
	const [errorText, setErrorText] = useState<string | null>(null);

	const resetDraft = useCallback(() => {
		setReservationType("lunch");
		setHatchingStyle("diagonal_amber");
		setNote("Обеденный перерыв");
		setDateKey(
			defaultDateKey && /^\d{4}-\d{2}-\d{2}$/.test(defaultDateKey)
				? defaultDateKey
				: todayDateKeyInTimeZone(timezone),
		);
		setStartTime("13:00");
		setEndTime("14:00");
		setChairName(defaultChairName || "Все кресла");
		setErrorText(null);
	}, [defaultChairName, defaultDateKey, timezone]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [onClose, resetDraft]);

	const fetchReservationsForDate = useCallback(async (targetDate: string) => {
		if (typeof window === "undefined" || typeof globalThis.fetch !== "function") return;
		setIsLoadingList(true);
		try {
			const list = await fetchScheduleTimeReservations(targetDate);
			setDayReservations(list);
		} catch (err) {
			clientLogger.warn("ScheduleTimeReservationModal fetch failed", {
				error: String(err),
			});
			setDayReservations([]);
		} finally {
			setIsLoadingList(false);
		}
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		resetDraft();
	}, [isOpen, resetDraft]);

	useEffect(() => {
		if (!isOpen) return;
		void fetchReservationsForDate(dateKey);
	}, [isOpen, dateKey, fetchReservationsForDate]);

	if (!isOpen) return null;

	const handleSelectPreset = (preset: ReservationPreset) => {
		setReservationType(preset.id);
		setHatchingStyle(preset.hatchingStyle);
		setNote(preset.defaultNote);
		setErrorText(null);
	};

	const handleApplyDuration = (minutes: number) => {
		setEndTime(addMinutesToTimeStr(startTime, minutes));
		setErrorText(null);
	};

	const handleSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const normalizedNote = note.trim() || "Технологический резерв";
		if (endTime <= startTime) {
			setErrorText("Время окончания должно быть позже начала.");
			return;
		}
		setIsSubmitting(true);
		setErrorText(null);
		try {
			const created = await createScheduleTimeReservation({
				chairName: chairName.trim() || "Все кресла",
				reservationType,
				startTime: timezone
					? fromDateTimeLocalValue(`${dateKey}T${startTime}`, timezone)
					: `${dateKey}T${startTime}:00`,
				endTime: timezone
					? fromDateTimeLocalValue(`${dateKey}T${endTime}`, timezone)
					: `${dateKey}T${endTime}:00`,
				bookingLocked: true,
				hatchingStyle,
				note: normalizedNote,
			});
			if (created) {
				setDayReservations((prev) => [...prev, created]);
			}
			showToast(`Резерв «${normalizedNote}» добавлен в сетку`, "success");
			emitClinicEvent("schedule:reservations-updated");
			await fetchReservationsForDate(dateKey);
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось сохранить резерв";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleDeleteReservation = async (id: string) => {
		setDeletingId(id);
		try {
			await deleteScheduleTimeReservation(id);
			showToast("Резерв времени снят", "info");
			setDayReservations((prev) => prev.filter((item) => item.id !== id));
			emitClinicEvent("schedule:reservations-updated");
		} catch (err) {
			clientLogger.warn("ScheduleTimeReservationModal delete failed", {
				id,
				error: String(err),
			});
			showToast(
				err instanceof Error ? err.message : "Не удалось снять резерв времени",
				"error",
			);
		} finally {
			setDeletingId(null);
		}
	};

	const chairOptions = [
		{ value: "Все кресла", label: "Все кресла" },
		...chairs.map((c) => ({ value: c.name, label: c.name })),
	];

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Резерв времени"
			size="md"
			testId="schedule-time-reservation-modal"
			footer={
				<>
					<DenteButton variant="secondary" size="md" onClick={handleClose}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						loading={isSubmitting}
						leftIcon={<Lock className="w-4 h-4 shrink-0" aria-hidden="true" />}
						onClick={() => void handleSubmit()}
						data-testid="submit-time-reservation-btn"
					>
						{isSubmitting ? "Сохранение..." : "Забронировать время"}
					</DenteButton>
				</>
			}
		>
			<form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
				<div className="space-y-2">
					<div className="flex flex-wrap gap-1.5" role="group" aria-label="Быстрый выбор причины">
						{RESERVATION_PRESETS.map((preset) => {
							const isSelected = reservationType === preset.id;
							return (
								<DenteButton
									key={preset.id}
									type="button"
									variant={isSelected ? "secondary" : "ghost"}
									size="sm"
									onClick={() => handleSelectPreset(preset)}
									className={
										isSelected
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)]/40"
											: "border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
									}
									data-testid={`time-reservation-preset-${preset.id}`}
								>
									{preset.label}
								</DenteButton>
							);
						})}
					</div>
					<DenteInput
						id="time-reservation-note-input"
						label="Причина"
						value={note}
						onChange={(e) => {
							setNote(e.target.value);
							setErrorText(null);
						}}
						placeholder="Например: Обед, Планёрка, Ремонт кресла"
						maxLength={300}
						data-testid="time-reservation-note-input"
					/>
				</div>

				<div className="space-y-2">
					<div className="flex items-center justify-between gap-2">
						<span className="text-sm font-medium text-[var(--ink)] flex items-center gap-1.5">
							<Clock className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
							<span>Время</span>
						</span>
						<div className="flex items-center gap-1">
							{[30, 60, 120].map((mins) => (
								<DenteButton
									key={mins}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => handleApplyDuration(mins)}
									className="tabular-nums"
								>
									{mins === 30 ? "30 мин" : mins === 60 ? "1 ч" : "2 ч"}
								</DenteButton>
							))}
						</div>
					</div>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						<DenteDateInput
							mode="date"
							value={dateKey}
							onChange={setDateKey}
							clinicTimezone={timezone}
							aria-label="Дата резерва"
							data-testid="time-reservation-date-input"
						/>
						<DenteDateInput
							mode="time"
							value={startTime}
							onChange={setStartTime}
							clinicTimezone={timezone}
							aria-label="Время начала"
							data-testid="time-reservation-start-input"
						/>
						<DenteDateInput
							mode="time"
							value={endTime}
							onChange={setEndTime}
							clinicTimezone={timezone}
							aria-label="Время окончания"
							data-testid="time-reservation-end-input"
						/>
					</div>

					{chairs.length > 0 && (
						<div className="pt-1">
							<DenteSelect
								id="time-reservation-chair-select"
								label="Кресло"
								value={chairName}
								onChange={setChairName}
								options={chairOptions}
								testId="time-reservation-chair-select"
							/>
						</div>
					)}
				</div>

				{errorText && (
					<div
						className="px-3 py-2 rounded-lg text-xs font-medium bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger)]/20"
						role="alert"
					>
						{errorText}
					</div>
				)}

				<div className="pt-2 border-t border-[var(--line)] space-y-2">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Активные резервы на {dateKey}</span>
						<span className="tabular-nums font-medium">{dayReservations.length}</span>
					</div>

					{isLoadingList ? (
						<div className="h-10 rounded-lg animate-pulse bg-[var(--paper-soft)]" />
					) : dayReservations.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-2">
							На выбранный день технологических резервов нет.
						</div>
					) : (
						<div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
							{dayReservations.map((item) => (
								<div
									key={item.id}
									className="px-3 py-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 text-xs"
									data-testid={`time-reservation-row-${item.id}`}
								>
									<div className="min-w-0 flex-1">
										<div className="font-medium text-[var(--ink)] truncate">{item.note}</div>
										<div className="text-[var(--ink-muted)] tabular-nums">
											{formatReservationTimeRange(item.startTime, item.endTime, timezone)} · {item.chairName}
										</div>
									</div>
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										loading={deletingId === item.id}
										leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
										onClick={() => void handleDeleteReservation(item.id)}
										aria-label={`Удалить резерв ${item.note}`}
										data-testid={`delete-time-reservation-${item.id}`}
									>
										Снять
									</DenteButton>
								</div>
							))}
						</div>
					)}
				</div>
			</form>
		</ResponsiveModalSurface>
	);
}
