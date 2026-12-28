import React from "react";
import { PatientCockpitFeatureGrid } from "../components/shift";
import { useTranslation } from "../i18n";
import type { PatientCockpitProps } from "./shiftViewTypes";
import { PatientCockpitEmpty } from "./PatientCockpitEmpty";
import { PatientCockpitInfoCard } from "./PatientCockpitInfoCard";
import { PatientCockpitInsightPanel } from "./PatientCockpitInsightPanel";
import { resolvePatientCockpitScope } from "./patientCockpitScope";

export function PatientCockpit({
	activePatient,
	activePatientInsight,
	dashboard,
	activeCommunicationTasks,
	activeImagingStudies,
	activeUsableDocuments,
}: PatientCockpitProps) {
	const { t } = useTranslation("nav");
	if (!activePatient) {
		return <PatientCockpitEmpty />;
	}

	const scoped = resolvePatientCockpitScope({
		cockpitPatient: activePatient,
		activePatient,
		activePatientInsight,
		dashboard,
		activeCommunicationTasks,
		activeImagingStudies,
		activeUsableDocuments,
	});

	return (
		<section className="patient-cockpit dnt-cockpit" aria-label={t("nav.patientCockpitEyebrow")}>
			<div className="patient-summary-card col-gap-16">
				<p
					className="eyebrow"
					style={{
						margin: 0,
						fontSize: "12px",
						fontWeight: 600,
						color: "var(--muted)",
					}}
				>
					{t("nav.patientCockpitEyebrow")}
				</p>

				<PatientCockpitInfoCard activePatient={activePatient} />
				<PatientCockpitInsightPanel activePatientInsight={scoped.cockpitPatientInsight} />
			</div>

			<PatientCockpitFeatureGrid
				activeUsableDocuments={scoped.cockpitUsableDocuments}
				dashboard={dashboard}
				activeCommunicationTasks={scoped.cockpitCommunicationTasks}
				activeImagingStudies={scoped.cockpitImagingStudies}
			/>
		</section>
	);
};
