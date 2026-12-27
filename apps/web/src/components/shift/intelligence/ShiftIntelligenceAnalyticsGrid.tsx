import React from "react";
import { Building2, Gauge } from "lucide-react";
import type { ResourceLoad } from "@dental/shared";
import { useTranslation } from "../../../i18n";

export type ShiftMostLoadedResource =
	| ResourceLoad
	| {
			readonly title?: string | undefined;
			readonly utilizationPercent: number;
			readonly bookedMinutes: number;
			readonly appointmentCount?: number | undefined;
	  };

export interface ShiftIntelligenceAnalyticsGridProps {
	readonly clinicModeSummary?: {
		title?: string;
		fitScore?: number;
		lowFrictionNextStep?: string;
	} | undefined;
	readonly mostLoadedResource?: ShiftMostLoadedResource | null | undefined;
}

export const ShiftIntelligenceAnalyticsGrid: React.FC<ShiftIntelligenceAnalyticsGridProps> = ({
	clinicModeSummary,
	mostLoadedResource,
}) => {
	const { t } = useTranslation("nav");
	return (
	<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
		<article className="mode-fit-card" style={{ padding: "16px", borderRadius: "12px", border: "1px solid var(--line)", background: "var(--paper-soft)" }}>
			<div className="mode-fit-head" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
				<Building2 aria-hidden="true" className="shrink-0" />
				<div style={{ minWidth: 0 }}>
					<p className="eyebrow">{t("nav.shiftIntelClinicModeEyebrow")}</p>
					<h2 style={{ fontSize: "15px", margin: 0, wordBreak: "break-word", lineHeight: 1.25 }}>
						{clinicModeSummary?.title ?? t("nav.shiftIntelModeUnset")}
					</h2>
				</div>
				<strong style={{ marginInlineStart: "auto", fontSize: "18px", color: "var(--primary-text)", flexShrink: 0 }}>
					{clinicModeSummary?.fitScore ?? 0}%
				</strong>
			</div>
			<p style={{ fontSize: "12.5px", color: "var(--muted)", margin: "8px 0", wordBreak: "break-word", lineHeight: 1.35 }}>
				{clinicModeSummary?.lowFrictionNextStep ?? ""}
			</p>
		</article>

		<article className="mode-fit-card resource-focus-card" style={{ padding: "16px", borderRadius: "12px", border: "1px solid var(--line)", background: "var(--paper-soft)" }}>
			<div className="mode-fit-head" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
				<Gauge aria-hidden="true" className="shrink-0" />
				<div style={{ minWidth: 0 }}>
					<p className="eyebrow">{t("nav.shiftIntelLoadEyebrow")}</p>
					<h2 style={{ fontSize: "15px", margin: 0, wordBreak: "break-word", lineHeight: 1.25 }}>
						{mostLoadedResource?.title ?? t("nav.shiftIntelNoResources")}
					</h2>
				</div>
				<strong style={{ marginInlineStart: "auto", fontSize: "18px", color: "var(--primary-text)", flexShrink: 0 }}>
					{mostLoadedResource ? `${mostLoadedResource.utilizationPercent}%` : "0%"}
				</strong>
			</div>
			{mostLoadedResource ? (
				<>
					<p style={{ fontSize: "12.5px", color: "var(--muted)", margin: "8px 0", wordBreak: "break-word", lineHeight: 1.35 }}>
						{t("nav.shiftIntelMinutes", { minutes: mostLoadedResource.bookedMinutes })} · {t("nav.shiftIntelBookingsCount", { count: mostLoadedResource.appointmentCount ?? 0 })}
					</p>
					<div
						role="progressbar"
						aria-valuenow={mostLoadedResource.utilizationPercent}
						aria-valuemin={0}
						aria-valuemax={100}
						className="load-meter"
						aria-label={t("nav.shiftIntelLoadAria", { pct: mostLoadedResource.utilizationPercent })}
						style={{ height: "4px", borderRadius: "4px", background: "var(--line)", overflow: "hidden" }}
					>
						<span style={{ display: "block", height: "100%", width: `${Math.min(100, mostLoadedResource.utilizationPercent)}%`, background: "var(--teal)" }} />
					</div>
				</>
			) : (
				<p style={{ fontSize: "12.5px", color: "var(--muted)", margin: "8px 0", wordBreak: "break-word", lineHeight: 1.35 }}>
					{t("nav.shiftIntelNoResourcesHint")}
				</p>
			)}
		</article>
	</div>
	);
};
