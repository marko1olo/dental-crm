import React from "react";
import type { Appointment, Patient } from "@dental/shared";
import {
	CalendarPlus,
	ClipboardList,
	CreditCard,
	FileText,
	HeartPulse,
	UserMinus,
} from "lucide-react";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

interface GridAppointmentHudClinicalActionsProps {
	appointment: Appointment;
	patObj?: Patient | null | undefined;
	pName: string;
	onMouseLeave: () => void;
	onFreeSlotToWaitlist?: ((appt: Appointment) => void) | undefined;
}

export function GridAppointmentHudClinicalActions({
	appointment: a,
	patObj,
	pName,
	onMouseLeave,
	onFreeSlotToWaitlist,
}: GridAppointmentHudClinicalActionsProps) {
	return (
		<div
			className="pt-2 border-t border-[var(--line)] space-y-1.5"
			data-testid={`clinical-micro-hud-${a.id}`}
		>
			<div className="text-[11px] font-semibold text-[var(--ink-muted)] flex items-center justify-between">
				<span>Клинические действия</span>
			</div>
			<div className="grid grid-cols-3 gap-1">
				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-emr-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (patObj?.id) {
							usePatientStore.getState().setSelectedPatientId(patObj.id);
						}
						useAppStore.getState().setCurrentView("visit");
						showToast(`Медицинская карта: ${pName}`, "info");
					}}
					title="Открыть медицинскую карту пациента"
					leftIcon={<FileText />}
					className="px-1.5 text-[11px]"
				>
					Медкарта
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-rebook-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (patObj?.id) {
							usePatientStore.getState().setSelectedPatientId(patObj.id);
						}
						useAppStore.getState().setCurrentView("schedule");
						showToast(`Запланировать визит для ${pName}`, "info");
					}}
					title="Запланировать следующее посещение"
					leftIcon={<CalendarPlus />}
					className="px-1.5 text-[11px]"
				>
					Запись +
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-health-questionnaire-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (patObj?.id) {
							usePatientStore.getState().setSelectedPatientId(patObj.id);
						}
						useAppStore.getState().setCurrentView("visit");
						navigateClinicHash({
							view: "visit",
							subTab: "anamnesis",
							patientId: patObj?.id,
							preserveParams: true,
						});
						showToast(`Анкета здоровья: ${pName}`, "info");
					}}
					title="Заполнить анкету здоровья / соматический анамнез"
					leftIcon={<HeartPulse />}
					className="px-1.5 text-[11px]"
				>
					Анкета
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-treatment-plan-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (patObj?.id) {
							usePatientStore.getState().setSelectedPatientId(patObj.id);
						}
						useAppStore.getState().setCurrentView("pipeline");
						navigateClinicHash({
							view: "pipeline",
							patientId: patObj?.id,
							preserveParams: true,
						});
						showToast(`Планы лечения: ${pName}`, "info");
					}}
					title="Открыть планы лечения и сметы"
					leftIcon={<ClipboardList />}
					className="px-1.5 text-[11px]"
				>
					План
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-checkout-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (patObj?.id) {
							usePatientStore.getState().setSelectedPatientId(patObj.id);
						}
						useAppStore.getState().setCurrentView("finance");
						showToast(`Результат посещения и касса: ${pName}`, "info");
					}}
					title="Результат посещения и кассовый расчёт"
					leftIcon={<CreditCard />}
					className="px-1.5 text-[11px]"
				>
					Результат
				</DenteButton>

				<DenteButton
					variant="secondary"
					size="sm"
					data-testid={`hud-action-waitlist-${a.id}`}
					onClick={(e) => {
						e.stopPropagation();
						onMouseLeave();
						if (onFreeSlotToWaitlist) {
							onFreeSlotToWaitlist(a);
						} else {
							showToast("Слот перенесён в лист ожидания", "info");
						}
					}}
					title="Перенести запись в лист ожидания"
					leftIcon={<UserMinus />}
					className="px-1.5 text-[11px]"
				>
					Отложить
				</DenteButton>
			</div>
		</div>
	);
}
