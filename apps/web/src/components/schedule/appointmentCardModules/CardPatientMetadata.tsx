import React from "react";
import type { Appointment } from "@dental/shared";
import { showToast } from "../../GlobalToast";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { formatPatientDisplayFio } from "./AppointmentCardTeethList";

export interface CardPatientMetadataProps {
	patientName: string;
	patientId?: string | null | undefined;
	doctorName?: string | null | undefined;
	chairName?: string | null | undefined;
	appointment: Appointment;
	sizeVariant?: "micro" | "two-line" | "expanded" | undefined;
	onOpenVisit?: (() => void) | null | undefined;
	openAppointmentEditor: (appt: Appointment) => void;
	setIsMobileSheetOpen: (open: boolean) => void;
}

export function CardPatientMetadata({
	patientName,
	patientId,
	doctorName,
	chairName,
	appointment,
	sizeVariant = "expanded",
	onOpenVisit,
	openAppointmentEditor,
	setIsMobileSheetOpen,
}: CardPatientMetadataProps) {
	const handleDoubleClick = (e: React.MouseEvent) => {
		e.stopPropagation();
		const pid = patientId || appointment?.patientId;
		if (pid) {
			usePatientStore.getState().setSelectedPatientId(pid);
			navigateClinicHash({ view: "visit", patientId: pid, preserveParams: true });
			if (onOpenVisit) {
				onOpenVisit();
			} else {
				useAppStore.getState().setCurrentView("visit");
			}
			showToast(`Открыта карта приёма: ${patientName}`, "info");
		} else {
			openAppointmentEditor(appointment);
		}
	};

	const handleClick = (e: React.MouseEvent) => {
		if (typeof window !== "undefined" && window.innerWidth < 768) {
			e.stopPropagation();
			setIsMobileSheetOpen(true);
		}
	};

	const titleInfo = `Пациент: ${patientName}${doctorName ? ` · Врач: ${doctorName}` : ""}${chairName ? ` · Кресло: ${chairName}` : ""}`;

	if (sizeVariant === "micro") {
		return (
			<h3
				className="text-xs font-bold truncate shrink-0 max-w-[140px] sm:max-w-[180px] text-[var(--ink)] hover:text-[var(--teal-text)] transition-colors cursor-pointer m-0 p-0"
				title={titleInfo}
				onDoubleClick={handleDoubleClick}
				onClick={handleClick}
			>
				<span className="truncate block">
					{formatPatientDisplayFio(patientName)}
				</span>
			</h3>
		);
	}

	if (sizeVariant === "two-line") {
		return (
			<h3
				className="text-xs sm:text-sm font-bold truncate min-w-0 leading-snug cursor-pointer hover:text-[var(--teal-text)] transition-colors m-0 p-0 text-[var(--ink)]"
				title={titleInfo}
				onDoubleClick={handleDoubleClick}
				onClick={handleClick}
			>
				<span className="truncate block min-w-0 max-w-full">
					{formatPatientDisplayFio(patientName)}
				</span>
			</h3>
		);
	}

	return (
		<h3
			className="text-base font-semibold truncate min-w-0 max-w-full leading-snug cursor-pointer hover:text-[var(--teal-text)] transition-colors text-[var(--ink)]"
			title={titleInfo}
			onDoubleClick={handleDoubleClick}
			onClick={handleClick}
		>
			<span className="truncate block min-w-0 max-w-full">
				{formatPatientDisplayFio(patientName)}
			</span>
		</h3>
	);
}
