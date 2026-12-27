/**
 * @file SidebarClinicControlPillView.tsx
 * @description Dedicated compact single-row clinic status capsule for WorkspaceSidebar footer (Mandate 8b <= 100 lines).
 */

import React from "react";
import { ChevronDown, PhoneCall, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui";
import { useTranslation } from "../../../i18n";
import type { ClinicControlPillViewProps } from "./headerStatusTypes.js";

export function SidebarClinicControlPillView({
	isOpen,
	status,
	onToggleOpen,
	className = "",
	collapsed = false,
}: ClinicControlPillViewProps) {
	const { t } = useTranslation("nav");
	const {
		isOnline, isReconnecting, connectionLabel, l2PatientSnapshotsCount, isShiftOpen, formattedShiftTime, activeCall,
	} = status;
	const netLabel = isOnline ? t("common.online") : t("common.offline");
	const shiftLabel = isShiftOpen ? t("nav.ccShiftOpenBadge", { time: formattedShiftTime }) : t("nav.ccShiftClosedBadge");

	if (collapsed) {
		return (
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={onToggleOpen}
				className={`sidebar-control-pill !w-11 !min-w-[44px] !h-9 !px-0 justify-center mx-auto select-none ${isOpen ? "ring-2 ring-[var(--primary)]" : ""} ${className}`}
				aria-expanded={isOpen}
				aria-label={t("nav.topbarControlCenter")}
				title={t("nav.ccPillSidebarCollapsedTitle", { net: netLabel, shift: shiftLabel })}
				data-testid="clinic-control-center-trigger"
				leftIcon={
					<span className="inline-flex items-center justify-center gap-1 px-0.5">
						<span
							className={`w-1.5 h-1.5 rounded-full shrink-0 ${isOnline ? "bg-emerald-500" : isReconnecting ? "bg-amber-500" : "bg-rose-500"}`}
						/>
						{activeCall ? (
							<PhoneCall size={13} className="text-current animate-bounce shrink-0" />
						) : (
							<ShieldCheck size={13} className="text-current shrink-0" />
						)}
					</span>
				}
			/>
		);
	}

	return (
		<DenteButton
			type="button"
			variant="secondary"
			size="sm"
			fullWidth
			onClick={onToggleOpen}
			className={`sidebar-control-pill h-8 min-h-[32px] max-h-8 px-2.5 text-xs select-none [&>span.truncate]:flex [&>span.truncate]:w-full [&>span.truncate]:items-center [&>span.truncate]:justify-between [&>span.truncate]:gap-2 ${isOpen ? "ring-2 ring-[var(--primary)]" : ""} ${className}`}
			aria-expanded={isOpen}
			aria-label={t("nav.topbarControlCenter")}
			title={t("nav.ccPillSidebarTitle", { net: netLabel, shift: shiftLabel, count: l2PatientSnapshotsCount })}
			data-testid="clinic-control-center-trigger"
		>
			<div className="sidebar-pill-info flex items-center gap-2 min-w-0">
				<span
					className={`sidebar-pill-dot w-2 h-2 rounded-full shrink-0 ${
						isOnline ? "bg-emerald-500" : isReconnecting ? "bg-amber-500 animate-pulse" : "bg-rose-500"
					}`}
					title={connectionLabel}
				/>
				<span className="sidebar-pill-label font-medium text-xs truncate text-[var(--ink)]">
					{connectionLabel}
				</span>
			</div>
			<div className="sidebar-pill-badges flex items-center gap-1.5 shrink-0 text-xs text-[var(--ink-muted)]">
				{activeCall ? (
					<PhoneCall size={12} className="text-current animate-bounce shrink-0" />
				) : (
					<span
						title={isShiftOpen ? t("nav.ccCashboxTitleOpen", { time: formattedShiftTime }) : t("nav.ccCashboxTitleClosed")}
						className="inline-flex items-center"
					>
						<ShieldCheck size={14} className="text-current shrink-0" />
					</span>
				)}
				<ChevronDown
					size={13}
					className={`sidebar-pill-chevron opacity-65 shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
				/>
			</div>
		</DenteButton>
	);
}
