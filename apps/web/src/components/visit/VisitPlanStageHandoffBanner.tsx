/**
 * apps/web/src/components/visit/VisitPlanStageHandoffBanner.tsx
 * DENTE Dental CRM — Targeted Treatment Plan Stage Handoff Cockpit Strip.
 */

import type { WorldCurrencyCode } from "@dental/shared";
import React from "react";
import { CheckCircle2, Clock, FlaskConical, ShieldCheck } from "lucide-react";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { useVisitPlanStageHandoff } from "./useVisitPlanStageHandoff";
import { VisitPlanStageHandoffChips } from "./VisitPlanStageHandoffChips";
import { VisitPlanStageHandoffItemsPreview } from "./VisitPlanStageHandoffItemsPreview";
import { DenteButton } from "../ui";

import type { TreatmentPlanLike, AppointmentStageLike, PlanStageItem } from "./visitPlanStageHandoff";
import type { HandoffPatientLike } from "./visitPlanStageHandoffEvents";

export interface VisitPlanStageHandoffBannerProps {
	readonly loadedTreatmentPlan: TreatmentPlanLike | null | undefined;
	readonly activeAppointment?: AppointmentStageLike | null | undefined;
	readonly activePatient?: HandoffPatientLike | null | undefined;
	readonly style?: React.CSSProperties | undefined;
	readonly onTakeStage?: ((stage: { title: string; stageNumber: number; items: readonly PlanStageItem[] | PlanStageItem[] }, items: readonly PlanStageItem[] | PlanStageItem[]) => void) | undefined;
	readonly onOpenLabOrder?: ((stage: { title: string; stageNumber: number; items: readonly PlanStageItem[] | PlanStageItem[] }, items: readonly PlanStageItem[] | PlanStageItem[]) => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export function VisitPlanStageHandoffBanner(props: VisitPlanStageHandoffBannerProps) {
	const { loadedTreatmentPlan, style, currencyCode, locale } = props;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const h = useVisitPlanStageHandoff(props);
	if (!loadedTreatmentPlan || h.allPlanItems.length === 0) return null;

	return (
		<div
			data-testid="visit-treatment-plan-handoff-banner"
			className="my-2 p-3 rounded-xl border border-[var(--teal-border)] bg-[var(--teal-surface)] flex flex-col gap-2.5 text-xs shadow-2xs overflow-x-clip max-w-full box-border"
			style={style}
		>
			<div className="flex items-center justify-between gap-3 flex-wrap">
				<div className="flex items-start gap-2.5 min-w-0 flex-1">
					<div className="p-1.5 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] shrink-0 mt-0.5">
						<ShieldCheck size={18} className="w-[18px] h-[18px] text-current shrink-0" />
					</div>

					<div className="flex flex-col min-w-0 gap-0.5">
						<div className="flex items-center gap-2 flex-wrap">
							{h.isTargetedFromAppointment ? (
								<span data-testid="handoff-stage-targeted-title" className="font-bold text-xs text-[var(--ink)] flex items-center gap-1.5">
									<span className="text-[var(--primary-text)] font-semibold">Запись по этапу:</span>
									<span className="leading-snug break-words">{h.displayStageTitle}</span>
								</span>
							) : (
								<span className="font-bold text-xs text-[var(--ink)] leading-snug break-words">
									План лечения: {loadedTreatmentPlan.name}
								</span>
							)}

							<span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
								{loadedTreatmentPlan.status === "Approved" ? "Согласован" : loadedTreatmentPlan.status === "Active" ? "В работе" : "Черновик"}
							</span>

							{h.activeStage?.isCompleted && (
								<span className="inline-flex rounded-full bg-[var(--paper)] shrink-0">
									<span data-testid="handoff-stage-completed-badge" className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)] flex items-center gap-1">
										<CheckCircle2 size={11} className="w-3 h-3 text-current shrink-0" />
										<span>Этап завершён</span>
									</span>
								</span>
							)}

							{h.appointmentStageTarget.durationMinutes && h.isTargetedFromAppointment && (
								<span data-testid="handoff-stage-duration-badge" className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)] flex items-center gap-1">
									<Clock size={11} className="w-3 h-3 text-current shrink-0" />
									<span>{h.appointmentStageTarget.durationMinutes} мин</span>
								</span>
							)}
						</div>

						<div className="flex items-center gap-2 text-[11px] text-[var(--muted)] flex-wrap">
							<span>{h.selectedItems.length} {h.selectedItems.length === 1 ? "услуга" : h.selectedItems.length < 5 ? "услуги" : "услуг"}</span>
							<span>•</span>
							<span className="font-semibold text-[var(--ink)] dente-money tabular-nums">{formatMajorDisplayMoney(h.selectedTotalRub, moneyOpts)}</span>
							{h.hasMultipleStages && h.selectedStageKey !== "all" && (
								<>
									<span className="text-[var(--muted)]">/ из общего плана:</span>
									<span className="text-[var(--muted)] dente-money tabular-nums">{formatMajorDisplayMoney(h.totalPlanPriceRub, moneyOpts)}</span>
								</>
							)}
						</div>
					</div>
				</div>

				<div className="flex items-center gap-2 w-full sm:w-auto">
					<DenteButton
						type="button"
						variant="primary"
						data-testid="take-stage-to-visit-btn"
						onClick={h.handleExecuteTakeStage}
						className="max-md:min-h-[44px] flex-1 sm:flex-none font-bold shrink-0"
						title="Перенести выбранный этап плана лечения в текущий визит и счет"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
					>
						<span>
							{h.activeStage?.isCompleted
								? (typeof h.selectedStageKey === "number" ? `Повторить Этап ${h.selectedStageKey} в визите` : "Повторить этап в визите")
								: (typeof h.selectedStageKey === "number" ? `Взять Этап ${h.selectedStageKey} в работу визита` : "Взять этап в работу визита")}
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						data-testid="handoff-stage-lab-order-btn"
						onClick={h.handleOpenLabOrderForStage}
						className="max-md:min-h-[44px] shrink-0 border-[var(--teal-border)] text-[var(--primary-text)] hover:bg-[var(--teal-surface)]"
						title="Сформировать наряд-заказ в зуботехническую лабораторию (ЗТЛ)"
						leftIcon={<FlaskConical className="w-4 h-4 shrink-0" />}
					>
						<span>Заказ в ЗТЛ</span>
					</DenteButton>
				</div>
			</div>

			{h.hasMultipleStages && (
				<VisitPlanStageHandoffChips
					stages={h.stages}
					allPlanItemsCount={h.allPlanItems.length}
					selectedStageKey={h.selectedStageKey}
					onSelectStageKey={h.setSelectedStageKey}
				/>
			)}

			<VisitPlanStageHandoffItemsPreview selectedItems={h.selectedItems} />
		</div>
	);
}
