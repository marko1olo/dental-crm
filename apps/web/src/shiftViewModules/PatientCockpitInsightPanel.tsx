import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { CreditCard, FileText, Phone } from "lucide-react";
import { formatShortDate, money } from "../AppHelpers";
import { useClinicLocale } from "../i18n";
import type { CockpitPatientInsight } from "./shiftViewTypes";

export interface PatientInsightData {
	riskLevel: "high" | "watch" | "low";
	nextBestAction: string;
	balanceDueRub?: number;
	openTasks?: number;
	missingDocumentKinds?: readonly string[];
	recallDueAt?: string;
}

export interface PatientCockpitInsightPanelProps {
	readonly activePatientInsight: CockpitPatientInsight | null | undefined;
}

export const PatientCockpitInsightPanel: React.FC<PatientCockpitInsightPanelProps> = ({ activePatientInsight }) => {
	const { t, staffUiLocale, formatMoney, formatDate } = useClinicLocale();
	if (!activePatientInsight) return null;

	const isHigh = activePatientInsight.riskLevel === "high";
	const isWatch = activePatientInsight.riskLevel === "watch";
	const riskLabel = isHigh
		? t("nav.patientCockpitRiskHigh")
		: isWatch
			? t("nav.patientCockpitRiskWatch")
			: t("nav.patientCockpitRiskLow");
	const debtAmount =
		activePatientInsight.balanceDueRub === undefined || activePatientInsight.balanceDueRub === null
			? "—"
			: staffUiLocale === "ru-RU"
				? money(activePatientInsight.balanceDueRub)
				: formatMoney(rublesToKopecks(activePatientInsight.balanceDueRub));
	const recallDate = activePatientInsight.recallDueAt
		? staffUiLocale === "ru-RU"
			? formatShortDate(activePatientInsight.recallDueAt)
			: formatDate(activePatientInsight.recallDueAt)
		: "";

	return (
		<div
			className={`patient-insight-panel risk-${activePatientInsight.riskLevel}`}
			style={{
				padding: "12px 14px",
				borderRadius: "11px",
				background: isHigh ? "var(--bad-bg)" : isWatch ? "var(--warn-bg)" : "var(--paper-soft)",
				border: "1px solid " + (isHigh ? "var(--bad-fg)" : isWatch ? "var(--warn-fg)" : "var(--line)"),
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "7px" }}>
				<span
					style={{
						fontSize: "11px",
						fontWeight: 700,
						color: isHigh ? "var(--bad-fg)" : isWatch ? "var(--warn-fg)" : "var(--muted)",
						flexShrink: 0,
					}}
				>
					{riskLabel}
				</span>
				<strong style={{ fontSize: "12.5px", color: "var(--ink)", wordBreak: "break-word", lineHeight: 1.3 }}>
					{activePatientInsight.nextBestAction}
				</strong>
			</div>
			<div style={{ display: "flex", flexWrap: "wrap", gap: "6px", fontSize: "11.5px", fontWeight: 600 }}>
				{activePatientInsight.balanceDueRub ? (
					<span className="bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line)] text-[var(--ink)]">
						<CreditCard size={13} className="inline me-1 text-amber-500" />{" "}
						{t("nav.patientCockpitDebtLabel", { amount: debtAmount })}
					</span>
				) : null}
				{activePatientInsight.openTasks > 0 ? (
					<span className="bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line)] text-[var(--ink)]">
						<Phone size={13} className="inline me-1 text-[var(--teal)]" />{" "}
						{t("nav.patientCockpitOpenTasks", { count: activePatientInsight.openTasks })}
					</span>
				) : null}
				{(activePatientInsight.missingDocumentKinds?.length ?? 0) > 0 ? (
					<span className="bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line)] text-[var(--ink)]">
						<FileText size={13} className="inline me-1 text-rose-500" />{" "}
						{t("nav.patientCockpitMissingDocs", { count: activePatientInsight.missingDocumentKinds?.length ?? 0 })}
					</span>
				) : null}
				{recallDate ? (
					<span className="bg-[var(--paper)] px-2 py-0.5 rounded-md border border-[var(--line)] text-[var(--ink)]">
						{t("nav.patientCockpitRecallDue", { date: recallDate })}
					</span>
				) : null}
			</div>
		</div>
	);
};
