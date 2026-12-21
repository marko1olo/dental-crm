import React from "react";
import { CheckCircle2, ChevronDown, ClipboardList, Download, Printer, RotateCcw, SlidersHorizontal, Truck } from "lucide-react";
import { DenteButton } from "../ui";

export interface DirectRvgFooterProps {
	selectedTeeth: string[];
	calculatedDoseMicrosv?: number | undefined;
	isSaving: boolean;
	hasImage?: boolean | undefined;
	onClose?: (() => void) | undefined;
	onExportDicom: () => void;
	onSendToLab: () => void;
	onSaveToEmr: () => void;
	onSendToPlan?: (() => void) | undefined;
	onRetake?: (() => void) | undefined;
	onPrintReport?: (() => void) | undefined;
}

/**
 * DirectRvgFooter
 *
 * Strict, high-contrast action bar for the chairside dental RVG workstation.
 * Primary CTA: «Прикрепить снимок» (var(--primary), #0f766e in Darkroom >= 4.5:1)
 * Left of Primary CTA: «Отмена» (Mandate 8am)
 * Secondary action: «Переснять» (only when image exists)
 * Actions dropdown: «В план лечения», «В лабораторию (ЗТЛ)», «Экспорт DICOM/JPEG», «Печать заключения».
 */
export const DirectRvgFooter: React.FC<DirectRvgFooterProps> = ({
	selectedTeeth,
	isSaving,
	hasImage = true,
	onClose,
	onExportDicom,
	onSendToLab,
	onSaveToEmr,
	onSendToPlan,
	onRetake,
	onPrintReport,
}) => {
	const [isMenuOpen, setIsMenuOpen] = React.useState(false);
	const menuRef = React.useRef<HTMLDivElement | null>(null);
	const toothLabel = selectedTeeth.length > 0 ? selectedTeeth.join(", ") : "";

	React.useEffect(() => {
		if (!isMenuOpen) return;
		const handleOutside = (event: MouseEvent) => {
			if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) {
				setIsMenuOpen(false);
			}
		};
		document.addEventListener("mousedown", handleOutside);
		return () => document.removeEventListener("mousedown", handleOutside);
	}, [isMenuOpen]);

	const statusText = hasImage
		? toothLabel
			? `Зуб ${toothLabel} · Готов к прикреплению в карту визита`
			: "Готов к прикреплению в карту визита"
		: "Снимок не получен";

	return (
		<div className="rvg-capture-footer">
			<div className="rvg-footer-left-info">
				<span className="text-xs text-slate-400" data-testid="rvg-footer-status">
					{statusText}
				</span>
			</div>

			<div className="rvg-footer-actions-group">
				{/* Secondary Action: Retake Scan (only relevant once an image exists) */}
				{onRetake && hasImage && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onRetake}
						className="rvg-action-btn-secondary shrink-0"
						title="Повторный захват кадра с датчика (клавиша пробел)"
						data-testid="rvg-retake-btn"
						leftIcon={<RotateCcw className="w-4 h-4 text-current opacity-80 shrink-0" />}
					>
						<span>Переснять</span>
					</DenteButton>
				)}

				{/* Collapsed Actions Dropdown Menu */}
				<div className="relative inline-block text-left shrink-0" ref={menuRef}>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => setIsMenuOpen((prev) => !prev)}
						className="rvg-action-btn-secondary"
						title="Дополнительные клинические действия"
						data-testid="rvg-actions-dropdown-trigger"
						aria-expanded={isMenuOpen}
						leftIcon={<SlidersHorizontal className="w-4 h-4 text-current opacity-80" />}
						rightIcon={<ChevronDown className="w-3.5 h-3.5 text-current opacity-70 ml-0.5" />}
					>
						<span>Действия</span>
					</DenteButton>

					<div
						className={`absolute right-0 bottom-full mb-2 w-56 rounded-lg bg-[var(--paper)] border border-[var(--line)] shadow-xl p-1 z-50 flex flex-col gap-1 backdrop-blur-md ${isMenuOpen ? "block" : "hidden"}`}
						role="menu"
					>
						{onSendToPlan && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => { setIsMenuOpen(false); onSendToPlan(); }}
								className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink)] hover:bg-[var(--paper-soft)] gap-2"
								title="Прикрепить снимок к активному плану лечения пациента"
								data-testid="rvg-send-plan-btn"
								leftIcon={<ClipboardList className="w-3.5 h-3.5 opacity-80" />}
							>
								<span>В план лечения</span>
							</DenteButton>
						)}

						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => { setIsMenuOpen(false); onSendToLab(); }}
							className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink)] hover:bg-[var(--paper-soft)] gap-2"
							title="Прикрепить снимок к текущему заказу зуботехнической лаборатории"
							data-testid="rvg-send-lab-btn"
							leftIcon={<Truck className="w-3.5 h-3.5 opacity-80" />}
						>
							<span>В лабораторию (ЗТЛ)</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => { setIsMenuOpen(false); onExportDicom(); }}
							className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink)] hover:bg-[var(--paper-soft)] gap-2"
							title="Экспортировать снимок в DICOM 3.0 / TIFF / JPEG"
							data-testid="rvg-export-dicom-btn"
							leftIcon={<Download className="w-3.5 h-3.5 opacity-80" />}
						>
							<span>Экспорт DICOM/JPEG</span>
						</DenteButton>

						{onPrintReport && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => { setIsMenuOpen(false); onPrintReport(); }}
								className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink)] hover:bg-[var(--paper-soft)] gap-2"
								title="Печать заключения и рентгенологического протокола"
								data-testid="rvg-print-report-btn"
								leftIcon={<Printer className="w-3.5 h-3.5 opacity-80" />}
							>
								<span>Печать заключения</span>
							</DenteButton>
						)}
					</div>
				</div>

				{/* Cancel Button — placed immediately left of Primary CTA (Mandate 8am) */}
				{onClose && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						className="rvg-action-btn-secondary shrink-0"
						data-testid="rvg-cancel-btn"
					>
						<span>Отмена</span>
					</DenteButton>
				)}

				{/* Primary CTA: Exactly 1 Primary Action (#0f766e in Darkroom >= 4.5:1, h-9 desktop / h-11 mobile) */}
				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={isSaving ? undefined : onSaveToEmr}
					aria-busy={isSaving}
					className="rvg-action-btn-primary h-9 min-h-[36px] max-md:h-11 max-md:min-h-[44px]"
					title={
						isSaving
							? "Сохранение снимка и протокола исследования в медицинскую карту"
							: "Прикрепить снимок к зубу и карте визита"
					}
					data-testid="rvg-save-emr-btn"
					leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
				>
					<span>{isSaving ? "Сохранение" : "Прикрепить снимок"}</span>
				</DenteButton>
			</div>
		</div>
	);
};

export default DirectRvgFooter;
