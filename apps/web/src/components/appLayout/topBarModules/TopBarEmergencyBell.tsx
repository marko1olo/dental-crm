/**
 * TopBarEmergencyBell — SOS Экстренная помощь и CITO LAN тревоги (Мандат 8b, <= 120 строк).
 * Уведомления вынесены в WorkspaceTopBarActions, дублирующий колокольчик выкорчеван.
 */

import React from "react";
import { AlertOctagon } from "lucide-react";
import { LanCitoEmergencyBanner } from "../../sync/LanCitoEmergencyBanner";
import type { ActiveCitoAlert } from "../../../hooks/useLanP2P";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";
import { useTranslation } from "../../../i18n";

export interface TopBarEmergencyBellProps {
	activeCitoAlerts?: ActiveCitoAlert[] | undefined;
	dismissCitoAlert?: ((alertId: string) => void) | undefined;
	onEmergencyClick?: (() => void) | undefined;
	showSosButton?: boolean | undefined;
}

export function TopBarEmergencyBell({
	activeCitoAlerts = [],
	dismissCitoAlert,
	onEmergencyClick,
	showSosButton = true,
}: TopBarEmergencyBellProps) {
	const { t } = useTranslation("nav");
	const handleSos = () => {
		if (onEmergencyClick) {
			onEmergencyClick();
		} else {
			useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
		}
	};

	return (
		<>
			{showSosButton && (
				<div className="flex items-center gap-1.5 sm:gap-2">
					{/* Кнопка экстренной помощи SOS у кресла (Ctrl+Alt+E) */}
					<DenteButton
						variant="destructive"
						size="sm"
						className="compact-top-button inline-flex max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:px-2"
						type="button"
						id="topbar-emergency-rescue-btn"
						data-testid="topbar-emergency-rescue-btn"
						title={t("nav.topbarSosTitle")}
						aria-label={t("nav.topbarSosTitle")}
						onClick={handleSos}
						leftIcon={<AlertOctagon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						<span className="hidden md:inline font-bold">{t("nav.topbarSos")}</span>
					</DenteButton>
				</div>
			)}

			{/* Баннер экстренных вызовов CITO LAN */}
			{activeCitoAlerts.length > 0 && dismissCitoAlert && (
				<LanCitoEmergencyBanner
					alerts={activeCitoAlerts}
					onDismiss={dismissCitoAlert}
					onAcknowledge={dismissCitoAlert}
				/>
			)}
		</>
	);
}
