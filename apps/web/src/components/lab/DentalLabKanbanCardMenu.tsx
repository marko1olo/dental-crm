import React, { useMemo } from "react";
import { Calendar, Camera, CheckCircle2, Eye, MessageSquare, Printer, RotateCcw } from "lucide-react";
import { DenteDropdownMenu, type DenteDropdownMenuItem } from "../ui/DenteDropdownMenu";
import type { CanonicalKanbanStageId } from "./DentalLabKanbanCard";
import type { DentalLabWorkflowOrder } from "./dentalLabWorkflowEngine";
import { triggerLabOrderReschedule } from "./kanbanModules/dentalLabRescheduleHelper";

export interface DentalLabKanbanCardMenuProps {
	readonly order: DentalLabWorkflowOrder;
	readonly columnId: CanonicalKanbanStageId;
	readonly isOpen?: boolean | undefined;
	readonly trigger?: React.ReactNode | undefined;
	readonly onCloseMenu: () => void;
	readonly onInspectOrder: (order: DentalLabWorkflowOrder) => void;
	readonly onPrintBlank: (order: DentalLabWorkflowOrder) => void;
	readonly onAttachBitePhoto: (order: DentalLabWorkflowOrder) => void;
	readonly onTechnicianComment: (order: DentalLabWorkflowOrder) => void;
	readonly onRepeatFitting: (order: DentalLabWorkflowOrder) => void;
	readonly onRequestWarrantyRework: (order: DentalLabWorkflowOrder) => void;
	readonly onRescheduleAppointment?:
		| ((order: DentalLabWorkflowOrder) => void)
		| undefined;
	readonly onPartialDelivery?:
		| ((order: DentalLabWorkflowOrder) => void)
		| undefined;
}

export function buildDentalLabKanbanMenuItems({
	order,
	columnId,
	onCloseMenu,
	onInspectOrder,
	onPrintBlank,
	onAttachBitePhoto,
	onTechnicianComment,
	onRepeatFitting,
	onRequestWarrantyRework,
	onRescheduleAppointment,
	onPartialDelivery,
}: Omit<DentalLabKanbanCardMenuProps, "isOpen" | "trigger">): DenteDropdownMenuItem[] {
	const items: DenteDropdownMenuItem[] = [
		{
			id: "print-blank",
			label: "Печать наряда А4",
			icon: <Printer className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			testId: `ztl-card-print-a4-${order.id}`,
			onSelect: () => {
				onPrintBlank(order);
				onCloseMenu();
			},
		},
		{
			id: "inspect-order",
			label: "Детали наряда",
			icon: <Eye className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			onSelect: () => {
				onInspectOrder(order);
				onCloseMenu();
			},
		},
		{
			id: "attach-bite-photo",
			label: "Фото прикуса",
			icon: <Camera className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			onSelect: () => {
				onAttachBitePhoto(order);
				onCloseMenu();
			},
		},
		{
			id: "technician-comment",
			label: "Комментарий технику",
			icon: <MessageSquare className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			onSelect: () => {
				onTechnicianComment(order);
				onCloseMenu();
			},
		},
	];

	if (columnId === "fitting_scheduled") {
		items.push({
			id: "repeat-fitting",
			label: "Повторная примерка",
			icon: <Calendar className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			onSelect: () => {
				onRepeatFitting(order);
				onCloseMenu();
			},
		});
	}

	items.push({
		id: "reschedule-appointment",
		label: "Перенести запись из-за задержки",
		icon: <Calendar className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
		testId: `ztl-card-reschedule-${order.id}`,
		onSelect: () => {
			onCloseMenu();
			triggerLabOrderReschedule(order, onRescheduleAppointment);
		},
	});

	if (order.selectedTeeth.length > 1 && onPartialDelivery) {
		items.push({
			id: "partial-delivery",
			label: "Частичная сдача и переделка",
			icon: <CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
			testId: `ztl-card-partial-delivery-${order.id}`,
			onSelect: () => {
				onCloseMenu();
				onPartialDelivery(order);
			},
		});
	}

	items.push({
		id: "warranty-rework",
		label: "Отправить на переделку",
		description: "По гарантии без доплаты",
		icon: <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
		destructive: true,
		dividerBefore: true,
		onSelect: () => {
			onRequestWarrantyRework(order);
			onCloseMenu();
		},
	});

	return items;
}

export const DentalLabKanbanCardMenu: React.FC<
	DentalLabKanbanCardMenuProps
> = ({
	order,
	columnId,
	isOpen = true,
	trigger = null,
	onCloseMenu,
	onInspectOrder,
	onPrintBlank,
	onAttachBitePhoto,
	onTechnicianComment,
	onRepeatFitting,
	onRequestWarrantyRework,
	onRescheduleAppointment,
	onPartialDelivery,
}) => {
	const items = useMemo(
		() =>
			buildDentalLabKanbanMenuItems({
				order,
				columnId,
				onCloseMenu,
				onInspectOrder,
				onPrintBlank,
				onAttachBitePhoto,
				onTechnicianComment,
				onRepeatFitting,
				onRequestWarrantyRework,
				onRescheduleAppointment,
				onPartialDelivery,
			}),
		[
			order,
			columnId,
			onCloseMenu,
			onInspectOrder,
			onPrintBlank,
			onAttachBitePhoto,
			onTechnicianComment,
			onRepeatFitting,
			onRequestWarrantyRework,
			onRescheduleAppointment,
			onPartialDelivery,
		],
	);

	return (
		<DenteDropdownMenu
			open={isOpen}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) {
					onCloseMenu();
				}
			}}
			trigger={trigger}
			items={items}
			title="Действия с нарядом"
			align="end"
			testId={`ztl-card-menu-${order.id}`}
		/>
	);
};
