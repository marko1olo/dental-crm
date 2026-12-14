/**
 * ShiftHudPatientsAccordion.tsx — Аккордеон приёмов пациентов и вычетов за смену.
 */

import React from "react";
import { ChevronDown, ChevronUp, Users } from "lucide-react";
import type { ChairsideShiftEarningsSummary } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../ui";

export interface ShiftHudPatientsAccordionProps {
	readonly summary: ChairsideShiftEarningsSummary;
	readonly isOpen: boolean;
	readonly onToggle: () => void;
}

export const ShiftHudPatientsAccordion: React.FC<
	ShiftHudPatientsAccordionProps
> = ({ summary, isOpen, onToggle }) => {
	return (
		<>
			<div className="px-3.5 pb-2 border-t border-[var(--line)] pt-1.5">
				<DenteButton
					variant="ghost"
					size="sm"
					fullWidth
					onClick={onToggle}
					data-testid="btn-toggle-patient-details"
					className="justify-between"
					leftIcon={<Users className="w-3.5 h-3.5" />}
					rightIcon={
						isOpen ? (
							<ChevronUp className="w-3.5 h-3.5" />
						) : (
							<ChevronDown className="w-3.5 h-3.5" />
						)
					}
				>
					<span>Детализация по пациентам ({summary.patientItems.length})</span>
				</DenteButton>
			</div>

			{isOpen ? (
				<div
					className="doctor-shift-hud-patients-list"
					data-testid="hud-patients-list"
				>
					{summary.patientItems.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] text-center py-2">
							Нет завершённых приёмов на текущую смену
						</div>
					) : (
						summary.patientItems.map((item) => (
							<div
								key={item.appointmentId}
								className="doctor-shift-hud-patient-row"
								data-testid={`patient-row-${item.patientId}`}
							>
								<div className="flex flex-col min-w-0 pr-2">
									<span className="font-semibold text-[var(--ink)] truncate">
										{item.patientFullName}
									</span>
									<span className="text-xs text-[var(--ink-muted)] truncate">
										{item.serviceTitles.join(", ") || "Консультация"}
									</span>
									{item.labCostKop > 0 ? (
										<span className="inline-flex items-center gap-1 text-xs text-[var(--bad-fg)]">
											ЗТЛ:
											<DenteMoney
												kopecks={-item.labCostKop}
												size="xs"
												emphasize="debt"
											/>
										</span>
									) : null}
								</div>
								<div className="text-right shrink-0 flex flex-col items-end">
									<DenteMoney
										kopecks={item.doctorEarnedKop}
										size="xs"
										showSign
										emphasize="positive"
									/>
									<DenteMoney
										kopecks={item.grossRevenueKop}
										size="xs"
										emphasize="muted"
									/>
								</div>
							</div>
						))
					)}
				</div>
			) : null}
		</>
	);
};
