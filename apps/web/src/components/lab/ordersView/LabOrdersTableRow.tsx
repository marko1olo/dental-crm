import React from "react";
import { CheckCircle2 } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatCompactMinorDisplayMoney,
	formatMajorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import { DenteCheckbox } from "../../ui/index.js";
import { formatLabConstructionTitle, formatLabMaterial } from "../../../pages/LabOrdersPage";
import { SHADE_SWATCH_MAP } from "../labMath";
import type { DentalLabOrderData } from "../labMath";
import { formatLabOrderDisplayNumber } from "./constants";
import { renderLabDueBadge } from "./labDueBadges";
import type { LabOrderRowActionsMenuProps } from "./LabOrderRowActionsMenu";
import { LabOrdersTableRowButtons } from "./LabOrdersTableRowButtons";

export interface LabOrdersTableRowProps extends Omit<LabOrderRowActionsMenuProps, "isOpen" | "onToggle" | "onClose"> {
	readonly openMenuOrderId: string | null;
	readonly setOpenMenuOrderId: (id: string | null) => void;
	readonly onSelectTimelineOrder: (id: string) => void;
	readonly onOpenReadyInClinicPrompt: (order: DentalLabOrderData) => void;
	readonly onOpenTracking: (order: DentalLabOrderData) => void;
	readonly getStatusBadge: (status?: string) => React.ReactNode;
	readonly isSelected?: boolean;
	readonly onToggleSelect?: (orderId: string) => void;
}

export function LabOrdersTableRow(props: LabOrdersTableRowProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatCompactMinorDisplayMoney(0n, moneyOpts);
	const {
		order, openMenuOrderId, setOpenMenuOrderId, onSelectTimelineOrder,
		onOpenReadyInClinicPrompt, onOpenPrintOrder, onOpenTracking, onView3DScan,
		getStatusBadge, isSelected = false, onToggleSelect, ...menuHandlers
	} = props;
	const orderId = order.id;
	const num = formatLabOrderDisplayNumber(order);
	const swatchBg = SHADE_SWATCH_MAP[order.colorVita?.toUpperCase() ?? ""]?.bg || "#f4eedb";
	const title = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
	const displayMaterial = formatLabMaterial(order.material);
	const showMaterial = Boolean(displayMaterial) && displayMaterial.trim().toLowerCase() !== title.trim().toLowerCase();
	const isWarranty = Boolean(order.isWarrantyRework || order.isWarranty || order.isWarrantyRemake) || order.status === "refitting" || order.priceRub === 0;

	return (
		<tr
			key={order.id}
			className={`h-9 min-h-[36px] hover:bg-[var(--paper-soft)] transition-colors text-xs text-[var(--ink)] cursor-pointer ${isSelected ? "bg-[var(--teal-surface)]" : ""}`}
			data-testid={`lab-order-table-row-${order.id}`}
			onClick={() => { if (orderId) onSelectTimelineOrder(orderId); }}
		>
			<td className="px-1 py-1.5 whitespace-nowrap align-middle w-[30px] text-center" onClick={(e) => e.stopPropagation()}>
				{onToggleSelect && orderId ? (
					<DenteCheckbox
						checked={isSelected}
						onCheckedChange={() => onToggleSelect(orderId)}
						aria-label={`Выбрать наряд ${num}`}
						containerClassName="justify-center"
					/>
				) : null}
			</td>
			<td className="px-1.5 py-1.5 whitespace-nowrap align-middle w-[74px]">
				<span className="font-sans tabular-nums font-bold text-[11px] text-[var(--teal-text)]">{num}</span>
			</td>
			<td className="px-1.5 py-1.5 whitespace-nowrap align-middle w-[126px] overflow-hidden">
				<div className="flex items-center gap-1 flex-nowrap min-w-0">
					<span className="font-bold text-xs text-[var(--ink)] truncate max-w-[112px]" title={order.patientName?.trim() || undefined}>{order.patientName?.trim() || "—"}</span>
					{order.stageNumber ? (
						<span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 shrink-0">
							Этап {order.stageNumber}
						</span>
					) : null}
				</div>
			</td>
			<td className="px-1 py-1.5 whitespace-nowrap align-middle text-center w-[88px]">
				<span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] font-sans tabular-nums">
					{order.toothFdi ? `№ ${order.toothFdi}` : "Челюсть"}
				</span>
			</td>
			<td className="px-1.5 py-1.5 align-middle overflow-hidden">
				<div className="flex flex-col min-w-0 max-w-full">
					<span className="font-semibold text-xs text-[var(--ink)] leading-snug truncate" title={`${order.constructionType || ""} ${displayMaterial}`}>{title}</span>
					{showMaterial && <span className="text-[10px] text-[var(--muted)] leading-tight truncate" title={displayMaterial}>{displayMaterial}</span>}
				</div>
			</td>
			<td className="px-1 py-0 whitespace-nowrap align-middle w-[44px]">
				{order.colorVita ? (
					<span className="inline-flex items-center gap-1 font-bold text-[11px]">
						<span className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: swatchBg }} />
						<span>{order.colorVita}</span>
					</span>
				) : <span className="text-[var(--muted)] text-[11px]">—</span>}
			</td>
			<td className="px-1 py-0 whitespace-nowrap align-middle w-[128px]">{getStatusBadge(order.status)}</td>
			<td className="px-1 py-0 whitespace-nowrap align-middle w-[134px]">{renderLabDueBadge(order)}</td>
			<td className="dente-money px-1.5 py-0 whitespace-nowrap align-middle font-sans tabular-nums font-bold text-xs text-right w-[74px]">
				{isWarranty ? (
					<span className="text-[var(--ok-fg)] font-bold" title={`Гарантийная рекламация: ${zeroLabel} для пациента`}>{`${zeroLabel} (Гарантия)`}</span>
				) : order.priceRub != null ? (
					<div className="inline-flex items-center gap-1.5 justify-end">
						<span>{formatMajorDisplayMoney(Number(order.priceRub), moneyOpts)}</span>
						{Boolean(order.paidFromCashOperationId) && (
							<span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/20">
								<CheckCircle2 className="w-2.5 h-2.5" />Оплачен
							</span>
						)}
					</div>
				) : "—"}
			</td>
			<td className="px-1.5 py-0 whitespace-nowrap align-middle text-left w-[268px]" onClick={(e) => e.stopPropagation()}>
				<LabOrdersTableRowButtons
					order={order} openMenuOrderId={openMenuOrderId} setOpenMenuOrderId={setOpenMenuOrderId}
					onOpenReadyInClinicPrompt={onOpenReadyInClinicPrompt} onOpenPrintOrder={onOpenPrintOrder}
					onOpenTracking={onOpenTracking} onView3DScan={onView3DScan} {...menuHandlers}
				/>
			</td>
		</tr>
	);
}
