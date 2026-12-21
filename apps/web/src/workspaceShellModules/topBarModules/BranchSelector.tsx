/**
 * BranchSelector.tsx — Контекстный переключатель активного филиала сети клиник в шапке CRM.
 *
 * Инварианты:
 * - В режиме одиночного кабинета или при одном филиале не отображается (0px).
 * - Кнопка h-8, выпадающий список через портал DentePopover, без клиппинга.
 * - Поддержка режима "Все филиалы (HQ)" для руководящих ролей и гранулярная инвалидация кэша.
 */

import React, { useEffect, useMemo, useState } from "react";
import { Building2, Check, ChevronDown, Globe2 } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DentePopover } from "../../components/ui/DentePopover";
import {
	NETWORK_EXECUTIVE_ROLE_SET,
	useActiveBranchContext,
} from "../../features/network-hq/useNetworkHqApi.js";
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
	const [isOpen, setIsOpen] = useState(false);
	const branchContext = useActiveBranchContext();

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
					branchContext.selectActiveClinic(first.id);
				}
			}
		}
	}, [
		branchContext,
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
		? "Все филиалы (HQ)"
		: currentBranch?.name ||
			effectiveBranches[0]?.name ||
			defaultClinicName ||
			"Филиал";

	const handleSelect = (nextClinicId: string | null) => {
		if (onSelectOverride) {
			onSelectOverride(nextClinicId);
		} else {
			branchContext.selectActiveClinic(nextClinicId);
		}
		setIsOpen(false);
	};

	return (
		<div className={`relative inline-flex items-center shrink-0 ${className}`}>
			<DentePopover
				open={isOpen}
				onOpenChange={setIsOpen}
				align="start"
				widthPx={280}
				ariaLabel="Переключатель филиала сети"
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsOpen((prev) => !prev)}
						className="h-8 px-2 sm:px-2.5 gap-1 sm:gap-2 text-xs max-w-full shrink-0 max-[768px]:min-h-[44px] max-[768px]:h-11 max-[768px]:min-w-[44px]"
						aria-expanded={isOpen}
						aria-haspopup="true"
						data-testid="branch-selector-button"
						title="Выбрать активный филиал сети"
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
								<span className="hidden sm:inline max-w-[240px] font-medium truncate">
									Все филиалы (HQ)
								</span>
								<span className="sm:hidden font-medium whitespace-nowrap">
									HQ
								</span>
							</>
						) : (
							<span className="font-medium whitespace-nowrap sm:max-w-[240px] sm:truncate">
								{displayName}
							</span>
						)}
					</DenteButton>
				}
			>
				<div data-testid="menu-branch-selector-dropdown" role="menu">
					<div className="px-2.5 py-1 text-xs font-medium text-[var(--ink-muted)]">
						Филиалы сети ({effectiveBranches.length})
					</div>

					<div className="space-y-0.5 my-1 max-h-64 overflow-y-auto">
						{canViewHqAll && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								fullWidth
								onClick={() => handleSelect(null)}
								className={`h-auto min-h-[36px] max-[768px]:min-h-[44px] px-2.5 py-1.5 justify-between text-left text-xs ${
									isAllSelected
										? "bg-[var(--paper-soft)] font-semibold text-[var(--primary)]"
										: "text-[var(--ink)]"
								}`}
								role="menuitem"
								data-testid="branch-item-all"
							>
								<div className="flex items-center justify-between gap-2 w-full min-w-0">
									<div className="flex items-center gap-2 min-w-0">
										<Globe2 size={14} className="text-[var(--primary)] shrink-0" />
										<div className="min-w-0">
											<div className="truncate text-xs">Все филиалы (HQ)</div>
											<div className="text-xs text-[var(--ink-muted)] truncate">
												Консолидированный срез сети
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
									onClick={() => handleSelect(branch.id)}
									className={`h-auto min-h-[36px] max-[768px]:min-h-[44px] px-2.5 py-1.5 justify-between text-left text-xs ${
										isSelected
											? "bg-[var(--paper-soft)] font-semibold text-[var(--primary)]"
											: "text-[var(--ink)]"
									}`}
									role="menuitem"
									data-testid={`branch-item-${branch.id}`}
								>
									<div className="flex items-center justify-between gap-2 w-full min-w-0">
										<div className="min-w-0 flex-1">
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
													{branch.chairCount} кр.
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
