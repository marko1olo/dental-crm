/**
 * @file SidebarClinicControlPillView.tsx
 * @description Dedicated compact single-row clinic status capsule for WorkspaceSidebar footer (Mandate 8b <= 100 lines).
 */

import React from "react";
import { ChevronDown, PhoneCall, ShieldCheck } from "lucide-react";
import type { ClinicControlPillViewProps } from "./headerStatusTypes.js";

export function SidebarClinicControlPillView({
	isOpen,
	status,
	onToggleOpen,
	className = "",
	collapsed = false,
}: ClinicControlPillViewProps) {
	const {
		isOnline, isReconnecting, connectionLabel, l2PatientSnapshotsCount, isShiftOpen, formattedShiftTime, activeCall,
	} = status;

	if (collapsed) {
		return (
			<button
				type="button"
				onClick={onToggleOpen}
				className={`sidebar-control-pill w-8 h-8 min-w-[32px] max-w-[32px] min-h-[32px] max-h-[32px] p-0 rounded-lg flex items-center justify-center border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] hover:border-[var(--line-strong)] transition-colors cursor-pointer relative mx-auto select-none shadow-xs ${isOpen ? "ring-2 ring-[var(--primary)]" : ""} ${className}`}
				aria-expanded={isOpen}
				aria-label="Пульт управления клиникой"
				title={`Центр управления: ${isOnline ? "Онлайн" : "Офлайн"} • ${isShiftOpen ? "Смена открыта" : "Смена закрыта"}`}
				data-testid="clinic-control-center-trigger"
			>
				{activeCall ? (
					<PhoneCall size={14} className="text-current animate-bounce shrink-0" />
				) : (
					<ShieldCheck size={15} className="text-current shrink-0" />
				)}
				<span
					className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${isOnline ? "bg-emerald-500" : "bg-rose-500"}`}
				/>
			</button>
		);
	}

	return (
		<button
			type="button"
			onClick={onToggleOpen}
			className={`sidebar-control-pill flex items-center justify-between gap-2 w-full h-8 min-h-[32px] max-h-8 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] hover:border-[var(--line-strong)] transition-colors cursor-pointer text-xs select-none shadow-xs ${isOpen ? "ring-2 ring-[var(--primary)]" : ""} ${className}`}
			aria-expanded={isOpen}
			aria-label="Пульт управления клиникой"
			title={`Центр управления: ${isOnline ? "Онлайн" : "Офлайн"} • ${isShiftOpen ? "Смена открыта" : "Смена закрыта"} • Локально: ${l2PatientSnapshotsCount} карт`}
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
						title={isShiftOpen ? `Касса: смена открыта (${formattedShiftTime})` : "Касса: смена закрыта"}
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
		</button>
	);
}
