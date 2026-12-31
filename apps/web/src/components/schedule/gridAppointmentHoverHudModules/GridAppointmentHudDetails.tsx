import React, { useMemo } from "react";
import type { Appointment, Dashboard } from "@dental/shared";
import { Clock, FileText, Stethoscope } from "lucide-react";
import {
	buildLabOrderLookupMaps,
	findLabOrderO1,
	formatProcedureAndTeethDisplay,
	formatTeethTooltip,
	resolveAppointmentLabStatus,
	type LabOrderLookupMaps,
} from "../appointmentCardHelpers";
import { resolveLabOrderSemanticBadgeClass } from "../clinicalBadges/clinicalBadgeRulesPart1";
import { useAppStore } from "../../../store/appStore";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { readOptionalStringProp } from "../../../utils/typeGuards";

export interface GridAppointmentHudDoctor {
	readonly id?: string | undefined;
	readonly fullName?: string | undefined;
	readonly name?: string | undefined;
}

export interface ExtendedAppointmentVitaProps {
	readonly vitaShade?: string | undefined;
}

export type HudAppointment = Appointment & ExtendedAppointmentVitaProps;

export type DashboardWithLabOrders = Dashboard & {
	readonly labOrders?: readonly unknown[] | undefined;
};

interface GridAppointmentHudDetailsProps {
	appointment: Appointment;
	docObj?: GridAppointmentHudDoctor | null | undefined;
	chair: { id: string; name: string };
	aStart: string;
	aEnd: string;
	dashboard: Dashboard;
	labOrderLookupMap?: LabOrderLookupMaps | undefined;
	timezone?: string | null | undefined;
}

export function GridAppointmentHudDetails({
	appointment: a,
	docObj,
	chair,
	aStart,
	aEnd,
	dashboard,
	labOrderLookupMap,
	timezone,
}: GridAppointmentHudDetailsProps) {
	const activeClinicId =
		useAppStore((s) => s.activeClinicId) ?? useAppStore.getState().activeClinicId;
	const effectiveClinicTimezone = useEffectiveClinicTimezone(
		timezone ??
			(activeClinicId && activeClinicId !== "all"
				? undefined
				: dashboard.clinicSettings?.profile?.timezone),
	);
	const { procedureLabel: hudProcedureLabel, teethList: teeth, compactTeethBadge } = formatProcedureAndTeethDisplay(a);
	const labOrders = dashboard.labOrders;
	const fallbackLabMap = useMemo(
		() => (labOrderLookupMap ? null : buildLabOrderLookupMaps(labOrders)),
		[labOrderLookupMap, labOrders],
	);
	const effectiveLabMap = labOrderLookupMap ?? fallbackLabMap;
	const matchedLabOrder = effectiveLabMap
		? findLabOrderO1(effectiveLabMap, a.id, undefined, a.patientId)
		: null;
	const labStatus = resolveAppointmentLabStatus(
		a,
		matchedLabOrder,
		a.startsAt ? new Date(a.startsAt) : new Date(),
		effectiveClinicTimezone,
	);
	const vitaShade = readOptionalStringProp(a, "vitaShade");

	return (
		<div className="space-y-1.5 text-xs text-[var(--ink)]">
			<div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
				<span className="flex items-center gap-1 font-semibold text-[var(--ink)]">
					<Clock className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />
					<span>
						{aStart} – {aEnd}
					</span>
				</span>
				<span className="truncate max-w-[140px] font-medium">{chair.name}</span>
			</div>

			{docObj && (
				<div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
					<Stethoscope className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />
					<span className="truncate">{docObj.fullName || docObj.name}</span>
				</div>
			)}

			{hudProcedureLabel && (
				<div className="flex items-start gap-1.5 pt-0.5">
					<FileText className="w-3.5 h-3.5 text-[var(--muted)] shrink-0 mt-0.5" />
					<span className="font-semibold text-[var(--ink)] line-clamp-2 leading-tight">
						{hudProcedureLabel}
					</span>
				</div>
			)}

			{(teeth.length > 0 || Boolean(vitaShade) || labStatus) && (
				<div className="flex flex-wrap items-center gap-1.5 pt-1">
					{teeth.length > 0 && (
						<span
							className="px-1.5 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] text-[11px] font-bold text-[var(--ink)]"
							title={formatTeethTooltip(teeth)}
						>
							{compactTeethBadge || `Зубы: ${teeth.join(", ")}`}
						</span>
					)}
					{vitaShade && (
						<span className="px-1.5 py-0.5 rounded bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[11px] font-bold text-[var(--warn-fg)]">
							VITA: {vitaShade}
						</span>
					)}
					{labStatus && (
						<span
							className={`px-1.5 py-0.5 rounded text-[11px] font-bold border ${resolveLabOrderSemanticBadgeClass(labStatus.state)}`}
						>
							{labStatus.labelRu}
						</span>
					)}
				</div>
			)}
		</div>
	);
}
