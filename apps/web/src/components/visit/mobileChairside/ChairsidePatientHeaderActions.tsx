import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, FlaskConical, MoreHorizontal, Pill, Printer, ShieldCheck, Tag, X } from "lucide-react";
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
	const [isMoreOpen, setIsMoreOpen] = useState(false);
	const triggerRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 56, right: 12 });

	useEffect(() => {
		if (!isMoreOpen) return;
		const rect = triggerRef.current?.getBoundingClientRect();
		if (rect) {
			setMenuPos({
				top: Math.max(8, rect.bottom + 6),
				right: Math.max(8, window.innerWidth - rect.right),
			});
		}
		const handlePointerDown = (e: MouseEvent | TouchEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) return;
			if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
			setIsMoreOpen(false);
		};
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") setIsMoreOpen(false);
		};
		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("touchstart", handlePointerDown);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("touchstart", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isMoreOpen]);

	const runMenuAction = (fn: () => void) => {
		setIsMoreOpen(false);
		fn();
	};

	const menuNode = isMoreOpen ? (
		<div
			ref={menuRef}
			role="menu"
			aria-label="Дополнительные действия приёма"
			data-testid={`${testId}-more-menu`}
			style={{ top: menuPos.top, right: menuPos.right }}
			className="fixed z-[120] w-60 rounded-2xl border border-[var(--line)] bg-[var(--paper)] shadow-xl p-1.5 flex flex-col gap-1"
		>
			<DenteButton
				type="button"
				variant="ghost"
				role="menuitem"
				onClick={() => runMenuAction(() => emitClinicEvent("clinical:open-pricelist", {}))}
				className="w-full min-h-[44px] h-11 justify-start px-3 text-sm font-medium gap-2.5 text-left"
				data-testid={`${testId}-header-pricelist-btn`}
				leftIcon={<Tag className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
			>
				<span>Прейскурант</span>
			</DenteButton>

			{handleOpenPrescription && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					onClick={() => runMenuAction(handleOpenPrescription)}
					className="w-full min-h-[44px] h-11 justify-start px-3 text-sm font-medium gap-2.5 text-left"
					data-testid={`${testId}-prescription-btn`}
					leftIcon={<Pill className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				>
					<span>Назначения</span>
				</DenteButton>
			)}

			{onPrintCard && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					onClick={() => runMenuAction(onPrintCard)}
					className="w-full min-h-[44px] h-11 justify-start px-3 text-sm font-medium gap-2.5 text-left"
					data-testid={`${testId}-print-btn`}
					leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				>
					<span>Печать карты</span>
				</DenteButton>
			)}

			{handleOpenLabOrder && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					onClick={() => runMenuAction(handleOpenLabOrder)}
					className="w-full min-h-[44px] h-11 justify-start px-3 text-sm font-medium gap-2.5 text-left"
					data-testid={`${testId}-lab-btn`}
					leftIcon={<FlaskConical className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				>
					<span>Наряд в лабораторию</span>
				</DenteButton>
			)}

			{onOpenWarrantyModal && (
				<DenteButton
					type="button"
					variant="ghost"
					role="menuitem"
					onClick={() => runMenuAction(onOpenWarrantyModal)}
					className="w-full min-h-[44px] h-11 justify-start px-3 text-sm font-medium gap-2.5 text-left"
					data-testid={`${testId}-warranty-btn`}
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				>
					<span>Гарантийный паспорт</span>
				</DenteButton>
			)}
		</div>
	) : null;

	return (
		<div className="mobile-chairside-hud-actions flex items-center gap-1 shrink-0">
			{onOpenDiarySheet && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onOpenDiarySheet}
					className="mobile-chairside-icon-btn min-w-[44px] min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Дневник приёма"
					title="Дневник приёма"
					data-testid={`${testId}-diary-drawer-btn`}
					leftIcon={<FileText className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}

			<div ref={triggerRef} className="shrink-0">
				<DenteButton
					type="button"
					variant="ghost"
					onClick={() => setIsMoreOpen((prev) => !prev)}
					aria-expanded={isMoreOpen}
					aria-haspopup="menu"
					aria-label="Ещё действия приёма"
					title="Ещё"
					className="mobile-chairside-icon-btn min-w-[44px] min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					data-testid={`${testId}-more-btn`}
					leftIcon={<MoreHorizontal className="w-5 h-5 shrink-0 text-current" aria-hidden="true" />}
				/>
			</div>

			{menuNode && typeof document !== "undefined"
				? createPortal(menuNode, document.body)
				: null}

			{onClose && (
				<DenteButton
					type="button"
					variant="ghost"
					onClick={onClose}
					className="mobile-chairside-icon-btn min-w-[44px] min-h-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)] !p-0"
					aria-label="Свернуть приём"
					data-testid={`${testId}-close-btn`}
					leftIcon={<X className="w-5 h-5 shrink-0 text-current" aria-hidden="true" />}
				/>
			)}
		</div>
	);
};
