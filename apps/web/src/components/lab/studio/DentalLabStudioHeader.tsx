/**
 * apps/web/src/components/lab/studio/DentalLabStudioHeader.tsx
 *
 * Modal header, tab switcher, warranty passport button, and toast strip for DentalLabStudioModal.
 */

import React from "react";
import { Award, X } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
import type { DentalLabOrderEntry } from "../dentalLabCatalogData";
import type { DentalLabOrderData } from "../labMath";
import type { LabStudioMainTab } from "./useDentalLabStudioState";

export interface DentalLabStudioHeaderProps {
	readonly currentPatientName: string;
	readonly effectiveDoctorName: string;
	readonly isInstalled: boolean;
	readonly targetOrder: DentalLabOrderData | DentalLabOrderEntry | null;
	readonly onOpenPassport: (order: DentalLabOrderData | DentalLabOrderEntry) => void;
	readonly onClose: () => void;
	readonly activeMainTab: LabStudioMainTab;
	readonly onChangeTab: (tab: LabStudioMainTab) => void;
	readonly feedbackToast: string | null;
	readonly onDismissToast: () => void;
}

export const DentalLabStudioHeader: React.FC<DentalLabStudioHeaderProps> = ({
	currentPatientName,
	effectiveDoctorName,
	isInstalled,
	targetOrder,
	onOpenPassport,
	onClose,
	activeMainTab,
	onChangeTab,
	feedbackToast,
	onDismissToast,
}) => (
	<>
		<div className="sm:hidden flex justify-center pt-2">
			<div className="dental-lab-drag-handle w-9 h-1 rounded-full bg-[var(--line-strong,#94a3b8)]" />
		</div>
		<header className="dental-lab-header relative flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
			<div className="min-w-0 flex-1 pr-12 md:pr-0 order-1">
				<h2 className="dental-lab-header-title">
					<span className="hidden sm:inline">Зуботехническая лаборатория и заказ-наряды</span>
					<span className="sm:hidden font-bold text-sm">Наряды в лабораторию</span>
					<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--primary)]/30 shrink-0">
						Ортопедия
					</span>
				</h2>
				<div className="dental-lab-header-meta">
					<span className="break-words">
						Пациент: <strong className="text-[var(--ink)]">{currentPatientName || "Не выбран"}</strong>
					</span>{" "}
					<span className="break-words hidden sm:inline">
						Врач: <strong className="text-[var(--ink)]">{effectiveDoctorName || "Не назначен"}</strong>
					</span>
				</div>
			</div>
			<nav className="order-3 md:order-2 w-full md:w-auto flex items-center gap-1 bg-[var(--paper-soft)] p-1 rounded-xl border border-[var(--line)] shrink-0" aria-label="Вкладки студии">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="tab-new-order"
					onClick={() => onChangeTab("new_order")}
					className={`flex-1 md:flex-initial max-sm:min-h-[44px] text-xs font-semibold ${activeMainTab === "new_order" ? "bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/45 shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
				>
					<span className="hidden sm:inline">1. Новый заказ-наряд</span>
					<span className="sm:hidden">1. Наряд</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="tab-registry"
					onClick={() => onChangeTab("registry")}
					className={`flex-1 md:flex-initial max-sm:min-h-[44px] text-xs font-semibold ${activeMainTab === "registry" ? "bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/45 shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
				>
					<span className="hidden sm:inline">2. Реестр нарядов</span>
					<span className="sm:hidden">2. Реестр</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					data-testid="tab-print-blank"
					onClick={() => onChangeTab("print_blank")}
					className={`flex-1 md:flex-initial max-sm:min-h-[44px] text-xs font-semibold ${activeMainTab === "print_blank" ? "bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/45 shadow-xs" : "text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
				>
					<span className="hidden sm:inline">3. Печатный бланк</span>
					<span className="sm:hidden">3. Бланк</span>
				</DenteButton>
			</nav>
			<div className="order-2 md:order-3 absolute top-2.5 right-3 md:static flex items-center gap-2 shrink-0">
				{isInstalled && targetOrder && (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => onOpenPassport(targetOrder)}
						className="border-[var(--primary)]/40 text-[var(--primary-text)]"
						data-testid="lab-order-installed-warranty-passport-btn"
						leftIcon={<Award className="w-4 h-4 text-[var(--primary-text)]" />}
					>
						<span className="hidden sm:inline">Гарантийный паспорт</span>
						<span className="sm:hidden">Паспорт</span>
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					data-testid="lab-modal-close-button"
					onClick={onClose}
					className="w-9 h-9 max-sm:w-11 max-sm:h-11 rounded-full border border-[var(--line)] px-0"
					title="Закрыть (Esc)"
					aria-label="Закрыть (Esc)"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		</header>
		{feedbackToast && (
			<div className="bg-[var(--primary)] text-[var(--primary-fg)] px-4 py-2 text-xs font-semibold flex items-center justify-between shadow-sm">
				<span>✓ {feedbackToast}</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onDismissToast}
					className="text-[var(--primary-fg)] hover:bg-white/15 px-1.5 h-7"
					aria-label="Скрыть уведомление"
					leftIcon={<X className="w-3.5 h-3.5" />}
				/>
			</div>
		)}
	</>
);
