import React from "react";
import { Save } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

export interface RetroactiveBatchFloatingBarProps {
	readonly isLoggingDayCycle: boolean;
	readonly onRecordDayCycle: () => void;
}

export function RetroactiveBatchFloatingBar({
	isLoggingDayCycle,
	onRecordDayCycle,
}: RetroactiveBatchFloatingBarProps) {
	return (
		<div className="sanpin-mobile-floating-bar sticky bottom-0 left-0 right-0 z-40 px-4 py-3 pb-[max(12px,env(safe-area-inset-bottom))] bg-[var(--paper)]/95 backdrop-blur-md border-t border-[var(--line)] flex items-center gap-2 shadow-lg">
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				fullWidth
				onClick={onRecordDayCycle}
				loading={isLoggingDayCycle}
				leftIcon={<Save className="w-4 h-4" />}
				data-testid="mobile-record-day-autoclave-cycle-btn"
			>
				{isLoggingDayCycle ? "Фиксация..." : "Зафиксировать дневной цикл автоклавирования"}
			</DenteButton>
		</div>
	);
}
