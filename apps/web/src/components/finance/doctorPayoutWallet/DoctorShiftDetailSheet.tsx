/**
 * DoctorShiftDetailSheet.tsx — iOS Bottom Sheet детализации смены и услуг врача.
 */

import React from "react";
import {
	basisPointsFromPercent,
	kopecksToRubles,
	multiplyKopecksFractional,
	percentageOfKopecks,
	rublesToKopecks,
} from "@dental/shared/money";
import { Package, X } from "lucide-react";
import { DenteButton, DenteMoney } from "../../ui";
import type { DoctorPayoutRow, ShiftSummaryItem } from "./types.js";

export interface DoctorShiftDetailSheetProps {
	readonly activeShift: ShiftSummaryItem;
	readonly currentDoctor: DoctorPayoutRow;
	readonly onClose: () => void;
}

export function DoctorShiftDetailSheet({
	activeShift,
	currentDoctor,
	onClose,
}: DoctorShiftDetailSheetProps) {
	return (
		<div
			className="doctor-wallet-sheet-backdrop"
			onClick={onClose}
			role="dialog"
			aria-modal="true"
			aria-label={`Детализация смены ${activeShift.formattedDate}`}
		>
			<div className="doctor-wallet-sheet-surface" onClick={(e) => e.stopPropagation()}>
				<div className="doctor-wallet-sheet-handle-wrap">
					<div className="doctor-wallet-sheet-handle" />
				</div>

				<div className="doctor-wallet-sheet-header">
					<h3 className="doctor-wallet-sheet-title">Смена {activeShift.formattedDate}</h3>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						aria-label="Закрыть детализацию смены"
						className="w-9 px-0"
						leftIcon={<X className="w-5 h-5" />}
					/>
				</div>

				<div className="doctor-wallet-sheet-summary-badge">
					<div className="doctor-wallet-sheet-summary-item">
						<span className="doctor-wallet-sheet-summary-lbl">Пациенты</span>
						<span className="doctor-wallet-sheet-summary-val">{activeShift.patientCount}</span>
					</div>
					<div className="doctor-wallet-sheet-summary-item">
						<span className="doctor-wallet-sheet-summary-lbl">Касса смены</span>
						<span className="doctor-wallet-sheet-summary-val">
							<DenteMoney kopecks={rublesToKopecks(activeShift.shiftRevenueRub)} showKopecks size="sm" align="left" />
						</span>
					</div>
					<div className="doctor-wallet-sheet-summary-item">
						<span className="doctor-wallet-sheet-summary-lbl">К начислению</span>
						<span className="doctor-wallet-sheet-summary-val">
							<DenteMoney kopecks={rublesToKopecks(activeShift.shiftEarnedRub)} showKopecks size="sm" align="left" />
						</span>
					</div>
				</div>

				<div className="doctor-wallet-sheet-scroll">
					{activeShift.visits.map((v) => {
						const commBasisPoints = basisPointsFromPercent(currentDoctor.commissionPct ?? 0);
						const visitMatRub =
							v.materialsCostRub ??
							(Array.isArray(v.materials)
								? v.materials.reduce(
										(acc, m) =>
											!m.isOverheadConsumable && !m.coveredByClinic
												? acc + (m.totalCostRub || 0)
												: acc,
										0,
									)
								: 0);
						const visitLabRub = v.labCostRub ?? 0;
						const netVisitRub = v.netRevenueRub ?? Math.max(0, v.revenueRub - visitMatRub - visitLabRub);
						const visitEarned =
							v.earnedRub ??
							kopecksToRubles(percentageOfKopecks(rublesToKopecks(netVisitRub), commBasisPoints));
						return (
							<div key={v.visitId} className="doctor-wallet-visit-item">
								<div className="doctor-wallet-visit-top">
									<div>
										<h5 className="doctor-wallet-visit-patient">{v.patientName}</h5>
										<span className="doctor-wallet-visit-cardno">Карта № {v.medicalCardNumber}</span>
									</div>
									<div className="text-right">
										<div className="doctor-wallet-visit-revenue">
											<DenteMoney kopecks={rublesToKopecks(v.revenueRub)} showKopecks size="xs" />
										</div>
										<div className="doctor-wallet-visit-earned inline-flex items-center gap-0.5">
											<span>+</span>
											<DenteMoney
												kopecks={rublesToKopecks(visitEarned)}
												showKopecks
												size="xs"
												emphasize="positive"
												className="text-[var(--primary-text)]"
											/>
										</div>
									</div>
								</div>

								{v.services.map((srv) => (
									<div key={srv.id} className="doctor-wallet-service-row">
										<div className="doctor-wallet-service-name">
											{srv.toothCode && <span className="doctor-wallet-tooth-badge">{srv.toothCode}</span>}
											{srv.order804nCode && (
												<span className="doctor-wallet-service-code">{srv.order804nCode}</span>
											)}
											<span>{srv.title}</span>
										</div>
										<span className="doctor-wallet-service-price">
											<DenteMoney
												kopecks={multiplyKopecksFractional(
													rublesToKopecks(srv.priceRub),
													Number.isFinite(srv.quantity) && srv.quantity > 0 ? srv.quantity : 0,
												)}
												showKopecks
												size="xs"
											/>
										</span>
									</div>
								))}

								{v.materials && v.materials.length > 0 && (
									<div className="doctor-wallet-service-row">
										<div className="doctor-wallet-service-name">
											<Package size={12} />
											<span>Материалы ({v.materials.length})</span>
										</div>
										<span className="doctor-wallet-service-price inline-flex items-center gap-0.5">
											<span>−</span>
											<DenteMoney
												kopecks={rublesToKopecks(
													v.materials.reduce(
														(acc, m) =>
															!m.isOverheadConsumable && !m.coveredByClinic
																? acc + (m.totalCostRub || 0)
																: acc,
														0,
													),
												)}
												showKopecks
												size="xs"
											/>
										</span>
									</div>
								)}

								{visitLabRub > 0 && (
									<div className="doctor-wallet-service-row">
										<div className="doctor-wallet-service-name">
											<span>ЗТЛ лаборатория</span>
										</div>
										<span className="doctor-wallet-service-price inline-flex items-center gap-0.5">
											<span>−</span>
											<DenteMoney kopecks={rublesToKopecks(visitLabRub)} showKopecks size="xs" />
										</span>
									</div>
								)}
							</div>
						);
					})}
				</div>

				<div className="doctor-wallet-sheet-footer">
					<DenteButton variant="primary" size="lg" fullWidth onClick={onClose} clinicalAutonomy>
						Закрыть детализацию
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
