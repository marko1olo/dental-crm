/**
 * DENTE Dental CRM — Workspace Perspective Switcher (Layer 1)
 * 
 * Mandate 8s (SSOT Componentization), Mandate 8e (Doctor Autonomy)
 */

import React from "react";
import { ChevronDown } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { useTranslation } from "../../i18n";
import { resolveClinicMode } from "../../lib/clinicCapabilities";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { getFilteredAppViews } from "../../utils/routeUtils";
import { navigateClinicHash } from "../../router/hashRouteBus";
import {
	usePerspectiveStore,
	type WorkspacePerspective,
} from "../../store/perspectiveStore";

const PERSPECTIVE_I18N_KEYS = {
	standard: {
		label: "nav.perspectiveStandard",
		short: "nav.perspectiveStandardShort",
		desc: "nav.perspectiveStandardDesc",
	},
	chairsider: {
		label: "nav.perspectiveChairsider",
		short: "nav.perspectiveChairsiderShort",
		desc: "nav.perspectiveChairsiderDesc",
	},
	frontdesk: {
		label: "nav.perspectiveFrontdesk",
		short: "nav.perspectiveFrontdeskShort",
		desc: "nav.perspectiveFrontdeskDesc",
	},
	pediatric: {
		label: "nav.perspectivePediatric",
		short: "nav.perspectivePediatricShort",
		desc: "nav.perspectivePediatricDesc",
	},
	presentation: {
		label: "nav.perspectivePresentation",
		short: "nav.perspectivePresentationShort",
		desc: "nav.perspectivePresentationDesc",
	},
	orthodontic: {
		label: "nav.perspectiveOrthodontic",
		short: "nav.perspectiveOrthodonticShort",
		desc: "nav.perspectiveOrthodonticDesc",
	},
} as const satisfies Record<
	WorkspacePerspective,
	{
		readonly label: `nav.perspective${string}`;
		readonly short: `nav.perspective${string}Short`;
		readonly desc: `nav.perspective${string}Desc`;
	}
>;

export function PerspectiveSwitcher() {
	const { t } = useTranslation("nav");
	const perspective = usePerspectiveStore((state) => state.perspective);
	const setPerspective = usePerspectiveStore((state) => state.setPerspective);
	const selectedWorkspaceRole = useAppStore((state) => state.selectedWorkspaceRole);
	const dashboard = useAppStore((state) => state.dashboard);
	const clinicMode = useSettingsStore((state) => state.clinicMode);
	const effectiveClinicMode =
		resolveClinicMode(dashboard?.clinicSettings?.profile?.mode) ?? clinicMode;
	const allowedViews = getFilteredAppViews(selectedWorkspaceRole, {
		clinicMode: effectiveClinicMode,
	});
	const canVisit = allowedViews.includes("visit");
	const canSchedule = allowedViews.includes("schedule");
	const canPipeline = allowedViews.includes("pipeline");

	const allPerspectives: readonly WorkspacePerspective[] = [
		"standard",
		"chairsider",
		"frontdesk",
		"pediatric",
		"presentation",
		"orthodontic",
	];
	const options: WorkspacePerspective[] = allPerspectives.filter((mode) => {
		if (mode === "standard") return true;
		if (mode === "frontdesk") return canSchedule;
		if (mode === "presentation") return canVisit || canPipeline;
		return canVisit;
	});

	if (options.length <= 1) {
		return null;
	}

	return (
		<details
			className="workspace-role-switcher workspace-perspective-switcher"
			aria-label={t("nav.perspectiveAria")}
		>
			<summary title={t(PERSPECTIVE_I18N_KEYS[perspective].desc)}>
				<span className="hidden 2xl:inline">{t("nav.perspectiveCaption")}</span>
				<strong className="hidden 2xl:inline truncate max-w-[130px] align-middle">
					{t(PERSPECTIVE_I18N_KEYS[perspective].label)}
				</strong>
				<strong className="2xl:hidden truncate max-w-[100px] align-middle">
					{t(PERSPECTIVE_I18N_KEYS[perspective].short) ||
						t(PERSPECTIVE_I18N_KEYS[perspective].label)}
				</strong>
				<ChevronDown
					size={13}
					className="switcher-chevron opacity-60"
					aria-hidden="true"
				/>
			</summary>
			<div className="role-switcher-options">
				{options.map((mode) => (
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						className={`justify-start ${perspective === mode ? "active" : ""}`}
						key={mode}
						type="button"
						aria-pressed={perspective === mode}
						title={t(PERSPECTIVE_I18N_KEYS[mode].desc)}
						onClick={(event) => {
							setPerspective(mode);
							if (
								mode === "chairsider" ||
								mode === "pediatric" ||
								mode === "orthodontic"
							) {
								navigateClinicHash({ view: "visit", preserveParams: true });
							} else if (mode === "presentation") {
								navigateClinicHash({ view: canVisit ? "visit" : "pipeline", preserveParams: true });
							} else if (mode === "frontdesk") {
								navigateClinicHash({ view: "schedule", preserveParams: true });
							}
							event.currentTarget.closest("details")?.removeAttribute("open");
						}}
					>
						{t(PERSPECTIVE_I18N_KEYS[mode].label)}
					</DenteButton>
				))}
			</div>
		</details>
	);
}
