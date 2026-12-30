/**
 * apps/web/src/components/shift/studio/ShiftZReportPreview.tsx
 *
 * Fiscal Z-Report Preview Component (clinical cashier language).
 * Renders clinic legal identity, fiscal identifiers, and tender revenue tallies.
 */

import React from "react";
import {
	AlertTriangle,
	CheckCircle2,
	Clock,
	FileText,
	Printer,
	ShieldCheck,
} from "lucide-react";
import { formatKopecksHumanRu, rublesToKopecks } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { DenteButton } from "../../ui";
import {
	type CashShiftRecord,
	type OfdDeliveryStatus,
	buildZReportPrintData,
} from "../shiftCatalogData";

function getOfdDisplayMeta(status: OfdDeliveryStatus): {
	readonly shortLabel: string;
	readonly footerLabel: string;
	readonly className: string;
	readonly icon: "delivered" | "pending" | "error" | "none";
} {
	if (status === "delivered") {
		return {
			shortLabel: "ОФД: Доставлен ✓",
			footerLabel: "Смена закрыта • Z-отчёт принят ОФД",
			className: "text-emerald-600 dark:text-emerald-400",
			icon: "delivered",
		};
	}
	if (status === "error") {
		return {
			shortLabel: "ОФД: Ошибка отправки",
			footerLabel: "Ошибка передачи Z-отчёта в ОФД — повторите отправку",
			className: "text-[var(--danger)]",
			icon: "error",
		};
	}
	if (status === "not_fiscalized") {
		return {
			shortLabel: "Не фискализировано",
			footerLabel: "Документ сформирован без передачи в ОФД",
			className: "text-[var(--muted)]",
			icon: "none",
		};
	}
	return {
		shortLabel: "ОФД: Ожидает",
		footerLabel: "Z-отчёт ожидает подтверждения от ОФД",
		className: "text-amber-600 dark:text-amber-400",
		icon: "pending",
	};
}

export interface ShiftZReportPreviewProps {
	readonly shift: CashShiftRecord;
	readonly clinicTimezone?: string | undefined;
	readonly onPrint?: () => void;
}

function formatZReportTime(iso: string, clinicTimezone?: string): string {
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return formatInClinicTz(parsed, resolveClinicTimeZone(clinicTimezone), "HH:mm");
}

export const ShiftZReportPreview: React.FC<ShiftZReportPreviewProps> = ({
	shift,
	clinicTimezone,
	onPrint,
}) => {
	const zData = buildZReportPrintData(shift);
	const ofdMeta = getOfdDisplayMeta(shift.ofdStatus);

	return (
		<div className="shift-card space-y-3" data-testid="shift-z-report-preview">
			<div className="flex items-center justify-between text-xs sm:text-sm font-semibold text-[var(--ink)]">
				<span className="flex items-center gap-1.5">
					<FileText className="w-4 h-4 text-[var(--primary-text)]" />
					Предпросмотр фискального Z-отчёта (Кассовый чек закрытия)
				</span>
				<div className="flex items-center gap-2">
					<span
						className={`inline-flex items-center gap-1 text-[11px] font-semibold ${ofdMeta.className}`}
						data-testid="z-report-ofd-status"
					>
						{ofdMeta.icon === "delivered" ? (
							<ShieldCheck className="w-3.5 h-3.5 shrink-0" />
						) : ofdMeta.icon === "error" ? (
							<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
						) : (
							<Clock className="w-3.5 h-3.5 shrink-0" />
						)}
						{ofdMeta.shortLabel}
					</span>
					{onPrint && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onPrint}
							title="Печать бумажного Z-отчёта"
							leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
						>
							<span>Печать</span>
						</DenteButton>
					)}
				</div>
			</div>

			{/* Slip Ticket Simulation Container */}
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-sans space-y-2 text-[var(--ink)] select-text">
				{/* Clinic Header */}
				<div className="text-center border-b border-dashed border-[var(--line)] pb-2 space-y-0.5">
					<div className="font-bold text-xs">{zData.clinicLegalName}</div>
					<div className="text-[10px] text-[var(--muted)]">
						{zData.clinicAddress || "Адрес не задан"}
					</div>
					<div className="text-[10px] text-[var(--muted)]">
						ИНН: <span className="font-mono tabular-nums">{zData.inn || "Не задано"}</span> • Кассир: {zData.cashierFullName}
					</div>
					<div className="text-[10px] text-[var(--muted)]">
						ККТ: <span className="font-mono tabular-nums">{zData.kktSerialNumber || "Не задано"}</span> • ФН: <span className="font-mono tabular-nums">{zData.fnSerialNumber || "Не задано"}</span>
					</div>
				</div>

				{/* Shift & Time Details */}
				<div className="flex justify-between text-[11px] pt-1">
					<span>Смена №{zData.shiftNumber}</span>
					<span>Документ: <span className="font-mono tabular-nums">{zData.zReportNumber}</span></span>
				</div>
				<div className="flex justify-between text-[10px] text-[var(--muted)] tabular-nums">
					<span>Открыта: {formatZReportTime(zData.openedAt, clinicTimezone)}</span>
					<span>Закрыта: {formatZReportTime(zData.closedAt, clinicTimezone)}</span>
				</div>

				{/* Revenue Tenders Summary */}
				<div className="border-t border-b border-dashed border-[var(--line)] py-1.5 space-y-1 text-[11px]">
					<div className="flex justify-between">
						<span className="text-[var(--muted)]">Наличные:</span>
						<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.incomeCashRub))}</span>
					</div>
					<div className="flex justify-between">
						<span className="text-[var(--muted)]">Безналичные (карта):</span>
						<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.incomeCardRub))}</span>
					</div>
					<div className="flex justify-between">
						<span className="text-[var(--muted)]">QR-код СБП:</span>
						<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.incomeSbpRub))}</span>
					</div>
					<div className="flex justify-between">
						<span className="text-[var(--muted)]">Зачёт авансов:</span>
						<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.incomeDepositRub))}</span>
					</div>
					<div className="flex justify-between text-xs font-bold pt-1 border-t border-dashed border-[var(--line)]">
						<span>Итог выручки:</span>
						<span className="dente-money font-sans tabular-nums whitespace-nowrap text-[var(--primary-text)]">{formatKopecksHumanRu(rublesToKopecks(zData.grossRevenueRub))}</span>
					</div>
				</div>

				{/* Cash Drawer Status */}
				<div className="flex justify-between text-[11px]">
					<span className="text-[var(--muted)]">Инкассировано:</span>
					<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.encashmentRub))}</span>
				</div>
				<div className="flex justify-between text-[11px]">
					<span className="text-[var(--muted)]">Остаток в денежном ящике:</span>
					<span className="dente-money font-sans tabular-nums whitespace-nowrap font-semibold">{formatKopecksHumanRu(rublesToKopecks(zData.cashInDrawerClosingRub))}</span>
				</div>

				{/* Fiscal Seal Stamp */}
				<div className={`pt-2 text-center text-[10px] font-sans flex items-center justify-center gap-1.5 ${ofdMeta.className}`}>
					{ofdMeta.icon === "delivered" ? (
						<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
					) : ofdMeta.icon === "error" ? (
						<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
					) : (
						<Clock className="w-3.5 h-3.5 shrink-0" />
					)}
					<span>{ofdMeta.footerLabel}</span>
				</div>
			</div>
		</div>
	);
};

export default ShiftZReportPreview;
