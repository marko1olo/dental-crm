import React from "react";
import { Printer, RefreshCw, RotateCcw } from "lucide-react";
import { DenteButton } from "../../../ui";
import type {
	CircuitBreakerState,
	CircuitBreakerTelemetry,
} from "../../../../services/hardware/hardwareTypes.js";

export interface KktConnectionStatusView {
	readonly label: string;
	readonly background: string;
	readonly color: string;
}

export function getKktConnectionStatusView(state: CircuitBreakerState): KktConnectionStatusView {
	if (state === "CLOSED") {
		return {
			label: "Подключение активно",
			background: "rgba(16, 185, 129, 0.1)",
			color: "var(--success, green)",
		};
	}
	if (state === "HALF_OPEN") {
		return {
			label: "Проверка связи",
			background: "rgba(245, 158, 11, 0.12)",
			color: "var(--warning, #d97706)",
		};
	}
	return {
		label: "Подключение приостановлено",
		background: "rgba(239, 68, 68, 0.1)",
		color: "var(--danger, red)",
	};
}

interface Props {
	isChecking: boolean;
	isPrinting: boolean;
	circuitTelemetry: CircuitBreakerTelemetry;
	onCheckHealth: () => void;
	onPrintTestReceipt: () => void;
	onSaveConfig: () => void;
	onResetCircuitBreaker: () => void;
}

export const KktActionToolbar: React.FC<Props> = ({
	isChecking,
	isPrinting,
	circuitTelemetry,
	onCheckHealth,
	onPrintTestReceipt,
	onSaveConfig,
	onResetCircuitBreaker,
}) => {
	const statusView = getKktConnectionStatusView(circuitTelemetry.state);

	return (
		<div
			style={{
				display: "flex",
				flexWrap: "wrap",
				alignItems: "center",
				justifyContent: "space-between",
				gap: "10px",
				padding: "12px",
				background: "var(--paper-soft)",
				border: "1px solid var(--line)",
				borderRadius: "8px",
			}}
		>
			<div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}>
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					className="hw-btn-compact primary"
					onClick={onCheckHealth}
					data-testid="kkt-btn-check-health"
					leftIcon={<RefreshCw size={13} className={isChecking ? "animate-spin" : ""} />}
				>
					<span>Проверить связь с ККТ</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="hw-btn-compact"
					onClick={onPrintTestReceipt}
					data-testid="kkt-btn-print-test"
					leftIcon={<Printer size={13} className={isPrinting ? "animate-spin" : ""} />}
				>
					<span>Печать тестового чека (10.00 руб.)</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="hw-btn-compact"
					onClick={onSaveConfig}
				>
					Сохранить параметры
				</DenteButton>

				{circuitTelemetry.state === "OPEN" && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="hw-btn-compact"
						style={{ color: "var(--amber, orange)", borderColor: "rgba(245, 158, 11, 0.4)" }}
						onClick={onResetCircuitBreaker}
						data-testid="kkt-btn-reset-connection"
						title="Сбросить паузу после сбоя и повторить обращение к кассе"
						leftIcon={<RotateCcw size={13} />}
					>
						<span>Сбросить подключение</span>
					</DenteButton>
				)}
			</div>

			<div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "11px" }}>
				<span style={{ color: "var(--muted)" }}>Состояние связи:</span>
				<span
					data-testid="kkt-connection-state-badge"
					style={{
						padding: "2px 6px",
						borderRadius: "4px",
						fontWeight: 600,
						background: statusView.background,
						color: statusView.color,
					}}
				>
					{statusView.label}
				</span>
			</div>
		</div>
	);
};
