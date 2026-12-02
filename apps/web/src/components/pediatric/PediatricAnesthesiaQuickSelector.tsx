import React from "react";
import { AlertTriangle, Check, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import type { PediatricAnestheticDrugId, PediatricAnestheticSpec, PediatricAnesthesiaCalculationResult } from "./pediatricAnesthesiaEngine";
import { PEDIATRIC_ANESTHETIC_SPECS } from "./pediatricAnesthesiaEngine";

export interface PediatricAnesthesiaQuickSelectorProps {
	readonly selectedDrugId: PediatricAnestheticDrugId;
	readonly onSelectDrugId: (id: PediatricAnestheticDrugId) => void;
	readonly carpules: number;
	readonly onSelectCarpules: (c: number) => void;
	readonly calculation: PediatricAnesthesiaCalculationResult;
	readonly isArticaineContraindicated: boolean;
	readonly isMepivacaineContraindicated: boolean;
	readonly onSetMaxSafeDose: () => void;
	readonly onApplyAnesthesia: () => void;
}

export const CARPULE_PRESETS = [0.25, 0.5, 1.0, 1.5] as const;

export const PediatricAnesthesiaQuickSelector: React.FC<PediatricAnesthesiaQuickSelectorProps> = ({
	selectedDrugId, onSelectDrugId, carpules, onSelectCarpules, calculation,
	isArticaineContraindicated, isMepivacaineContraindicated, onSetMaxSafeDose, onApplyAnesthesia,
}) => {
	const currentDrug: PediatricAnestheticSpec = PEDIATRIC_ANESTHETIC_SPECS[selectedDrugId];
	return (
		<div className="space-y-3" data-testid="pediatric-anesthesia-quick-selector">
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				{(["articaine_4", "mepivacaine_3"] as const).map((id) => {
					const item = PEDIATRIC_ANESTHETIC_SPECS[id];
					const isContra = id === "articaine_4" ? isArticaineContraindicated : isMepivacaineContraindicated;
					const isSelected = selectedDrugId === id;
					return (
						<DenteButton
							key={id}
							variant="secondary"
							size="md"
							onClick={() => onSelectDrugId(id)}
							className={`!h-auto min-h-[44px] justify-between p-2.5 rounded-xl text-left whitespace-normal [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
								isSelected ? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--ink)] ring-1 ring-[var(--primary)]/40"
									: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
							}`}
							data-testid={`pediatric-drug-${id === "articaine_4" ? "articaine" : "mepivacaine"}`}
						>
							<span className="min-w-0 pr-2">
								<span className="block text-xs font-semibold truncate">{item.shortLabelRu}</span>
								<span className="block text-[10px] text-[var(--ink-muted)] truncate">{item.tradeNamesRu}</span>
							</span>
							{isContra ? (
								<span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-line)] shrink-0 flex items-center gap-1">
									<AlertTriangle className="h-3 w-3" /><span>Аллергия</span>
								</span>
							) : isSelected ? <Check className="h-4 w-4 text-[var(--primary)] shrink-0" /> : null}
						</DenteButton>
					);
				})}
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
				<div className="flex items-center gap-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)] mr-1">Доза:</span>
					{CARPULE_PRESETS.map((d) => (
						<DenteButton
							key={d}
							variant="secondary"
							size="sm"
							onClick={() => onSelectCarpules(d)}
							className={`${
								carpules === d ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)] ring-1 ring-[var(--primary)]/30 font-semibold"
									: "bg-[var(--paper-soft)] hover:bg-[var(--paper-strong)]"
							}`}
							data-testid={`btn-pediatric-carpules-${d}`}
						>
							{d} карп. ({Math.round(d * currentDrug.mgPerCarpule)} мг)
						</DenteButton>
					))}
				</div>
				<div className="text-xs font-normal text-[var(--ink-muted)]">
					МРД: <span className="font-semibold text-[var(--ink)] font-mono">{calculation.maxAllowedTotalDoseMg} мг</span> (макс. {calculation.maxSafeCarpulesCount} карп.)
				</div>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
				<div className="flex items-center gap-2 min-w-0">
					{calculation.isOverdose ? (
						<div className="flex items-center gap-1.5 text-xs font-medium bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)] px-2.5 py-1 rounded-lg">
							<AlertTriangle className="h-4 w-4 shrink-0 text-[var(--warning-ink)]" />
							<span>Превышение МРД ({calculation.totalDoseAdministeredMg} мг &gt; {calculation.maxAllowedTotalDoseMg} мг)</span>
						</div>
					) : calculation.isContraindicated ? (
						<div className="flex items-center gap-1.5 text-xs font-medium bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-line)] px-2.5 py-1 rounded-lg">
							<ShieldAlert className="h-4 w-4 shrink-0 text-[var(--danger-ink)]" /><span>Противопоказание по анамнезу</span>
						</div>
					) : (
						<div className="flex items-center gap-1.5 text-xs font-medium bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)] px-2.5 py-1 rounded-lg">
							<ShieldCheck className="h-4 w-4 shrink-0 text-[var(--success-ink)]" />
							<span>Доза безопасна: {calculation.totalDoseAdministeredMg} мг ({calculation.doseUtilizationPercent}% МРД)</span>
						</div>
					)}
					{calculation.isOverdose && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onSetMaxSafeDose}
							leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--primary)]" />}
							data-testid="btn-reduce-to-safe-dose"
						>
							Снизить до нормы
						</DenteButton>
					)}
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onApplyAnesthesia}
					leftIcon={<Check className="h-3.5 w-3.5 text-[var(--primary)]" />}
					className="rounded-xl border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold"
					data-testid="btn-apply-anesthesia-protocol"
				>
					Внести анестезию в протокол
				</DenteButton>
			</div>
		</div>
	);
};

export default PediatricAnesthesiaQuickSelector;
