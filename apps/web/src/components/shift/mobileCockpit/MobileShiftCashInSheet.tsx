import React from "react";
import { Check } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale } from "../../../i18n";
import { DenteButton, DenteSelect, ResponsiveModalSurface } from "../../ui";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";
import { getCashInQuickPresets } from "./mobileShiftRbac";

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
	const { t, formatMoney, currencyCode } = useClinicLocale();
	if (!isOpen) return null;
	const fmt = (rub: number) => formatMoney(rublesToKopecks(rub));
	const quickPresets = getCashInQuickPresets(currencyCode);
	const handleSafeClose = () => {
		if (!isSubmittingCashIn) onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSafeClose}
			title={t("nav.shiftMobileCashInTitle")}
			size="sm"
			mobilePresentation="bottom-sheet"
			initialFocus="surface"
			closeOnBackdrop={!isSubmittingCashIn}
			testId="sheet-cash-in"
			footer={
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
			}
		>
			<div className="flex flex-col gap-4">
				<p className="m-0 text-[13px] text-[var(--muted)] leading-snug">
					{t("nav.shiftMobileCashInDesc")}
				</p>

				{quickPresets.length > 0 ? (
					<div>
						<span className="block text-xs font-bold text-[var(--ink)] mb-2">
							{t("nav.shiftMobileQuickAmountLabel")}
						</span>
						<div className="mobile-shift-chip-row">
							{quickPresets.map((amt) => (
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
				) : (
					<p className="m-0 text-xs text-[var(--muted)]">
						Введите сумму внесения вручную в валюте клиники ({currencyCode}).
					</p>
				)}

				<StrictNumericDraftInput
					id="custom-cash-in-input"
					label={t("nav.shiftMobileCashInAmountLabel")}
					mode="rubles"
					currencyCode={currencyCode}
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
		</ResponsiveModalSurface>
	);
};
