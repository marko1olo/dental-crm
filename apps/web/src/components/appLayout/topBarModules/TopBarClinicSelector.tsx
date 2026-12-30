/**
 * TopBarClinicSelector — Идентификатор клиники, кабинет и селектор филиала.
 */

import React from "react";
import { Armchair, ChevronDown, Stethoscope } from "lucide-react";
import {
	BranchContextSwitcher,
	type BranchItem,
	formatDisplayClinicName,
	formatTopBarDateSentenceCase,
} from "../../../workspaceShellModules/topBarModules";
import { getLocalizedStaffRole, useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";
import type { ClinicMode, StaffRole } from "@dental/shared";

export interface TopBarClinicSelectorProps {
	clinicName: string;
	formattedDate?: string | undefined;
	cabinetName?: string | undefined;
	selectedWorkspaceRole?: StaffRole | undefined;
	staffRoleLabels?: Record<StaffRole, string> | undefined;
	availableRoles?: StaffRole[] | undefined;
	onRoleChange?: ((role: StaffRole) => void) | undefined;
	clinicMode?: ClinicMode | null | undefined;
	branches?: readonly BranchItem[] | undefined;
	activeBranchId?: string | null | undefined;
	onBranchChange?: ((branchId: string | null) => void) | undefined;
}

export function TopBarClinicSelector({
	clinicName,
	formattedDate,
	cabinetName,
	selectedWorkspaceRole,
	staffRoleLabels,
	availableRoles = [],
	onRoleChange,
	clinicMode,
	branches,
	activeBranchId,
	onBranchChange,
}: TopBarClinicSelectorProps) {
	const { t } = useTranslation("nav");
	const showBranchSwitcher =
		clinicMode !== "solo_doctor" && Array.isArray(branches) && branches.length > 1;
	return (
		<div className="topbar-context min-w-0 flex-1 sm:flex-initial sm:shrink-0 flex items-center flex-nowrap overflow-visible gap-1.5 sm:gap-3 z-10">
			{/* Бренд логотип DENTE */}
			<div className="topbar-brand flex items-center justify-center text-[var(--primary-text,var(--teal-text,#0f766e))] shrink-0">
				<Stethoscope size={18} className="text-[var(--primary-text,var(--teal-text,#0f766e))]" aria-hidden="true" />
			</div>

			{/* Название клиники и дата */}
			<div className="topbar-clinic flex-1 sm:flex-initial min-w-0 sm:max-w-[360px] lg:max-w-[480px] max-w-full flex flex-col justify-center leading-tight">
				{formattedDate && (
					<p className="eyebrow truncate leading-none text-[10px] m-0 mb-0.5 text-[var(--muted)] hidden sm:block">
						{formatTopBarDateSentenceCase(formattedDate)}
					</p>
				)}
				<h1
					className="truncate whitespace-nowrap text-ellipsis overflow-hidden text-xs sm:text-sm font-bold leading-tight m-0 text-[var(--ink)]"
					title={formatDisplayClinicName(clinicName)}
				>
					<span>{formatDisplayClinicName(clinicName)}</span>
				</h1>
			</div>

			{/* Селектор филиала сети (0px в solo_doctor и при 1 филиале) */}
			{showBranchSwitcher && (
				<BranchContextSwitcher
					defaultClinicName={clinicName}
					clinicModeOverride={clinicMode}
					roleOverride={selectedWorkspaceRole}
					branchesOverride={branches}
					activeClinicIdOverride={activeBranchId}
					onSelectOverride={onBranchChange}
				/>
			)}

			{/* Тихий индикатор кабинета для клиники 1-3 кресел */}
			{cabinetName && (
				<div className="topbar-chair-badge hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0">
					<Armchair size={12} className="text-[var(--primary-text,var(--teal-text,#0f766e))] opacity-80" aria-hidden="true" />
					<span>{cabinetName}</span>
				</div>
			)}

			{/* Селектор роли при наличии обработчика */}
			{selectedWorkspaceRole && staffRoleLabels && onRoleChange && availableRoles.length > 0 && (
				<details
					className="workspace-role-switcher hidden"
					aria-label={t("nav.topbarRoleRegion")}
				>
					<summary>
						<span className="hidden 2xl:inline">{t("nav.topbarRoleCaption")}</span>
						<strong className="truncate max-w-[130px] 2xl:max-w-none inline-block align-middle">
							{getLocalizedStaffRole(selectedWorkspaceRole, t) || staffRoleLabels[selectedWorkspaceRole]}
						</strong>
						<ChevronDown size={13} className="switcher-chevron opacity-60" aria-hidden="true" />
					</summary>
					<div className="role-switcher-options">
						{availableRoles.map((role) => (
							<DenteButton
								key={role}
								type="button"
								variant="ghost"
								size="md"
								fullWidth
								className={`justify-start text-left max-md:min-h-[44px] ${
									selectedWorkspaceRole === role ? "active !bg-[var(--primary-soft)] !text-[var(--primary-text)] font-semibold" : ""
								}`}
								aria-pressed={selectedWorkspaceRole === role}
								aria-label={`${t("nav.topbarRoleRegion")}: ${getLocalizedStaffRole(role, t) || staffRoleLabels[role]}`}
								onClick={(e) => {
									onRoleChange(role);
									e.currentTarget.closest("details")?.removeAttribute("open");
								}}
							>
								{getLocalizedStaffRole(role, t) || staffRoleLabels[role]}
							</DenteButton>
						))}
					</div>
				</details>
			)}
		</div>
	);
}
