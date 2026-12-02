import React from "react";
import { ResponsiveModalSurface } from "../ui/index.js";
import type { PeriodPreset } from "./retroactiveSanpinEngine";
import { RetroactiveBatchTab } from "./RetroactiveBatchTab";

export interface RetroactiveSanpinBatchModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSuccess?: () => void;
	readonly initialPreset?: PeriodPreset | undefined;
}

export function RetroactiveSanpinBatchModal({
	isOpen,
	onClose,
	onSuccess,
	initialPreset = "current_month",
}: RetroactiveSanpinBatchModalProps) {
	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Пакетное закрытие журналов стерилизации"
			subtitle="Автоматическое ретроспективное формирование всех журналов клиники за выбранный период"
			size="studio"
		>
			<RetroactiveBatchTab
				initialPreset={initialPreset}
				onSuccess={onSuccess}
				onClose={onClose}
				isModal
			/>
		</ResponsiveModalSurface>
	);
}
