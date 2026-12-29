/**
 * ChairsideDiagnosisPackageCard.tsx
 * Clinical diagnosis bundle checklist with billing and cashier export.
 */

import React from "react";
import { Check, Receipt } from "lucide-react";
import { money } from "../../AppHelpers";
import { countLabel } from "../../lib/russianPlural";
import {
	useDiagnosisPackage,
	type DiagnosisPackageCatalogItem,
	type DiagnosisPackageInvoicePayload,
} from "./useDiagnosisPackage.js";
import { ChairsidePackageHeader } from "./ChairsidePackageHeader.js";
import { ChairsidePackageServiceList } from "./ChairsidePackageServiceList.js";
import type { Cashier54FzBundleExport } from "@dental/shared";
import { DenteButton } from "../ui";

export interface ChairsideDiagnosisPackageCardProps {
	selectedTooth: string | null;
	patientId?: string | null | undefined;
	visitId?: string | null | undefined;
	catalog?: readonly DiagnosisPackageCatalogItem[] | undefined;
	onApplyPackageToPlan?: ((formattedLines: string[], invoicePayload: DiagnosisPackageInvoicePayload) => void) | undefined;
	onExportDirectToCashier?: ((exportData: Cashier54FzBundleExport) => void) | undefined;
	isDemoMode?: boolean | undefined;
}

export const ChairsideDiagnosisPackageCard: React.FC<ChairsideDiagnosisPackageCardProps> = ({
	selectedTooth, patientId, visitId, catalog = [], onApplyPackageToPlan, onExportDirectToCashier, isDemoMode,
}) => {
	const p = useDiagnosisPackage(selectedTooth, patientId, visitId, catalog, onApplyPackageToPlan, onExportDirectToCashier, isDemoMode);
	const activeItems = p.customized.items.filter((it) => it.checked);
	const missingPriceCount = activeItems.filter((it) => it.requiresManualPricing === true).length;
	const hasMissingPrices = missingPriceCount > 0;
	const allActiveUnpriced = activeItems.length > 0 && missingPriceCount === activeItems.length;

	return (
		<div
			data-testid="chairside-diagnosis-package-card"
			className="mb-3 p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-xs"
		>
			<ChairsidePackageHeader
				activeBundle={p.activeBundle}
				selectedTooth={selectedTooth}
				onSelectBundle={(b) => {
					p.setActiveBundle(b);
					p.setCheckedCodes(new Set(b.services.map((s) => s.code804n)));
				}}
			/>

			<ChairsidePackageServiceList
				items={p.customized.items}
				onToggleCode={p.handleToggleCode}
			/>

			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
				<div className="text-xs text-[var(--ink-2)]">
					<span>
						Выбрано: <strong>{countLabel(p.customized.checkedCount, "услуга", "услуги", "услуг")}</strong>.
						Сумма:{" "}
						<strong
							data-testid="diagnosis-bundle-total"
							aria-label={allActiveUnpriced ? "Цена не задана" : undefined}
							className={`dente-money text-sm font-sans tabular-nums ml-1 ${
								allActiveUnpriced
									? "text-[var(--muted)]"
									: hasMissingPrices
										? "text-[var(--ink)]"
										: "text-[var(--ok-fg)]"
							}`}
						>
							{allActiveUnpriced ? "—" : money(p.customized.totalRub)}
						</strong>
					</span>
					{hasMissingPrices ? (
						<span
							data-testid="diagnosis-bundle-manual-price-hint"
							className="block sm:inline sm:ml-2 text-xs font-medium text-[var(--warn-fg)]"
						>
							{allActiveUnpriced
								? "Цена не задана — укажите вручную в счёте"
								: `Без цены: ${missingPriceCount} из ${activeItems.length} — укажите вручную`}
						</span>
					) : null}
				</div>

				<div className="flex items-center gap-2 w-full sm:w-auto">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={p.handleApplyToPlan}
						data-testid="apply-diagnosis-bundle-btn"
						className="flex-1 sm:flex-initial max-sm:min-h-[44px] shadow-sm shrink-0"
						title="Дописать выбранный пакет в карту приёма и передать в счёт"
						leftIcon={<Check className="w-4 h-4 shrink-0" />}
					>
						<span>
							{allActiveUnpriced
								? "Внести в карту и счёт"
								: `Внести в карту и счёт (${money(p.customized.totalRub)})`}
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={p.handleExportToCashier}
						data-testid="export-diagnosis-bundle-cashier-btn"
						className="secondary-button flex-1 sm:flex-initial max-sm:min-h-[44px] shadow-2xs shrink-0"
						title="Передать пакет услуг в кассу"
						leftIcon={<Receipt className="w-4 h-4 shrink-0 text-[var(--ink-muted)]" />}
					>
						<span>В кассу</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
