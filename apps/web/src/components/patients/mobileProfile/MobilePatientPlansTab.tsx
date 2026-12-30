/**
 * DENTE CRM — Mobile Patient Plans Tab (Планы лечения)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate)
 *
 * Layer 4: Interactive Treatment Plans Cards & Stage Breakdown.
 */

import type { Dashboard, Patient } from "@dental/shared";
import { Activity, CheckCircle2, ChevronRight, Clock, Plus } from "lucide-react";
import React, { useMemo } from "react";
import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";

export interface MobileTreatmentPlanItem {
	id: string;
	patientId?: string | null | undefined;
	title?: string | null | undefined;
	name?: string | null | undefined;
	status?: string | null | undefined;
	totalCostRub?: number | null | undefined;
	totalRub?: number | null | undefined;
}

function parseMobileTreatmentPlans(raw: unknown): MobileTreatmentPlanItem[] | null {
	if (!Array.isArray(raw)) return null;
	const parsed: MobileTreatmentPlanItem[] = [];
	for (const entry of raw) {
		if (!isPlainRecord(entry) || typeof entry.id !== "string") continue;
		parsed.push({
			id: entry.id,
			patientId: typeof entry.patientId === "string" || entry.patientId === null ? entry.patientId : undefined,
			title: typeof entry.title === "string" || entry.title === null ? entry.title : undefined,
			name: typeof entry.name === "string" || entry.name === null ? entry.name : undefined,
			status: typeof entry.status === "string" || entry.status === null ? entry.status : undefined,
			totalCostRub: typeof entry.totalCostRub === "number" || entry.totalCostRub === null ? entry.totalCostRub : undefined,
			totalRub: typeof entry.totalRub === "number" || entry.totalRub === null ? entry.totalRub : undefined,
		});
	}
	return parsed;
}

export function selectMobilePatientPlans(
	dashboard: Dashboard | null | undefined,
	patientId: string,
): readonly MobileTreatmentPlanItem[] | null {
	if (!dashboard) return null;
	const treatmentPlansField =
		"treatmentPlans" in dashboard
			? parseMobileTreatmentPlans(Reflect.get(dashboard, "treatmentPlans"))
			: null;
	const plansField =
		"plans" in dashboard
			? parseMobileTreatmentPlans(Reflect.get(dashboard, "plans"))
			: null;
	const scenariosField = Array.isArray(dashboard.treatmentPlanScenarios)
		? dashboard.treatmentPlanScenarios
		: null;
	const all: readonly MobileTreatmentPlanItem[] | null =
		treatmentPlansField ?? plansField ?? scenariosField;
	if (all === null) return null;
	return all.filter((p) => String(p?.patientId) === String(patientId));
}

export interface MobilePatientPlansTabProps {
	patient: Patient;
	dashboard?: Dashboard | null | undefined;
	money: (amountRub: number) => string;
	onOpenPlan?: ((planId: string) => void) | undefined;
	onCreatePlan?: (() => void) | undefined;
}

export const MobilePatientPlansTab: React.FC<MobilePatientPlansTabProps> = ({
	patient,
	dashboard,
	money,
	onOpenPlan,
	onCreatePlan,
}) => {
	const patientPlans = useMemo(
		() => selectMobilePatientPlans(dashboard, patient.id) ?? [],
		[dashboard, patient.id],
	);

	return (
		<div className="flex flex-col gap-3" data-testid="mobile-panel-plans">
			<div className="flex items-center justify-between">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">
					{patientPlans.length > 0 ? `Планы лечения (${patientPlans.length})` : "Планы лечения"}
				</h3>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => {
						if (onCreatePlan) onCreatePlan();
						else showToast("Создание плана лечения доступно в приёме врача", "info");
					}}
					className="min-h-[44px] h-11 px-3.5 rounded-xl text-sm font-semibold gap-1.5"
					data-testid="mobile-btn-create-plan"
					leftIcon={<Plus size={14} />}
				>
					<span>Новый план</span>
				</DenteButton>
			</div>

			{patientPlans.length === 0 ? (
				<div className="p-6 text-center rounded-2xl bg-[var(--paper)] border border-[var(--line)] flex flex-col items-center gap-2">
					<Activity size={28} className="text-[var(--muted)] opacity-50" aria-hidden="true" />
					<p className="text-xs text-[var(--muted)] m-0 leading-relaxed max-w-[280px]">
						У пациента пока нет плана лечения. Нажмите «Новый план», чтобы добавить этапы и рассчитать смету.
					</p>
				</div>
			) : (
				<div className="flex flex-col gap-2">
					{patientPlans.map((plan) => {
						const isApproved = plan.status === "approved" || plan.status === "completed";
						return (
							<div
								key={plan.id}
								className="p-3.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2"
								data-testid={`mobile-plan-card-${plan.id}`}
							>
								<div className="flex items-center justify-between gap-2">
									<h4 className="text-xs font-bold text-[var(--ink)] m-0 truncate">
										{plan.title || plan.name || "План комплексного лечения"}
									</h4>
									<span
										className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
											isApproved
												? "bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]"
												: "bg-[var(--warning-soft)] text-[var(--warning-ink)] border border-[var(--warning-line)]"
										}`}
									>
										{isApproved ? "Согласован" : "Черновик"}
									</span>
								</div>

								<div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--line-subtle,#f1f5f9)]">
									<div className="dente-money font-sans tabular-nums font-bold text-[var(--teal-text)]">
										{money(Number(plan.totalCostRub ?? plan.totalRub ?? 0))}
									</div>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => {
											if (onOpenPlan) onOpenPlan(plan.id);
											else showToast(`Открыт план: ${plan.title || "План"}`, "info");
										}}
										className="text-[var(--teal-text)] hover:underline font-bold gap-0.5"
										rightIcon={<ChevronRight className="w-3.5 h-3.5 shrink-0" />}
									>
										<span>Подробнее</span>
									</DenteButton>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
