import React, { useContext, useState, useMemo } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { formatDateIsoInTimeZone, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import {
	readActiveBranchTimezoneFromQueryClient,
	resolveEffectiveClinicTimezone,
	useEffectiveClinicTimezone,
} from "../../lib/effectiveClinicTimezone";
import { denteQueryClient } from "../../lib/queryClient";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import {
	IntakeQueueAndSearchSection,
	IntakeSomaticCheckboxesGrid,
	IntakeVitalSignsBar,
	IntakeCockpitHeader,
	IntakeCockpitTriageSection,
	createDefaultHealthyIntakeSomaticState,
	createDefaultNormalVitalSigns,
} from "./intakeCockpitModules";
import type {
	IntakeSomaticQuestionnaireState,
	IntakeVitalSignsState,
	VisitIntakeCockpitProps,
} from "./intakeCockpitModules/intakeCockpitTypes";

export {
	IntakeQueueAndSearchSection,
	IntakeSomaticCheckboxesGrid,
	IntakeVitalSignsBar,
	IntakeCockpitHeader,
	IntakeCockpitTriageSection,
};
export * from "./intakeCockpitModules/intakeCockpitTypes";

export function VisitIntakeCockpit({
	dashboard,
	activeDoctor,
	onSelectPatient,
	onEmergencyIntake,
	onOpenPricelist,
}: VisitIntakeCockpitProps) {
	const [searchQuery, setSearchQuery] = useState("");
	const [queueFilter, setQueueFilter] = useState<"all" | "waiting" | "my_doctor">("all");
	const [vitals, setVitals] = useState<IntakeVitalSignsState>(createDefaultNormalVitalSigns);
	const [somaticState, setSomaticState] = useState<IntakeSomaticQuestionnaireState>(
		createDefaultHealthyIntakeSomaticState,
	);
	const [isChairsideTriageOpen, setIsChairsideTriageOpen] = useState(false);
	const queryClient = useContext(QueryClientContext) ?? denteQueryClient;
	const storeEffectiveTimezone = useEffectiveClinicTimezone();
	const propProfileTz = dashboard?.clinicSettings?.profile?.timezone;
	const clinicTimezone = useMemo(() => {
		if (!propProfileTz) return storeEffectiveTimezone;
		const storeState = useAppStore.getState();
		return resolveEffectiveClinicTimezone({
			activeBranchTimezone: readActiveBranchTimezoneFromQueryClient(
				queryClient,
				storeState.activeClinicId,
				dashboard?.clinicSettings?.profile?.organizationId ??
					storeState.dashboard?.clinicSettings?.profile?.organizationId,
			),
			dashboardProfileTimezone: propProfileTz,
			draftProfileTimezone: storeState.clinicProfileDraft?.timezone,
		});
	}, [
		propProfileTz,
		dashboard?.clinicSettings?.profile?.organizationId,
		queryClient,
		storeEffectiveTimezone,
	]);

	const todayAppointments = useMemo(() => {
		const list = (dashboard?.appointments || []) as Array<{
			id: string;
			patientId?: string;
			startsAt?: string;
			status?: string;
			patientName?: string;
			[key: string]: unknown;
		}>;
		const todayIso =
			(typeof dashboard?.todayIso === "string" ? dashboard.todayIso : null) ||
			getClinicTodayYmd(clinicTimezone);
		return list
			.filter((app) => {
				const rawStartsAt = (app.startsAt || "").trim();
				if (!rawStartsAt) return true;
				if (/^\d{4}-\d{2}-\d{2}$/.test(rawStartsAt)) {
					return rawStartsAt === todayIso;
				}
				const parsed = new Date(rawStartsAt);
				const appDate = Number.isNaN(parsed.getTime())
					? rawStartsAt.slice(0, 10)
					: formatDateIsoInTimeZone(parsed, clinicTimezone);
				return appDate === todayIso;
			})
			.sort((a, b) => (a.startsAt || "").localeCompare(b.startsAt || ""));
	}, [dashboard?.appointments, dashboard?.todayIso, clinicTimezone]);

	const handleStartNextInQueue = () => {
		const waiting = todayAppointments.find((a) => {
			const s = String(a.status || "").toLowerCase();
			return s === "arrived" || s === "waiting" || s === "in_progress";
		});
		const resolveApptPatientName = (appt: (typeof todayAppointments)[number]): string =>
			appt.patientName?.trim() ||
			dashboard?.patients?.find((p) => p.id === appt.patientId)?.fullName?.trim() ||
			"";
		if (waiting && waiting.patientId) {
			const wName = resolveApptPatientName(waiting);
			onSelectPatient(waiting.patientId, waiting.id);
			showToast(wName ? `Открыт приём: ${wName}` : "Открыт приём", "success");
			return;
		}
		if (todayAppointments.length > 0 && todayAppointments[0]?.patientId) {
			const firstName = resolveApptPatientName(todayAppointments[0]);
			onSelectPatient(todayAppointments[0].patientId, todayAppointments[0].id);
			showToast(firstName ? `Открыт приём: ${firstName}` : "Открыт приём", "success");
			return;
		}
		const allPatients = dashboard?.patients || [];
		if (allPatients.length > 0 && allPatients[0]) {
			onSelectPatient(allPatients[0].id);
			showToast(`Открыта карта: ${allPatients[0].fullName}`, "info");
			return;
		}
		showToast("Нет пациентов в очереди", "warning");
	};

	return (
		<div
			className="dente-intake-cockpit max-w-7xl mx-auto p-2.5 sm:p-5 max-md:pb-24 flex flex-col gap-2.5 sm:gap-4 text-[var(--ink)]"
			data-testid="visit-intake-cockpit"
		>
			<IntakeCockpitHeader
				activeDoctor={activeDoctor}
				hasAppointments={todayAppointments.length > 0}
				onStartNextInQueue={handleStartNextInQueue}
				isChairsideTriageOpen={isChairsideTriageOpen}
				onToggleChairsideTriage={() => setIsChairsideTriageOpen((prev) => !prev)}
				onEmergencyIntake={onEmergencyIntake}
				onOpenPricelist={onOpenPricelist}
			/>

			{isChairsideTriageOpen && (
				<IntakeCockpitTriageSection
					vitals={vitals}
					setVitals={setVitals}
					somaticState={somaticState}
					setSomaticState={setSomaticState}
				/>
			)}

			<section className="rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs overflow-hidden">
				<IntakeQueueAndSearchSection
					dashboard={dashboard}
					activeDoctor={activeDoctor}
					clinicTimezone={clinicTimezone}
					searchQuery={searchQuery}
					setSearchQuery={setSearchQuery}
					queueFilter={queueFilter}
					setQueueFilter={setQueueFilter}
					onSelectPatient={onSelectPatient}
				/>
			</section>
		</div>
	);
}
