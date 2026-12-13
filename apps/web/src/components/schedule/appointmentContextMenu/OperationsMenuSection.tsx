import { CreditCard, FileText, Printer } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { printBlankMedicalContract } from "../../patients/blankContractPrint";
import { AppointmentScheduleOpsButtons } from "./AppointmentScheduleOpsButtons";
import type { AppointmentCardContextMenuProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";

interface OpsProps extends AppointmentCardContextMenuProps {
	readonly onClose: () => void;
}

export function OperationsMenuSection({
	appointment,
	dashboard,
	appointmentPatient,
	appointmentPatientName,
	appointmentDoctor,
	repeatAppointment,
	copyAppointmentToBuffer,
	openAppointmentEditor,
	onClose,
}: OpsProps) {
	const onOpenCard = () => {
		onClose();
		if (appointmentPatient?.id)
			usePatientStore.getState().setSelectedPatientId(appointmentPatient.id);
		useAppStore.getState().setCurrentView("patients");
		showToast(`Открыта карта пациента: ${appointmentPatientName}`, "info");
	};

	const onPrintContract = () => {
		onClose();
		void printBlankMedicalContract(appointmentPatient, {
			doctorName: appointmentDoctor?.fullName,
			clinicName: dashboard?.clinicSettings?.profile?.clinicName,
		});
	};

	const onOpenPayment = () => {
		onClose();
		if (appointmentPatient?.id)
			usePatientStore.getState().setSelectedPatientId(appointmentPatient.id);
		emitClinicEvent("cashbox:open", {
					mode: "checkout",
					patientId: appointmentPatient?.id || appointment.patientId,
					patientName: appointmentPatientName,
				});
	};

	return (
		<>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-t border-[var(--line)] mt-1 pt-1">
				Операции с приемом
			</div>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				role="menuitem"
				onClick={onOpenCard}
				title="Открыть медицинскую карту пациента"
				leftIcon={<FileText />}
			>
				Медицинская карта
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				role="menuitem"
				data-testid="appointment-card-print-blank-contract-btn"
				onClick={onPrintContract}
				title="Распечатать пустой договор со строками для пациента"
				leftIcon={<Printer />}
			>
				Печать бланка договора
			</DenteButton>
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				className="justify-start text-[var(--ink)]"
				role="menuitem"
				onClick={onOpenPayment}
				title="Перейти в кассу для расчёта"
				leftIcon={<CreditCard />}
			>
				Принять оплату / Касса
			</DenteButton>
			<AppointmentScheduleOpsButtons
				appointment={appointment}
				repeatAppointment={repeatAppointment}
				copyAppointmentToBuffer={copyAppointmentToBuffer}
				openAppointmentEditor={openAppointmentEditor}
				onClose={onClose}
			/>
		</>
	);
}

export default OperationsMenuSection;
