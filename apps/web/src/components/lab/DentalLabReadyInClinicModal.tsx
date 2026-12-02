import React, { useState } from "react";
import { CalendarCheck, Copy, Send, X } from "lucide-react";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { openWhatsAppChat, generateOrthopedicReadyMessage } from "../../store/telephonyClinical";
import type { PartialDeliveryResult } from "./dentalLabOrderEngine";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";

export interface ReadyInClinicLabOrder {
	readonly id?: string | undefined;
	readonly orderNumber: string;
	readonly patientId?: string | undefined;
	readonly patientName: string;
	readonly patientPhone?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly toothFdi?: string | number | readonly (string | number)[] | undefined;
	readonly material?: string | undefined;
	readonly colorVita?: string | undefined;
	readonly constructionType?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicPhone?: string | undefined;
	readonly bookingUrl?: string | undefined;
	readonly priceRub?: number | undefined;
	readonly patientPriceKopecks?: number | undefined;
	readonly clinicSharePct?: number | undefined;
	readonly doctorSharePct?: number | undefined;
	readonly isPartialDelivery?: boolean | undefined;
	readonly isWarrantyRework?: boolean | undefined;
}

export function generateReadyInClinicSmsTemplate(
	order: ReadyInClinicLabOrder,
	clinicName = "DENTE",
	clinicPhone = order.clinicPhone || "",
): string {
	return generateOrthopedicReadyMessage({
		patientName: order.patientName,
		orderNumber: order.orderNumber,
		toothFdi: order.toothFdi,
		material: order.material,
		doctorName: order.doctorName,
		clinicName,
		clinicPhone,
		channel: "sms",
	});
}

export function generateReadyInClinicWhatsAppTemplate(
	order: ReadyInClinicLabOrder,
	clinicName = "DENTE",
	clinicPhone = order.clinicPhone || "",
	bookingUrl = "https://dente.ru/book",
): string {
	return generateOrthopedicReadyMessage({
		patientName: order.patientName,
		orderNumber: order.orderNumber,
		toothFdi: order.toothFdi,
		material: order.material,
		doctorName: order.doctorName || "лечащий врач",
		clinicName,
		clinicPhone,
		bookingUrl,
		channel: "whatsapp",
	});
}

export interface DentalLabReadyInClinicModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly order: ReadyInClinicLabOrder | null;
	readonly onScheduleAppointment?: (draft: Record<string, unknown>) => void;
	readonly onPartialDelivery?: (result: PartialDeliveryResult) => void;
}

/**
 * Диалог готовности работы ЗТЛ в клинике (Мандат 8b, 8e: <= 120 строк).
 */
export function DentalLabReadyInClinicModal({
	isOpen,
	onClose,
	order,
	onScheduleAppointment,
}: DentalLabReadyInClinicModalProps) {
	const [channel, setChannel] = useState<"whatsapp" | "sms">("whatsapp");
	if (!isOpen || !order) return null;

	const msgText = channel === "whatsapp"
		? generateReadyInClinicWhatsAppTemplate(order)
		: generateReadyInClinicSmsTemplate(order);

	const handleCopy = async () => {
		try {
			await navigator.clipboard.writeText(msgText);
			showToast("Сообщение скопировано в буфер");
		} catch (err: unknown) {
			clientLogger.warn("[DentalLabReadyInClinicModal] Failed to copy lab ready notification to clipboard", err, { module: "DentalLab" });
			showToast("Не удалось скопировать", "error");
		}
	};

	const handleSendWhatsApp = () => {
		if (!order.patientPhone) {
			showToast("У пациента не указан номер телефона");
			return;
		}
		openWhatsAppChat(order.patientPhone, msgText);
	};

	const handleSchedule = () => {
		const draft = {
			patientId: order.patientId,
			patientName: order.patientName,
			doctorId: order.doctorId,
			doctorName: order.doctorName,
			title: `Примерка / фиксация: ${order.material || "ортопедия"} (зуб ${order.toothFdi || "челюсть"})`,
			durationMinutes: 45,
			orderId: order.id,
			orderNumber: order.orderNumber,
		};
		if (typeof window !== "undefined") {
			try {
				window.localStorage.setItem("dente_schedule_quick_booking_draft", JSON.stringify(draft));
				emitClinicEvent("schedule:quick-appointment-draft", draft);
				useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
			} catch (err) {
				clientLogger.warn("[DentalLabReadyInClinicModal] Failed to dispatch quick booking draft", err, { module: "DentalLab" });
			}
		}
		onScheduleAppointment?.(draft);
		showToast("Открыта запись на примерку / фиксацию", "success");
		onClose();
	};

	return (
		<div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-4 max-sm:p-0 max-sm:items-end bg-black/75 backdrop-blur-sm" role="dialog" aria-modal="true" data-testid="dental-lab-ready-in-clinic-modal">
			<div className="relative w-full max-w-lg bg-[var(--paper)] border border-[var(--line)] rounded-2xl max-sm:rounded-t-[24px] max-sm:rounded-b-none p-4 sm:p-5 shadow-2xl space-y-4 max-sm:max-h-[92vh] overflow-y-auto">
				<div className="sm:hidden w-9 h-1.5 bg-[var(--line)] rounded-full mx-auto mb-1 shrink-0 pointer-events-none" aria-hidden="true" />
				<div className="flex items-center justify-between pb-3 border-b border-[var(--line)]">
					<div>
						<h3 className="text-base font-semibold text-[var(--ink)]">Работа доставлена в клинику</h3>
						<p className="text-xs text-[var(--ink-muted)]">Наряд #{order.orderNumber} · {order.patientName}</p>
					</div>
					<button type="button" onClick={onClose} className="w-11 h-11 sm:w-9 sm:h-9 rounded-lg border border-[var(--line)] bg-[var(--paper)] flex items-center justify-center text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer shrink-0" aria-label="Закрыть">
						<X className="w-4 h-4 shrink-0" />
					</button>
				</div>
				<div className="flex gap-2 border-b border-[var(--line)] pb-2">
					<button type="button" onClick={() => setChannel("whatsapp")} className={`dente-btn-pill ${channel === "whatsapp" ? "active" : ""}`}>WhatsApp</button>
					<button type="button" onClick={() => setChannel("sms")} className={`dente-btn-pill ${channel === "sms" ? "active" : ""}`}>SMS</button>
				</div>
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] text-xs text-[var(--ink)] whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
					{msgText}
				</div>
				<div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--line)]">
					<div className="flex items-center gap-2">
						<button type="button" onClick={handleCopy} className="h-11 sm:h-9 px-3.5 rounded-xl sm:rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer shrink-0">
							<Copy className="w-4 h-4 shrink-0" /><span>Копировать</span>
						</button>
						{channel === "whatsapp" && (
							<button type="button" onClick={handleSendWhatsApp} className="h-11 sm:h-9 px-3.5 rounded-xl sm:rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer shrink-0">
								<Send className="w-4 h-4 shrink-0" /><span>Открыть чат</span>
							</button>
						)}
					</div>
					<button type="button" onClick={handleSchedule} className="h-11 sm:h-9 px-3.5 rounded-xl sm:rounded-lg text-sm font-medium inline-flex items-center justify-center gap-2 bg-[var(--primary)] hover:bg-[var(--primary-hover)] text-white shadow-sm cursor-pointer shrink-0" data-testid="btn-lab-schedule-appointment">
						<CalendarCheck className="w-4 h-4 shrink-0" /><span>Записать на примерку</span>
					</button>
				</div>
			</div>
		</div>
	);
}

export default DentalLabReadyInClinicModal;
