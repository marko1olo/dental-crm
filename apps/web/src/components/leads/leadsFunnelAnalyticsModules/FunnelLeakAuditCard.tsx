import React from "react";
/**
 * DENTE Dental CRM — Funnel Leak Audit Card
 * Mandate 8b (<= 120 lines)
 */

import { Clock } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface FunnelLeakAuditCardProps {
	readonly onOpenLeakDetector?: (() => void) | undefined;
}

export function FunnelLeakAuditCard({
	onOpenLeakDetector,
}: FunnelLeakAuditCardProps) {
	return (
		<div
			style={{
				background: "var(--paper)",
				border: "1px solid var(--line)",
				borderRadius: 14,
				padding: "16px 20px",
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				flexWrap: "wrap",
				gap: 12,
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
				<div
					style={{
						width: 36,
						height: 36,
						borderRadius: 10,
						background: "rgba(245, 158, 11, 0.15)",
						color: "var(--warn-fg, #d97706)",
						display: "flex",
						alignItems: "center",
						justifyContent: "center",
					}}
				>
					<Clock size={20} />
				</div>
				<div>
					<div style={{ fontSize: 13, fontWeight: 700, color: "var(--ink)" }}>
						Клиническое удержание и детектор утечек (210+ дней)
					</div>
					<div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
						Контроль пациентов без визитов более 7 месяцев, брошенных планов
						лечения и реактивация оттока
					</div>
				</div>
			</div>
			{onOpenLeakDetector && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onOpenLeakDetector}
					leftIcon={<Clock className="w-3.5 h-3.5" />}
					className="!text-[var(--warn-fg,#d97706)]"
					data-testid="funnel-open-leak-detector-btn"
					title="Перейти к реестру спящих пациентов и брошенных планов"
				>
					Открыть детектор утечек
				</DenteButton>
			)}
		</div>
	);
}
