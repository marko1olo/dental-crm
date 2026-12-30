import React, { useEffect, useState } from "react";
import { Calendar, Send, X } from "lucide-react";
import type { PatientAppointment } from "../patientCabinetEngine";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteDateInput } from "../../../ui/DenteDateInput";
import { DenteSelect } from "../../../ui/DenteSelect";
import { DenteTextarea } from "../../../ui/DenteTextarea";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { build24hTimeOptions } from "../../../ui/timeOptions";
import { useAppStore } from "../../../../store/appStore";

function formatRescheduleDateRu(dateIso: string, clinicTimezone?: string | null): string {
	const raw = dateIso.trim();
	if (!raw) return "—";
	const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
	if (ymd) {
		return `${ymd[3]}.${ymd[2]}.${ymd[1]}`;
	}
	const parsed = new Date(raw);
	if (Number.isNaN(parsed.getTime())) return raw;
	const candidate = typeof clinicTimezone === "string" ? clinicTimezone.trim() : "";
	const tz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	const parts = getClinicWallClockParts(parsed, tz);
	return `${String(parts.day).padStart(2, "0")}.${String(parts.month).padStart(2, "0")}.${parts.year}`;
}

function formatRescheduleDoctor(doctorName: string): string {
	return doctorName.trim().replace(/^(?:Д-р\.?|Доктор|Врач)\s+/i, "");
}

function formatRescheduleRoom(roomNumber: string): string {
	return roomNumber
		.trim()
		.replace(/\s*\(([^)]+)\)\s*/g, ", $1")
		.replace(/,\s*,+/g, ", ")
		.replace(/^,\s*|\s*,\s*$/g, "");
}

export interface RescheduleSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly appointment: PatientAppointment | null;
	readonly onSubmit: (request: {
		appointmentId: string;
		newDate: string;
		newTime: string;
		reason: string;
	}) => void;
}

export const RescheduleSheet: React.FC<RescheduleSheetProps> = ({
	isOpen,
	onClose,
	appointment,
	onSubmit,
}) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const [newDate, setNewDate] = useState("");
	const [newTime, setNewTime] = useState("");
	const [reason, setReason] = useState("");

	const resetDraft = () => {
		setNewDate("");
		setNewTime("");
		setReason("");
	};

	const handleClose = () => {
		resetDraft();
		onClose();
	};

	useEffect(() => {
		if (!isOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				setNewDate("");
				setNewTime("");
				setReason("");
				onClose();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [isOpen, onClose]);

	if (!isOpen || !appointment) return null;

	const handleSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		onSubmit({
			appointmentId: appointment.id,
			newDate,
			newTime,
			reason,
		});
		handleClose();
	};

	return (
		<div
			className="pc-sheet-overlay"
			onClick={handleClose}
			role="dialog"
			aria-modal="true"
			aria-label="Запрос на перенос записи"
		>
			<div
				className="pc-sheet-window"
				onClick={(e) => e.stopPropagation()}
				style={{ maxWidth: "520px" }}
			>
				{/* Top Drag Handle */}
				<div className="pc-sheet-handle-bar">
					<div className="pc-sheet-handle" />
				</div>

				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
					<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
						<Calendar size={20} style={{ color: "var(--pc-accent-text)" }} />
						<h3 style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 800, color: "var(--pc-text-main)" }}>
							Запрос на перенос записи
						</h3>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						className="pc-close-btn max-[769px]:!min-w-[44px] max-[769px]:!min-h-[44px] !w-9 !h-9 !px-0"
						onClick={handleClose}
						aria-label="Закрыть"
					>
						<X className="w-4 h-4" />
					</DenteButton>
				</div>

				<div style={{ backgroundColor: "var(--pc-surface)", padding: "12px", borderRadius: "8px", border: "1px solid var(--pc-border)" }}>
					<div style={{ fontSize: "0.8125rem", color: "var(--pc-text-muted)" }}>Текущая запись:</div>
					<strong style={{ fontSize: "0.9375rem", display: "block", marginTop: "2px", color: "var(--pc-text-main)" }}>
						{appointment.titleRu}
					</strong>
					<div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[13px] text-[var(--pc-text-muted)]">
						<span className="inline-flex items-center gap-1.5 whitespace-nowrap">
							<Calendar size={13} style={{ color: "var(--pc-accent-text)" }} className="shrink-0" />
							<span>{formatRescheduleDateRu(appointment.dateIso, clinicTimezone)} в {appointment.timeRu}</span>
						</span>
						<span>• Врач: {formatRescheduleDoctor(appointment.doctorName)}</span>
						{appointment.roomNumber ? (
							<span>• {formatRescheduleRoom(appointment.roomNumber)}</span>
						) : null}
					</div>
				</div>

				<form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "8px" }}>
					<DenteDateInput
						id="reschedule-date"
						mode="date"
						label="Желаемая дата"
						value={newDate}
						onChange={setNewDate}
						required
						className="max-[769px]:min-h-[44px] max-[769px]:h-11"
					/>

					<DenteSelect
						id="reschedule-time"
						label="Желаемое время"
						placeholder="Выберите время"
						value={newTime}
						onChange={setNewTime}
						options={build24hTimeOptions(newTime)}
						className="max-[769px]:[&>button]:min-h-[44px] max-[769px]:[&>button]:h-11"
					/>

					<DenteTextarea
						id="reschedule-reason"
						label="Причина переноса или пожелания"
						value={reason}
						onChange={(e) => setReason(e.target.value)}
						rows={3}
						placeholder="Например: задержка на работе, командировка"
					/>

					<div style={{ display: "flex", gap: "8px", marginTop: "4px" }}>
						<DenteButton
							variant="secondary"
							size="lg"
							className="pc-btn-secondary flex-1"
							onClick={handleClose}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="submit"
							variant="primary"
							size="lg"
							className="pc-btn-primary flex-[2]"
							leftIcon={<Send className="w-4 h-4" />}
						>
							Отправить администратору
						</DenteButton>
					</div>
				</form>
			</div>
		</div>
	);
};
