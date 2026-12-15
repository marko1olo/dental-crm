/**
 * @file ClinicControlPill.tsx
 * @description Orchestrator for clinic status capsule & popover (Mandate 8b <= 120 lines).
 */

import React, { useEffect, useRef, useState } from "react";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../../hooks/useOverlayEscapeStack";
import { ClinicControlPillView } from "./ClinicControlPillView.js";
import { SidebarClinicControlPillView } from "./SidebarClinicControlPillView.js";
import { ClinicControlCenterPopover } from "./ClinicControlCenterPopover.js";
import { useClinicSystemStatus } from "./useClinicSystemStatus.js";
import type { ClinicControlPillProps } from "./headerStatusTypes.js";

export function ClinicControlPill({
	className = "",
	collapsed,
	onLockSession,
	onOpenShiftModal,
}: ClinicControlPillProps) {
	const [isOpen, setIsOpen] = useState(false);
	const wrapperRef = useRef<HTMLDivElement | null>(null);
	const popoverRef = useRef<HTMLElement | null>(null);
	const status = useClinicSystemStatus();

	useOverlayEscapeStack({
		id: "header-clinic-control-pill",
		isOpen,
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => setIsOpen(false),
	});

	useEffect(() => {
		if (!isOpen) return;
		const handleClickOutside = (e: MouseEvent) => {
			const target = e.target as Node;
			const insideWrapper = Boolean(wrapperRef.current?.contains(target));
			const insidePopover = Boolean(popoverRef.current?.contains(target));
			if (!insideWrapper && !insidePopover) {
				setIsOpen(false);
			}
		};
		document.addEventListener("mousedown", handleClickOutside);
		return () => {
			document.removeEventListener("mousedown", handleClickOutside);
		};
	}, [isOpen]);

	const isSidebar = className.includes("sidebar-control-pill");
	const wrapperClassName = isSidebar
		? "dnt-clinic-control-wrapper dnt-clinic-control-wrapper--sidebar relative flex justify-center w-full min-w-0"
		: `dnt-clinic-control-wrapper ${className}`.trim();

	return (
		<div
			ref={wrapperRef}
			className={wrapperClassName}
			data-testid="clinic-control-center-wrapper"
		>
			{isSidebar ? (
				<SidebarClinicControlPillView
					isOpen={isOpen}
					status={status}
					onToggleOpen={() => setIsOpen((prev) => !prev)}
					className={className}
					collapsed={collapsed}
				/>
			) : (
				<ClinicControlPillView
					isOpen={isOpen}
					status={status}
					onToggleOpen={() => setIsOpen((prev) => !prev)}
					className={className}
					collapsed={collapsed}
				/>
			)}
			<ClinicControlCenterPopover
				isOpen={isOpen}
				status={status}
				onClose={() => setIsOpen(false)}
				onLockSession={onLockSession}
				onOpenShiftModal={onOpenShiftModal}
				isSidebar={isSidebar}
				popoverRef={popoverRef}
			/>
		</div>
	);
}

export function HeaderSystemStatus(props: ClinicControlPillProps) {
	return <ClinicControlPill {...props} />;
}
