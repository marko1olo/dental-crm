/**
 * BranchSelector.tsx — Контекстный переключатель активного филиала сети клиник в шапке CRM.
 *
 * Инварианты:
 * - В режиме одиночного кабинета или при одном филиале не отображается (0px).
 * - Кнопка h-8, выпадающий список через портал DentePopover, без клиппинга.
 * - Поддержка режима "Все филиалы (HQ)" для руководящих ролей и гранулярная инвалидация кэша.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Building2, Check, ChevronDown, Globe2 } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DentePopover } from "../../components/ui/DentePopover";
import { useTranslation } from "../../i18n";
import { UNSCOPED_OFFLINE_ORG_SCOPE } from "../../lib/orgScope.js";
import {
	getBranchSwitchPendingReason,
	normalizeBranchId,
	switchActiveBranchWithIsolation,
} from "../../lib/branchSwitchBarrier.js";
import {
	NETWORK_EXECUTIVE_ROLE_SET,
	useActiveBranchContext,
} from "../../features/network-hq/useNetworkHqApi.js";
import { useAppStore } from "../../store/appStore.js";
import type { NetworkBranchItem } from "../../features/network-hq/networkHqSchemas.js";
import type { ClinicMode } from "../../lib/clinicCapabilities.js";

export type BranchItem = NetworkBranchItem;

export interface BranchContextSwitcherProps {
	readonly defaultClinicName?: string | undefined;
	readonly className?: string | undefined;
	readonly branchesOverride?: readonly BranchItem[] | undefined;
	readonly clinicModeOverride?: ClinicMode | null | undefined;
	readonly roleOverride?: string | undefined;
	readonly activeClinicIdOverride?: string | null | undefined;
	readonly onSelectOverride?: ((clinicId: string | null) => void) | undefined;
}

export function BranchContextSwitcher({
	defaultClinicName,
	className = "",
	branchesOverride,
	clinicModeOverride,
	roleOverride,
	activeClinicIdOverride,
	onSelectOverride,
}: BranchContextSwitcherProps) {
	const { t } = useTranslation("nav");
	const [isOpen, setIsOpen] = useState(false);
	const [pendingDirtySwitch, setPendingDirtySwitch] = useState<{
		readonly branchId: string | null;
		readonly branchName: string;
		readonly reason: string;
	} | null>(null);
	const branchContext = useActiveBranchContext();
	const selectActiveClinicRef = useRef(branchContext.selectActiveClinic);
	selectActiveClinicRef.current = branchContext.selectActiveClinic;

	const effectiveIsSolo =
		clinicModeOverride !== undefined
			? clinicModeOverride === "solo_doctor"
			: branchContext.isSoloDoctor;

	const effectiveBranches = useMemo(() => {
		if (effectiveIsSolo) return [];
		return branchesOverride ?? branchContext.branches;
	}, [branchesOverride, branchContext.branches, effectiveIsSolo]);

	const canViewHqAll =
		roleOverride !== undefined
			? NETWORK_EXECUTIVE_ROLE_SET.has(roleOverride)
			: branchContext.canViewExecutiveHq;

	const effectiveActiveClinicId =
		activeClinicIdOverride !== undefined
			? activeClinicIdOverride
			: branchContext.activeClinicId;

	// Если выбранный филиал исчез или роль не имеет права на HQ ("all"), аккуратно переключаем на 1-й доступный
	useEffect(() => {
		if (effectiveBranches.length <= 1) return;
		const exists = effectiveActiveClinicId
			? effectiveBranches.some((b) => b.id === effectiveActiveClinicId)
			: false;
		if (!exists && !canViewHqAll) {
			const first = effectiveBranches[0];
			if (first) {
				if (onSelectOverride) {
					onSelectOverride(first.id);
				} else {
					selectActiveClinicRef.current(first.id, {
						preserveLocationStudio: effectiveActiveClinicId === null,
					});
				}
			}
		}
	}, [
		canViewHqAll,
		effectiveActiveClinicId,
		effectiveBranches,
		onSelectOverride,
	]);

	// Скрыто в режиме одиночного врача и при одном филиале
	if (effectiveIsSolo || effectiveBranches.length <= 1) {
		return null;
	}

	const isAllSelected =
		canViewHqAll && (!effectiveActiveClinicId || effectiveActiveClinicId === "all");
	const currentBranch = effectiveBranches.find((b) => b.id === effectiveActiveClinicId);
	const displayName = isAllSelected
		? t("nav.branchAllHq")
		: currentBranch?.name ||
			effectiveBranches[0]?.name ||
			defaultClinicName ||
			t("common.branchFallback");

	const commitSelection = (
		nextClinicId: string | null,
		branchName: string,
		force: boolean,
	) => {
		if (onSelectOverride) {
			onSelectOverride(nextClinicId);
		} else {
			const targetBranch = effectiveBranches.find((b) => b.id === nextClinicId);
			const dashboardOrgId =
				useAppStore.getState().dashboard?.clinicSettings?.profile?.organizationId ?? null;
			const fallbackOrgId =
				dashboardOrgId && dashboardOrgId.trim() !== ""
					? dashboardOrgId.trim()
					: branchContext.orgId && branchContext.orgId !== UNSCOPED_OFFLINE_ORG_SCOPE
						? branchContext.orgId
						: null;
			switchActiveBranchWithIsolation({
				nextBranchId: nextClinicId,
				branchName,
				force,
				prevOrganizationId: currentBranch?.organizationId ?? fallbackOrgId,
				nextOrganizationId: targetBranch?.organizationId ?? fallbackOrgId,
			});
		}
		setPendingDirtySwitch(null);
		setIsOpen(false);
	};

	const handleSelect = (nextClinicId: string | null) => {
		const normCurrent = normalizeBranchId(effectiveActiveClinicId);
		const normNext = normalizeBranchId(nextClinicId);
		if (normCurrent === normNext) {
			setPendingDirtySwitch(null);
			setIsOpen(false);
			return;
		}
		const targetName =
			effectiveBranches.find((b) => b.id === normNext)?.name ?? t("nav.branchAllShort");
		const pendingReason = getBranchSwitchPendingReason();
		if (pendingReason) {
			setPendingDirtySwitch({
				branchId: normNext,
				branchName: targetName,
				reason: pendingReason,
			});
			return;
		}
		commitSelection(normNext, targetName, false);
	};

	const handleOpenChange = (nextOpen: boolean) => {
		setIsOpen(nextOpen);
		if (!nextOpen) {
			setPendingDirtySwitch(null);
		}
	};

	return (
		<div className={`relative inline-flex items-center min-w-0 max-w-full flex-1 sm:flex-initial sm:shrink-0 ${className}`}>
			<DentePopover
				open={isOpen}
				onOpenChange={handleOpenChange}
				align="start"
				widthPx={280}
				ariaLabel={t("nav.branchSwitcherAria")}
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => handleOpenChange(!isOpen)}
						className="h-8 px-2 sm:px-2.5 gap-1 sm:gap-1.5 text-xs min-w-0 max-w-full max-sm:w-full max-sm:justify-between max-sm:px-2 max-sm:text-xs sm:shrink-0 max-[769px]:min-h-[44px] max-[769px]:h-11 max-[769px]:min-w-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--primary)]"
						aria-expanded={isOpen}
						aria-haspopup="true"
						data-testid="branch-selector-button"
						title={t("nav.branchSwitcherTitle")}
						leftIcon={
							isAllSelected ? (
								<Globe2 size={14} className="text-[var(--primary)] shrink-0" />
							) : (
								<Building2 size={14} className="text-[var(--primary)] shrink-0" />
							)
						}
						rightIcon={
							<ChevronDown
								size={13}
								className={`text-[var(--ink-muted)] shrink-0 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
							/>
						}
					>
						{isAllSelected ? (
							<>
								<span className="hidden sm:inline font-medium whitespace-nowrap">
									{t("nav.branchAllHq")}
								</span>
								<span className="sm:hidden font-medium whitespace-nowrap">
									{t("nav.branchAllShort")}
								</span>
							</>
						) : (
							<span className="font-medium whitespace-nowrap">
								{displayName}
							</span>
						)}
					</DenteButton>
				}
			>
				<div data-testid="menu-branch-selector-dropdown" role="menu">
					<div className="px-2.5 py-1 text-xs font-medium text-[var(--ink-muted)]">
						{t("nav.branchListHeader", { count: effectiveBranches.length })}
					</div>

					{pendingDirtySwitch ? (
						<div
							data-testid="branch-dirty-draft-guard"
							className="mx-1.5 my-1.5 p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 space-y-2"
						>
							<div className="flex items-start gap-2 text-xs text-[var(--ink)]">
								<AlertTriangle
									size={14}
									className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
									aria-hidden="true"
								/>
								<p className="m-0 leading-snug">
									{t("nav.branchDirtySwitchPrompt", {
										reason: pendingDirtySwitch.reason,
										branchName: pendingDirtySwitch.branchName,
									})}
								</p>
							</div>
							<div className="flex items-center justify-end gap-1.5">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setPendingDirtySwitch(null)}
									data-testid="branch-switch-stay-btn"
								>
									{t("common.stay")}
								</DenteButton>
								<DenteButton
									type="button"
									variant="destructive"
									size="sm"
									onClick={() =>
										commitSelection(
											pendingDirtySwitch.branchId,
											pendingDirtySwitch.branchName,
											true,
										)
									}
									data-testid="branch-switch-confirm-dirty"
								>
									{t("common.switchAction")}
								</DenteButton>
							</div>
						</div>
					) : null}

					<div className="space-y-0.5 my-1 max-h-64 overflow-y-auto">
						{canViewHqAll && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								multiline
								onClick={() => handleSelect(null)}
								className={`h-auto min-h-[36px] max-[769px]:min-h-[44px] px-2.5 py-1.5 justify-start text-start text-xs ${
									isAllSelected
										? "bg-[var(--paper-soft)] font-semibold text-[var(--primary)]"
										: "text-[var(--ink)]"
								}`}
								role="menuitem"
								data-testid="branch-item-all"
							>
								<div className="flex items-center justify-between gap-2 w-full min-w-0 text-start">
									<div className="flex items-center gap-2 min-w-0 flex-1 text-start">
										<Globe2 size={14} className="text-[var(--primary)] shrink-0" />
										<div className="min-w-0 flex-1 text-start">
											<div className="truncate text-xs">{t("nav.branchAllShort")}</div>
											<div className="text-xs text-[var(--ink-muted)] truncate">
												{t("nav.branchAllSubtitle")}
											</div>
										</div>
									</div>
									{isAllSelected && (
										<Check size={14} className="text-[var(--primary)] shrink-0" />
									)}
								</div>
							</DenteButton>
						)}

						{effectiveBranches.map((branch) => {
							const isSelected = !isAllSelected && branch.id === currentBranch?.id;
							return (
								<DenteButton
									key={branch.id}
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									multiline
									onClick={() => handleSelect(branch.id)}
									className={`h-auto min-h-[36px] max-[769px]:min-h-[44px] px-2.5 py-1.5 justify-start text-start text-xs ${
										isSelected
											? "bg-[var(--paper-soft)] font-semibold text-[var(--primary)]"
											: "text-[var(--ink)]"
									}`}
									role="menuitem"
									data-testid={`branch-item-${branch.id}`}
								>
									<div className="flex items-center justify-between gap-2 w-full min-w-0 text-start">
										<div className="min-w-0 flex-1 text-start">
											<div className="truncate text-xs">{branch.name}</div>
											{branch.address && (
												<div className="text-xs text-[var(--ink-muted)] truncate">
													{branch.address}
												</div>
											)}
										</div>
										<div className="flex items-center gap-1.5 shrink-0">
											{typeof branch.chairCount === "number" && branch.chairCount > 0 && (
												<span className="text-xs px-1.5 py-0.5 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]">
													{t("nav.branchChairsCount", { count: branch.chairCount })}
												</span>
											)}
											{isSelected && (
												<Check size={14} className="text-[var(--primary)] shrink-0" />
											)}
										</div>
									</div>
								</DenteButton>
							);
						})}
					</div>
				</div>
			</DentePopover>
		</div>
	);
}

export const BranchSelector = BranchContextSwitcher;
