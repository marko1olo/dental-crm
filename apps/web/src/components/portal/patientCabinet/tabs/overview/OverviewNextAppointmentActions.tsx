import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { CheckCircle2, Clock, MapPin, Phone, QrCode } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientAppointment } from "../../patientCabinetEngine";

export interface OverviewNextAppointmentActionsProps {
	readonly appt: PatientAppointment;
	readonly clinicPhone?: string | undefined;
	readonly onOpenSelfCheckin: () => void;
	readonly onOpenReceptionQr: () => void;
	readonly onOpenReschedule?: (() => void) | undefined;
}

export const OverviewNextAppointmentActions: React.FC<OverviewNextAppointmentActionsProps> = ({
	appt,
	clinicPhone,
	onOpenSelfCheckin,
	onOpenReceptionQr,
	onOpenReschedule,
}) => {
	const routeTarget = appt.clinicAddressRu || appt.clinicName;
	const yandexMapsUrl = routeTarget
		? `https://yandex.ru/maps/?text=${encodeURIComponent(routeTarget)}`
		: null;
	const telHref = sanitizeTelHref(clinicPhone);

	return (
		<div className="pc-appt-actions-row max-md:!grid max-md:!grid-cols-6 max-md:!gap-1.5">
			<DenteButton
				variant="secondary"
				size="sm"
				className="pc-appt-action-btn pc-btn-i-am-here max-md:col-span-3 max-md:w-full"
				onClick={onOpenSelfCheckin}
				data-testid="btn-i-am-here-checkin"
				title="Отметить прибытие в клинику и получить талон электронной очереди"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
			>
				Я на месте
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="sm"
				className="pc-appt-action-btn pc-next-appt-qr-mobile-only max-md:col-span-3 max-md:w-full"
				onClick={onOpenReceptionQr}
				data-testid="next-appt-qr-btn"
				leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
			>
				QR для входа
			</DenteButton>

			{yandexMapsUrl && (
				<a
					href={yandexMapsUrl}
					target="_blank"
					rel="noreferrer"
					className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-[var(--pc-border)] bg-[var(--pc-bg)] text-[var(--pc-text-main)] hover:border-[var(--pc-primary)] no-underline shrink-0 max-md:col-span-2 max-md:w-full max-md:min-h-[44px] max-md:px-1.5"
					data-testid="btn-yandex-maps"
					title="Открыть маршрут в Яндекс.Картах"
				>
					<MapPin className="w-3.5 h-3.5 shrink-0" />
					<span>Маршрут</span>
				</a>
			)}

			<DenteButton
				variant="secondary"
				size="sm"
				className="pc-appt-action-btn max-md:col-span-2 max-md:w-full max-md:!px-1.5"
				onClick={onOpenReschedule}
				data-testid="btn-reschedule-appointment"
				leftIcon={<Clock className="w-3.5 h-3.5 shrink-0" />}
			>
				<span className="hidden sm:inline">Перенести приём</span>
				<span className="sm:hidden">Перенести</span>
			</DenteButton>

			{telHref && (
				<a
					href={telHref}
					className="inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium border border-[var(--pc-border)] bg-[var(--pc-bg)] text-[var(--pc-text-main)] hover:border-[var(--pc-primary)] no-underline shrink-0 max-md:col-span-2 max-md:w-full max-md:min-h-[44px] max-md:px-1.5"
					data-testid="btn-call-doctor"
				>
					<Phone className="w-3.5 h-3.5 shrink-0" />
					<span>Позвонить</span>
				</a>
			)}
		</div>
	);
};
