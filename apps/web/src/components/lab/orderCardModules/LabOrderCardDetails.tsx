import React from "react";
import { AlertOctagon, Box, Calendar, CheckCircle2 } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatCompactMinorDisplayMoney,
	formatMajorDisplayMoney,
} from "../../../i18n/formatDisplayMoney";
import type { DentalLabOrderData } from "../DentalLabStudioModal";
import { formatLabConstructionTitle } from "../dentalLabDefinitions";
import { is3DScanUrl } from "../LabAttachScanModal";
import { formatRuDate } from "../orderEngine/labDateUtils";

export interface LabOrderCardDetailsProps {
	order: DentalLabOrderData;
	clinicTimezone?: string | null | undefined;
}

export function LabOrderCardDetails({
	order,
	clinicTimezone,
}: LabOrderCardDetailsProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const moneyOpts = {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatCompactMinorDisplayMoney(0n, moneyOpts);
	const construction = order.constructionType || order.workType;
	const is3DScan = Boolean(order.attachedImageUrl && is3DScanUrl(order.attachedImageUrl));
	const isPaid = Boolean(order.paidFromCashOperationId);
	const isLocked = Boolean(order.isLockedInstalled);

	return (
		<div className="space-y-2">
			{/* Tech Details */}
			<div className="p-2.5 bg-[var(--paper-soft)] rounded-xl border border-[var(--line)] text-xs space-y-1 text-[var(--ink)]">
				{construction && (
					<div className="flex justify-between gap-2">
						<span className="text-[var(--muted)] shrink-0">Конструкция:</span>
						<span className="font-semibold text-right break-words line-clamp-2 leading-tight">
							{formatLabConstructionTitle(construction, order.material ?? undefined)}
						</span>
					</div>
				)}
				<div className="flex justify-between gap-2">
					<span className="text-[var(--muted)] shrink-0">Материал:</span>
					<span className="font-semibold text-right truncate">{order.material?.trim() || "Не указан"}</span>
				</div>
				<div className="flex justify-between gap-2">
					<span className="text-[var(--muted)] shrink-0">Цвет VITA:</span>
					<span className="font-bold text-[var(--primary-text)] font-mono">
						{order.colorVita || "Не указан"}{order.shadeStump ? ` (Культя: ${order.shadeStump})` : ""}
					</span>
				</div>
				{is3DScan && (
					<div className="flex items-center gap-1.5 text-[var(--teal-text)] font-semibold pt-0.5">
						<Box className="w-3.5 h-3.5 shrink-0" />
						<span className="truncate">Интраоральный 3D-скан прикреплен</span>
					</div>
				)}
				{order.clinicalNotes && (
					<div className="text-[11px] text-[var(--muted)] italic pt-1 border-t border-[var(--line-subtle)] line-clamp-2">
						«{order.clinicalNotes}»
					</div>
				)}
			</div>

			{/* Dates and Price Summary */}
			<div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--line-subtle)]">
				<div className="flex items-center gap-1.5 text-[var(--muted)] min-w-0">
					<Calendar className="w-3.5 h-3.5 shrink-0" />
					<span className="truncate">
						{order.dueDate ? `Срок: ${formatRuDate(order.dueDate, clinicTimezone)}` : "Срок не назначен"}
					</span>
				</div>
				<div className="dente-money font-extrabold font-sans tabular-nums text-[var(--ink)] text-sm shrink-0">
					{typeof order.priceKopecks === "number" && order.priceKopecks > 0
						? formatCompactMinorDisplayMoney(order.priceKopecks, moneyOpts)
						: typeof order.priceRub === "number" && order.priceRub > 0
							? formatMajorDisplayMoney(order.priceRub, moneyOpts)
							: "—"}
				</div>
			</div>

			{/* Badges: Cashbox Paid / Warranty Rework */}
			{(isPaid || isLocked || order.isWarrantyRework) && (
				<div className="flex flex-wrap gap-1.5 pt-1">
					{isPaid && (
						<span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/20 flex items-center gap-1">
							<CheckCircle2 className="w-3 h-3" /> Оплачен из кассы
						</span>
					)}
					{isLocked && (
						<span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-border)]/45">
							Зафиксирован у пациента
						</span>
					)}
					{order.isWarrantyRework && (
						<span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] flex items-center gap-1">
							<AlertOctagon className="w-3 h-3" /> {`Переделка по гарантии ${zeroLabel}`}
						</span>
					)}
				</div>
			)}
		</div>
	);
}
