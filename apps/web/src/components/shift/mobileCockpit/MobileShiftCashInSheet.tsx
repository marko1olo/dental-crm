import React from "react";
import { Check, X } from "lucide-react";
import { money } from "../../../AppHelpers";
import { DenteButton, DenteSelect } from "../../ui";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";

export interface MobileShiftCashInSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly cashInAmount: number;
	readonly setCashInAmount: (val: number) => void;
	readonly cashInReason: string;
	readonly setCashInReason: (val: string) => void;
	readonly isSubmittingCashIn: boolean;
	readonly handleConfirmCashIn: () => void;
}

export const MobileShiftCashInSheet: React.FC<MobileShiftCashInSheetProps> = ({
	isOpen,
	onClose,
	cashInAmount,
	setCashInAmount,
	cashInReason,
	setCashInReason,
	isSubmittingCashIn,
	handleConfirmCashIn,
}) => {
	if (!isOpen) return null;

	return (
		<div className="mobile-shift-sheet-overlay" role="dialog" aria-modal="true" data-testid="sheet-cash-in">
			<div className="mobile-shift-sheet-backdrop" onClick={onClose} aria-hidden="true" />
			<div className="mobile-shift-sheet-container">
				<div className="mobile-shift-sheet-handle" />
				<div className="mobile-shift-sheet-header">
					<h3 className="mobile-shift-sheet-title">Внесение наличных (Размен)</h3>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-shift-sheet-close-btn"
						onClick={onClose}
						aria-label="Закрыть"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>

				<div className="mobile-shift-sheet-body">
					<p style={{ margin: 0, fontSize: "13px", color: "var(--muted)", lineHeight: 1.4 }}>
						Внесение разменного фонда в денежный ящик кассы перед началом приема.
					</p>

					<div>
						<span style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)", display: "block", marginBottom: "8px" }}>
							Быстрый выбор суммы:
						</span>
						<div className="mobile-shift-chip-row">
							{[1000, 3000, 5000, 10000].map((amt) => (
								<DenteButton
									key={amt}
									type="button"
									variant={cashInAmount === amt ? "secondary" : "ghost"}
									size="sm"
									className={`mobile-shift-chip ${cashInAmount === amt ? "active" : ""}`}
									onClick={() => setCashInAmount(amt)}
								>
									{money(amt)}
								</DenteButton>
							))}
						</div>
					</div>

					<StrictNumericDraftInput
						id="custom-cash-in-input"
						label="Сумма внесения в рублях:"
						mode="rubles"
						value={cashInAmount}
						onValidChange={setCashInAmount}
						placeholder="0"
						className="font-bold"
					/>

					<DenteSelect
						label="Основание внесения:"
						value={cashInReason}
						onChange={setCashInReason}
						options={[
							{
								value: "Разменная монета на начало смены",
								label: "Разменная монета на начало смены",
							},
							{
								value: "Пополнение кассового ящика",
								label: "Пополнение кассового ящика",
							},
							{
								value: "Возврат подотчетных сумм",
								label: "Возврат подотчетных сумм",
							},
						]}
					/>
				</div>

				<div className="mobile-shift-sheet-footer">
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						className="w-full"
						loading={isSubmittingCashIn}
						onClick={handleConfirmCashIn}
						aria-busy={isSubmittingCashIn}
						data-testid="btn-confirm-cash-in"
						leftIcon={<Check className="w-4 h-4 shrink-0" />}
					>
						<span>Внести {money(cashInAmount)} в кассу</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
