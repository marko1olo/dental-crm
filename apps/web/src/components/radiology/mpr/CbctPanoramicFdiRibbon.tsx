/**
 * DENTE CRM — Interactive Panoramic FDI Tooth Ribbon & Navigation Module
 * Standards: FDI World Dental Federation Two-Digit System, ISO 3950, DICOM PS 3.3
 * Mandates: 8e (Doctor Autonomy), 8k (Clinical Density 28–32px, 0-clutter)
 */

import React, { useMemo, useState } from "react";
import { X, ChevronDown, Check } from "lucide-react";
import type { DentalArchCurve } from "../dentalCurveEngine";
import { DenteButton } from "../../ui";

export interface CbctPanoramicFdiRibbonProps {
	readonly activeToothFdi?: string | number | undefined;
	readonly onSelectTooth: (toothFdi: number | string) => void;
	readonly onSwitchJaw?: ((jaw: "mandible" | "maxilla") => void) | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly archCurve?: DentalArchCurve | undefined;
	readonly className?: string | undefined;
}

// FDI Teeth Definition per Quadrants
const MAXILLARY_TEETH_RIGHT = [18, 17, 16, 15, 14, 13, 12, 11] as const;
const MAXILLARY_TEETH_LEFT = [21, 22, 23, 24, 25, 26, 27, 28] as const;
const MANDIBULAR_TEETH_RIGHT = [48, 47, 46, 45, 44, 43, 42, 41] as const;
const MANDIBULAR_TEETH_LEFT = [31, 32, 33, 34, 35, 36, 37, 38] as const;

export const CbctPanoramicFdiRibbon: React.FC<CbctPanoramicFdiRibbonProps> = ({
	activeToothFdi,
	onSelectTooth,
	onSwitchJaw,
	onClose,
	archCurve,
	className = "",
}) => {
	// Auto-select jaw based on archCurve or fallback to mandible (dominant in implantology)
	const [activeJaw, setActiveJaw] = useState<"mandible" | "maxilla">(() => {
		return archCurve?.jawType === "maxilla" ? "maxilla" : "mandible";
	});

	const activeFdiStr = useMemo(() => {
		if (activeToothFdi === undefined || activeToothFdi === null) return null;
		return String(activeToothFdi);
	}, [activeToothFdi]);

	// Auto-detect if active tooth belongs to maxilla or mandible to sync tab if needed
	const activeToothNum = activeFdiStr ? Number.parseInt(activeFdiStr, 10) : null;
	const isCurrentToothMaxillary =
		activeToothNum !== null &&
		((activeToothNum >= 11 && activeToothNum <= 18) || (activeToothNum >= 21 && activeToothNum <= 28));
	const isCurrentToothMandibular =
		activeToothNum !== null &&
		((activeToothNum >= 31 && activeToothNum <= 38) || (activeToothNum >= 41 && activeToothNum <= 48));

	// Effective jaw view
	const effectiveJaw =
		isCurrentToothMaxillary ? "maxilla" : isCurrentToothMandibular ? "mandible" : activeJaw;

	const rightTeeth = effectiveJaw === "maxilla" ? MAXILLARY_TEETH_RIGHT : MANDIBULAR_TEETH_RIGHT;
	const leftTeeth = effectiveJaw === "maxilla" ? MAXILLARY_TEETH_LEFT : MANDIBULAR_TEETH_LEFT;

	const handleToothClick = (tooth: number) => {
		const isMax = (tooth >= 11 && tooth <= 18) || (tooth >= 21 && tooth <= 28);
		const targetJaw: "mandible" | "maxilla" = isMax ? "maxilla" : "mandible";
		if (targetJaw !== activeJaw) {
			setActiveJaw(targetJaw);
			onSwitchJaw?.(targetJaw);
		}
		onSelectTooth(tooth);
	};

	return (
		<div
			className={`flex items-center justify-between gap-1.5 px-2 py-1 bg-[var(--paper-strong)] border-b border-[var(--line)] select-none z-20 text-xs ${className}`}
			data-testid="cbct-panoramic-fdi-ribbon"
			role="toolbar"
			aria-label="Навигационная лента зубов FDI"
		>
			{/* Left: Jaw Selector Tabs [Н/Ч | В/Ч] */}
			<div className="flex items-center gap-1 shrink-0">
				<span className="text-[10px] font-bold text-[var(--text-muted)] mr-1 hidden sm:inline-block">
					FDI:
				</span>
				<div className="inline-flex rounded-md p-0.5 bg-[var(--paper-soft)] border border-[var(--line)]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							setActiveJaw("mandible");
							onSwitchJaw?.("mandible");
						}}
						style={{ paddingInline: 6 }}
						className={`h-6 min-h-0 max-md:min-h-[44px] py-0.5 rounded text-[10px] font-bold border ${
							effectiveJaw === "mandible"
								? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/40 shadow-xs"
								: "bg-transparent border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"
						}`}
						data-testid="cbct-fdi-tab-mandible"
						title="Нижняя челюсть (48..38)"
					>
						Н/Ч
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							setActiveJaw("maxilla");
							onSwitchJaw?.("maxilla");
						}}
						style={{ paddingInline: 6 }}
						className={`h-6 min-h-0 max-md:min-h-[44px] py-0.5 rounded text-[10px] font-bold border ${
							effectiveJaw === "maxilla"
								? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)]/40 shadow-xs"
								: "bg-transparent border-transparent text-[var(--text-muted)] hover:text-[var(--text)]"
						}`}
						data-testid="cbct-fdi-tab-maxilla"
						title="Верхняя челюсть (18..28)"
					>
						В/Ч
					</DenteButton>
				</div>
			</div>

			{/* Center: Anatomical FDI Teeth Buttons Ribbon */}
			<div
				className="flex-1 min-w-0 flex items-center md:justify-center gap-1 overflow-x-auto no-scrollbar py-0.5 pr-2"
				style={{
					WebkitMaskImage:
						"linear-gradient(to right, #000 0%, #000 calc(100% - 10px), transparent 100%)",
					maskImage:
						"linear-gradient(to right, #000 0%, #000 calc(100% - 10px), transparent 100%)",
				}}
			>
				{/* Right Quadrant (Patient's Right / Image Left): 48..41 or 18..11 */}
				<div className="flex items-center gap-0.5 shrink-0">
					{rightTeeth.map((tooth) => {
						const isSelected = activeFdiStr === String(tooth);
						return (
							<DenteButton
								key={tooth}
								type="button"
								variant="secondary"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									handleToothClick(tooth);
								}}
								style={{ paddingInline: 2 }}
								className={`min-w-[31px] sm:min-w-[28px] h-7 min-h-[28px] max-md:min-h-[44px] rounded text-[11px] font-mono font-bold relative shadow-none border ${
									isSelected
										? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] shadow-xs z-10"
										: "bg-[var(--paper)] text-[var(--text)] hover:bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--primary)]/50"
								}`}
								title={`Сфокусировать срез и 3D-прицел на зубе #${tooth}`}
								aria-label={`Зуб FDI ${tooth}`}
								aria-pressed={isSelected}
								data-testid={`cbct-fdi-tooth-btn-${tooth}`}
							>
								{tooth}
							</DenteButton>
						);
					})}
				</div>

				{/* Anatomical Midline Separator */}
				<div className="w-px h-5 bg-[var(--line)] mx-1 shrink-0" role="separator" title="Медиальная линия" />

				{/* Left Quadrant (Patient's Left / Image Right): 31..38 or 21..28 */}
				<div className="flex items-center gap-0.5 shrink-0">
					{leftTeeth.map((tooth) => {
						const isSelected = activeFdiStr === String(tooth);
						return (
							<DenteButton
								key={tooth}
								type="button"
								variant="secondary"
								size="sm"
								onClick={(e) => {
									e.stopPropagation();
									handleToothClick(tooth);
								}}
								style={{ paddingInline: 2 }}
								className={`min-w-[31px] sm:min-w-[28px] h-7 min-h-[28px] max-md:min-h-[44px] rounded text-[11px] font-mono font-bold relative shadow-none border ${
									isSelected
										? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] shadow-xs z-10"
										: "bg-[var(--paper)] text-[var(--text)] hover:bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--primary)]/50"
								}`}
								title={`Сфокусировать срез и 3D-прицел на зубе #${tooth}`}
								aria-label={`Зуб FDI ${tooth}`}
								aria-pressed={isSelected}
								data-testid={`cbct-fdi-tooth-btn-${tooth}`}
							>
								{tooth}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{/* Right: Active Tooth Badge & Close Button */}
			<div className="hidden sm:flex items-center gap-1.5 shrink-0 pl-1.5 border-l border-[var(--line)]">
				{activeFdiStr && (
					<span
						className="px-1.5 py-0.5 rounded bg-[var(--primary)]/15 border border-[var(--primary)]/40 text-[var(--primary)] font-mono text-[10px] font-bold"
						data-testid="cbct-fdi-active-badge"
					>
						#{activeFdiStr}
					</span>
				)}
				{onClose && (
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={(e) => {
							e.stopPropagation();
							onClose();
						}}
						className="w-6 h-6 min-w-[24px] min-h-[24px] px-0 rounded text-[var(--text-muted)] hover:text-[var(--text)]"
						title="Скрыть зубную формулу FDI"
						aria-label="Закрыть ленту зубов"
						data-testid="cbct-fdi-close-btn"
					>
						<X className="w-3.5 h-3.5" />
					</DenteButton>
				)}
			</div>
		</div>
	);
};

export default CbctPanoramicFdiRibbon;
