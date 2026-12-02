/**
 * ReconciliationModal.tsx — Модальное окно подтверждения сверки начислений с бухгалтерией.
 */

import React from "react";
import { FileSpreadsheet } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney, ResponsiveModalSurface } from "../../ui";
import type { EarningsDataState } from "./types.js";

export interface ReconciliationModalProps {
	readonly isOpen: boolean;
	readonly selectedDate: string;
	readonly data: EarningsDataState | null;
	readonly onClose: () => void;
	readonly onConfirm: () => void;
}

export const ReconciliationModal: React.FC<ReconciliationModalProps> = ({
	isOpen,
	selectedDate,
	data,
	onClose,
	onConfirm,
}) => {
	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Сверка сдельной оплаты"
			subtitle={`Смена ${selectedDate}`}
			size="sm"
			testId="dpr-reconciliation-modal"
			footer={
				<div className="flex items-center justify-end gap-3 w-full">
					<DenteButton variant="secondary" size="md" onClick={onClose} clinicalAutonomy>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						onClick={onConfirm}
						clinicalAutonomy
						data-testid="dpr-confirm-reconciliation-btn"
						leftIcon={<FileSpreadsheet className="w-4 h-4" />}
					>
						Подтвердить сверку
					</DenteButton>
				</div>
			}
		>
			<div className="text-sm leading-relaxed text-[var(--ink-muted)] space-y-3">
				<div>
					Зафиксировать расчет за смену{" "}
					<strong className="text-[var(--ink)]">{selectedDate}</strong>?
				</div>
				<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5">
					<div className="flex justify-between py-0.5">
						<span>Выручка:</span>
						<DenteMoney
							kopecks={rublesToKopecks(data?.summary.totalGrossRevenueRub ?? 0)}
							size="sm"
						/>
					</div>
					<div className="flex justify-between py-0.5">
						<span>Вычет ЗТЛ:</span>
						<span className="inline-flex items-center gap-0.5 text-[var(--danger)] font-semibold">
							<span>−</span>
							<DenteMoney
								kopecks={rublesToKopecks(data?.summary.totalLabDeductionsRub ?? 0)}
								size="sm"
								emphasize="debt"
							/>
						</span>
					</div>
					<div className="flex justify-between items-center py-1 text-base border-t border-[var(--line)] mt-1 pt-2">
						<span className="font-bold text-[var(--ink)]">К начислению:</span>
						<DenteMoney
							kopecks={rublesToKopecks(data?.summary.totalDoctorEarnedRub ?? 0)}
							size="md"
							emphasize="positive"
							className="font-extrabold text-[var(--primary)]"
						/>
					</div>
				</div>
				<p className="text-xs">
					Контрольная сумма передается в реестр начислений расчетного отдела.
					Никакие скрытые удержания без вашего ведома применены не будут.
				</p>
			</div>
		</ResponsiveModalSurface>
	);
};
