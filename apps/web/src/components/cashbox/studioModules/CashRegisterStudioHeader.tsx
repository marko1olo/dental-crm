/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterStudioHeader.tsx
 *
 * Header component for CashRegisterStudioModal.
 * Governed by Apple HIG (Drag Handle 36x5px, touch >=44px) and Mandate 8am (Segmented controls).
 */

import React from "react";
import { ShieldCheck, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import type { CashRegisterStudioTab } from "../cashRegisterCatalogData.js";

export interface CashRegisterStudioHeaderProps {
	readonly modalTitleId: string;
	readonly title: string;
	readonly isShiftActive: boolean;
	readonly shiftNumber: number;
	readonly cashierFullName: string;
	readonly activeTab: CashRegisterStudioTab;
	readonly onTabChange: (tab: CashRegisterStudioTab) => void;
	readonly onClose: () => void;
}

const TABS: readonly { readonly id: CashRegisterStudioTab; readonly label: string; readonly mobileLabel: string }[] = [
	{ id: "checkout", label: "Приём оплаты", mobileLabel: "Оплата" },
	{ id: "shift", label: "Смена и Z-отчёт", mobileLabel: "Смена" },
	{ id: "tape", label: "Чековая лента", mobileLabel: "Лента" },
];

export const CashRegisterStudioHeader: React.FC<CashRegisterStudioHeaderProps> = ({
	modalTitleId,
	title,
	isShiftActive,
	shiftNumber,
	cashierFullName,
	activeTab,
	onTabChange,
	onClose,
}) => {
	return (
		<>
			{/* Touch Drag Handle for Mobile */}
			<div className="flex justify-center pt-2 pb-0.5 md:hidden select-none cursor-grab">
				<div className="w-9 h-1.5 rounded-full bg-[var(--line-strong,rgba(150,150,150,0.4))]" />
			</div>

			{/* Header Container */}
			<div className="px-3 py-2 sm:px-6 sm:py-3.5 border-b border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1.5 sm:gap-2.5">
				<div className="flex items-center justify-between w-full min-w-0">
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
							<ShieldCheck className="w-5 h-5" />
						</div>
						<div className="min-w-0">
							<h2 id={modalTitleId} className="text-base sm:text-lg font-bold text-[var(--ink)] truncate m-0">
								{title}
							</h2>
							<div className="text-xs text-[var(--muted)] flex items-center gap-2">
								<span>{isShiftActive ? `Смена №${shiftNumber} активна` : "Смена закрыта"}</span>
								<span className="hidden sm:inline">· {cashierFullName}</span>
							</div>
						</div>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						{/* Desktop Segmented Control */}
						<div className="hidden sm:flex items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)]">
							{TABS.map((t) => (
								<DenteButton
									key={t.id}
									variant="ghost"
									size="sm"
									onClick={() => onTabChange(t.id)}
									className={`px-3 rounded-lg text-xs font-semibold border-0 ${
										activeTab === t.id
											? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
											: "bg-transparent text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
									}`}
								>
									{t.label}
								</DenteButton>
							))}
						</div>
						<DenteButton
							variant="ghost"
							size="md"
							onClick={onClose}
							className="w-8 h-8 rounded-full bg-transparent hover:bg-[var(--paper-soft)] text-[var(--muted)] hover:text-[var(--ink)] min-h-[44px] min-w-[44px] px-0 border-0"
							aria-label="Закрыть"
						>
							<X className="w-5 h-5" />
						</DenteButton>
					</div>
				</div>

				{/* Mobile Segmented Control */}
				<div className="flex sm:hidden flex-wrap items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] w-full">
					{TABS.map((t) => (
						<DenteButton
							key={t.id}
							variant="ghost"
							size="lg"
							onClick={() => onTabChange(t.id)}
							className={`flex-1 min-w-0 px-2 rounded-lg text-xs font-semibold text-center border-0 ${
								activeTab === t.id
									? "bg-[var(--paper)] text-[var(--ink)] shadow-xs"
									: "bg-transparent text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--paper-soft)]"
							}`}
						>
							{t.mobileLabel}
						</DenteButton>
					))}
				</div>
			</div>
		</>
	);
};
