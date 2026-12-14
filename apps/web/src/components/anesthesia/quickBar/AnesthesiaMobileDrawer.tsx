/**
 * @dental/web/components/anesthesia/quickBar/AnesthesiaMobileDrawer.tsx
 * Native Mobile Bottom Sheet Drawer for Anesthesia (Apple HIG Mandates 8ze, 8am, 8e)
 * 36x5px Drag Handle, min-h-[44px] touch target, sticky primary CTA, 0px horizontal scroll.
 */

import React from "react";
import { CheckCircle2, Syringe } from "lucide-react";
import {
	DenteButton,
	DenteCheckbox,
	DenteSegmented,
	ResponsiveModalSurface,
	type DenteSegmentedOption,
} from "../../ui";
import {
	CARPULE_PRESETS,
	CLINICAL_FAST_PRESETS,
	type AnestheticDrugId,
	type InjectionTechniqueId,
} from "../anesthesiaCatalogData";

type MobileTechniqueId = "infiltration" | "mandibular_torus" | "intraligamentary_sta";

const MOBILE_TECHNIQUE_OPTIONS: readonly DenteSegmentedOption<MobileTechniqueId>[] = [
	{ value: "infiltration", label: "Инфильтрация" },
	{ value: "mandibular_torus", label: "Проводниковая" },
	{ value: "intraligamentary_sta", label: "Интралигамент." },
];

export interface AnesthesiaMobileDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly techniqueId: InjectionTechniqueId;
	readonly onSelectTechnique: (tech: InjectionTechniqueId) => void;
	readonly selectedDrugId: AnestheticDrugId | "none";
	readonly carpulesCount: number;
	readonly onSelectCount: (count: number) => void;
	readonly onDecrease: () => void;
	readonly onIncrease: () => void;
	readonly isAspirationNegative: boolean;
	readonly onToggleAspiration: () => void;
	readonly onApplyAnesthesia: (drugId: AnestheticDrugId | "none", count: number, technique?: InjectionTechniqueId) => void;
}

export function AnesthesiaMobileDrawer({
	isOpen,
	onClose,
	techniqueId,
	onSelectTechnique,
	selectedDrugId,
	carpulesCount,
	onSelectCount,
	onDecrease,
	onIncrease,
	isAspirationNegative,
	onToggleAspiration,
	onApplyAnesthesia,
}: AnesthesiaMobileDrawerProps) {
	if (!isOpen) return null;

	const activeTechnique: MobileTechniqueId =
		techniqueId === "mandibular_torus" || techniqueId === "intraligamentary_sta"
			? techniqueId
			: "infiltration";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Обезболивание у кресла"
			size="md"
			mobilePresentation="bottom-sheet"
			testId="anesthesia-mobile-sheet"
			footer={
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					fullWidth
					clinicalAutonomy
					onClick={() => {
						onApplyAnesthesia(selectedDrugId, carpulesCount);
						onClose();
					}}
					className="primary-button"
					data-testid="btn-mobile-sheet-apply-anesthesia"
					leftIcon={<CheckCircle2 size={16} />}
				>
					<span>Внести в карту приёма ({carpulesCount} карп.)</span>
				</DenteButton>
			}
		>
			<div className="flex flex-col gap-3">
				<DenteSegmented<MobileTechniqueId>
					options={MOBILE_TECHNIQUE_OPTIONS}
					value={activeTechnique}
					onChange={(next) => onSelectTechnique(next)}
					fullWidth
					size="sm"
					ariaLabel="Техника анестезии"
				/>

				<div className="flex flex-col gap-2">
					<span className="text-xs font-bold text-[var(--ink)]">Препарат:</span>
					{CLINICAL_FAST_PRESETS.map((cp) => (
						<DenteButton
							key={cp.testId}
							type="button"
							variant="secondary"
							size="lg"
							multiline
							onClick={() => {
								onApplyAnesthesia(cp.drugId, cp.drugId === "none" ? 0 : carpulesCount, cp.defaultTechnique ?? techniqueId);
								onClose();
							}}
							className={`w-full !justify-between ${selectedDrugId === cp.drugId ? "border-2 border-[var(--primary)] bg-[var(--teal-surface)] font-bold" : ""}`}
						>
							<div className="flex items-center justify-between gap-2 w-full">
								<div className="flex items-center gap-2 min-w-0 flex-1 pr-2">
									{cp.drugId === "none" ? (
										<CheckCircle2 size={16} className="text-[var(--ink-muted)] shrink-0" />
									) : (
										<Syringe size={16} className={cp.isCardioRecommended ? "text-amber-600 shrink-0" : "text-[var(--primary)] shrink-0"} />
									)}
									<span className="truncate text-left block text-xs">{cp.shortLabelRu}</span>
								</div>
								<span className="text-[var(--muted)] text-[11px] shrink-0 text-right whitespace-nowrap">{cp.subLabelRu}</span>
							</div>
						</DenteButton>
					))}
				</div>

				<div className="flex flex-col gap-1.5 pt-1">
					<span className="text-xs font-bold text-[var(--ink)]">Количество карпул:</span>
					<div className="flex items-center gap-1.5 flex-wrap">
						<fieldset className="flex-1 inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 m-0 min-h-[44px] gap-0.5" aria-label="Быстрый выбор карпул">
							{CARPULE_PRESETS.map((cp) => (
								<DenteButton
									key={cp.count}
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => onSelectCount(cp.count)}
									className={`flex-1 min-h-[44px] ${carpulesCount === cp.count ? "bg-[var(--teal-surface)] text-[var(--teal-strong)] font-bold border-[var(--teal)]" : ""}`}
								>
									{cp.label}
								</DenteButton>
							))}
						</fieldset>
						<div className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 shrink-0">
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={onDecrease}
								className="min-h-[44px] min-w-[44px] px-0"
								aria-label="Уменьшить дозу"
							>
								−
							</DenteButton>
							<span className="px-2.5 text-xs font-bold font-mono text-[var(--ink)]">
								{carpulesCount}
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={onIncrease}
								className="min-h-[44px] min-w-[44px] px-0"
								aria-label="Увеличить дозу"
							>
								+
							</DenteButton>
						</div>
					</div>
				</div>

				<div className="p-2.5 min-h-[44px] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
					<DenteCheckbox
						checked={isAspirationNegative}
						onCheckedChange={onToggleAspiration}
						label="Аспирационная проба отрицательная (−)"
					/>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}
