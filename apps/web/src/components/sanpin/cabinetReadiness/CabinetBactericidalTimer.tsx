/**
 * @file CabinetBactericidalTimer.tsx
 * @description Layer 4: Bactericidal irradiator & Dezar timer tracking lamp operating hours (Р 3.5.1904-04 & СанПиН 3.3686-21).
 */

import { calculateLampOperatingHours } from "@dental/shared";
import { CheckCircle2, Sparkles } from "lucide-react";
import React, { useMemo, useState } from "react";
import { DenteButton, DenteCard } from "../../ui/index.js";
import { showToast } from "../../GlobalToast.js";
import { CabinetLampDurationSelector } from "./CabinetLampDurationSelector.js";
import { CabinetLampStatusBadge } from "./CabinetLampStatusBadge.js";
import type { BactericidalExposureLog, CabinetBactericidalTimerProps } from "./types.js";

export function CabinetBactericidalTimer({
	selectedCabinet,
	nurseName,
	lampModel = "Дезар-7 (ОРУБн-3-5-«КРОНТ»)",
	initialOperatingHours = 1420,
	maxLampHours = 8000,
	onExposureLogged,
}: CabinetBactericidalTimerProps) {
	const [selectedDurationMinutes, setSelectedDurationMinutes] = useState<number>(30);
	const [operatingHours, setOperatingHours] = useState<number>(initialOperatingHours);
	const [mode] = useState<"closed_recirculator" | "open_uv">("closed_recirculator");
	const [lastLoggedAt, setLastLoggedAt] = useState<string | null>(null);

	const lampCalc = useMemo(() => calculateLampOperatingHours(operatingHours, 0, maxLampHours), [operatingHours, maxLampHours]);

	const handleLogExposureToSanpin = () => {
		const sessionHours = Number((selectedDurationMinutes / 60).toFixed(2));
		const nextHours = Number((operatingHours + sessionHours).toFixed(2));
		setOperatingHours(nextHours);
		setLastLoggedAt(new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }));

		const logEntry: BactericidalExposureLog = {
			id: `bac-${Date.now()}`,
			cabinetNumber: selectedCabinet,
			timestamp: new Date().toISOString(),
			durationMinutes: selectedDurationMinutes,
			operatorFullName: nurseName.trim() || "Ассистент стоматолога",
			lampModel,
			lampHoursBefore: operatingHours,
			lampHoursAfter: nextHours,
			mode,
		};
		if (onExposureLogged) onExposureLogged(logEntry);
		showToast(`Зафиксировано в журнале: ${selectedCabinet}, ${lampModel}, +${selectedDurationMinutes} мин (наработка ${nextHours}/${maxLampHours} ч)`, "success");
	};

	return (
		<DenteCard padding="sm" className="cabinet-bactericidal-timer-card mt-3">
			<CabinetLampStatusBadge
				lampModel={lampModel} selectedCabinet={selectedCabinet} operatingHours={operatingHours}
				maxLampHours={maxLampHours} lampStatus={lampCalc.lampStatus} remainingPercent={lampCalc.remainingPercent}
			/>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
				<CabinetLampDurationSelector
					selectedDurationMinutes={selectedDurationMinutes}
					setSelectedDurationMinutes={setSelectedDurationMinutes}
				/>

				<div className="flex items-center gap-3 justify-end flex-wrap">
					{lastLoggedAt && (
						<div className="text-xs text-[var(--success)] font-semibold flex items-center gap-1">
							<CheckCircle2 size={13} />
							<span>Зафиксировано в {lastLoggedAt}</span>
						</div>
					)}

					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleLogExposureToSanpin}
						leftIcon={<Sparkles className="w-4 h-4" />}
						data-testid="bactericidal-log-cycle-btn"
						title="Зафиксировать цикл работы рециркулятора в журнале"
					>
						Зафиксировать цикл ({selectedDurationMinutes} мин)
					</DenteButton>
				</div>
			</div>
		</DenteCard>
	);
}
