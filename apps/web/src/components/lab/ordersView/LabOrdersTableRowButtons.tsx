import React from "react";
import { Box, CalendarCheck, CheckCircle2, Layers, PackageCheck, Printer, RotateCcw } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { is3DScanUrl } from "../LabAttachScanModal";
import type { DentalLabOrderData } from "../labMath";
import { LabOrderRowActionsMenu, type LabOrderRowActionsMenuProps } from "./LabOrderRowActionsMenu";

export interface LabOrdersTableRowButtonsProps extends Omit<LabOrderRowActionsMenuProps, "isOpen" | "onToggle" | "onClose"> {
	readonly openMenuOrderId: string | null;
	readonly setOpenMenuOrderId: (id: string | null) => void;
	readonly onOpenReadyInClinicPrompt: (order: DentalLabOrderData) => void;
	readonly onOpenTracking: (order: DentalLabOrderData) => void;
	readonly compactLaptopActions?: boolean | undefined;
}

export function LabOrdersTableRowButtons(props: LabOrdersTableRowButtonsProps): React.JSX.Element {
	const {
		order, openMenuOrderId, setOpenMenuOrderId, onOpenReadyInClinicPrompt,
		onOpenPrintOrder, onOpenTracking, onView3DScan, compactLaptopActions = false, ...menuHandlers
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

	const iconOnlyBtnClass = "w-8 min-w-[32px] px-0 shrink-0";
	const rowBtnClass = compactLaptopActions
		? "min-[769px]:[&.dente-ui-btn]:px-1.5 min-[1440px]:[&.dente-ui-btn]:px-2 min-[769px]:[&.dente-ui-btn]:gap-1 text-xs shrink-0 whitespace-nowrap [&>span]:overflow-visible [&>span]:text-clip"
		: "px-2 gap-1 text-xs shrink-0 whitespace-nowrap [&>span]:overflow-visible [&>span]:text-clip";
	const secondaryPairBtnClass = compactLaptopActions
		? "min-[769px]:[&.dente-ui-btn]:px-1.5 min-[1440px]:[&.dente-ui-btn]:px-2 min-[769px]:[&.dente-ui-btn]:gap-1 text-xs shrink-0 whitespace-nowrap [&>span]:overflow-visible [&>span]:text-clip"
		: rowBtnClass;
	const secondaryPairLabelClass = "";

	return (
		<div className="inline-flex items-center justify-end gap-1 flex-nowrap">
			{isCompletedOrInstalled ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => onOpenPrintOrder(order)}
					className={rowBtnClass}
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
						className={rowBtnClass}
						title="Работа готова в клинике. Записать пациента на приём"
						data-testid={`lab-order-table-schedule-btn-${order.id}`}
						leftIcon={<CalendarCheck className="w-3 h-3 text-[var(--ink-muted)]" />}
					>
						Записать
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => menuHandlers.onMarkInstalled(order)}
						className={secondaryPairBtnClass}
						title="Сдать работу пациенту и зафиксировать в полости рта"
						aria-label="Сдать работу пациенту"
						data-testid={`lab-order-table-install-btn-${order.id}`}
						leftIcon={<PackageCheck className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						<span className={secondaryPairLabelClass}>Сдать</span>
					</DenteButton>
				</>
			) : status === "refitting" ? (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => menuHandlers.onRepeatFitting(order)}
						className={rowBtnClass}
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
						className={secondaryPairBtnClass}
						title="Распечатать наряд в зуботехническую лабораторию"
						aria-label="Распечатать наряд в зуботехническую лабораторию"
						data-testid={`lab-order-table-print-btn-${order.id}`}
						leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						<span className={secondaryPairLabelClass}>Печать</span>
					</DenteButton>
				</>
			) : (
				<>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onOpenReadyInClinicPrompt(order)}
						className={rowBtnClass}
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
						className={secondaryPairBtnClass}
						title="Распечатать наряд в зуботехническую лабораторию"
						aria-label="Распечатать наряд в зуботехническую лабораторию"
						data-testid={`lab-order-table-print-btn-${order.id}`}
						leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
					>
						<span className={secondaryPairLabelClass}>Печать</span>
					</DenteButton>
				</>
			)}
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => onOpenTracking(order)}
				className={`${iconOnlyBtnClass} text-[var(--ink-muted)] hover:text-[var(--ink)]`}
				title="Этапы изготовления в лаборатории"
				aria-label="Этапы изготовления в лаборатории"
				data-testid={`lab-order-table-track-btn-${order.id}`}
				leftIcon={<Layers className="w-3.5 h-3.5" />}
			/>
			{order.attachedImageUrl && is3DScanUrl(order.attachedImageUrl) && (
				<span className={compactLaptopActions ? "hidden min-[1440px]:inline-flex shrink-0" : "inline-flex shrink-0"}>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => onView3DScan(order)}
						className={`${iconOnlyBtnClass} text-[var(--primary-text)]`}
						title="Открыть прикреплённый 3D-скан"
						aria-label="Открыть прикреплённый 3D-скан"
						data-testid={`lab-order-table-view-scan-btn-${order.id}`}
						leftIcon={<Box className="w-3.5 h-3.5" />}
					/>
				</span>
			)}
			<LabOrderRowActionsMenu order={order} isOpen={openMenuOrderId === order.id} onToggle={() => setOpenMenuOrderId(openMenuOrderId === order.id ? null : (order.id ?? null))} onClose={() => setOpenMenuOrderId(null)} onView3DScan={onView3DScan} onOpenPrintOrder={onOpenPrintOrder} {...menuHandlers} />
		</div>
	);
}
