import { Download, Printer } from "lucide-react";
import type React from "react";
import { DenteBadge, DenteButton, DenteMoney } from "../../ui/index.js";
import type { AcceptanceWaybillDocument } from "./types.js";
import { WaybillItemsGrid } from "./WaybillItemsGrid.js";

export interface WaybillDetailsViewProps {
	readonly waybill: AcceptanceWaybillDocument;
	readonly onPrintWaybill?: ((wb: AcceptanceWaybillDocument) => void) | undefined;
	readonly onExportCsv: (wb: AcceptanceWaybillDocument) => void;
}

export const WaybillDetailsView: React.FC<WaybillDetailsViewProps> = ({
	waybill,
	onPrintWaybill,
	onExportCsv,
}) => {
	const handlePrint = () => {
		if (onPrintWaybill) {
			onPrintWaybill(waybill);
		}
	};

	const isPosted = waybill.status === "posted";
	const trimmedWaybillNumber = waybill.waybillNumber.trim();
	const trimmedSupplierInn = waybill.supplier.inn.trim();

	return (
		<div
			className="flex-1 flex flex-col min-h-0 overflow-hidden"
			data-testid="waybill-details-view"
		>
			<div className="p-3 border-b border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 shrink-0 flex-wrap">
				<div>
					<div className="flex items-center gap-2">
						<h4 className="text-sm font-semibold text-[var(--ink)]">
							{trimmedWaybillNumber
								? `Накладная № ${trimmedWaybillNumber}`
								: "Без номера"}
						</h4>
						<DenteBadge tone={isPosted ? "success" : "warning"}>
							{isPosted ? "Проведена" : "Черновик"}
						</DenteBadge>
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Поставщик: <strong>{waybill.supplier.name}</strong>
						{trimmedSupplierInn ? <> • ИНН {trimmedSupplierInn}</> : null} • Дата:{" "}
						{waybill.receiptDate}
					</p>
				</div>

				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
						onClick={handlePrint}
						title="Печать приходной накладной"
						data-testid="btn-print-waybill"
					>
						Печать накладной
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						leftIcon={<Download className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />}
						onClick={() => onExportCsv(waybill)}
						title="Экспорт накладной в CSV"
						data-testid="btn-export-waybill-csv"
					>
						CSV
					</DenteButton>
				</div>
			</div>

			<div className="flex-1 overflow-y-auto p-3">
				<WaybillItemsGrid items={waybill.items} mode="view" />
			</div>

			<div className="p-3 border-t border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2 shrink-0 text-xs flex-wrap">
				<div className="text-[var(--ink-muted)]">
					Сумма без НДС: <DenteMoney kopecks={waybill.totals.subtotalKopecks} /> • НДС:{" "}
					<DenteMoney kopecks={waybill.totals.totalVatKopecks} />
				</div>
				<div>
					<span>Итого к оплате: </span>
					<DenteMoney
						kopecks={waybill.totals.totalCostKopecks}
						className="text-sm font-bold text-[var(--primary-text)]"
					/>
				</div>
			</div>
		</div>
	);
};

export default WaybillDetailsView;
