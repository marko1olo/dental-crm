import React from "react";
import { FileText, FlaskConical, Pill, Printer, ShieldCheck, Tag, X } from "lucide-react";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { DenteButton } from "../../ui";

export interface ChairsidePatientHeaderActionsProps {
	handlePrintMedicalCardFast?: (() => void) | undefined;
	/** @deprecated Канонический вызов: handlePrintMedicalCardFast («Медицинская карта приёма», Мандаты 8x/8ap) */
	handlePrintForm043uFast?: (() => void) | undefined;
	handleOpenPrescription?: (() => void) | undefined;
	handleOpenLabOrder?: (() => void) | undefined;
	onOpenWarrantyModal?: (() => void) | undefined;
	onOpenDiarySheet?: (() => void) | undefined;
	onClose?: (() => void) | undefined;
	testId?: string;
}

export const ChairsidePatientHeaderActions: React.FC<
	ChairsidePatientHeaderActionsProps
> = ({
	handlePrintMedicalCardFast,
	handlePrintForm043uFast,
	handleOpenPrescription,
	handleOpenLabOrder,
	onOpenWarrantyModal,
	onOpenDiarySheet,
	onClose,
	testId = "mobile-chairside-workspace",
}) => {
	const onPrintCard = handlePrintMedicalCardFast ?? handlePrintForm043uFast;

	return (
		<div className="mobile-chairside-hud-actions">
			{onOpenDiarySheet && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onOpenDiarySheet}
					className="mobile-chairside-icon-btn text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Дневник приёма"
					title="Дневник приёма"
					data-testid={`${testId}-diary-drawer-btn`}
					leftIcon={<FileText className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			<DenteButton
				type="button"
				variant="ghost"
				onClick={() => emitClinicEvent("clinical:open-pricelist", {})}
				className="mobile-chairside-icon-btn text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
				aria-label="Прейскурант услуг"
				title="Прейскурант услуг"
				data-testid={`${testId}-header-pricelist-btn`}
				leftIcon={<Tag className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			/>

			{handleOpenPrescription && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={handleOpenPrescription}
					className="mobile-chairside-icon-btn text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Рецептурный бланк на лекарства"
					title="Рецепты на лекарства"
					data-testid={`${testId}-prescription-btn`}
					leftIcon={<Pill className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			{onPrintCard && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onPrintCard}
					className="mobile-chairside-icon-btn text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Печать медицинской карты приёма"
					title="Медицинская карта приёма (печать со штампом)"
					data-testid={`${testId}-print-btn`}
					leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			{handleOpenLabOrder && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={handleOpenLabOrder}
					className="mobile-chairside-icon-btn mobile-chairside-icon-btn-secondary text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Наряд ЗТЛ"
					title="Наряд в лабораторию"
					data-testid={`${testId}-lab-btn`}
					leftIcon={<FlaskConical className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			{onOpenWarrantyModal && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onOpenWarrantyModal}
					className="mobile-chairside-icon-btn mobile-chairside-icon-btn-secondary text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Гарантийный паспорт"
					title="Гарантийный паспорт"
					data-testid={`${testId}-warranty-btn`}
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			{onClose && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onClose}
					className="mobile-chairside-icon-btn text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Свернуть приём"
					data-testid={`${testId}-close-btn`}
					leftIcon={<X className="w-5 h-5 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}
		</div>
	);
};
