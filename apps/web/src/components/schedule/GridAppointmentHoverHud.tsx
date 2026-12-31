import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Appointment, AppointmentStatus, Dashboard, Patient, User } from "@dental/shared";
import type { DoctorSpecialtyTheme, LabOrderLookupMaps } from "./appointmentCardHelpers";
import {
	GridAppointmentHudClinicalActions,
	GridAppointmentHudCommunication,
	GridAppointmentHudDetails,
	GridAppointmentHudHeader,
	GridAppointmentHudStatusActions,
	GridAppointmentHudTimeAdjusters,
} from "./gridAppointmentHoverHudModules";

export * from "./gridAppointmentHoverHudModules";

export interface GridAppointmentHoverHudProps {
	appointment: Appointment;
	pName: string;
	pBalance: number | null;
	patObj?: Patient | null | undefined;
	docObj?: User | null | undefined;
	docTheme: DoctorSpecialtyTheme | null;
	pAllergyAlert: string | null;
	chair: { id: string; name: string };
	aStart: string;
	aEnd: string;
	appointmentLabels: Record<Appointment["status"], string>;
	isNearRightEdge: boolean;
	isNearBottom: boolean;
	dashboard: Dashboard;
	staffLookupMap: Map<string, User>;
	labOrderLookupMap?: LabOrderLookupMaps | undefined;
	timezone?: string | null | undefined;
	anchorRef?: React.RefObject<HTMLElement | null> | undefined;
	onKeepHovered: (apptId: string) => void;
	onMouseLeave: () => void;
	onQuickStatusChange?: ((id: string, status: AppointmentStatus) => void) | undefined;
	onAdjustDuration: (appt: Appointment, deltaMinutes: number) => void;
	onShiftLateness: (appt: Appointment, deltaMinutes: number) => void;
	onFreeSlotToWaitlist?: ((appt: Appointment) => void) | undefined;
}

interface PortalHudPosition {
	readonly top: number;
	readonly left: number;
	readonly openUpward: boolean;
}

export function GridAppointmentHoverHud(props: GridAppointmentHoverHudProps) {
	const {
		appointment: a,
		pName,
		pBalance,
		patObj,
		docObj,
		pAllergyAlert,
		chair,
		aStart,
		aEnd,
		isNearRightEdge,
		isNearBottom,
		dashboard,
		labOrderLookupMap,
		timezone,
		anchorRef,
		onKeepHovered,
		onMouseLeave,
		onQuickStatusChange,
		onAdjustDuration,
		onShiftLateness,
		onFreeSlotToWaitlist,
	} = props;

	const hudRef = useRef<HTMLDivElement | null>(null);
	const [portalPos, setPortalPos] = useState<PortalHudPosition | null>(null);

	const updatePortalPosition = useCallback(() => {
		const anchor = anchorRef?.current;
		if (!anchor || typeof window === "undefined") {
			setPortalPos(null);
			return;
		}
		const rect = anchor.getBoundingClientRect();
		const panelWidth = Math.min(360, Math.max(240, window.innerWidth - 16));
		const measuredHeight = hudRef.current?.offsetHeight ?? 0;
		const hudHeight = measuredHeight > 0 ? measuredHeight : 420;
		const spaceBelow = window.innerHeight - rect.bottom;
		const openUpward = isNearBottom || (spaceBelow < hudHeight + 12 && rect.top > spaceBelow);
		const rawLeft = isNearRightEdge ? rect.right - panelWidth : rect.left;
		const clampedLeft = Math.max(8, Math.min(window.innerWidth - panelWidth - 8, rawLeft));
		const preferredTop = openUpward ? rect.top - hudHeight - 6 : rect.bottom + 6;
		const clampedTop = Math.max(8, Math.min(window.innerHeight - hudHeight - 8, preferredTop));
		setPortalPos({ top: clampedTop, left: clampedLeft, openUpward });
	}, [anchorRef, isNearBottom, isNearRightEdge]);

	useLayoutEffect(() => {
		updatePortalPosition();
	}, [updatePortalPosition, a.id]);

	useEffect(() => {
		if (!anchorRef || typeof window === "undefined") return;
		const handleReposition = () => updatePortalPosition();
		window.addEventListener("resize", handleReposition);
		window.addEventListener("scroll", handleReposition, { passive: true, capture: true });
		return () => {
			window.removeEventListener("resize", handleReposition);
			window.removeEventListener("scroll", handleReposition, true);
		};
	}, [anchorRef, updatePortalPosition]);

	const useFixedPortal = Boolean(portalPos && typeof document !== "undefined" && document.body);
	const positionClass = useFixedPortal
		? "fixed"
		: `absolute ${isNearRightEdge ? "right-0 left-auto" : "left-0"} ${isNearBottom ? "bottom-full mb-1.5 top-auto" : "top-full mt-1.5"}`;

	const inlinePositionStyle: React.CSSProperties =
		useFixedPortal && portalPos
			? {
					contain: "layout style",
					position: "fixed",
					top: portalPos.top,
					left: portalPos.left,
			  }
			: { contain: "layout style" };

	const hudNode = (
		<div
			ref={hudRef}
			className={`appointment-patient-hover-preview ${positionClass} w-[360px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto p-4 rounded-2xl bg-[var(--surface-l3,var(--paper-strong))] border border-[var(--line)] shadow-2xl space-y-3 animate-soft-fade-in text-xs text-[var(--ink)] z-[var(--z-popover,40)] pointer-events-auto`}
			style={inlinePositionStyle}
			data-testid="schedule-grid-patient-hover-preview"
			onMouseEnter={() => onKeepHovered(a.id)}
			onMouseLeave={onMouseLeave}
		>
			<GridAppointmentHudHeader
				pName={pName}
				pBalance={pBalance}
				patObj={patObj}
				pAllergyAlert={pAllergyAlert}
			/>

			<GridAppointmentHudDetails
				appointment={a}
				docObj={docObj}
				chair={chair}
				aStart={aStart}
				aEnd={aEnd}
				dashboard={dashboard}
				labOrderLookupMap={labOrderLookupMap}
				timezone={timezone}
			/>

			<GridAppointmentHudStatusActions
				appointment={a}
				onQuickStatusChange={onQuickStatusChange}
			/>

			<GridAppointmentHudClinicalActions
				appointment={a}
				patObj={patObj}
				pName={pName}
				onMouseLeave={onMouseLeave}
				onFreeSlotToWaitlist={onFreeSlotToWaitlist}
			/>

			<GridAppointmentHudTimeAdjusters
				appointment={a}
				onAdjustDuration={onAdjustDuration}
				onShiftLateness={onShiftLateness}
			/>

			<GridAppointmentHudCommunication
				appointment={a}
				patObj={patObj}
				docObj={docObj}
				chair={chair}
				aStart={aStart}
				dashboard={dashboard}
				onFreeSlotToWaitlist={onFreeSlotToWaitlist}
			/>
		</div>
	);

	if (typeof document !== "undefined" && document.body) {
		return createPortal(hudNode, document.body);
	}

	return hudNode;
}
