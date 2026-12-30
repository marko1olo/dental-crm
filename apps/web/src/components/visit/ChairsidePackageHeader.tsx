/**
 * ChairsidePackageHeader.tsx
 * Header selector for the 6 canonical diagnosis packages.
 */

import React from "react";
import { Zap } from "lucide-react";
import { CANONICAL_DIAGNOSIS_BUNDLES, type CanonicalDiagnosisBundle } from "@dental/shared";
import { DenteButton } from "../ui";

interface ChairsidePackageHeaderProps {
	activeBundle: CanonicalDiagnosisBundle;
	selectedTooth: string | null;
	onSelectBundle: (bundle: CanonicalDiagnosisBundle) => void;
}

export const ChairsidePackageHeader: React.FC<ChairsidePackageHeaderProps> = ({
	activeBundle,
	selectedTooth,
	onSelectBundle,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
			<div className="flex items-center gap-2">
				<div className="w-6 h-6 rounded-md bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0">
					<Zap className="w-3.5 h-3.5" />
				</div>
				<div>
					<div className="flex items-center gap-1.5 flex-wrap">
						<span className="text-xs font-bold text-[var(--ink)]">
							Готовый чек-лист клинических услуг
						</span>
						<span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-[var(--teal-soft)] text-[var(--teal-text)] border border-[var(--line)]">
							{activeBundle.diagnosisIcd10}
						</span>
						{selectedTooth && (
							<span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)]">
								Зуб {selectedTooth}
							</span>
						)}
					</div>
					<div className="text-[11px] text-[var(--ink-muted)]">
						{activeBundle.diagnosisTitle} у кресла без ручного поиска по позициям
					</div>
				</div>
			</div>

			<div
				role="group"
				aria-label="Выбор клинического пакета"
				className="inline-flex items-center gap-1 overflow-x-auto p-1 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] max-w-full"
			>
				{CANONICAL_DIAGNOSIS_BUNDLES.map((b) => {
					const isSelected = b.id === activeBundle.id;
					return (
						<DenteButton
							key={b.id}
							type="button"
							variant={isSelected ? "secondary" : "ghost"}
							size="sm"
							aria-pressed={isSelected}
							onClick={() => onSelectBundle(b)}
							className={`px-2.5 text-xs shrink-0 max-md:min-h-[44px] max-md:h-11 ${
								isSelected
									? "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)] font-semibold shadow-2xs"
									: "text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--paper)]/60"
							}`}
						>
							{b.diagnosisTitle.split(" ")[0]} ({b.diagnosisIcd10})
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
