import { useState } from "react";
import { AlertCircle, ChevronRight, HeartPulse, ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../components/ui/DenteButton";
import { useUiSurfaceStore } from "../store/uiSurfaceStore";
import { useTranslation } from "../i18n";
import type { WorkspaceEmergencyBarProps } from "./types";

export function WorkspaceEmergencyBar({
	activeAlertsCount = 0,
	onDismiss,
	onOpenEmergencyModal,
	className = "",
}: WorkspaceEmergencyBarProps) {
	const { t } = useTranslation("nav");
	const [isDismissed, setIsDismissed] = useState(false);
	const openPrimaryModal = useUiSurfaceStore((s) => s.openPrimaryModal);

	if (isDismissed) return null;

	const handleOpenRescue = () => {
		if (onOpenEmergencyModal) {
			onOpenEmergencyModal();
		} else {
			openPrimaryModal("emergency_rescue");
		}
	};

	const handleDismiss = () => {
		setIsDismissed(true);
		onDismiss?.();
	};

	return (
		<aside
			role="status"
			aria-label={t("nav.topbarEmergencyBarAria")}
			className={`workspace-emergency-bar flex items-center justify-between px-3 py-1 text-xs border-b border-[var(--line)] bg-[var(--paper-soft,var(--paper))] text-[var(--ink)] transition-all duration-200 ${className}`}
		>
			<div className="flex items-center gap-2 min-w-0 flex-1">
				{activeAlertsCount > 0 ? (
					<span className="inline-flex items-center gap-1 font-semibold text-[var(--bad-fg,#ef4444)] shrink-0">
						<AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
						<span>{t("nav.topbarEmergencyCito", { count: activeAlertsCount })}</span>
					</span>
				) : (
					<span className="inline-flex items-center gap-1 text-[var(--teal,#0d9488)] shrink-0 font-medium">
						<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
						<span>{t("nav.topbarEmergencySanitaryOk")}</span>
					</span>
				)}
				<span className="text-[var(--ink-secondary,var(--muted))] truncate">
					{activeAlertsCount > 0
						? t("nav.topbarEmergencyActiveText")
						: t("nav.topbarEmergencySanitaryText")}
				</span>
			</div>

			<div className="flex items-center gap-2 shrink-0 ml-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleOpenRescue}
					className="text-[var(--primary)]"
					title={t("nav.topbarEmergencyProtocolTitle")}
					leftIcon={<HeartPulse className="w-3.5 h-3.5 text-[var(--primary)]" aria-hidden="true" />}
					rightIcon={<ChevronRight className="w-3 h-3 opacity-60 dente-rtl-mirror-icon" aria-hidden="true" />}
				>
					{t("nav.topbarEmergencyProtocolBtn")}
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handleDismiss}
					aria-label={t("nav.topbarDismissNotice")}
					title={t("common.hide")}
					leftIcon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
				/>
			</div>
		</aside>
	);
}
