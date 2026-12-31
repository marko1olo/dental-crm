import { parseStrictFiniteNumber } from "@dental/shared";
import { History } from "lucide-react";
import React, { useRef, useState } from "react";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { useClinicEvent } from "../../lib/clinicEventBus";
import { usePatientStore } from "../../store/patientStore";
import { scrollIntoLocalOrWindow } from "../../utils/scrollIntoLocalOrWindow";
import { PatientFamilyAndInsuranceWidget } from "./PatientFamilyAndInsuranceWidget";
import { PatientNoShowRisk } from "./PatientNoShowRisk";
import { PatientWhatsappSendPanel } from "./PatientWhatsappSendPanel";
import { PatientCommunicationTimelineWidget } from "./PatientCommunicationTimelineWidget";
import { PatientArchiveAndBlacklistWidget } from "./PatientArchiveAndBlacklistWidget";
import { PatientDuplicateMergeQueuesWidget } from "../crm/PatientDuplicateMergeQueuesWidget";

export interface PatientOverviewTabProps {
	readonly showHeaderCard?: boolean | undefined;
	readonly patientBalance?: number | null | undefined;
}

export function PatientOverviewTab(props: PatientOverviewTabProps = {}) {
	const appLogic = useAppLogicContext();
	const selectedPatientId = usePatientStore((s) => s.selectedPatientId);
	const { selectedPatient } = appLogic;
	const [crmAccordionOpen, setCrmAccordionOpen] = useState(false);
	const crmDetailsRef = useRef<HTMLDetailsElement | null>(null);

	useClinicEvent("patient:open-archive-panel", (payload) => {
		const requestedId =
			payload && typeof payload === "object" && "patientId" in payload && typeof payload.patientId === "string"
				? payload.patientId
				: undefined;
		if (requestedId && selectedPatientId && requestedId !== selectedPatientId) return;
		setCrmAccordionOpen(true);
		window.requestAnimationFrame(() => {
			scrollIntoLocalOrWindow(crmDetailsRef.current, { block: "nearest" });
		});
	});

	if (!selectedPatientId || !selectedPatient) return null;

	const rawSelectedBalance = selectedPatient.balanceRub;
	const fallbackBalance =
		rawSelectedBalance === null || rawSelectedBalance === undefined
			? null
			: parseStrictFiniteNumber(rawSelectedBalance);
	const effectiveBalance: number | null =
		props.patientBalance !== undefined ? props.patientBalance : fallbackBalance;

	return (
		<div data-testid="patient-overview-tab" className="flex flex-col gap-3">
			<div className="patient-clinical-grid grid grid-cols-1 lg:grid-cols-2 gap-3">
				<div className="flex flex-col gap-3">
					<PatientFamilyAndInsuranceWidget
						patient={selectedPatient}
						patientBalance={effectiveBalance}
					/>
					<PatientNoShowRisk
						patientId={selectedPatientId}
						appointments={appLogic.dashboard?.appointments}
					/>
				</div>

				<div className="flex flex-col gap-3">
					<PatientWhatsappSendPanel
						patientId={selectedPatientId}
						patientName={selectedPatient?.fullName || null}
						patientPhone={selectedPatient?.phone || null}
					/>

					<details
						ref={crmDetailsRef}
						open={crmAccordionOpen}
						onToggle={(e) => setCrmAccordionOpen(e.currentTarget.open)}
						className="patient-secondary-accordion rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3"
					>
						<summary className="cursor-pointer font-bold text-xs flex items-center justify-between text-[var(--ink)]">
							<span className="flex items-center gap-2">
								<History size={15} className="text-[var(--teal-text)] shrink-0" aria-hidden="true" />
								<span>История коммуникаций и CRM</span>
							</span>
							<span className="text-xs text-[var(--muted)] font-normal">Развернуть ▾</span>
						</summary>
						<div className="pt-3 flex flex-col gap-2">
							<PatientCommunicationTimelineWidget patientId={selectedPatientId} />
							<PatientArchiveAndBlacklistWidget patientId={selectedPatientId} />
							<PatientDuplicateMergeQueuesWidget patientId={selectedPatientId} compact />
						</div>
					</details>
				</div>
			</div>

			<div className="h-12 w-full shrink-0 pointer-events-none" aria-hidden="true" />
		</div>
	);
}
