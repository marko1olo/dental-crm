import React from "react";
import { Zap, AlertTriangle } from "lucide-react";
import { formatPatientDisplayFio } from "../appointmentCardHelpers";
import { usePatientStore } from "../../../store/patientStore";
import { useAppStore } from "../../../store/appStore";
import { showToast } from "../../GlobalToast";
import type { AppointmentPatientSummaryProps } from "./appointmentCardTypes";
import { isPlainRecord } from "../../../utils/typeGuards";

export const AppointmentPatientSummary: React.FC<AppointmentPatientSummaryProps> = ({
	appointment: a,
	pName,
	aStart,
	aEnd,
	isCito,
	durationMin,
	patientAgeLabel,
	patObj,
}) => {
	const handlePatientClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (a.patientId) {
			usePatientStore.getState().setSelectedPatientId(a.patientId);
			useAppStore.getState().setCurrentView("patients");
			showToast(`Карта пациента: ${pName}`, "info");
		}
	};

	const rawAllergies = isPlainRecord(patObj) ? patObj.allergies : undefined;
	const allergyText = Array.isArray(rawAllergies)
		? rawAllergies.filter((x): x is string => typeof x === "string").join(", ")
		: typeof rawAllergies === "string"
			? rawAllergies
			: "";
	const hasAllergy = Boolean(allergyText.trim().length > 0);

	return (
		<div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
			{/* Time: clear start time as primary anchor, leaving room for patient name */}
			<span
				className="font-bold text-xs text-[var(--ink)] font-mono shrink-0 whitespace-nowrap"
				title={`Время приёма: ${aStart}–${aEnd}`}
			>
				{aStart}
			</span>

			{/* Duration Badge for long visits (>= 60 min, e.g. 1 час, 2ч, 3ч) */}
			{durationMin >= 60 && (
				<span
					className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line-strong)] text-[var(--ink)] shrink-0 font-mono select-none"
					title={`Продолжительность: ${durationMin >= 120 ? `${Math.floor(durationMin / 60)} ч ${durationMin % 60 ? `${durationMin % 60} мин` : ""}`.trim() : `${durationMin} мин`}`}
					data-testid={`appointment-duration-badge-${a.id}`}
				>
					{durationMin >= 120
						? `${Math.floor(durationMin / 60)} ч${durationMin % 60 ? ` ${durationMin % 60}м` : ""}`
						: `${durationMin} мин`}
				</span>
			)}

			{/* CITO / Urgent Pain Alert */}
			{isCito && (
				<span className="inline-flex rounded bg-[var(--paper)] shrink-0">
					<span
						className="text-[9px] px-1 py-0.5 rounded bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] font-black shrink-0 flex items-center gap-0.5"
						title="Срочный приём (острая боль)"
						data-testid="appointment-cito-overbooking-badge"
					>
						<Zap size={9} className="text-current fill-current shrink-0" />
						<span>Срочно</span>
					</span>
				</span>
			)}

			{/* Patient FIO & Age */}
			<div
				className="flex items-center gap-1 min-w-0 flex-1 truncate hover:underline cursor-pointer tracking-tight"
				title={`Пациент: ${pName}${patientAgeLabel ? ` (${patientAgeLabel})` : ""}. Нажмите для перехода в карточку`}
				onClick={handlePatientClick}
			>
				<span className="font-bold text-[13px] text-[var(--ink)] truncate min-w-0">
					{formatPatientDisplayFio(pName)}
				</span>
				{patientAgeLabel && durationMin >= 60 && (
					<span className="text-[11px] text-[var(--muted)] font-normal shrink-0 whitespace-nowrap">
						· {patientAgeLabel}
					</span>
				)}
			</div>

			{/* Allergy Pill Warning */}
			{hasAllergy && (
				<span className="hidden sm:inline-flex rounded bg-[var(--paper)] shrink-0">
					<span
						className="text-[9px] font-bold px-1 py-0.5 rounded bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] shrink-0 inline-flex items-center gap-0.5"
						title={`Аллергия у пациента: ${allergyText}`}
					>
						<AlertTriangle size={9} className="text-current shrink-0" />
						<span className="truncate max-w-[80px]">Аллергия</span>
					</span>
				</span>
			)}
		</div>
	);
};
