import React from "react";
import { Box, CalendarCheck, CheckCircle2, Layers, Printer, RotateCcw, Sparkles } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { is3DScanUrl } from "../LabAttachScanModal";
import type { DentalLabOrderData } from "../labMath";
import { LabOrderRowActionsMenu, type LabOrderRowActionsMenuProps } from "./LabOrderRowActionsMenu";

export interface LabOrdersTableRowButtonsProps extends Omit<LabOrderRowActionsMenuProps, "isOpen" | "onToggle" | "onClose"> {
	readonly openMenuOrderId: string | null;
	readonly setOpenMenuOrderId: (id: string | null) => void;
	readonly onOpenReadyInClinicPrompt: (order: DentalLabOrderData) => void;
	readonly onOpenTracking: (order: DentalLabOrderData) => void;
}

export function LabOrdersTableRowButtons(props: LabOrdersTableRowButtonsProps): React.JSX.Element {
	const {
		order, openMenuOrderId, setOpenMenuOrderId, onOpenReadyInClinicPrompt,
		onOpenPrintOrder, onOpenTracking, onView3DScan, ...menuHandlers
	} = props;
	const status = order.status || "";
	const isCompletedOrInstalled = [
		"completed",
		"delivered_to_patient",
		"fitted",
		"patient_fixation",
		"installed_completed",
		"seated",
		"installed",
	].includes(status);
	const isReady = ["ready", "ready_in_clinic", "in_clinic", "shipped", "delivered", "received"].includes(status);

	return (
		<div className="inline-flex items-center gap-1">
			{isCompletedOrInstalled ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onOpenPrintOrder(order)}
					className="px-2 text-[11px]"
					title="Распечатать наряд в зуботехническую лабораторию"
					data-testid={`lab-order-table-print-btn-${order.id}`}
					leftIcon={<Printer className="w-3 h-3 text-[var(--ink-muted)]" />}
				>
					Печать
				</DenteButton>
			) : isReady ? (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenReadyInClinicPrompt(order)}
						className="px-2 text-[11px]"
						title="Работа готова в клинике. Записать пациента на прием"
						data-testid={`lab-order-table-schedule-btn-${order.id}`}
						leftIcon={<CalendarCheck className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Запись
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => menuHandlers.onMarkInstalled(order)}
						className="px-2 text-[11px]"
						title="Сдать работу пациенту и зафиксировать в полости рта"
						data-testid={`lab-order-table-install-btn-${order.id}`}
						leftIcon={<Sparkles className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Сдать
					</DenteButton>
				</>
			) : status === "refitting" ? (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => menuHandlers.onRepeatFitting(order)}
						className="px-2 text-[11px]"
						title="Припасовка и повторная примерка"
						data-testid={`lab-order-table-fitting-btn-${order.id}`}
						leftIcon={<RotateCcw className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Припасовка
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenPrintOrder(order)}
						className="px-2 text-[11px]"
						title="Распечатать наряд в зуботехническую лабораторию"
						data-testid={`lab-order-table-print-btn-${order.id}`}
						leftIcon={<Printer className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Печать
					</DenteButton>
				</>
			) : (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenReadyInClinicPrompt(order)}
						className="px-2 text-[11px]"
						title="Принять готовую работу в клинику"
						data-testid={`lab-order-table-receive-btn-${order.id}`}
						leftIcon={<CheckCircle2 className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Принять
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenPrintOrder(order)}
						className="px-2 text-[11px]"
						title="Распечатать наряд в зуботехническую лабораторию"
						data-testid={`lab-order-table-print-btn-${order.id}`}
						leftIcon={<Printer className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Печать
					</DenteButton>
				</>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onOpenTracking(order)}
				className="icon-button text-[var(--ink-muted)] hover:text-[var(--ink)]"
				title="Этапы изготовления в лаборатории"
				aria-label="Этапы изготовления в лаборатории"
				data-testid={`lab-order-table-track-btn-${order.id}`}
				leftIcon={<Layers className="w-3.5 h-3.5" />}
			/>
			{order.attachedImageUrl && is3DScanUrl(order.attachedImageUrl) && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onView3DScan(order)}
					className="px-2 text-[11px]"
					title="Открыть прикрепленный 3D-скан"
					data-testid={`lab-order-table-view-scan-btn-${order.id}`}
					leftIcon={<Box className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					3D-скан
				</DenteButton>
			)}
			<LabOrderRowActionsMenu order={order} isOpen={openMenuOrderId === order.id} onToggle={() => setOpenMenuOrderId(openMenuOrderId === order.id ? null : (order.id ?? null))} onClose={() => setOpenMenuOrderId(null)} onView3DScan={onView3DScan} onOpenPrintOrder={onOpenPrintOrder} {...menuHandlers} />
		</div>
	);
}
