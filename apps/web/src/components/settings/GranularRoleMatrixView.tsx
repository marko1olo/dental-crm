import { PERMISSION_DEFINITIONS } from "@dental/shared";
import { AlertTriangle, Shield } from "lucide-react";
import type React from "react";
import { DenteButton } from "../ui";
import { PermissionCategorySection } from "./roleMatrix/PermissionCategorySection";
import { RoleActionButtons } from "./roleMatrix/RoleActionButtons";
import { RoleSelectorSegmentedBar } from "./roleMatrix/RoleSelectorSegmentedBar";
import { RoleSummaryHeroCard } from "./roleMatrix/RoleSummaryHeroCard";
import { CATEGORY_METAS } from "./roleMatrix/roleMatrixCategories";
import {
	ALL_MATRIX_ROLES,
	RBAC_PRESET_DEFINITIONS,
	SUPER_PERMISSIONS_MAP,
} from "./roleMatrix/roleMatrixConstants";
import type { MatrixRoleId } from "./roleMatrix/roleMatrixTypes";
import { useRoleMatrixState } from "./roleMatrix/useRoleMatrixState";
import { IndividualOverridesCard } from "../../features/settings-onboarding/sections/team/IndividualOverridesCard";

export {
	ALL_MATRIX_ROLES,
	CANONICAL_ROLE_PROFILES,
	RBAC_PRESET_DEFINITIONS,
	ROLE_DISPLAY_NAMES,
	SUPER_PERMISSIONS_MAP,
	buildPresetOverrides,
} from "./roleMatrix/roleMatrixConstants";
export { useRoleMatrixState } from "./roleMatrix/useRoleMatrixState";

export interface GranularRoleMatrixViewProps {
	readonly initialRole?: MatrixRoleId;
	readonly className?: string;
}

export const GranularRoleMatrixView: React.FC<GranularRoleMatrixViewProps> = ({
	initialRole = "doctor",
	className = "",
}) => {
	const s = useRoleMatrixState(initialRole);
	const visibleCats = CATEGORY_METAS.filter(
		(c) => s.selectedModuleFilter === "all" || s.selectedModuleFilter === c.id,
	);

	return (
		<article
			className={`flex flex-col gap-3 min-w-0 w-full pb-12 sm:pb-6 ${className}`}
			data-testid="granular-role-matrix-panel"
		>
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 pb-2 border-b border-[var(--line)] min-w-0">
				<div className="flex flex-col gap-0.5 min-w-0">
					<div className="flex items-center gap-2 flex-wrap">
						<Shield className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<h2 className="m-0 text-base font-semibold text-[var(--ink)]">
							Матрица прав доступа
						</h2>
						<span className="text-xs px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold border border-[var(--line)]">
							{`Ролей в матрице: ${ALL_MATRIX_ROLES.length}`}
						</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Настройка доступа по всем должностям, готовые шаблоны и гибкие правила по модулям.
					</p>
				</div>
			</div>

			<div
				className="grid grid-cols-1 md:grid-cols-3 gap-2.5"
				data-testid="rbac-presets-bar"
			>
				{RBAC_PRESET_DEFINITIONS.map((preset) => {
					const active = s.activePresetId === preset.id;
					return (
						<DenteButton
							key={preset.id}
							type="button"
							variant="secondary"
							multiline
							onClick={() => s.applyPreset(preset.id)}
							data-testid={`rbac-preset-${preset.id}`}
							className={`min-h-[44px] h-auto p-3 rounded-xl border text-left ${
								active
									? "border-[var(--primary)] bg-[var(--primary-soft)]/50"
									: "border-[var(--line)] bg-[var(--paper-soft)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex flex-col items-start justify-start gap-1 w-full">
								<span className="text-xs font-semibold text-[var(--ink)] leading-snug">
									{preset.title}
								</span>
								<span className="text-xs font-normal text-[var(--ink-muted)] leading-snug">
									{preset.summary}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>

			<RoleSelectorSegmentedBar
				selectedRole={s.selectedRole}
				onSelectRole={s.setSelectedRole}
				activeCategory={s.activeCategory}
				onChangeCategory={s.setActiveCategory}
				showAdvanced={s.showAdvancedRoles}
				onToggleAdvanced={() => s.setShowAdvancedRoles(!s.showAdvancedRoles)}
			/>

			<RoleSummaryHeroCard
				role={s.selectedRole}
				onApplyDoctorPreset={s.applyDoctorAutonomyPreset}
				onResetToStandard={() => void s.resetToStandard()}
			/>

			<div className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-[var(--line)]">
				<div className="flex items-center gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant={s.onlySuperRights ? "secondary" : "ghost"}
						size="sm"
						onClick={() => s.setOnlySuperRights(!s.onlySuperRights)}
						data-testid="rbac-filter-super-rights"
						leftIcon={
							<AlertTriangle
								size={14}
								className={s.onlySuperRights ? "text-amber-500" : "text-[var(--ink-muted)]"}
							/>
						}
					>
						<span>Ключевые права</span>
					</DenteButton>
				</div>
				<div className="flex items-center gap-1.5 flex-wrap">
					<DenteButton
						type="button"
						variant={s.selectedModuleFilter === "all" ? "secondary" : "ghost"}
						size="sm"
						onClick={() => s.setSelectedModuleFilter("all")}
					>
						Все разделы
					</DenteButton>
					{CATEGORY_METAS.map((cat) => (
						<DenteButton
							key={cat.id}
							type="button"
							variant={s.selectedModuleFilter === cat.id ? "secondary" : "ghost"}
							size="sm"
							onClick={() => s.setSelectedModuleFilter(cat.id)}
						>
							{cat.title}
						</DenteButton>
					))}
				</div>
			</div>

			<div className="flex flex-col gap-2 min-w-0" data-testid="rbac-categories-list">
				{visibleCats.map((c) => (
					<PermissionCategorySection
						key={c.id}
						title={c.title}
						description={c.description}
						icon={c.icon}
						permissions={PERMISSION_DEFINITIONS.filter(
							(p) =>
								p.module === c.id &&
								(!s.onlySuperRights || Boolean(SUPER_PERMISSIONS_MAP[p.key])),
						)}
						currentPermissions={s.currentPermissions}
						onToggle={s.togglePermission}
						onCycleLevel={s.cyclePermissionLevel}
					/>
				))}
			</div>

			<IndividualOverridesCard
				userOverrides={s.userOverrides}
				onSetOverride={s.setUserPermissionOverride}
				onClearStaffOverrides={s.clearUserOverrides}
			/>

			<RoleActionButtons
				onSave={() => void s.savePermissions()}
				onReset={() => void s.resetToStandard()}
				isSaving={s.isSaving}
				hasUnsavedChanges={s.hasUnsavedChanges}
				grantedCount={s.grantedCount}
				blockedCount={s.blockedCount}
			/>
		</article>
	);
};

export default GranularRoleMatrixView;
