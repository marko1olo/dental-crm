import React from "react";
import {
	AlertOctagon, Box, Camera, CheckCircle2, DollarSign,
	ExternalLink, Link, MessageSquare, MoreVertical, Printer, RotateCcw,
} from "lucide-react";
import { DenteButton, DentePopover } from "../../ui/index.js";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import type { DentalLabOrderData } from "../labMath";
import { is3DScanUrl } from "../LabAttachScanModal";

export interface LabOrderRowActionsMenuProps {
	readonly order: DentalLabOrderData;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
	readonly onClose: () => void;
	readonly onView3DScan: (order: DentalLabOrderData) => void;
	readonly onPayFromCashbox: (order: DentalLabOrderData) => void;
	readonly onMarkInstalled: (order: DentalLabOrderData) => void;
	readonly onAttach3DScan: (order: DentalLabOrderData) => void;
	readonly onAttachBitePhoto: (order: DentalLabOrderData) => void;
	readonly onTechnicianComment: (order: DentalLabOrderData) => void;
	readonly onOpenPrintOrder: (order: DentalLabOrderData) => void;
	readonly onRepeatFitting: (order: DentalLabOrderData) => void;
	readonly onReclamation: (order: DentalLabOrderData) => void;
	readonly onOpenEditOrder: (order: DentalLabOrderData) => void;
	readonly copyPortalLink: (token?: string) => void;
}

export function LabOrderRowActionsMenu(props: LabOrderRowActionsMenuProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const zeroLabel = formatCompactMinorDisplayMoney(0n, {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
	});
	const {
		order, isOpen, onToggle, onClose, onView3DScan, onPayFromCashbox,
		onMarkInstalled, onAttach3DScan, onAttachBitePhoto, onTechnicianComment,
		onOpenPrintOrder, onRepeatFitting, onReclamation, onOpenEditOrder, copyPortalLink,
	} = props;
	const isScan = order.attachedImageUrl && is3DScanUrl(order.attachedImageUrl);
	const isPaid = Boolean(order.paidFromCashOperationId);
	const canInstall = order.status !== "installed" && order.status !== "completed";

	return (
		<DentePopover
			open={isOpen}
			onOpenChange={(next) => {
				if (next && !isOpen) onToggle();
				else if (!next && isOpen) onClose();
			}}
			side="bottom"
			align="end"
			widthPx={224}
			ariaLabel="Вторичные действия с нарядом"
			trigger={
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="shrink-0 bg-[var(--paper-soft)]"
					aria-label="Вторичные действия"
					data-testid={`lab-order-table-menu-btn-${order.id}`}
					leftIcon={<MoreVertical className="w-3.5 h-3.5" />}
				/>
			}
		>
			{(close) => (
				<div
					className="flex flex-col gap-0.5 text-xs text-[var(--ink)] text-left"
					onClick={(e) => e.stopPropagation()}
				>
					{isScan && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => { close(); onClose(); onView3DScan(order); }}
							className="justify-start px-2.5 h-8 text-[11px] text-[var(--primary-text)] font-bold"
							data-testid={`lab-order-table-menu-view-scan-btn-${order.id}`}
							leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
						>
							Открыть 3D-скан
						</DenteButton>
					)}
					{!isPaid && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => { close(); onClose(); onPayFromCashbox(order); }}
							className="justify-start px-2.5 h-8 text-[11px] text-[var(--ok-fg)] font-semibold"
							leftIcon={<DollarSign className="w-3.5 h-3.5" />}
						>
							Оплатить из кассы
						</DenteButton>
					)}
					{canInstall && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							fullWidth
							onClick={() => { close(); onClose(); onMarkInstalled(order); }}
							className="justify-start px-2.5 h-8 text-[11px] text-[var(--primary-text)] font-semibold"
							leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
						>
							Сдать работу пациенту
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onAttach3DScan(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Прикрепить 3D-скан
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onAttachBitePhoto(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<Camera className="w-3.5 h-3.5 shrink-0 text-[var(--info-fg)]" aria-hidden="true" />}
					>
						Прикрепить фото прикуса
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onTechnicianComment(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<MessageSquare className="w-3.5 h-3.5 shrink-0 text-[var(--warn-fg)]" aria-hidden="true" />}
					>
						Комментарий технику
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onOpenPrintOrder(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Печать наряда в ЗТЛ
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onRepeatFitting(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						Повторная примерка
					</DenteButton>
					<DenteButton
						type="button"
						variant="destructive-ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onReclamation(order); }}
						className="justify-start px-2.5 h-8 text-[11px]"
						leftIcon={<AlertOctagon className="w-3.5 h-3.5" />}
					>
						{`Отправить на переделку (${zeroLabel})`}
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => { close(); onClose(); onOpenEditOrder(order); }}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
					>
						Редактировать параметры
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						fullWidth
						onClick={() => {
							close();
							onClose();
							const token = order.secureToken || order.portalToken || undefined;
							copyPortalLink(token);
						}}
						className="justify-start px-2.5 h-8 text-[11px] font-normal"
						leftIcon={<Link className="w-3.5 h-3.5" />}
					>
						Ссылка для техника
					</DenteButton>
				</div>
			)}
		</DentePopover>
	);
}
