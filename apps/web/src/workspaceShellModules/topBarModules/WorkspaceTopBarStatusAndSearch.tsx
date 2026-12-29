/**
 * DENTE Dental CRM — Left Island: Brand, Clinic Identity & Cabinet (Layer 4)
 * 
 * Mandate 8d (Apple HIG / Studio Clinical Standard), Mandate 8e (Doctor Autonomy),
 * Mandate 8n (Solo Doctor & 1-3 Chairs Sovereignty).
 */

import React from "react";
import { ChevronDown, Stethoscope, Armchair } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useTranslation } from "../../i18n";
import { BranchSelector } from "./BranchSelector";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi.js";
import {
	formatDisplayClinicName,
	formatTopBarDateSentenceCase,
	type WorkspaceTopBarStatusAndSearchProps,
} from "./workspaceTopBarTypes";

export function WorkspaceTopBarStatusAndSearch({
	clinicName,
	formattedDate,
	cabinetName,
	selectedWorkspaceRole,
	staffRoleLabels,
	availableRoles,
	onRoleChange,
}: WorkspaceTopBarStatusAndSearchProps) {
	const { t } = useTranslation("nav");
	const isCompactTitle = useIsMobile(1024);
	const branchContext = useActiveBranchContext();
	const hasBranchSelector = !branchContext.isSoloDoctor && branchContext.branches.length > 1;
	const displayClinicName = formatDisplayClinicName(clinicName);
	const rawShortClinicName = displayClinicName
		.replace(/^Автономный кабинет врача\s*/i, t("nav.topbarCabinetShortPrefix"))
		.trim();
	const shortClinicName =
		rawShortClinicName && rawShortClinicName !== t("nav.topbarCabinetShortPrefix").trim()
			? rawShortClinicName
			: displayClinicName;
	const visibleClinicName = isCompactTitle ? shortClinicName : displayClinicName;

	return (
		<div className="topbar-context flex-1 sm:flex-initial sm:shrink min-w-0 flex items-center flex-nowrap overflow-visible gap-1.5 sm:gap-2.5 z-10">
			{/* Бренд логотип DENTE: на планшете/ПК уже виден в .brand-mark сайдбара — показываем только на мобилке */}
			<div
				className={`topbar-brand w-6 h-6 items-center justify-center text-[var(--primary-text,var(--teal-text,#0f766e))] shrink-0 ${
					hasBranchSelector ? "hidden" : "flex md:hidden"
				}`}
			>
				<Stethoscope size={18} className="text-[var(--primary-text,var(--teal-text,#0f766e))]" aria-hidden="true" />
			</div>

			{/* Название клиники и дата */}
			<div
				className={`topbar-clinic ${hasBranchSelector ? "hidden sm:flex sm:max-w-[160px] lg:max-w-[200px] 2xl:max-w-[280px]" : "flex sm:max-w-[300px] md:max-w-[340px] lg:max-w-[380px] 2xl:max-w-[440px]"} flex-1 sm:flex-initial min-w-0 flex-col justify-center leading-tight`}
			>
				<p className="eyebrow truncate leading-none text-xs m-0 mb-0.5 text-[var(--muted)] hidden sm:block">
					{formatTopBarDateSentenceCase(formattedDate)}
				</p>
				<h1
					className="truncate whitespace-nowrap text-ellipsis overflow-hidden text-xs sm:text-sm font-bold leading-tight m-0 text-[var(--ink)]"
					title={displayClinicName}
				>
					{visibleClinicName}
				</h1>
			</div>

			{/* Селектор отделения сети клиник */}
			<BranchSelector defaultClinicName={clinicName ?? undefined} />

			{/* Тихий индикатор кабинета для клиники 1-3 кресел */}
			{cabinetName && (
				<div className="topbar-chair-badge hidden lg:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--muted)] shrink-0">
					<Armchair size={12} className="text-[var(--primary-text,var(--teal-text,#0f766e))] opacity-80" aria-hidden="true" />
					<span>{cabinetName}</span>
				</div>
			)}

			{/* Скрытый якорный селектор роли для совместимости со скринридерами и тестами доступности */}
			<details
				className="workspace-role-switcher hidden"
				aria-label={t("nav.topbarRoleRegion")}
			>
				<summary>
					<span className="hidden 2xl:inline">
						{t("nav.topbarRoleCaption")}
					</span>
					<strong className="truncate max-w-[130px] 2xl:max-w-none inline-block align-middle">
						{staffRoleLabels[selectedWorkspaceRole]}
					</strong>
					<ChevronDown
						size={13}
						className="switcher-chevron opacity-60"
						aria-hidden="true"
					/>
				</summary>
				<div className="role-switcher-options">
					{availableRoles.map((role) => (
						<DenteButton
							variant="ghost"
							size="md"
							fullWidth
							className={`min-h-[44px] flex items-center justify-start px-3 py-2 text-start ${selectedWorkspaceRole === role ? "active" : ""}`}
							key={role}
							type="button"
							aria-pressed={selectedWorkspaceRole === role}
							aria-label={`${t("nav.topbarRoleRegion")}: ${staffRoleLabels[role]}`}
							onClick={(event) => {
								onRoleChange(role);
								event.currentTarget
									.closest("details")
									?.removeAttribute("open");
							}}
						>
							{staffRoleLabels[role]}
						</DenteButton>
					))}
				</div>
			</details>
		</div>
	);
}
