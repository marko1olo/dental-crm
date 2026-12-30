import { Activity, ChevronRight, FileText, Receipt, Tag } from "lucide-react";
import React from "react";
import type { VisitEmkSomaticSummaryBarProps } from "./visitEmkCanvasTypes";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { DenteButton } from "../../../ui";

export function VisitEmkSomaticSummaryBar({
	handleCompleteVisitAndGenerateReceipt,
	isCompletingVisit = false,
}: VisitEmkSomaticSummaryBarProps) {
	return (
		<>
			{/* Траектория врача у кресла */}
			<div
				className="chairside-cockpit-pipeline hidden bg-[var(--paper-soft)] border border-[var(--line)] rounded-lg px-2.5 h-8 min-h-[32px] max-h-8 text-xs text-[var(--ink)] items-center justify-between gap-1.5 overflow-x-auto overflow-y-hidden"
				data-testid="chairside-cockpit-pipeline-banner"
			>
				<div className="flex items-center gap-1 sm:gap-2 flex-nowrap min-w-0 font-medium text-[11px]">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							emitClinicEvent("visit:tab-change", { tab: "odontogram" });
						}}
						data-testid="stepper-step-1"
						className="h-6 min-h-[24px] px-1 text-[11px] text-[var(--primary-text)] font-semibold shrink-0 hover:underline gap-1"
						title="Перейти к осмотру и детальной зубной формуле"
						leftIcon={<Activity className="w-3 h-3 text-[var(--primary-text)] shrink-0" />}
					>
						<span>1. Осмотр и одонтограмма</span>
					</DenteButton>
					<ChevronRight
						size={11}
						className="text-[var(--ink-muted)] shrink-0 opacity-60"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							document
								.querySelector('[data-testid="emk-complaints-section"]')
								?.scrollIntoView({ behavior: "smooth" });
						}}
						data-testid="stepper-step-2"
						className="h-6 min-h-[24px] px-1 text-[11px] text-[var(--warning)] font-semibold shrink-0 hover:underline gap-1"
						title="Перейти к дневнику приёма"
						leftIcon={<FileText className="w-3 h-3 text-[var(--warning)] shrink-0" />}
					>
						<span>2. Дневник</span>
					</DenteButton>
					<ChevronRight
						size={11}
						className="text-[var(--ink-muted)] shrink-0 opacity-60"
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => {
							document
								.querySelector('[data-testid="emk-treatment-section"]')
								?.scrollIntoView({ behavior: "smooth" });
						}}
						data-testid="stepper-step-3"
						className="h-6 min-h-[24px] px-1 text-[11px] text-[var(--ink)] font-semibold shrink-0 hover:underline gap-1"
						title="Перейти к каталогу услуг"
						leftIcon={<Tag className="w-3 h-3 text-[var(--ink-muted)] shrink-0" />}
					>
						<span>3. Услуги</span>
					</DenteButton>
					<ChevronRight
						size={11}
						className="text-[var(--ink-muted)] shrink-0 opacity-60"
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleCompleteVisitAndGenerateReceipt}
						disabled={false}
						aria-busy={isCompletingVisit}
						data-testid="btn-cockpit-quick-complete"
						className="h-6 min-h-[24px] px-1.5 text-[11px] text-[var(--primary-text)] font-bold shrink-0 gap-1"
						title="Завершить приём, сформировать смету и чек"
						leftIcon={<Receipt className="w-3 h-3 text-[var(--primary-text)] shrink-0" />}
					>
						<span>4. Смета и чек</span>
					</DenteButton>
				</div>
			</div>
		</>
	);
}
