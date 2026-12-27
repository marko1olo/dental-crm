import React from "react";
import { useTranslation } from "../i18n";

export const PatientCockpitEmpty: React.FC = () => {
	const { t } = useTranslation("nav");
	return (
		<section className="patient-cockpit dnt-cockpit" aria-label={t("nav.patientCockpitEyebrow")}>
			<div className="patient-summary-card">
				<p className="eyebrow" style={{ margin: "0 0 8px" }}>{t("nav.patientCockpitEyebrow")}</p>
				<h2>{t("nav.patientCockpitEmptyTitle")}</h2>
				<div className="patient-facts" style={{ marginTop: "8px", fontSize: "13px", color: "var(--muted)" }}>
					<span>{t("nav.patientCockpitEmptyDesc")}</span>
				</div>
				<div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "10px" }}>
					<a className="secondary-button min-h-[44px] px-3 py-2 flex items-center justify-center" href="#patients">
						{t("nav.patientCockpitSelectBtn")}
					</a>
					<a className="secondary-button min-h-[44px] px-3 py-2 flex items-center justify-center" href="#schedule">
						{t("nav.patientCockpitOpenBookingsBtn")}
					</a>
				</div>
			</div>
		</section>
	);
};
