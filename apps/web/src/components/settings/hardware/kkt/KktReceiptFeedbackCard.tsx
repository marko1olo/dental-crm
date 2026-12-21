import React from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { TestReceiptResult } from "./kktTypes.js";

interface Props {
	lastReceipt: TestReceiptResult | null;
}

export const KktReceiptFeedbackCard: React.FC<Props> = ({ lastReceipt }) => {
	if (!lastReceipt) {
		return null;
	}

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
					? "1px solid rgba(245, 158, 11, 0.45)"
					: "1px solid rgba(16, 185, 129, 0.3)",
				borderRadius: "8px",
				fontSize: "12px",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: "6px",
					color: isFiscalMissing ? "var(--warning, #d97706)" : "var(--success, green)",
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
				<span>Сумма: <strong>{lastReceipt.totalRub.toFixed(2)} ₽</strong></span>
			</div>
			{lastReceipt.qrString ? (
				<div style={{ fontSize: "11px", color: "var(--muted)", wordBreak: "break-all" }}>
					Строка QR-кода ФНС: <code>{lastReceipt.qrString}</code>
				</div>
			) : null}
		</div>
	);
};
