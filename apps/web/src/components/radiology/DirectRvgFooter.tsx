import React from "react";
import { CheckCircle2, ChevronDown, ClipboardList, Download, MoreHorizontal, Printer, RotateCcw, Truck } from "lucide-react";
import { DenteButton } from "../ui";

export interface DirectRvgFooterProps {
	selectedTeeth: string[];
	calculatedDoseMicrosv?: number | undefined;
	isSaving: boolean;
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
 * Primary CTA: «Прикрепить снимок к зубу и карте визита» (var(--teal))
 * Secondary action: «Переснять (Space)»
 * Actions dropdown: «В план лечения», «В лабораторию (ЗТЛ)», «Экспорт DICOM/JPEG», «Печать заключения».
 *
 * Governed by Mandate 8e (Doctor Autonomy) and Mandates 8am, 8zd.
 */
export const DirectRvgFooter: React.FC<DirectRvgFooterProps> = ({
	selectedTeeth,
	isSaving,
	onExportDicom,
	onSendToLab,
	onSaveToEmr,
	onSendToPlan,
	onRetake,
	onPrintReport,
}) => {
	const [isMenuOpen, setIsMenuOpen] = React.useState(false);
	const toothLabel = selectedTeeth.length > 0 ? selectedTeeth.join(", ") : "—";

	return (
		<div className="rvg-capture-footer">
			<div className="rvg-footer-left-info">
				<span className="font-mono text-xs text-[var(--muted,#94a3b8)]">
					Зуб FDI #{toothLabel} · Готовность к сохранению в карту визита
				</span>
			</div>

			<div className="rvg-footer-actions-group">
				{/* Secondary Action: Retake Scan (Space) */}
				{onRetake && (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onRetake}
						className="secondary-button rvg-action-btn-secondary"
						title="Повторный захват кадра с датчика (Space)"
						data-testid="rvg-retake-btn"
						leftIcon={<RotateCcw className="w-3.5 h-3.5 text-current opacity-80" />}
					>
						<span>Переснять (Space)</span>
					</DenteButton>
				)}

				{/* Collapsed Actions Dropdown Menu */}
				<div className="relative inline-block text-left">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => setIsMenuOpen((prev) => !prev)}
						className="secondary-button rvg-action-btn-secondary"
						title="Дополнительные клинические действия"
						data-testid="rvg-actions-dropdown-trigger"
						aria-expanded={isMenuOpen}
						leftIcon={<MoreHorizontal className="w-3.5 h-3.5 text-current opacity-80" />}
						rightIcon={<ChevronDown className="w-3 h-3 text-current opacity-70 ml-0.5" />}
					>
						<span>Действия</span>
					</DenteButton>

					<div
						className={`absolute right-0 bottom-full mb-2 w-56 rounded-lg bg-[var(--paper,#0b1120)] border border-[var(--line,#334155)] shadow-xl p-1 z-50 flex flex-col gap-1 backdrop-blur-md ${isMenuOpen ? "block" : "hidden"}`}
						role="menu"
					>
						{onSendToPlan && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => { setIsMenuOpen(false); onSendToPlan(); }}
								className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink,#e2e8f0)] hover:bg-[var(--paper-soft,rgba(255,255,255,0.1))] gap-2"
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
							className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink,#e2e8f0)] hover:bg-[var(--paper-soft,rgba(255,255,255,0.1))] gap-2"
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
							className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink,#e2e8f0)] hover:bg-[var(--paper-soft,rgba(255,255,255,0.1))] gap-2"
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
								className="w-full justify-start text-left px-3 py-2 text-xs text-[var(--ink,#e2e8f0)] hover:bg-[var(--paper-soft,rgba(255,255,255,0.1))] gap-2"
								title="Печать заключения и рентгенологического протокола"
								data-testid="rvg-print-report-btn"
								leftIcon={<Printer className="w-3.5 h-3.5 opacity-80" />}
							>
								<span>Печать заключения</span>
							</DenteButton>
						)}
					</div>
				</div>

				{/* Primary CTA: Exactly 1 Primary Action (#0d9488) */}
				<DenteButton
					type="button"
					variant="primary"
					onClick={isSaving ? undefined : onSaveToEmr}
					aria-busy={isSaving}
					className="primary-button rvg-action-btn-primary"
					title={
						isSaving
							? "Сохранение снимка и протокола исследования в медицинскую карту..."
							: "Прикрепить снимок к зубу и карте визита"
					}
					data-testid="rvg-save-emr-btn"
					leftIcon={<CheckCircle2 className="w-4 h-4" />}
				>
					<span>{isSaving ? "Сохранение..." : "Прикрепить снимок к зубу и карте визита"}</span>
				</DenteButton>
			</div>
		</div>
	);
};

export default DirectRvgFooter;
