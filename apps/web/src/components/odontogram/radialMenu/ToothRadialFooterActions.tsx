import { isValidOdontogramToothNumber } from "@dental/shared";
import { Camera, Coins, FlaskConical } from "lucide-react";
import type React from "react";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { showToast } from "../../GlobalToast";
import { DentalHandpiece, DentalImplant, EndoFileCanal } from "../../icons/DentalIcons";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";

export interface ToothRadialFooterActionsProps {
	readonly toothNumber?: number | undefined;
	readonly currentState?: string | undefined;
	readonly toothScanThumbnail?: { id: string; url: string; title: string } | null | undefined;
	readonly scanLoadError?: string | null | undefined;
	readonly onRetryLoadScan?: (() => void) | undefined;
	readonly onOpenRvg?: (() => void) | undefined;
	readonly onOpenTherapy?: (() => void) | undefined;
	readonly onAddToInvoice?: (() => void) | undefined;
	readonly onOpenEndo?: (() => void) | undefined;
	readonly onOrderLab?: ((toothNumber: number) => void) | undefined;
	readonly onClose: () => void;
}

export const ToothRadialFooterActions: React.FC<ToothRadialFooterActionsProps> = ({
	toothNumber,
	currentState,
	toothScanThumbnail,
	scanLoadError,
	onRetryLoadScan,
	onOpenRvg,
	onOpenTherapy,
	onAddToInvoice,
	onOpenEndo,
	onOrderLab,
	onClose,
}) => {
	const { hasDentalLab } = useWorkspaceProfile();
	const showLabAction = hasDentalLab || isDemoShowcaseMode();
	const handleOrderLab = () => {
		if (toothNumber === undefined || !isValidOdontogramToothNumber(toothNumber)) {
			showToast("Выберите зуб на формуле", "warning", 3000);
			return;
		}
		if (onOrderLab) {
			onOrderLab(toothNumber);
		} else if (typeof window !== "undefined") {
			useModalOrchestratorStore.getState().open({ kind: "lab_order", payload: {
						toothFdi: String(toothNumber),
						toothNumber: String(toothNumber),
					} });
		}
		onClose();
	};

	const secondaryBtnCls =
		"w-full min-h-[44px] sm:min-h-[36px] px-3 py-1.5 sm:py-1 rounded-xl text-xs font-semibold shadow-2xs whitespace-nowrap";

	return (
		<div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-[var(--line-subtle)]">
			<DenteButton
				type="button"
				variant="secondary"
				onClick={() => {
					if (scanLoadError && onRetryLoadScan) {
						onRetryLoadScan();
						return;
					}
					onOpenRvg?.();
					onClose();
				}}
				className={secondaryBtnCls}
				title={
					scanLoadError
						? scanLoadError
						: toothScanThumbnail
							? "Посмотреть снимок RVG"
							: "Захват снимка визиографа (RVG)"
				}
			>
				{scanLoadError ? (
					<span className="flex items-center gap-1.5 font-semibold text-[var(--warn-fg)]">
						<Camera size={13} className="shrink-0 text-current" />
						<span>Снимок · Повторить</span>
					</span>
				) : toothScanThumbnail ? (
					<span className="flex items-center gap-1.5 font-bold">
						<span className="w-2 h-2 rounded-full bg-[var(--primary)] animate-pulse" />
						<span>Снимок RVG</span>
					</span>
				) : (
					<span className="flex items-center gap-1.5 font-semibold">
						<Camera size={13} className="shrink-0 text-[var(--ink-muted)]" />
						<span>Снимок RVG</span>
					</span>
				)}
			</DenteButton>
			{showLabAction && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleOrderLab}
					className={secondaryBtnCls}
					title={toothNumber !== undefined ? `Заказать в ЗТЛ: зуб ${toothNumber}` : "Заказать в ЗТЛ"}
					data-testid="radial-menu-footer-order-lab-btn"
					leftIcon={<FlaskConical size={13} className="shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>Заказать в ЗТЛ</span>
				</DenteButton>
			)}
			{(currentState === "Implant" || currentState === "implant") && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => {
						if (typeof window !== "undefined") {
							useModalOrchestratorStore.getState().openStudio({ kind: "surgery", scenario: "implant" });
						}
						onClose();
					}}
					className="flex-1 min-h-[44px] sm:min-h-[36px] px-2.5 py-1.5 sm:py-1 rounded-xl text-xs font-semibold text-[var(--teal-text)] hover:bg-[var(--teal-surface)] border-[var(--teal-border)] shadow-2xs"
					data-testid="radial-menu-footer-surgery-passport-btn"
					title={toothNumber !== undefined ? `Паспорт имплантата #${toothNumber} / Хирургия` : "Паспорт имплантата / Хирургия"}
					leftIcon={<DentalImplant size={13} className="shrink-0 text-current" />}
				>
					<span>Паспорт имплантата</span>
				</DenteButton>
			)}
			{onOpenTherapy && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => { onOpenTherapy(); onClose(); }}
					className={secondaryBtnCls}
					leftIcon={<DentalHandpiece size={13} className="shrink-0 text-current" />}
				>
					<span>Терапия</span>
				</DenteButton>
			)}
			{onAddToInvoice && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => { onAddToInvoice(); onClose(); }}
					className={secondaryBtnCls}
					leftIcon={<Coins size={13} className="shrink-0 text-[var(--ink-muted)]" />}
				>
					<span>В смету</span>
				</DenteButton>
			)}
			{onOpenEndo && !onAddToInvoice && (
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => { onOpenEndo(); onClose(); }}
					className={secondaryBtnCls}
					leftIcon={<EndoFileCanal size={13} className="shrink-0 text-current" />}
				>
					<span>Каналы</span>
				</DenteButton>
			)}
		</div>
	);
};
