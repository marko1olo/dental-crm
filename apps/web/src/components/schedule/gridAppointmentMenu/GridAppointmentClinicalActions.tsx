import React from "react";
import { ClipboardList, FastForward, FileText, HeartPulse } from "lucide-react";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import {
	createSmartSequentialAppointment,
	detectRecommendedProtocol,
} from "../smartSequentialVisitsEngine";

interface Props {
	appointment: Appointment;
	pName: string;
	patObj?: Patient | { id?: string | null | undefined; [key: string]: unknown } | null | undefined;
	dashboard: Dashboard;
	onCloseMenu: () => void;
}

export const GridAppointmentClinicalActions: React.FC<Props> = ({
	appointment: a,
	pName,
	patObj,
	dashboard,
	onCloseMenu,
}) => {
	const handleOpenView = (
		view: "visit" | "patients" | "pipeline",
		subTab: string | undefined,
		toastMsg: string,
	) => {
		onCloseMenu();
		const pid = patObj?.id || a.patientId || undefined;
		if (pid) {
			usePatientStore.getState().setSelectedPatientId(pid);
		}
		useAppStore.getState().setCurrentView(view);
		navigateClinicHash({
			view,
			...(subTab ? { subTab } : {}),
			...(pid ? { patientId: pid } : {}),
			preserveParams: true,
		});
		showToast(toastMsg, "info");
	};

	const handleNextStage = () => {
		onCloseMenu();
		if (!a.patientId) {
			showToast("Невозможно запланировать этап: у приёма не указан пациент", "warning");
			return;
		}
		const recKey = detectRecommendedProtocol({
			diagnosisMkb10: a.diagnosisMkb10 ?? null,
			reason: a.reason ?? null,
			clinicalStage: a.clinicalStage ?? null,
			toothNumber: a.toothNumber ?? null,
		});
		const allAppts = dashboard?.appointments || [];
		const clinicTimezone = dashboard?.clinicSettings?.profile?.timezone ?? null;
		void createSmartSequentialAppointment({
			parentAppointment: {
				...a,
				patientId: a.patientId,
			},
			protocolKey: recKey,
			existingAppointments: allAppts,
			timezone: clinicTimezone,
			onSuccess: (createdAppointment) => {
				const latest = useAppStore.getState();
				if (latest.dashboard) {
					const prevList = latest.dashboard.appointments ?? [];
					if (!prevList.some((item) => item.id === createdAppointment.id)) {
						latest.setDashboard({
							...latest.dashboard,
							appointments: [...prevList, createdAppointment],
						});
					}
				}
			},
		});
	};

	return (
		<div className="space-y-0.5 pb-1 border-b border-[var(--line)]" data-testid={`menu-clinical-hud-${a.id}`}>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
				Клинические действия
			</div>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => handleOpenView("visit", undefined, `Медицинская карта: ${pName}`)}
				className="justify-start text-[var(--ink)] font-semibold"
				title="Открыть медицинскую карту пациента"
				data-testid={`menu-emr-btn-${a.id}`}
				leftIcon={<FileText />}
			>
				Медицинская карта
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => handleOpenView("visit", "anamnesis", `Анкета здоровья: ${pName}`)}
				className="justify-start text-[var(--ink)]"
				title="Заполнить анкету здоровья / соматический анамнез"
				data-testid={`menu-anamnesis-btn-${a.id}`}
				leftIcon={<HeartPulse />}
			>
				Анкета здоровья
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				onClick={() => handleOpenView("pipeline", undefined, `Планы лечения: ${pName}`)}
				className="justify-start text-[var(--ink)]"
				title="Открыть планы лечения"
				data-testid={`menu-plans-btn-${a.id}`}
				leftIcon={<ClipboardList />}
			>
				Планы лечения
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				fullWidth
				onClick={handleNextStage}
				className="justify-between bg-[var(--primary-soft)] border-[var(--primary)]/30 text-[var(--primary-text)] mt-0.5"
				title="Запланировать следующий этап лечения (с авто-подбором даты)"
				data-testid={`menu-next-stage-btn-${a.id}`}
				leftIcon={<FastForward />}
			>
				<span>+ След. этап лечения</span>
			</DenteButton>
		</div>
	);
};
