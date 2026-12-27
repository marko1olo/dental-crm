import React from "react";
import { Check, X } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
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
	const { t, formatMoney } = useClinicLocale();
	if (!isOpen) return null;
	const fmt = (rub: number) => formatMoney(rublesToKopecks(rub));

	return (
		<div className="mobile-shift-sheet-overlay" role="dialog" aria-modal="true" data-testid="sheet-cash-in">
			<div className="mobile-shift-sheet-backdrop" onClick={onClose} aria-hidden="true" />
			<div className="mobile-shift-sheet-container">
				<div className="mobile-shift-sheet-handle" />
				<div className="mobile-shift-sheet-header">
					<h3 className="mobile-shift-sheet-title">{t("nav.shiftMobileCashInTitle")}</h3>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						className="mobile-shift-sheet-close-btn"
						onClick={onClose}
						aria-label={t("nav.shiftMobileCloseAria")}
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>

				<div className="mobile-shift-sheet-body">
					<p style={{ margin: 0, fontSize: "13px", color: "var(--muted)", lineHeight: 1.4 }}>
						{t("nav.shiftMobileCashInDesc")}
					</p>

					<div>
						<span style={{ fontSize: "12px", fontWeight: 700, color: "var(--ink)", display: "block", marginBottom: "8px" }}>
							{t("nav.shiftMobileQuickAmountLabel")}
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
									<bdi dir="ltr">{fmt(amt)}</bdi>
								</DenteButton>
							))}
						</div>
					</div>

					<StrictNumericDraftInput
						id="custom-cash-in-input"
						label={t("nav.shiftMobileCashInAmountLabel")}
						mode="rubles"
						value={cashInAmount}
						onValidChange={setCashInAmount}
						placeholder="0"
						className="font-bold"
					/>

					<DenteSelect
						label={t("nav.shiftMobileCashInReasonLabel")}
						value={cashInReason}
						onChange={setCashInReason}
						options={[
							{
								value: t("nav.shiftMobileCashInReasonFloat"),
								label: t("nav.shiftMobileCashInReasonFloat"),
							},
							{
								value: t("nav.shiftMobileCashInReasonTopUp"),
								label: t("nav.shiftMobileCashInReasonTopUp"),
							},
							{
								value: t("nav.shiftMobileCashInReasonReturn"),
								label: t("nav.shiftMobileCashInReasonReturn"),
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
						<span>{t("nav.shiftMobileCashInSubmit", { amount: fmt(cashInAmount) })}</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
