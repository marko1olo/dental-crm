import React from "react";
import { CheckCircle2, Clock, Printer, Scan, Smartphone } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientTreatmentPlan } from "../../patientCabinetEngine.js";
import { formatRubles } from "../../patientCabinetEngine.js";

interface TreatmentPlanHeroCardProps {
	readonly currentPlan: PatientTreatmentPlan;
	readonly isPlanApproved: boolean;
	readonly completedStages: number;
	readonly totalStages: number;
	readonly onApprovePlan: () => void;
	readonly onPrintEstimate: () => void;
	readonly onOpenClinicalScans?: (() => void) | undefined;
	readonly isClinicalScansOpen?: boolean | undefined;
	readonly isPepStepOpen?: boolean | undefined;
}

export const TreatmentPlanHeroCard: React.FC<TreatmentPlanHeroCardProps> = ({
	currentPlan, isPlanApproved, completedStages, totalStages,
	onApprovePlan, onPrintEstimate, onOpenClinicalScans, isClinicalScansOpen, isPepStepOpen = false,
}) => {
	const progressPercent = currentPlan.progressPercent || 0;
	const radius = 44;
	const circumference = 2 * Math.PI * radius;
	const strokeDashoffset = circumference - (progressPercent * 0.01) * circumference;
	const displayPlanNumber = currentPlan.planNumber.replace(/^ПЛАН-/i, "№ ");

	return (
		<div className="pc-card pc-plan-hero-card max-sm:!p-2" data-testid="pc-plan-progress-hero">
			<div className="pc-plan-hero-grid max-sm:!gap-2">
				<div className="pc-ring-diagram-wrapper max-sm:!hidden">
					<svg className="pc-progress-ring w-full h-full" width="84" height="84" viewBox="0 0 104 104" aria-label={`Прогресс лечения: ${progressPercent}%`}>
						<circle className="pc-ring-bg" cx="52" cy="52" r={radius} fill="none" stroke="var(--line)" strokeWidth="8" />
						<circle className="pc-ring-fill" cx="52" cy="52" r={radius} fill="none" stroke="var(--primary)" strokeLinecap="round" strokeWidth="8" strokeDasharray={circumference} strokeDashoffset={strokeDashoffset} transform="rotate(-90 52 52)" />
					</svg>
					<div className="pc-ring-center-content">
						<span className="pc-ring-percent">{progressPercent}%</span>
						<span className="pc-ring-subtext">Выполнено</span>
					</div>
				</div>

				<div className="pc-plan-hero-text max-sm:!gap-1">
					<div className="pc-plan-header-line">
						<h3 className="pc-plan-title max-sm:!text-sm">{currentPlan.titleRu}</h3>
						<div className="flex items-center flex-wrap gap-2">
							{isPlanApproved ? (
								<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--pc-success-light)] text-[var(--pc-success-fg)]" data-testid="plan-approved-badge">
									<CheckCircle2 size={13} /><span>План согласован</span>
								</span>
							) : (
								<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-[var(--pc-warning-light)] text-[var(--pc-warning-fg)]" data-testid="plan-pending-badge">
									<Clock size={13} /><span>Требуется согласование</span>
								</span>
							)}
							<span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[var(--pc-bg)] text-[var(--pc-text-muted)]">
								План {displayPlanNumber}
							</span>
						</div>
					</div>
					<p className="pc-plan-curator">
						Куратор плана: <strong>{currentPlan.curatingDoctor}</strong> &bull; Выполнено <strong>{completedStages}</strong> из <strong>{totalStages}</strong> этапов
					</p>
					<div className="flex flex-wrap items-center gap-x-6 gap-y-1 max-sm:gap-x-3 max-sm:text-xs text-sm py-0.5">
						<div className="pc-fin-item"><span className="pc-fin-label">Общая стоимость:</span><strong className="pc-fin-val total">{formatRubles(currentPlan.totalCostRub)}</strong></div>
						<div className="pc-fin-item"><span className="pc-fin-label">Оплачено:</span><strong className="pc-fin-val paid">{formatRubles(currentPlan.paidCostRub)}</strong></div>
						<div className="pc-fin-item"><span className="pc-fin-label">Остаток к оплате:</span><strong className="pc-fin-val remaining">{currentPlan.remainingDueRub > 0 ? formatRubles(currentPlan.remainingDueRub) : "Оплачено 100%"}</strong></div>
					</div>
					<div className="pc-plan-actions-strip flex items-center flex-wrap gap-2 pt-1.5 max-sm:pt-1 border-t border-[var(--line)]" data-testid="pc-plan-actions-strip">
						{!isPlanApproved && !isPepStepOpen && (
							<DenteButton
								variant="primary"
								size="sm"
								onClick={onApprovePlan}
								data-testid="approve-treatment-plan-btn"
								leftIcon={<Smartphone className="w-3.5 h-3.5 shrink-0" />}
							>
								Согласовать план по SMS
							</DenteButton>
						)}
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onPrintEstimate}
							data-testid="print-treatment-plan-btn"
							leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
						>
							Печать сметы
						</DenteButton>
						{onOpenClinicalScans && (
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onOpenClinicalScans}
								data-testid="open-clinical-scans-btn"
								leftIcon={<Scan className="w-3.5 h-3.5 shrink-0" />}
							>
								{isClinicalScansOpen ? (
									"Скрыть снимки КТ / ОПТГ"
								) : (
									<>
										<span className="max-md:hidden">Снимки КТ / ОПТГ и фотопротокол</span>
										<span className="hidden max-md:inline">Снимки КТ / ОПТГ</span>
									</>
								)}
							</DenteButton>
						)}
					</div>
				</div>
			</div>
		</div>
	);
};
