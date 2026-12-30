import type { Appointment } from "@dental/shared";
import { CreditCard } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { showToast } from "../GlobalToast";
import { GridAppointmentStatusPopoverItems } from "./GridAppointmentStatusPopoverItems";
import { DenteButton } from "../ui";

export interface GridAppointmentStatusPopoverProps {
	appointmentId: string;
	currentStatus: Appointment["status"];
	patientId?: string | null | undefined;
	patientName: string;
	isOpen: boolean;
	onClose: () => void;
	onQuickStatusChange: (id: string, status: Appointment["status"]) => void;
}

export function GridAppointmentStatusPopover({
	appointmentId,
	currentStatus,
	patientId,
	patientName,
	isOpen,
	onClose,
	onQuickStatusChange,
}: GridAppointmentStatusPopoverProps) {
	if (!isOpen) return null;

	const handlePayClick = () => {
		onClose();
		if (patientId) {
			usePatientStore.getState().setSelectedPatientId(patientId);
		}
		useAppStore.getState().setCurrentView("finance");
		showToast(`Касса: расчёт ${patientName}`, "info");
	};

	return (
		<div
			className="absolute right-0 top-full mt-1 z-50 p-1.5 rounded-xl bg-[var(--paper)] border-2 border-[var(--teal,var(--brand-primary))] shadow-2xl min-w-[190px] max-w-[240px] space-y-1 text-xs text-[var(--ink)] animate-in fade-in zoom-in-95 duration-100"
			onClick={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.stopPropagation();
					onClose();
				} else {
					e.stopPropagation();
				}
			}}
			role="dialog"
			aria-label="Статус визита"
			tabIndex={-1}
			data-testid={`appointment-status-picker-popover-${appointmentId}`}
		>
			<div className="px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)] border-b border-[var(--line)] pb-1">
				Статус визита
			</div>
			<GridAppointmentStatusPopoverItems
				appointmentId={appointmentId}
				currentStatus={currentStatus}
				patientId={patientId}
				patientName={patientName}
				onClose={onClose}
				onQuickStatusChange={onQuickStatusChange}
			/>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				fullWidth
				onClick={handlePayClick}
				className="mt-1 justify-start text-left border-t pt-1.5 text-[var(--ink)] hover:bg-[var(--paper-soft)]"
				style={{ borderTopColor: "var(--line)" }}
				data-testid={`quick-status-picker-pay-${appointmentId}`}
				title="Перейти к приёму оплаты на кассе"
				leftIcon={<CreditCard size={13} className="text-[var(--teal-text)] shrink-0" />}
			>
				Оплата на кассе
			</DenteButton>
		</div>
	);
}
export { GridAppointmentStatusPopoverItems };
