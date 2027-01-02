import React from "react";
import { Printer } from "lucide-react";
import { kopecksSub, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { useClinicLocale, type ShellTranslateFn } from "../../../i18n";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";
import { DenteButton, DenteRadioGroup, ResponsiveModalSurface } from "../../ui";

export type CashOutMode = "full" | "keep_float" | "z_only";

export interface MobileShiftCashOutSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly cashInDrawerRub: number | null | undefined;
	readonly cardSumRub: number | null | undefined;
	readonly sbpSumRub: number | null | undefined;
	readonly cashOutMode: CashOutMode;
	readonly setCashOutMode: (val: CashOutMode) => void;
	readonly keepFloatAmount?: number | undefined;
	readonly setKeepFloatAmount?: ((val: number) => void) | undefined;
	readonly isSubmittingCashOut: boolean;
	readonly handleConfirmCashOutAndZReport: () => void;
}

function buildScenarioOptions(
	t: ShellTranslateFn,
	fmtRub: (rub: number) => string,
	keepFloatAmount: number,
): Array<{ mode: CashOutMode; title: string; desc: (cash: number | null) => string }> {
	const safeFloat = Number.isFinite(keepFloatAmount) && keepFloatAmount > 0 ? keepFloatAmount : 0;
	return [
		{
			mode: "keep_float",
			title:
				safeFloat > 0
					? t("nav.shiftMobileCashOutKeepFloatTitle", { amount: fmtRub(safeFloat) })
					: "Оставить размен в кассе, остальное изъять",
			desc: (c) =>
				c === null
					? t("nav.shiftMobileCashOutKeepFloatDescNull")
					: safeFloat > 0
						? t("nav.shiftMobileCashOutKeepFloatDesc", {
								amount: fmtRub(
									kopecksToRubles(
										Math.max(0, kopecksSub(rublesToKopecks(c), rublesToKopecks(safeFloat))),
									),
								),
							})
						: "Укажите сумму размена, чтобы рассчитать изъятие",
		},
		{
			mode: "full",
			title: t("nav.shiftMobileCashOutFullTitle"),
			desc: (c) =>
				c === null
					? t("nav.shiftMobileCashOutFullDescNull")
					: t("nav.shiftMobileCashOutFullDesc", { amount: fmtRub(c) }),
		},
		{
			mode: "z_only",
			title: t("nav.shiftMobileCashOutZOnlyTitle"),
			desc: () => t("nav.shiftMobileCashOutZOnlyDesc"),
		},
	];
}

export const MobileShiftCashOutSheet: React.FC<MobileShiftCashOutSheetProps> = ({
	isOpen, onClose, cashInDrawerRub, cardSumRub, sbpSumRub, cashOutMode,
	setCashOutMode, keepFloatAmount = 0, setKeepFloatAmount, isSubmittingCashOut,
	handleConfirmCashOutAndZReport,
}) => {
	const { t, formatMoney, currencyCode } = useClinicLocale();
	if (!isOpen) return null;
	const fmtRub = (rub: number) => formatMoney(rublesToKopecks(rub));
	const scenarioOptions = buildScenarioOptions(t, fmtRub, keepFloatAmount);

	const knownCashRub =
		typeof cashInDrawerRub === "number" && Number.isFinite(cashInDrawerRub)
			? cashInDrawerRub
			: null;
	const knownCardRub =
		typeof cardSumRub === "number" && Number.isFinite(cardSumRub) ? cardSumRub : null;
	const knownSbpRub =
		typeof sbpSumRub === "number" && Number.isFinite(sbpSumRub) ? sbpSumRub : null;
	const handleSafeClose = () => {
		if (!isSubmittingCashOut) onClose();
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSafeClose}
			title={t("nav.shiftMobileCashOutTitle")}
			size="sm"
			mobilePresentation="bottom-sheet"
			initialFocus="surface"
			closeOnBackdrop={!isSubmittingCashOut}
			testId="sheet-cash-out"
			footer={
				<DenteButton
					type="button"
					variant="primary"
					size="lg"
					className="w-full"
					loading={isSubmittingCashOut}
					onClick={handleConfirmCashOutAndZReport}
					aria-busy={isSubmittingCashOut}
					data-testid="btn-confirm-cash-out-z"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
				>
					<span>{t("nav.shiftMobileCashOutSubmit")}</span>
				</DenteButton>
			}
		>
			<div className="flex flex-col gap-4">
				<div className="px-3.5 py-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-3">
					<span className="text-[13px] font-semibold text-[var(--muted)]">{t("nav.shiftMobileDrawerNowLabel")}</span>
					<strong className="dente-money font-sans tabular-nums text-[17px] font-extrabold text-[var(--ink)]" data-testid="cash-out-drawer-balance">
						<bdi dir="ltr">{knownCashRub !== null ? fmtRub(knownCashRub) : "—"}</bdi>
					</strong>
				</div>

				<DenteRadioGroup
					variant="card"
					name="cashOutMode"
					label={t("nav.shiftMobileCloseScenarioLabel")}
					value={cashOutMode}
					onChange={setCashOutMode}
					options={scenarioOptions.map((opt) => ({
						value: opt.mode,
						label: opt.title,
						description: opt.desc(knownCashRub),
					}))}
				/>

				{cashOutMode === "keep_float" && setKeepFloatAmount ? (
					<StrictNumericDraftInput
						id="cash-out-float-input"
						label="Сумма размена, которую оставить в кассе"
						mode="rubles"
						currencyCode={currencyCode}
						value={keepFloatAmount}
						onValidChange={setKeepFloatAmount}
						placeholder="0"
						className="font-bold"
					/>
				) : null}

				<div className="text-xs text-[var(--muted)] px-2.5 py-2 rounded-lg bg-[var(--paper-soft)] border border-[var(--line-subtle,var(--line))]">
					{t("nav.shiftMobileAcquiringCheck", {
						card: knownCardRub !== null ? fmtRub(knownCardRub) : "—",
						sbp: knownSbpRub !== null ? fmtRub(knownSbpRub) : "—",
					})}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
