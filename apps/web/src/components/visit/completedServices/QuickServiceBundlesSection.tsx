import { ChevronDown, ChevronUp, Zap } from "lucide-react";
import React from "react";
import { money } from "../../../AppHelpers";
import type { ClinicalServiceBundle } from "./types";
import { DenteButton } from "../../ui";

export interface QuickServiceBundlesSectionProps {
	readonly resolvedBundles: readonly ClinicalServiceBundle[];
	readonly bundlesExpanded: boolean;
	readonly onToggleBundlesExpanded: () => void;
	readonly onAddBundle: (bundle: ClinicalServiceBundle) => void;
	readonly selectedTooth: string | null;
}

export const QuickServiceBundlesSection: React.FC<
	QuickServiceBundlesSectionProps
> = ({
	resolvedBundles,
	bundlesExpanded,
	onToggleBundlesExpanded,
	onAddBundle,
	selectedTooth,
}) => {
	return (
		<div className="mb-3 p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
			<div className="flex items-center justify-between gap-2 mb-2">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Zap className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					Комплексные клинические пакеты:
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleBundlesExpanded}
					className="h-6 min-h-[24px] px-1.5 text-[11px] text-[var(--primary-text)] hover:underline gap-0.5"
					rightIcon={bundlesExpanded ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
				>
					<span>{bundlesExpanded ? "Свернуть" : `Показать все (${resolvedBundles.length})`}</span>
				</DenteButton>
			</div>
			<div
				className={`grid grid-cols-1 sm:grid-cols-2 gap-1.5 ${
					bundlesExpanded ? "" : "max-h-[120px] overflow-hidden"
				}`}
			>
				{resolvedBundles.map((b) => (
					<DenteButton
						key={b.id}
						type="button"
						variant="secondary"
						size="md"
						multiline={true}
						onClick={() => onAddBundle(b)}
						className="flex-col items-start p-2 rounded-md hover:border-[var(--primary)] hover:bg-[var(--paper-soft)] text-left group min-h-[48px] gap-0.5"
						title={b.services
							.map(
								(s) =>
									`• ${s.title} (${s.requiresManualPricing ? "цена не задана" : money(s.priceRub)})`,
							)
							.join("\n")}
					>
						<div className="w-full flex items-center justify-between gap-1">
							<span className="text-xs font-medium text-[var(--ink)] group-hover:text-[var(--primary-text)]">
								{b.shortLabel}
								{selectedTooth ? ` (зуб ${selectedTooth})` : ""}
							</span>
							<span
								className={`dente-money text-xs font-semibold font-sans tabular-nums shrink-0 ${
									b.requiresManualPricing ? "text-[var(--muted)]" : "text-[var(--ink)]"
								}`}
								title={b.requiresManualPricing ? "Не все услуги найдены в прейскуранте — цены можно указать вручную" : undefined}
								aria-label={b.requiresManualPricing ? "Цена не задана" : undefined}
							>
								{b.requiresManualPricing ? "—" : money(b.totalPriceRub)}
							</span>
						</div>
						<span className="text-[10px] text-[var(--ink-muted)] truncate max-w-full mt-0.5">
							{b.badge}
						</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
};
