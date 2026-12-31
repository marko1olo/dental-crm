/**
 * FiscalReceiptStatusBadge.tsx — 54-FZ Fiscal Receipt Status Badge.
 *
 * Compliance:
 * - Mandate 8d pt 7: Exclusively vector Lucide icons, zero cartoon emojis.
 * - Mandate 8d pt 4: WCAG AAA contrast in Light/Dark themes, CSS design tokens.
 * - Mandate 8e: Doctor & cashier autonomy, clear status telemetry without clutter.
 */

import React from "react";
import {
	CheckCircle2,
	Clock,
	AlertTriangle,
	ShieldCheck,
	RotateCcw,
	Layers,
} from "lucide-react";

export type FiscalReceiptStatusCode =
	| "fiscalized"
	| "pending"
	| "pending_fiscal_sync"
	| "offline_buffered"
	| "refund"
	| "correction"
	| "error";

export interface FiscalReceiptStatusBadgeProps {
	readonly status: FiscalReceiptStatusCode;
	readonly receiptNumber?: string | undefined;
	readonly fiscalDocumentNumber?: string | undefined;
	readonly fiscalSign?: string | undefined;
	readonly fnSerial?: string | undefined;
	readonly dateRu?: string | undefined;
	readonly showDetails?: boolean | undefined;
	readonly className?: string | undefined;
}

export const FiscalReceiptStatusBadge: React.FC<FiscalReceiptStatusBadgeProps> = ({
	status,
	receiptNumber,
	fiscalDocumentNumber,
	fiscalSign,
	fnSerial,
	dateRu,
	showDetails = false,
	className = "",
}) => {
	const config = {
		fiscalized: {
			labelRu: "Фискализирован в ОФД",
			bgClass: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
			icon: CheckCircle2,
			title: "Кассовый чек передан в ОФД и зарегистрирован в налоговой",
		},
		pending: {
			labelRu: "В очереди ОФД",
			bgClass: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
			icon: Clock,
			title: "Чек ожидает отправки оператору фискальных данных",
		},
		pending_fiscal_sync: {
			labelRu: "Оплачено (Ожидает фискализации в очереди)",
			bgClass: "bg-[var(--info-bg)] text-[var(--info-fg)] border-[var(--info-border)]",
			icon: Clock,
			title: "Оплата зафиксирована в CRM, чек поставлен в очередь отложенной фискализации",
		},
		offline_buffered: {
			labelRu: "Офлайн-буфер кассы",
			bgClass: "bg-[var(--violet-50)] text-[var(--violet-700)] border-[var(--violet-200)]",
			icon: Layers,
			title: "Чек сохранён в локальном буфере кассы при отсутствии интернета",
		},
		refund: {
			labelRu: "Возврат прихода (чек)",
			bgClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
			icon: RotateCcw,
			title: "Оформлен фискальный чек возврата денежных средств пациенту",
		},
		correction: {
			labelRu: "Чек коррекции",
			bgClass: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
			icon: ShieldCheck,
			title: "Фискальный чек коррекции по предписанию ФНС или самостоятельно",
		},
		error: {
			labelRu: "Ошибка кассы",
			bgClass: "bg-[var(--bad-bg)] text-[var(--bad-fg)] border-[var(--bad-line)]",
			icon: AlertTriangle,
			title: "Ошибка связи с кассовым аппаратом или исчерпан ресурс ФН",
		},
	}[status] ?? {
		labelRu: "Фискализация",
		bgClass: "bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		icon: CheckCircle2,
		title: "Кассовый чек фискализирован",
	};

	const Icon = config.icon;

	return (
		<div className={`inline-flex flex-col gap-1 ${className}`.trim()} data-testid="fiscal-receipt-status-badge">
			<div
				className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold transition-all select-none ${config.bgClass}`}
				title={config.title}
			>
				<Icon className="w-3.5 h-3.5 text-current shrink-0" />
				<span>{config.labelRu}</span>
				{receiptNumber && (
					<span className="font-mono text-[11px] text-current border-l border-current/25 pl-1.5 ml-0.5">
						{receiptNumber}
					</span>
				)}
			</div>

			{showDetails && (fiscalDocumentNumber || fiscalSign || fnSerial || dateRu) && (
				<div className="flex items-center gap-2 text-[11px] font-mono text-[var(--muted)] flex-wrap px-1">
					{dateRu && <span>{dateRu}</span>}
					{fiscalDocumentNumber && <span>ФД: <strong className="text-[var(--ink)]">{fiscalDocumentNumber}</strong></span>}
					{fiscalSign && <span>ФПД: <strong className="text-[var(--ink)]">{fiscalSign}</strong></span>}
					{fnSerial && <span>ФН: {fnSerial}</span>}
				</div>
			)}
		</div>
	);
};

export default FiscalReceiptStatusBadge;
