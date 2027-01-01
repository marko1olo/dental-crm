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
							className={`w-1.5 h-1.5 rounded-full shrink-0 ${isOnline ? "bg-[var(--ok-fg)]" : isReconnecting ? "bg-[var(--warn-fg)] ring-1 ring-[var(--warn-fg)]/45" : "bg-[var(--bad-fg)]"}`}
						/>
						{activeCall ? (
							<span className="inline-flex items-center justify-center rounded-full bg-[var(--paper)] ring-1 ring-[var(--ok-fg)]/45 p-0.5 shrink-0">
								<PhoneCall size={12} className="text-[var(--ok-fg)] shrink-0" />
							</span>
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
			className={`sidebar-control-pill h-8 min-h-[32px] max-h-8 px-2.5 text-xs select-none flex-nowrap overflow-hidden [&>span]:flex [&>span]:w-full [&>span]:min-w-0 [&>span]:flex-nowrap [&>span]:items-center [&>span]:justify-between [&>span]:gap-2 ${isOpen ? "ring-2 ring-[var(--primary)]" : ""} ${className}`}
			aria-expanded={isOpen}
			aria-label={t("nav.topbarControlCenter")}
			title={t("nav.ccPillSidebarTitle", { net: netLabel, shift: shiftLabel, count: l2PatientSnapshotsCount })}
			data-testid="clinic-control-center-trigger"
		>
			<span className="sidebar-pill-info flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
				<span
					className={`sidebar-pill-dot w-2 h-2 rounded-full shrink-0 ${
						isOnline ? "bg-[var(--ok-fg)]" : isReconnecting ? "bg-[var(--warn-fg)] ring-2 ring-[var(--warn-bg)]" : "bg-[var(--bad-fg)]"
					}`}
					title={connectionLabel}
				/>
				<span className="sidebar-pill-label font-medium text-xs truncate text-[var(--ink)]">
					{connectionLabel}
				</span>
			</span>
			<span className="sidebar-pill-badges flex items-center gap-1 shrink-0 flex-nowrap text-xs text-[var(--ink-muted)]">
				{activeCall ? (
					<span className="inline-flex items-center justify-center rounded-full bg-[var(--paper)] ring-1 ring-[var(--ok-fg)]/45 p-0.5 shrink-0">
						<PhoneCall size={12} className="text-[var(--ok-fg)] shrink-0" />
					</span>
				) : (
					<span
						title={isShiftOpen ? t("nav.ccCashboxTitleOpen", { time: formattedShiftTime }) : t("nav.ccCashboxTitleClosed")}
						className="inline-flex items-center shrink-0"
					>
						<ShieldCheck size={14} className="text-current shrink-0" />
					</span>
				)}
				<ChevronDown
					size={13}
					className={`sidebar-pill-chevron opacity-65 shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
				/>
			</span>
		</DenteButton>
	);
}
