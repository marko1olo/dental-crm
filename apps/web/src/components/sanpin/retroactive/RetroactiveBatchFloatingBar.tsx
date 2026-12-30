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
		<div className="sanpin-mobile-floating-bar md:hidden" data-testid="sanpin-mobile-floating-bar">
			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				fullWidth
				onClick={onRecordDayCycle}
				loading={isLoggingDayCycle}
				leftIcon={<Save className="w-4 h-4 text-[var(--primary-text)]" />}
				className="sanpin-mobile-floating-cta"
				data-testid="mobile-record-day-autoclave-cycle-btn"
			>
				{isLoggingDayCycle ? "Сохраняем цикл" : "Записать цикл смены"}
			</DenteButton>
		</div>
	);
}
