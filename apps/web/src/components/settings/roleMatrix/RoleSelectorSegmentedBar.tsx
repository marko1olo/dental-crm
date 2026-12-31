import { SlidersHorizontal } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui";
import {
	ADMINISTRATIVE_ROLES,
	ALL_TWELVE_ROLES,
	CANONICAL_ROLE_PROFILES,
	CLINICAL_ROLES,
	ROLE_DISPLAY_NAMES,
} from "./roleMatrixConstants";
import type { MatrixRoleId, RoleCategory } from "./roleMatrixTypes";

interface RoleSelectorSegmentedBarProps {
	readonly selectedRole: MatrixRoleId;
	readonly onSelectRole: (role: MatrixRoleId) => void;
	readonly activeCategory: RoleCategory;
	readonly onChangeCategory: (cat: RoleCategory) => void;
	readonly showAdvanced: boolean;
	readonly onToggleAdvanced: () => void;
}

export const RoleSelectorSegmentedBar: React.FC<RoleSelectorSegmentedBarProps> = ({
	selectedRole,
	onSelectRole,
	activeCategory,
	onChangeCategory,
	showAdvanced,
	onToggleAdvanced,
}) => {
	const visibleRoles: readonly MatrixRoleId[] =
		activeCategory === "clinical"
			? CLINICAL_ROLES
			: activeCategory === "administrative"
				? ADMINISTRATIVE_ROLES
				: ALL_TWELVE_ROLES;

	return (
		<div className="flex flex-col gap-3 min-w-0" data-testid="canonical-roles-section">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-semibold text-[var(--ink)]">
					Ключевые профили клиники
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onToggleAdvanced}
					leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />}
					data-testid="toggle-all-12-roles-btn"
				>
					{showAdvanced
						? `Скрыть список всех ${ALL_TWELVE_ROLES.length} ролей`
						: `Все ${ALL_TWELVE_ROLES.length} ролей (расширенно)`}
				</DenteButton>
			</div>

			<div
				className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 min-w-0"
				role="tablist"
				aria-label="Основные роли клиники"
			>
				{CANONICAL_ROLE_PROFILES.map((canonical) => {
					const isSelected = selectedRole === canonical.id;
					const Icon = canonical.icon;
					return (
						<DenteButton
							key={canonical.id}
							type="button"
							variant="secondary"
							multiline
							role="tab"
							aria-selected={isSelected}
							onClick={() => onSelectRole(canonical.id)}
							data-testid={`canonical-role-${canonical.id}`}
							className={`p-3 h-auto rounded-xl border text-left min-h-[56px] sm:min-h-[76px] ${
								isSelected
									? "bg-[var(--paper)] border-[var(--primary)] ring-1 ring-[var(--primary)]/35"
									: "bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--line-strong)]"
							}`}
						>
							<span className="flex flex-col items-stretch justify-between gap-2 w-full">
								<span className="flex items-center justify-between gap-2 w-full">
									<span
										className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
											isSelected
												? "bg-[var(--primary)] text-[var(--primary-fg)]"
												: "bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
										}`}
									>
										<Icon size={15} />
									</span>
									<span
										className={`hidden sm:inline-flex text-xs px-2 py-0.5 rounded-full font-semibold leading-snug ${
											isSelected
												? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
												: "bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
										}`}
									>
										{canonical.badge}
									</span>
								</span>
								<span className="text-xs sm:text-sm font-semibold text-[var(--ink)] leading-snug">
									{canonical.title}
								</span>
							</span>
						</DenteButton>
					);
				})}
			</div>

			{showAdvanced && (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3"
					data-testid="all-12-roles-panel"
				>
					<div
						className="inline-flex flex-wrap items-center p-1 rounded-xl bg-[var(--paper)] border border-[var(--line)] gap-1 w-full sm:w-auto"
						role="tablist"
						aria-label="Категории ролей"
					>
						{(
							[
								{ id: "all", label: `Все роли (${ALL_TWELVE_ROLES.length})` },
								{ id: "clinical", label: `Клиника (${CLINICAL_ROLES.length})` },
								{ id: "administrative", label: `Администрация и ИТ (${ADMINISTRATIVE_ROLES.length})` },
							] as const
						).map((cat) => {
							const active = activeCategory === cat.id;
							return (
								<DenteButton
									key={cat.id}
									type="button"
									variant="ghost"
									size="sm"
									role="tab"
									aria-selected={active}
									onClick={() => onChangeCategory(cat.id)}
									className={`h-11 min-h-[44px] md:h-auto md:min-h-[34px] text-xs font-semibold flex-1 sm:flex-initial ${
										active
											? "bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)] shadow-xs"
											: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
									}`}
								>
									{cat.label}
								</DenteButton>
							);
						})}
					</div>

					<div className="flex flex-wrap items-center gap-2 min-w-0" role="tablist">
						{visibleRoles.map((roleKey) => {
							const active = selectedRole === roleKey;
							return (
								<DenteButton
									key={roleKey}
									type="button"
									variant={active ? "secondary" : "ghost"}
									size="sm"
									role="tab"
									aria-selected={active}
									onClick={() => onSelectRole(roleKey)}
									className={`h-11 min-h-[44px] md:h-9 md:min-h-[36px] text-xs font-semibold ${
										active
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] border-[var(--primary)] shadow-xs"
											: "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] hover:border-[var(--line-strong)]"
									}`}
									data-testid={`role-matrix-tab-${roleKey}`}
								>
									{ROLE_DISPLAY_NAMES[roleKey]}
								</DenteButton>
							);
						})}
					</div>
				</div>
			)}
		</div>
	);
};
