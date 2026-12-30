/**
 * apps/web/src/components/settings/clinic/taxationModules/TaxSystemSelector.tsx
 *
 * Statutory Taxation System Selector (4 standard Russian tax regimes for dental clinics).
 * Compliant with 54-FZ FFD 1.2 Tag 1055 and Chapters 25, 26.2, 26.5 of the Tax Code of the Russian Federation.
 */

import { CheckCircle2, Info, Scale } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../../ui";
import {
	type CanonicalTaxationSystem,
	TAXATION_SYSTEMS,
	type TaxationSystemConfig,
} from "./TaxationCardTypes";

interface TaxSystemSelectorProps {
	activeTaxation: CanonicalTaxationSystem;
	onSelectTaxation: (systemId: CanonicalTaxationSystem) => void;
}

export const TaxSystemSelector: React.FC<TaxSystemSelectorProps> = ({
	activeTaxation,
	onSelectTaxation,
}) => {
	const currentSystem: TaxationSystemConfig | undefined =
		TAXATION_SYSTEMS.find((s) => s.id === activeTaxation) ??
		TAXATION_SYSTEMS[0];

	return (
		<div className="space-y-2.5" data-testid="tax-system-selector-section">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Scale size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>Система налогообложения (СНО):</span>
				</span>
				<span className="text-[11px] text-[var(--muted)]">
					Автоматически подставляется в кассовые чеки и отчёты
				</span>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
				{TAXATION_SYSTEMS.map((system) => {
					const isSelected = activeTaxation === system.id;
					return (
						<DenteButton
							key={system.id}
							type="button"
							variant="secondary"
							multiline
							fullWidth
							data-testid={`btn-taxation-${system.id}`}
							aria-pressed={isSelected}
							onClick={() => onSelectTaxation(system.id)}
							className={`h-auto py-3 px-3.5 rounded-[10px] text-left items-stretch justify-between min-h-[88px] whitespace-normal ${
								isSelected
									? "border-[var(--teal)] bg-[rgba(13,148,136,0.08)] ring-1 ring-[var(--teal)] text-[var(--ink)]"
									: "bg-[var(--paper-strong)] hover:border-[var(--ink)]/30 text-[var(--muted)]"
							}`}
						>
							<div className="flex flex-col justify-between h-full w-full min-w-0 gap-2">
								<div className="w-full min-w-0">
									<div className="flex items-center justify-between gap-1.5">
										<span className="font-bold text-xs text-[var(--ink)] break-words">
											{system.shortName}
										</span>
										{isSelected ? (
											<CheckCircle2
												size={15}
												className="text-[var(--teal-text)] shrink-0"
											/>
										) : (
											<span className="w-3.5 h-3.5 rounded-full border border-[var(--line)] shrink-0" />
										)}
									</div>
									<span className="text-[11px] text-[var(--muted)] block mt-1 leading-snug font-normal whitespace-normal break-words">
										{system.rateDescription}
									</span>
								</div>
								<div className="pt-1.5 border-t border-[var(--line)] w-full min-w-0">
									<span className="text-[11px] font-medium text-[var(--ink)] block whitespace-normal break-words">
										{system.vatRule}
									</span>
								</div>
							</div>
						</DenteButton>
					);
				})}
			</div>

			{currentSystem && (
				<div className="px-3 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--muted)] flex items-center gap-2">
					<Info size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>
						<strong className="text-[var(--ink)]">{currentSystem.name}:</strong>{" "}
						{currentSystem.recommendedFor}
					</span>
				</div>
			)}
		</div>
	);
};
