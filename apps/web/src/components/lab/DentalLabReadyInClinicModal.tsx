import React, { useState } from "react";
import { CalendarCheck, Copy, Send } from "lucide-react";
import { DenteButton, DenteSegmented, ResponsiveModalSurface, copyToClinicClipboard } from "../ui/index.js";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { openWhatsAppChat, generateOrthopedicReadyMessage } from "../../store/telephonyClinical";
import type { PartialDeliveryResult } from "./dentalLabOrderEngine";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import { buildScheduleQuickBookingDraftStorageKey } from "../../lib/orgScope";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { useAppStore } from "../../store/appStore";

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
	clinicName = order.clinicName || "",
	clinicPhone = order.clinicPhone || "",
): string {
	return generateOrthopedicReadyMessage({
		patientName: order.patientName,
		orderNumber: order.orderNumber,
		toothFdi: order.toothFdi,
		material: order.material,
		doctorName: order.doctorName,
		clinicName: clinicName.trim() || undefined,
		clinicPhone: clinicPhone.trim() || undefined,
		channel: "sms",
	});
}

export function generateReadyInClinicWhatsAppTemplate(
	order: ReadyInClinicLabOrder,
	clinicName = order.clinicName || "",
	clinicPhone = order.clinicPhone || "",
	bookingUrl = order.bookingUrl || "",
): string {
	return generateOrthopedicReadyMessage({
		patientName: order.patientName,
		orderNumber: order.orderNumber,
		toothFdi: order.toothFdi,
		material: order.material,
		doctorName: order.doctorName?.trim() || undefined,
		clinicName: clinicName.trim() || undefined,
		clinicPhone: clinicPhone.trim() || undefined,
		bookingUrl: bookingUrl.trim() || undefined,
		channel: "whatsapp",
	});
}

export function resolveReadyInClinicMessage(
	order: ReadyInClinicLabOrder,
	channel: "whatsapp" | "sms",
	storeProfile?: { readonly clinicName?: string | null | undefined; readonly phone?: string | null | undefined } | null | undefined,
): string {
	const resolvedClinicName = order.clinicName?.trim() || storeProfile?.clinicName?.trim() || "";
	const resolvedClinicPhone = order.clinicPhone?.trim() || storeProfile?.phone?.trim() || "";
	const resolvedBookingUrl = order.bookingUrl?.trim() || "";
	return channel === "whatsapp"
		? generateReadyInClinicWhatsAppTemplate(order, resolvedClinicName, resolvedClinicPhone, resolvedBookingUrl)
		: generateReadyInClinicSmsTemplate(order, resolvedClinicName, resolvedClinicPhone);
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
	const storeClinicName = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.clinicName);
	const storeClinicPhone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.phone);
	if (!isOpen || !order) return null;

	const msgText = resolveReadyInClinicMessage(order, channel, {
		clinicName: storeClinicName,
		phone: storeClinicPhone,
	});

	const handleCopy = async () => {
		const ok = await copyToClinicClipboard(msgText);
		if (ok) {
			showToast("Сообщение скопировано в буфер");
		} else {
			clientLogger.warn("[DentalLabReadyInClinicModal] Failed to copy lab ready notification to clipboard", undefined, { module: "DentalLab" });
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
		let dispatched = true;
		if (typeof window !== "undefined") {
			try {
				window.localStorage.setItem(buildScheduleQuickBookingDraftStorageKey(), JSON.stringify(draft));
				emitClinicEvent("schedule:quick-appointment-draft", draft);
				useModalOrchestratorStore.getState().openStudio({ kind: "quick_booking" });
			} catch (err) {
				dispatched = false;
				clientLogger.warn("[DentalLabReadyInClinicModal] Failed to dispatch quick booking draft", err, { module: "DentalLab" });
				showToast("Не удалось открыть запись на примерку. Попробуйте ещё раз.", "error");
				return;
			}
		}
		if (!dispatched) return;
		try {
			onScheduleAppointment?.(draft);
		} catch (err) {
			clientLogger.warn("[DentalLabReadyInClinicModal] onScheduleAppointment callback failed", err, { module: "DentalLab" });
			showToast("Не удалось передать черновик записи. Попробуйте ещё раз.", "error");
			return;
		}
		showToast("Открыта запись на примерку / фиксацию", "success");
		onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Работа доставлена в клинику"
			subtitle={`Наряд #${order.orderNumber} · ${order.patientName}`}
			size="md"
			testId="dental-lab-ready-in-clinic-modal"
			footer={
				<div className="flex flex-wrap items-center justify-between gap-2 w-full">
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={handleCopy}
							leftIcon={<Copy className="w-4 h-4" />}
						>
							Копировать
						</DenteButton>
						{channel === "whatsapp" && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={handleSendWhatsApp}
								leftIcon={<Send className="w-4 h-4" />}
							>
								Открыть чат
							</DenteButton>
						)}
					</div>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleSchedule}
						data-testid="btn-lab-schedule-appointment"
						leftIcon={<CalendarCheck className="w-4 h-4" />}
					>
						Записать на примерку
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				<DenteSegmented<"whatsapp" | "sms">
					size="sm"
					value={channel}
					onChange={setChannel}
					ariaLabel="Канал уведомления пациента"
					options={[
						{ value: "whatsapp", label: "WhatsApp", testId: "lab-ready-channel-whatsapp" },
						{ value: "sms", label: "СМС", testId: "lab-ready-channel-sms" },
					]}
				/>
				<div className="p-3 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] text-xs text-[var(--ink)] whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
					{msgText}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}

export default DentalLabReadyInClinicModal;
