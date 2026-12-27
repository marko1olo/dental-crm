import type { ClinicMode, StaffRole } from "@dental/shared";
import type { IcuParams } from "@dental/shared/intl";
import type { WorkspacePerspective } from "../store/perspectiveStore";
import type { AppView } from "../utils/routeUtils";
import type { I18nKey, SupportedUiLocale } from "./types";

export type ShellTranslateFn = (
	key: I18nKey,
	params?: IcuParams,
	overrideLocale?: SupportedUiLocale,
) => string;

const VIEW_LABEL_KEYS: Readonly<Record<AppView, I18nKey>> = {
	shift: "nav.shift",
	schedule: "nav.schedule",
	patients: "nav.patients",
	pipeline: "nav.pipeline",
	imaging: "nav.radiology",
	visit: "nav.visit",
	documents: "nav.documents",
	finance: "nav.billing",
	analytics: "nav.analytics",
	communications: "nav.communications",
	inventory: "nav.inventory",
	lab: "nav.labShort",
	scanner: "nav.sterilizationShort",
	leads: "nav.leads",
	settings: "nav.settings",
	marketing: "nav.marketing",
};

const VIEW_HINT_KEYS: Readonly<Record<AppView, I18nKey>> = {
	shift: "nav.hintShift",
	schedule: "nav.hintSchedule",
	patients: "nav.hintPatients",
	pipeline: "nav.hintPipeline",
	imaging: "nav.hintImaging",
	visit: "nav.hintVisit",
	documents: "nav.hintDocuments",
	finance: "nav.hintFinance",
	analytics: "nav.hintAnalytics",
	communications: "nav.hintCommunications",
	inventory: "nav.hintInventory",
	lab: "nav.hintLab",
	scanner: "nav.hintScanner",
	leads: "nav.hintLeads",
	settings: "nav.hintSettings",
	marketing: "nav.hintMarketing",
};

const VIEW_SHORT_LABEL_KEYS: Readonly<Record<AppView, I18nKey>> = {
	shift: "nav.shortShift",
	schedule: "nav.shortSchedule",
	patients: "nav.shortPatients",
	pipeline: "nav.shortPipeline",
	imaging: "nav.shortImaging",
	visit: "nav.shortVisit",
	documents: "nav.shortDocuments",
	finance: "nav.shortFinance",
	analytics: "nav.shortAnalytics",
	communications: "nav.shortCommunications",
	inventory: "nav.shortInventory",
	lab: "nav.shortLab",
	scanner: "nav.shortScanner",
	leads: "nav.shortLeads",
	settings: "nav.shortSettings",
	marketing: "nav.shortMarketing",
};

const STAFF_ROLE_KEYS: Readonly<Record<StaffRole, I18nKey>> = {
	owner: "nav.roleOwner",
	admin: "nav.roleAdmin",
	system_admin: "nav.roleSystemAdmin",
	head_doctor: "nav.roleHeadDoctor",
	manager: "nav.roleManager",
	accountant: "nav.roleAccountant",
	senior_admin: "nav.roleSeniorAdmin",
	administrator: "nav.roleAdministrator",
	registrar: "nav.roleRegistrar",
	doctor: "nav.roleDoctor",
	senior_nurse: "nav.roleSeniorNurse",
	assistant: "nav.roleAssistant",
	curator: "nav.roleCurator",
	call_center_operator: "nav.roleCallCenter",
	marketer: "nav.roleMarketer",
	dental_technician: "nav.roleDentalTechnician",
};

const CLINIC_MODE_KEYS: Readonly<Record<ClinicMode, I18nKey>> = {
	solo_doctor: "nav.clinicModeSolo",
	one_chair: "nav.clinicModeOneChair",
	small_clinic: "nav.clinicModeSmall",
	network_clinic: "nav.clinicModeNetwork",
};

const PERSPECTIVE_KEYS: Readonly<
	Record<
		WorkspacePerspective,
		{ readonly label: I18nKey; readonly short: I18nKey; readonly desc: I18nKey }
	>
> = {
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
};

export function getLocalizedViewLabel(view: AppView, t: ShellTranslateFn): string {
	return t(VIEW_LABEL_KEYS[view]);
}

export function getLocalizedViewHint(view: AppView, t: ShellTranslateFn): string {
	return t(VIEW_HINT_KEYS[view]);
}

export function getLocalizedCollapsedNavLabel(view: AppView, t: ShellTranslateFn): string {
	return t(VIEW_SHORT_LABEL_KEYS[view]);
}

export function getLocalizedStaffRole(role: string | null | undefined, t: ShellTranslateFn): string {
	if (!role) return t("common.staffFallback");
	if (role in STAFF_ROLE_KEYS) {
		return t(STAFF_ROLE_KEYS[role as StaffRole]);
	}
	return role;
}

export function getLocalizedClinicModeTitle(mode: ClinicMode, t: ShellTranslateFn): string {
	return t(CLINIC_MODE_KEYS[mode]);
}

export function getLocalizedPerspectiveCopy(
	perspective: WorkspacePerspective,
	t: ShellTranslateFn,
): { readonly label: string; readonly shortLabel: string; readonly description: string } {
	const entry = PERSPECTIVE_KEYS[perspective];
	return {
		label: t(entry.label),
		shortLabel: t(entry.short),
		description: t(entry.desc),
	};
}
