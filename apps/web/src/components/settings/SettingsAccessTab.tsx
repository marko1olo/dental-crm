import type React from "react";
import { viewLabels as workspaceViewLabels } from "../../utils/routeUtils";
import { GranularRoleMatrixView } from "./GranularRoleMatrixView";
import { AccessSecurityGuaranteesGrid } from "./access/AccessSecurityGuaranteesGrid";
import { AccessSecurityHero } from "./access/AccessSecurityHero";
import { ActiveWorkspaceProfileCard } from "./access/ActiveWorkspaceProfileCard";
import { ClinicSecurityPolicyCard } from "./access/ClinicSecurityPolicyCard";
import { InviteStaffCard } from "./access/InviteStaffCard";

export interface SettingsAccessTabProps {
	props?: {
		dashboard?: {
			clinicSettings?: {
				profile?: { mode?: string; timezone?: string | null };
			};
		};
		activeWorkspaceProfile?: import("./access/ActiveWorkspaceProfileCard").WorkspaceProfileItem | null | undefined;
		workspaceScopeLabels?: Record<string, string>;
		staffRoleLabels?: Record<string, string>;
		clinicModeLabels?: Record<string, { title?: string }>;
		policyAuditEventLabels?: Record<string, string>;
		[key: string]: unknown;
	};
	settingsTab?: string;
	[key: string]: unknown;
}

export function SettingsAccessTab({ props = {} }: SettingsAccessTabProps) {
	const {
		activeWorkspaceProfile,
		workspaceScopeLabels = {},
		staffRoleLabels = {},
	} = props || {};
	const viewLabels = (workspaceViewLabels || {}) as Record<string, string>;
	const clinicTimezone = props?.dashboard?.clinicSettings?.profile?.timezone ?? null;

	return (
		<section
			className="access-settings flex flex-col gap-4 sm:gap-6 pb-32 sm:pb-24 w-full max-w-full min-w-0"
			aria-label="Доступы, рабочие профили и роли"
		>
			<AccessSecurityHero />
			<ClinicSecurityPolicyCard clinicTimezone={clinicTimezone} />
			<GranularRoleMatrixView />
			<AccessSecurityGuaranteesGrid />
			<InviteStaffCard />
			<ActiveWorkspaceProfileCard
				profile={activeWorkspaceProfile}
				workspaceScopeLabels={workspaceScopeLabels}
				staffRoleLabels={staffRoleLabels}
				viewLabels={viewLabels}
			/>
			<div className="h-24 w-full shrink-0 pointer-events-none" aria-hidden="true" />
		</section>
	);
}

export default SettingsAccessTab;
