import React from "react";
import { sanitizeTelHref } from "@dental/shared";
import { Phone } from "lucide-react";
import type { DentalLabOrderData } from "../../labMath";
import { formatLabConstructionTitle } from "../../../../pages/LabOrdersPage";
import { SHADE_SWATCH_MAP } from "../../labMath";

export interface MobileSheetSummaryProps {
	order: DentalLabOrderData;
}

export function MobileSheetSummary({ order }: MobileSheetSummaryProps): React.JSX.Element {
	const constructionDisplay = formatLabConstructionTitle(order.constructionType, order.material ?? undefined);
	const swatchBg = SHADE_SWATCH_MAP[order.colorVita?.toUpperCase() ?? ""]?.bg || "#f4eedb";
	const labNameDisplay = order.labName?.trim() || "Лаборатория не указана";
	const techNameDisplay = order.technicianName?.trim() || "";
	const labPhoneDisplay = order.labPhone || order.technicianPhone || null;
	const labTelHref = sanitizeTelHref(labPhoneDisplay);

	return (
		<div className="p-3 rounded-2xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
			<div className="flex items-center justify-between gap-2">
				<span className="text-xs font-bold text-[var(--ink)]">
					{constructionDisplay}
				</span>
				<span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--paper)] border border-[var(--line)] text-xs font-bold">
					{order.colorVita ? (
						<span className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: swatchBg }} />
					) : null}
					<span>{order.colorVita ? `VITA ${order.colorVita}` : "Оттенок не указан"}</span>
				</span>
			</div>

			<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line-subtle)]">
				<div className="min-w-0 flex-1">
					<div className="text-xs font-bold text-[var(--ink)] truncate">{labNameDisplay}</div>
					{techNameDisplay ? (
						<div className="text-[11px] text-[var(--muted)] truncate">{techNameDisplay}</div>
					) : null}
				</div>
				{labTelHref ? (
					<a
						href={labTelHref}
						className="mobile-lab-call-btn"
						title="Позвонить технику"
						data-testid="mobile-sheet-call-technician-btn"
					>
						<Phone size={18} />
					</a>
				) : (
					<span
						className="mobile-lab-call-btn opacity-40 cursor-not-allowed inline-flex items-center justify-center"
						title="Телефон техника не указан"
						data-testid="mobile-sheet-call-technician-btn"
					>
						<Phone size={18} />
					</span>
				)}
			</div>
		</div>
	);
}
