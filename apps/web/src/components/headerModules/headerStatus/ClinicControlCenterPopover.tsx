/**
 * @file ClinicControlCenterPopover.tsx
 * @description macOS HIG popover & native mobile Bottom Sheet via Portal (Mandate 8b <= 120 lines, Apple HIG).
 */

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Activity, X } from "lucide-react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext.js";
import { StatusBlockCashboxShift } from "./StatusBlockCashboxShift.js";
import { StatusBlockTelephony } from "./StatusBlockTelephony.js";
import { StatusBlockOfflineSync } from "./StatusBlockOfflineSync.js";
import { StatusBlockQuickActions } from "./StatusBlockQuickActions.js";
import { getLocalizedStaffRole, useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
import type { ClinicControlCenterPopoverProps } from "./headerStatusTypes.js";

export function ClinicControlCenterPopover({
	isOpen,
	status,
	onClose,
	onLockSession,
	onOpenShiftModal,
	isSidebar = false,
	popoverRef,
}: ClinicControlCenterPopoverProps) {
	const { t } = useTranslation("nav");
	const [isMobile, setIsMobile] = useState(() => (typeof window !== "undefined" ? window.innerWidth < 768 : false));
	const ctx = useOptionalAppLogicContext();
	const dashboard = ctx?.dashboard;

	useEffect(() => {
		if (typeof window === "undefined") return;
		const handleResize = () => setIsMobile(window.innerWidth < 768);
		window.addEventListener("resize", handleResize);
		return () => window.removeEventListener("resize", handleResize);
	}, []);

	if (!isOpen) return null;

	const desktopPositionClass = isSidebar
		? "fixed bottom-16 left-4 z-[40] w-[404px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl bg-[var(--paper-strong,var(--paper,#ffffff))] text-[var(--ink)] border border-[var(--line-strong,var(--line))] p-4 shadow-2xl overflow-x-clip"
		: "fixed top-14 right-4 z-[40] w-[408px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl bg-[var(--paper-strong,var(--paper,#ffffff))] text-[var(--ink)] border border-[var(--line-strong,var(--line))] p-4 shadow-2xl overflow-x-clip";

	const content = (
		<section
			ref={popoverRef}
			data-testid="clinic-control-center-popover"
			className={isMobile ? "dnt-cc-mobile-sheet fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-0 right-0 z-[70] rounded-t-[24px] bg-[var(--paper-strong,var(--paper,#ffffff))] max-h-[calc(85dvh-4.75rem)] overflow-y-auto px-4 pt-4 pb-4 border-t border-[var(--line)] shadow-2xl overflow-x-clip" : desktopPositionClass}
			aria-label={t("nav.ccAria")}
		>
			{isMobile && (
				<div className="flex justify-center pb-2">
					<div className="w-9 h-1.25 rounded-full bg-[var(--line-strong,var(--line,#cbd5e1))]" />
				</div>
			)}

			{/* Popover Header */}
			<div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--line,#e2e8f0)]">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-xl bg-[var(--teal-surface)] border border-[var(--teal-soft)] flex items-center justify-center text-[var(--teal-text)] shrink-0">
						<Activity size={15} />
					</div>
					<div className="min-w-0">
						<h3 className="text-xs font-semibold tracking-tight text-[var(--ink,#0f172a)] truncate">
							{t("nav.topbarControlCenter")}
						</h3>
						<p className="text-[10px] text-[var(--muted,#475569)] truncate">
							{dashboard?.clinicName || t("common.clinicFallback")}
							{ctx?.selectedWorkspaceRole
								? ` · ${getLocalizedStaffRole(ctx.selectedWorkspaceRole, t)}`
								: ""}
						</p>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onClose}
					className="w-8 h-8 min-h-[32px] max-md:min-h-[44px] max-md:min-w-[44px] px-0 text-[var(--muted,#475569)]"
					aria-label={t("nav.ccCloseAria")}
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>

			<StatusBlockCashboxShift status={status} onClose={onClose} onOpenShiftModal={onOpenShiftModal} />
			<StatusBlockTelephony status={status} onClose={onClose} />
			<StatusBlockOfflineSync status={status} onClose={onClose} />
			<StatusBlockQuickActions onClose={onClose} onLockSession={onLockSession} />
		</section>
	);

	if (typeof document !== "undefined") {
		return createPortal(
			<>
				{isMobile && (
					<div
						data-fullscreen-backdrop="true"
						className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[60] transition-opacity"
						onClick={onClose}
						aria-hidden="true"
					/>
				)}
				{content}
			</>,
			document.body,
		);
	}

	return content;
}
