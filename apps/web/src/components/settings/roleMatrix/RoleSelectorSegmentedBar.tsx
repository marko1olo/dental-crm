/**
 * apps/web/src/components/settings/roleMatrix/RoleSelectorSegmentedBar.tsx
 *
 * Apple Segmented Control for 4 Canonical Staff Roles (Mandates 8b, 8e, 8n).
 * Strictly <= 120 lines ceiling.
 */

import type { GranularStaffRole } from "@dental/shared";
import { SlidersHorizontal } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import { ADMINISTRATIVE_ROLES, CANONICAL_ROLE_PROFILES, CLINICAL_ROLES, ROLE_DISPLAY_NAMES } from "./roleMatrixConstants";
import type { RoleCategory } from "./roleMatrixTypes";

interface RoleSelectorSegmentedBarProps {
	readonly selectedRole: GranularStaffRole;
	readonly onSelectRole: (role: GranularStaffRole) => void;
	readonly activeCategory: RoleCategory;
	readonly onChangeCategory: (cat: RoleCategory) => void;
	readonly showAdvanced: boolean;
	readonly onToggleAdvanced: () => void;
}

export const RoleSelectorSegmentedBar: React.FC<RoleSelectorSegmentedBarProps> = ({
	selectedRole, onSelectRole, activeCategory, onChangeCategory, showAdvanced, onToggleAdvanced,
}) => {
	const visibleRoles = activeCategory === "clinical" ? CLINICAL_ROLES : ADMINISTRATIVE_ROLES;

	return (
		<div className="flex flex-col gap-2.5 min-w-0" data-testid="canonical-roles-section">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink)]">Канонические роли (4)</span>
				<DenteButton type="button" variant="ghost" size="sm" onClick={onToggleAdvanced} className="text-xs font-medium text-[var(--teal)] touch-manipulation whitespace-nowrap [&>span.truncate]:inline-flex [&>span.truncate]:items-center [&>span.truncate]:gap-1.5" leftIcon={<SlidersHorizontal size={12} className="shrink-0" />}>
					<span>{showAdvanced ? "Скрыть расширенные" : "Все роли клиники (8)"}</span>
				</DenteButton>
			</div>

			<div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5" role="tablist">
				{CANONICAL_ROLE_PROFILES.map((canonical) => {
					const isSelected = selectedRole === canonical.id ||
						(canonical.id === "registrar" && selectedRole === "senior_admin") ||
						(canonical.id === "owner" && selectedRole === "head_doctor");
					const Icon = canonical.icon;
					return (
						<DenteButton
							key={canonical.id} type="button" variant={isSelected ? "secondary" : "ghost"} role="tab" aria-selected={isSelected}
							onClick={() => onSelectRole(canonical.id)} data-testid={`canonical-role-${canonical.id}`}
							className={`[&[role="tab"]]:h-auto max-md:[&[role="tab"]]:h-auto p-2 sm:p-3 rounded-xl border text-left flex-col items-stretch justify-center sm:justify-between gap-1 sm:gap-1.5 min-h-[48px] sm:min-h-[72px] touch-manipulation whitespace-normal [&>span.truncate]:w-full [&>span.truncate]:overflow-visible [&>span.truncate]:whitespace-normal [&>span.truncate]:flex [&>span.truncate]:flex-col [&>span.truncate]:items-stretch [&>span.truncate]:gap-1 sm:[&>span.truncate]:gap-1.5 ${
								isSelected ? "bg-[var(--paper)] border-[var(--teal)] shadow-xs ring-1 ring-[var(--teal)]/30" : "bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--line-strong)]"
							}`}
						>
							<div className="flex items-center justify-between gap-1.5 flex-wrap w-full min-w-0">
								<div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${isSelected ? "bg-[var(--teal)] text-[var(--on-teal)]" : "bg-[var(--paper)] text-[var(--muted)]"}`}>
									<Icon size={15} />
								</div>
								<span className={`hidden sm:inline-flex text-xs px-2 py-0.5 rounded-full font-semibold text-left whitespace-normal leading-snug break-words min-w-0 max-w-full ${isSelected ? "bg-[var(--teal-soft)] text-[var(--teal-dark)]" : "bg-[var(--paper-soft)] text-[var(--muted)]"}`}>
									{canonical.badge}
								</span>
							</div>
							<span className="font-bold text-xs text-[var(--ink)] leading-snug break-words">
								{canonical.title}
							</span>
							<p className="hidden sm:block text-xs text-[var(--muted)] m-0 line-clamp-2 leading-snug min-w-0 w-full whitespace-normal">{canonical.summary}</p>
						</DenteButton>
					);
				})}
			</div>

			{showAdvanced && (
				<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
					<div className="flex items-center p-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] gap-1.5" role="tablist">
						{(["clinical", "administrative"] as const).map((cat) => (
							<DenteButton
								key={cat} type="button" variant={activeCategory === cat ? "secondary" : "ghost"} size="sm" role="tab" aria-selected={activeCategory === cat}
								onClick={() => onChangeCategory(cat)}
								className={`min-h-[44px] sm:min-h-[36px] text-xs font-bold flex-1 touch-manipulation ${
									activeCategory === cat ? "bg-[var(--paper-soft)] text-[var(--teal-dark)] shadow-xs border-[var(--teal)]/40" : "text-[var(--muted)]"
								}`}
							>
								{cat === "clinical" ? "Клинический блок (4)" : "Административный блок (4)"}
							</DenteButton>
						))}
					</div>
					<div className="flex flex-wrap items-center gap-2 py-1 min-w-0" role="tablist">
						{visibleRoles.map((roleKey) => (
							<DenteButton
								key={roleKey} type="button" variant={selectedRole === roleKey ? "secondary" : "ghost"} size="sm" role="tab" aria-selected={selectedRole === roleKey}
								onClick={() => onSelectRole(roleKey)}
								className={`min-h-[44px] sm:min-h-[36px] text-xs font-semibold touch-manipulation ${
									selectedRole === roleKey ? "bg-[var(--teal-soft)] text-[var(--teal-dark)] border-[var(--primary)] shadow-xs font-bold" : "bg-[var(--paper)] text-[var(--ink)] border-[var(--line)]"
								}`}
								data-testid={`role-matrix-tab-${roleKey}`}
							>
								{ROLE_DISPLAY_NAMES[roleKey] || roleKey}
							</DenteButton>
						))}
					</div>
				</div>
			)}
		</div>
	);
};
