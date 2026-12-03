import type { AccessLevel, GranularStaffRole, PermissionDefinition } from "@dental/shared";
import type React from "react";

export type MatrixRoleId =
	| GranularStaffRole
	| "marketer"
	| "lab_technician"
	| "system_admin";

export type RoleCategory = "all" | "clinical" | "administrative";

export type RbacPresetId = "doctor_autonomy" | "clinic_standard" | "strict_privacy";

export type UserOverrideMode = "inherit" | "allow" | "deny";

export type UserPermissionOverridesMap = Record<
	string,
	Record<string, "allow" | "deny">
>;

export interface CanonicalRoleProfile {
	readonly id: MatrixRoleId;
	readonly title: string;
	readonly badge: string;
	readonly summary: string;
	readonly icon: React.ComponentType<{ size?: number; className?: string }>;
}

export interface RbacPresetDefinition {
	readonly id: RbacPresetId;
	readonly title: string;
	readonly summary: string;
}

export interface SuperPermissionInfo {
	readonly badge: string;
	readonly hint: string;
	readonly isCritical: boolean;
}

export type RolePermissionsMap = Record<string, AccessLevel>;

export interface PermissionCategoryGroup {
	readonly id: string;
	readonly title: string;
	readonly description: string;
	readonly permissions: readonly PermissionDefinition[];
}

export interface RoleMatrixState {
	selectedRole: MatrixRoleId;
	setSelectedRole: (role: MatrixRoleId) => void;
	activeCategory: RoleCategory;
	setActiveCategory: (cat: RoleCategory) => void;
	showAdvancedRoles: boolean;
	setShowAdvancedRoles: (show: boolean) => void;
	selectedModuleFilter: string;
	setSelectedModuleFilter: (mod: string) => void;
	onlySuperRights: boolean;
	setOnlySuperRights: (only: boolean) => void;
	activePresetId: RbacPresetId | null;
	currentPermissions: RolePermissionsMap;
	userOverrides: UserPermissionOverridesMap;
	setUserPermissionOverride: (
		staffId: string,
		permKey: string,
		mode: UserOverrideMode,
	) => void;
	clearUserOverrides: (staffId: string) => void;
	togglePermission: (permKey: string) => void;
	cyclePermissionLevel: (permKey: string) => void;
	savePermissions: () => Promise<void>;
	resetToStandard: () => Promise<void>;
	applyDoctorAutonomyPreset: () => void;
	applyPreset: (presetId: RbacPresetId) => void;
	isSaving: boolean;
	hasUnsavedChanges: boolean;
	grantedCount: number;
	blockedCount: number;
}
