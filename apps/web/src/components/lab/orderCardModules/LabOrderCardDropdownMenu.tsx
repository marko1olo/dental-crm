import React from "react";
import { Box, CalendarCheck, CheckCircle2, DollarSign, Layers, Link, MessageSquare, RotateCcw } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../ui/index.js";
import { DentalLabOrder } from "../../icons/DentalIcons";
import type { DentalLabOrderData } from "../DentalLabStudioModal";
import { is3DScanUrl } from "../LabAttachScanModal";

export interface LabOrderCardDropdownMenuProps {
	order: DentalLabOrderData;
	handleOpenReadyInClinicPrompt?: ((order: DentalLabOrderData) => void) | undefined;
	handlePayFromCashbox?: ((order: DentalLabOrderData) => void) | undefined;
	handleMarkInstalled?: ((order: DentalLabOrderData) => void) | undefined;
	handleOpenTracking: (order: DentalLabOrderData) => void;
	handleView3DScan?: ((order: DentalLabOrderData) => void) | undefined;
	handleAttach3DScan: (order: DentalLabOrderData) => void;
	handleAttachBitePhoto: (order: DentalLabOrderData) => void;
	handleTechnicianComment: (order: DentalLabOrderData) => void;
	handleRepeatFitting: (order: DentalLabOrderData) => void;
	handleReclamation: (order: DentalLabOrderData) => void;
	handleOpenEditOrder: (order: DentalLabOrderData) => void;
	copyPortalLink: (token?: string) => void;
	onCloseMenu: () => void;
}

export function LabOrderCardDropdownMenu({
	order, handleOpenReadyInClinicPrompt, handlePayFromCashbox, handleMarkInstalled,
	handleOpenTracking, handleView3DScan, handleAttach3DScan, handleAttachBitePhoto,
	handleTechnicianComment, handleRepeatFitting, handleReclamation, handleOpenEditOrder,
	copyPortalLink, onCloseMenu,
}: LabOrderCardDropdownMenuProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const zeroLabel = formatCompactMinorDisplayMoney(0n, {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
	});
	const is3D = Boolean(order.attachedImageUrl && is3DScanUrl(order.attachedImageUrl));
	const isPaid = Boolean(order.paidFromCashOperationId);

	return (
		<div className="flex flex-col gap-0.5 text-xs">
			{handleOpenReadyInClinicPrompt && (
				<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleOpenReadyInClinicPrompt(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-menu-ready-schedule-btn-${order.id}`} leftIcon={<CalendarCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}>
					Запись на примерку и СМС
				</DenteButton>
			)}
			{handlePayFromCashbox && !isPaid && (
				<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handlePayFromCashbox(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-card-pay-cashbox-btn-${order.id}`} leftIcon={<DollarSign className="w-3.5 h-3.5 text-[var(--primary-text)]" />}>
					Оплатить из кассы
				</DenteButton>
			)}
			{handleMarkInstalled && order.status !== "completed" && (
				<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleMarkInstalled(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-card-mark-installed-btn-${order.id}`} leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />}>
					Сдать работу пациенту
				</DenteButton>
			)}
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleOpenTracking(order); }} className="justify-start px-2.5 text-xs font-normal" leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}>
				Сменить этап или статус
			</DenteButton>
			{is3D && (
				<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); (handleView3DScan || handleAttach3DScan)(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-menu-view-scan-btn-${order.id}`} leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}>
					Открыть 3D-скан
				</DenteButton>
			)}
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleAttach3DScan(order); }} className="justify-start px-2.5 text-xs font-normal" data-testid={`lab-order-attach-scan-btn-${order.id}`} leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}>
				Прикрепить 3D-скан
			</DenteButton>
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleAttachBitePhoto(order); }} className="justify-start px-2.5 text-xs font-normal" data-testid={`lab-order-attach-photo-btn-${order.id}`}>
				Фото прикуса
			</DenteButton>
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleTechnicianComment(order); }} className="justify-start px-2.5 text-xs font-normal" data-testid={`lab-order-tech-comment-btn-${order.id}`} leftIcon={<MessageSquare className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}>
				Указание технику
			</DenteButton>
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleRepeatFitting(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-repeat-fitting-btn-${order.id}`} leftIcon={<RotateCcw className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}>
				Повторная примерка
			</DenteButton>
			<DenteButton type="button" variant="destructive-ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleReclamation(order); }} className="justify-start px-2.5 text-xs font-semibold" data-testid={`lab-order-reclamation-btn-${order.id}`}>
				{`Отправить на переделку (${zeroLabel})`}
			</DenteButton>
			<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); handleOpenEditOrder(order); }} className="justify-start px-2.5 text-xs font-normal" leftIcon={<DentalLabOrder className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}>
				Подробные параметры
			</DenteButton>
			{order.secureToken && (
				<DenteButton type="button" variant="ghost" size="sm" fullWidth onClick={() => { onCloseMenu(); if (order.secureToken) copyPortalLink(order.secureToken); }} className="justify-start px-2.5 text-xs font-normal" leftIcon={<Link className="w-3.5 h-3.5 text-[var(--ok-fg)]" />}>
					Копировать ссылку
				</DenteButton>
			)}
		</div>
	);
}
