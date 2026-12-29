/**
 * apps/web/src/components/visit/billing/VisitBillingHeader.tsx
 * Chairside billing widget header with quick actions.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React from "react";
import { Tag, Plus, Boxes, Printer } from "lucide-react";
import { DenteButton } from "../../ui";
import { pluralizeRu } from "../../../lib/russianPlural";

export interface VisitBillingHeaderProps {
	servicesCount: number;
	doctorName: string;
	readOnly?: boolean | undefined;
	onAddService: () => void;
	onOpenBom: () => void;
	onPrintEstimate: () => void;
	onOpenPricelist?: (() => void) | undefined;
}

export const VisitBillingHeader: React.FC<VisitBillingHeaderProps> = ({
	servicesCount,
	doctorName,
	readOnly = false,
	onAddService,
	onOpenBom,
	onPrintEstimate,
	onOpenPricelist,
}) => {
	return (
		<div className="flex items-center justify-between flex-wrap gap-2 border-b border-[var(--line)] pb-3">
			<div className="flex items-center gap-2">
				<div className="w-8 h-8 rounded-xl bg-teal-500/10 text-teal-600 flex items-center justify-center shrink-0">
					<Tag size={18} />
				</div>
				<div>
					<h3 className="text-sm font-bold m-0 flex items-center gap-2">
						<span>Услуги визита</span>
						<span className="text-[11px] px-2 py-0.5 rounded-full bg-teal-100 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 font-sans tabular-nums font-bold">
							{servicesCount} {pluralizeRu(servicesCount, "позиция", "позиции", "позиций")}
						</span>
					</h3>
					{doctorName ? (
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Врач: <strong className="text-[var(--ink)]">{doctorName}</strong>
						</p>
					) : null}
				</div>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap">
				{!readOnly && onOpenPricelist && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenPricelist}
						title="Открыть прейскурант и готовые комплексы под ключ"
						className="rounded-xl bg-[var(--paper-soft)]"
						data-testid="btn-open-pricelist-catalog"
						leftIcon={<Tag className="w-3.5 h-3.5 shrink-0 text-teal-600" />}
					>
						<span>Прейскурант</span>
					</DenteButton>
				)}
				{!readOnly && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onAddService}
						title="Добавить позицию медицинской услуги в список визита"
						className="rounded-xl bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-100 font-bold"
						data-testid="btn-add-service-chairside"
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Добавить услугу</span>
					</DenteButton>
				)}
				{servicesCount > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenBom}
						title="Проверить списание расходных материалов по услугам визита"
						className="rounded-xl bg-[var(--paper-soft)]"
						data-testid="btn-open-visit-bom-deduction"
						leftIcon={<Boxes className="w-3.5 h-3.5 shrink-0 text-indigo-600" />}
					>
						<span>Расходники ({servicesCount})</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onPrintEstimate}
					title="Печать сметы оказанных стоматологических услуг для пациента"
					className="rounded-xl bg-[var(--paper-soft)]"
					data-testid="btn-print-visit-estimate"
					leftIcon={<Printer className="w-3.5 h-3.5 shrink-0 text-blue-600" />}
				>
					<span>Смета</span>
				</DenteButton>
			</div>
		</div>
	);
};
