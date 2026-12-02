import type { PsoCleaningLog } from "@dental/shared";
import { CheckCircle2, FlaskConical } from "lucide-react";
import React from "react";
import { DenteCard, DenteEmptyState } from "../ui/index.js";
import { PsoMobileCardItem } from "./PsoMobileCardItem.js";
import { PsoMobileFloatingBar } from "./pso/PsoMobileFloatingBar.js";

export interface PsoMobileCardsProps {
	readonly logs: readonly PsoCleaningLog[];
	readonly loading: boolean;
	readonly nurseName: string;
	readonly stampedRows: Record<string, boolean>;
	readonly onStampVerification: (logId: string) => void;
	readonly onQuickMarkNorm: () => void;
	readonly isSubmitting: boolean;
}

export function PsoMobileCards({
	logs,
	loading,
	nurseName,
	stampedRows,
	onStampVerification,
	onQuickMarkNorm,
	isSubmitting,
}: PsoMobileCardsProps) {
	if (loading) {
		return (
			<div className="md:hidden flex flex-col gap-3 p-1.5 text-center text-sm text-[var(--ink-muted)]">
				<DenteCard padding="md">Загрузка журнала контроля очистки...</DenteCard>
			</div>
		);
	}

	if (logs.length === 0) {
		return (
			<div className="md:hidden flex flex-col gap-3 p-1.5" data-testid="pso-mobile-empty-state">
				<DenteEmptyState
					icon={<FlaskConical className="w-10 h-10 text-[var(--primary)]" />}
					title="Журнал проверок чистоты пуст"
					description="Нет записей проб за выбранный период (контроль предстерилизационной очистки инструментов)."
					actionLabel="Проба отрицательная (100% норма)"
					onAction={onQuickMarkNorm}
					actionIcon={<CheckCircle2 className="w-4 h-4" />}
					data-testid="pso-mobile-quick-norm-empty-btn"
				/>
			</div>
		);
	}

	return (
		<div className="md:hidden flex flex-col gap-3 p-1.5 pb-20" data-testid="pso-mobile-cards-container">
			{logs.map((log) => (
				<PsoMobileCardItem
					key={log.id}
					log={log}
					isStamped={Boolean(stampedRows[log.id] || log.notes?.includes("ЭЦП"))}
					nurseName={nurseName}
					onStampVerification={onStampVerification}
				/>
			))}
			<PsoMobileFloatingBar
				isSubmitting={isSubmitting}
				onQuickMarkNorm={onQuickMarkNorm}
			/>
		</div>
	);
}
