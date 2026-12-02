/**
 * BranchSelector.tsx — Селектор активного филиала клиники в шапке CRM.
 * 
 * Домен 30: Сеть клиник, Франшиза, Филиалы, Межфилиальный трансфер.
 * Мандаты 8e, 8n, 8d/8am (Apple HIG, 0px шума, дизайн-токены var(--paper), var(--line), var(--ink)).
 */

import React, { useEffect, useState } from "react";
import { Building2, Check, ChevronDown } from "lucide-react";
import { DenteButton, DentePopover } from "../../components/ui/index.js";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { emitClinicEvent } from "../../lib/clinicEventBus";

export interface BranchItem {
	id: string;
	name: string;
	address?: string | null | undefined;
	phone?: string | null | undefined;
	timezone?: string | undefined;
	chairCount?: number | undefined;
}

const STORAGE_KEY = "dente_active_branch_id";

export function BranchSelector({
	defaultClinicName,
	className = "",
}: {
	defaultClinicName?: string | undefined;
	className?: string | undefined;
}) {
	const [branches, setBranches] = useState<BranchItem[]>([]);
	const [activeBranchId, setActiveBranchId] = useState<string>(() => {
		if (typeof window !== "undefined") {
			return localStorage.getItem(STORAGE_KEY) || "";
		}
		return "";
	});
	const [isOpen, setIsOpen] = useState(false);

	// Загрузка филиалов с бэкенда
	useEffect(() => {
		let isMounted = true;
		async function fetchBranches() {
			try {
				const res = await fetch("/api/branches", {
					headers: getDenteAuthHeaders(),
				});
				if (!res.ok) return;
				const json = await res.json();
				const items: BranchItem[] = json?.data ?? (Array.isArray(json) ? json : []);
				if (!isMounted) return;
				if (Array.isArray(items) && items.length > 0) {
					setBranches(items);
					// Если активный филиал не установлен или не найден среди существующих, выбираем первый
					setActiveBranchId((prev) => {
						const exists = items.some((b) => b.id === prev);
						if (exists) return prev;
						const firstItem = items[0];
						if (!firstItem) return prev;
						const nextId = firstItem.id;
						if (typeof window !== "undefined") {
							localStorage.setItem(STORAGE_KEY, nextId);
						}
						return nextId;
					});
				}
			} catch (fetchErr: unknown) {
				clientLogger.warn("[BranchSelector] Failed to load branches:", fetchErr);
			}
		}

		void fetchBranches();
		return () => {
			isMounted = false;
		};
	}, []);

	const currentBranch = branches.find((b) => b.id === activeBranchId) || branches[0];
	const displayName = currentBranch?.name || defaultClinicName || "Основное отделение";

	// Если филиалов нет или ровно 1 — на десктопе не дублируем название клиники из topbar-clinic (Мандат 8n)
	if (branches.length <= 1) {
		return (
			<div
				className={`inline-flex sm:hidden items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] max-w-[calc(100vw-88px)] shrink-0 ${className}`}
				title={displayName}
				data-testid="branch-single-badge"
			>
				<Building2 size={12} className="text-[var(--primary)] opacity-70 shrink-0" />
				<span className="max-w-[220px] sm:max-w-[260px] truncate">{displayName}</span>
			</div>
		);
	}

	// Сеть из 2+ филиалов: полнофункциональный переключатель Apple HIG
	return (
		<div className={`relative inline-block text-left shrink-0 ${className}`}>
			<DentePopover
				open={isOpen}
				onOpenChange={setIsOpen}
				align="start"
				widthPx={260}
				ariaLabel="Отделения сети"
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsOpen((prev) => !prev)}
						className="px-2 sm:px-2.5 text-xs"
						aria-expanded={isOpen}
						aria-haspopup="true"
						data-testid="branch-selector-button"
						title="Переключить филиал клиники"
						leftIcon={<Building2 size={13} className="text-[var(--primary)] shrink-0" />}
						rightIcon={
							<ChevronDown
								size={12}
								className={`text-[var(--ink-muted)] shrink-0 transition-transform duration-150 ${isOpen ? "rotate-180" : ""}`}
							/>
						}
					>
						<span className="max-w-[220px] sm:max-w-[260px] font-semibold truncate">{displayName}</span>
					</DenteButton>
				}
			>
				<div data-testid="menu-branch-selector-dropdown" role="menu">
					<div className="px-2 py-1 text-xs font-semibold tracking-wider text-[var(--ink-muted)]">
						Отделения сети ({branches.length})
					</div>

					<div className="space-y-0.5 my-1 max-h-60 overflow-y-auto">
						{branches.map((branch) => {
							const isSelected = branch.id === currentBranch?.id;
							return (
								<DenteButton
									key={branch.id}
									type="button"
									variant="ghost"
									size="sm"
									fullWidth
									onClick={() => {
										setActiveBranchId(branch.id);
										if (typeof window !== "undefined") {
											localStorage.setItem(STORAGE_KEY, branch.id);
											emitClinicEvent("branch:changed", branch);
										}
										setIsOpen(false);
									}}
									className={`h-auto min-h-[36px] px-2.5 py-1.5 justify-between text-left text-xs ${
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
												<span className="text-xs px-1.5 py-0.2 rounded bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)]">
													{branch.chairCount} кр.
												</span>
											)}
											{isSelected && <Check size={13} className="text-[var(--primary)] shrink-0" />}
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
