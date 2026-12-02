import React from "react";
import { CheckCircle2, Clock, MapPin, Phone, QrCode } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientAppointment } from "../../patientCabinetEngine";

export interface OverviewNextAppointmentActionsProps {
	readonly appt: PatientAppointment;
	readonly onOpenSelfCheckin: () => void;
	readonly onOpenReceptionQr: () => void;
	readonly onOpenReschedule?: (() => void) | undefined;
}

export const OverviewNextAppointmentActions: React.FC<OverviewNextAppointmentActionsProps> = ({
	appt,
	onOpenSelfCheckin,
	onOpenReceptionQr,
	onOpenReschedule,
}) => {
	const yandexMapsUrl = `https://yandex.ru/maps/?text=${encodeURIComponent(appt.clinicAddressRu || appt.clinicName)}`;
	const doctorPhone = "+7 (495) 789-01-23";

	return (
		<div className="pc-appt-actions-row">
			<DenteButton
				variant="secondary"
				size="md"
				className="pc-appt-action-btn pc-btn-i-am-here"
				onClick={onOpenSelfCheckin}
				data-testid="btn-i-am-here-checkin"
				title="Отметить прибытие в клинику и получить талон электронной очереди"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
			>
				Я на месте / Чекин
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				className="pc-appt-action-btn"
				onClick={onOpenReceptionQr}
				data-testid="next-appt-qr-btn"
				leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
			>
				QR для входа
			</DenteButton>

			<a
				href={yandexMapsUrl}
				target="_blank"
				rel="noreferrer"
				className="pc-btn-secondary pc-appt-action-btn"
				data-testid="btn-yandex-maps"
				title="Открыть маршрут в Яндекс.Картах"
				style={{ minHeight: "44px", touchAction: "manipulation" }}
			>
				<MapPin size={16} className="pc-icon-warning" />
				<span>Как добраться / Маршрут</span>
			</a>

			<DenteButton
				variant="secondary"
				size="md"
				className="pc-appt-action-btn"
				onClick={onOpenReschedule}
				data-testid="btn-reschedule-appointment"
				leftIcon={<Clock className="w-4 h-4 shrink-0 pc-icon-warning" />}
			>
				Перенести приём
			</DenteButton>

			<a
				href={`tel:${doctorPhone.replace(/\D/g, "")}`}
				className="pc-btn-secondary pc-appt-action-btn"
				data-testid="btn-call-doctor"
				style={{ minHeight: "44px", touchAction: "manipulation" }}
			>
				<Phone size={16} className="pc-icon-primary" />
				<span>Позвонить</span>
			</a>
		</div>
	);
};
