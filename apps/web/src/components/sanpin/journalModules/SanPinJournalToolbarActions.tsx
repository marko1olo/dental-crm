/**
 * apps/web/src/components/sanpin/journalModules/SanPinJournalToolbarActions.tsx
 * Тулбар действий журнала автоклавирования (DENTE HIG). Мандат 8b: строго <= 120 строк.
 */

import React from "react";
import { Printer, Sparkles, Download, Plus, Settings } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import { SanPinJournalBatchButtons } from "./SanPinJournalBatchButtons";

export interface SanPinJournalToolbarActionsProps {
	readonly isAutofilling: boolean;
	readonly onAutofillNorms: () => void;
	readonly onPrintSterilizationLog?: (() => void) | undefined;
	readonly onExportCsv: () => void;
	readonly onOpenEquipmentModal?: (() => void) | undefined;
	readonly onOpenNewCycleModal?: (() => void) | undefined;
	readonly onQuickBatchNorm?: ((batchSize: number, regime: "134" | "121", cycleName?: string) => void) | undefined;
	readonly onQuickPsoNorm?: (() => void) | undefined;
}

export const SanPinJournalToolbarActions: React.FC<SanPinJournalToolbarActionsProps> = ({
	isAutofilling,
	onAutofillNorms,
	onPrintSterilizationLog,
	onExportCsv,
	onOpenEquipmentModal,
	onOpenNewCycleModal,
	onQuickBatchNorm,
	onQuickPsoNorm,
}) => {
	return (
		<div className="flex items-center justify-between gap-2.5 flex-wrap border-t border-[var(--line-subtle)] pt-2.5">
			<SanPinJournalBatchButtons
				isAutofilling={isAutofilling}
				onQuickBatchNorm={onQuickBatchNorm}
				onQuickPsoNorm={onQuickPsoNorm}
			/>

			<div className="flex items-center gap-2 flex-wrap shrink-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					loading={isAutofilling}
					onClick={() => {
						if (isAutofilling) return;
						onAutofillNorms();
					}}
					className="border-[var(--primary)] bg-[var(--primary-soft)]/30 text-[var(--primary)]"
					leftIcon={<Sparkles strokeWidth={1.75} />}
					data-testid="autofill-norms-btn"
					title="Автоматическое заполнение журнала автоклавирования"
				>
					{isAutofilling ? "Заполнение..." : "Заполнить по нормам"}
				</DenteButton>

				{onOpenNewCycleModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenNewCycleModal}
						leftIcon={<Plus strokeWidth={1.75} />}
						data-testid="start-cycle-btn"
						title="Зафиксировать цикл автоклава вручную"
					>
						Новый цикл
					</DenteButton>
				)}

				{onOpenEquipmentModal && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenEquipmentModal}
						leftIcon={<Settings strokeWidth={1.75} />}
						data-testid="equipment-modal-btn"
					>
						Оборудование ЦСО
					</DenteButton>
				)}

				{onPrintSterilizationLog && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onPrintSterilizationLog}
						leftIcon={<Printer strokeWidth={1.75} />}
						data-testid="print-sterilization-log-btn"
						title="Печать журнала работы стерилизаторов"
					>
						Печать журнала
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onExportCsv}
					leftIcon={<Download strokeWidth={1.75} />}
					data-testid="export-csv-btn"
					title="Экспорт в CSV"
				>
					CSV
				</DenteButton>
			</div>
		</div>
	);
};

export default SanPinJournalToolbarActions;
