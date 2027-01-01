import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import {
	formatMinorMoney,
	getCurrencySpec,
	majorToMinorUnits,
	type WorldCurrencyCode,
} from "@dental/shared";
import type { TestReceiptResult } from "./kktTypes.js";

interface Props {
	lastReceipt: TestReceiptResult | null;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const KktReceiptFeedbackCard: React.FC<Props> = ({
	lastReceipt,
	currencyCode = "RUB",
	locale,
}) => {
	if (!lastReceipt) {
		return null;
	}

	const spec = getCurrencySpec(currencyCode);
	const effectiveLocale = locale?.trim() || spec.defaultLocale;
	const safeAmount = Number.isFinite(lastReceipt.totalRub)
		? Number(lastReceipt.totalRub.toFixed(spec.minorUnitDigits))
		: 0;
	const formattedTotal = formatMinorMoney(majorToMinorUnits(safeAmount, currencyCode), {
		currencyCode,
		locale: effectiveLocale,
	});

	const isFiscalMissing =
		lastReceipt.fiscalMissing === true ||
		!lastReceipt.docNum ||
		!lastReceipt.fpd;

	return (
		<div
			data-testid="kkt-last-receipt-card"
			style={{
				display: "flex",
				flexDirection: "column",
				gap: "6px",
				padding: "12px",
				background: "var(--paper-soft)",
				border: isFiscalMissing
					? "1px solid var(--warn-line)"
					: "1px solid color-mix(in srgb, var(--ok-fg) 30%, transparent)",
				borderRadius: "8px",
				fontSize: "12px",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: "6px",
					color: isFiscalMissing ? "var(--warn-fg)" : "var(--ok-fg)",
					fontWeight: 600,
				}}
			>
				{isFiscalMissing ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
				<span>
					{isFiscalMissing
						? `Задание принято без номера чека и фискального признака (${lastReceipt.timestamp})`
						: `Тестовый фискальный чек сформирован (${lastReceipt.timestamp})`}
				</span>
			</div>
			<div style={{ display: "flex", flexWrap: "wrap", gap: "16px", color: "var(--ink)" }}>
				<span>Номер ФД: <strong>{lastReceipt.docNum ?? "не получен"}</strong></span>
				<span>Фискальный признак: <strong>{lastReceipt.fpd ?? "не получен"}</strong></span>
				<span>Сумма: <strong>{formattedTotal}</strong></span>
			</div>
			{lastReceipt.qrString ? (
				<div style={{ fontSize: "11px", color: "var(--muted)", wordBreak: "break-all" }}>
					Строка QR-кода ФНС: <code>{lastReceipt.qrString}</code>
				</div>
			) : null}
		</div>
	);
};
