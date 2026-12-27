import React from "react";
import { Printer, X } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { useClinicLocale, type ShellTranslateFn } from "../../../i18n";
import { DenteButton, DenteRadioGroup } from "../../ui";

export type CashOutMode = "full" | "keep_float" | "z_only";

export interface MobileShiftCashOutSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly cashInDrawerRub: number | null | undefined;
	readonly cardSumRub: number | null | undefined;
	readonly sbpSumRub: number | null | undefined;
	readonly cashOutMode: CashOutMode;
	readonly setCashOutMode: (val: CashOutMode) => void;
	readonly isSubmittingCashOut: boolean;
	readonly handleConfirmCashOutAndZReport: () => void;
}

function buildScenarioOptions(
	t: ShellTranslateFn,
	fmtRub: (rub: number) => string,
): Array<{ mode: CashOutMode; title: string; desc: (cash: number | null) => string }> {
	return [
		{
			mode: "keep_float",
			title: t("nav.shiftMobileCashOutKeepFloatTitle", { amount: fmtRub(3000) }),
			desc: (c) =>
				c === null
					? t("nav.shiftMobileCashOutKeepFloatDescNull")
					: t("nav.shiftMobileCashOutKeepFloatDesc", { amount: fmtRub(Math.max(0, c - 3000)) }),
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
	setCashOutMode, isSubmittingCashOut, handleConfirmCashOutAndZReport,
}) => {
	const { t, formatMoney } = useClinicLocale();
	if (!isOpen) return null;
	const fmtRub = (rub: number) => formatMoney(rublesToKopecks(rub));
	const scenarioOptions = buildScenarioOptions(t, fmtRub);

	const knownCashRub =
		typeof cashInDrawerRub === "number" && Number.isFinite(cashInDrawerRub)
			? cashInDrawerRub
			: null;
	const knownCardRub =
		typeof cardSumRub === "number" && Number.isFinite(cardSumRub) ? cardSumRub : null;
	const knownSbpRub =
		typeof sbpSumRub === "number" && Number.isFinite(sbpSumRub) ? sbpSumRub : null;

	return (
		<div className="mobile-shift-sheet-overlay" role="dialog" aria-modal="true" data-testid="sheet-cash-out">
			<div className="mobile-shift-sheet-backdrop" onClick={onClose} aria-hidden="true" />
			<div className="mobile-shift-sheet-container">
				<div className="mobile-shift-sheet-handle" />
				<div className="mobile-shift-sheet-header">
					<h3 className="mobile-shift-sheet-title">{t("nav.shiftMobileCashOutTitle")}</h3>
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
					<div style={{ padding: "12px 14px", borderRadius: "12px", background: "var(--paper-soft)", border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
						<span style={{ fontSize: "13px", fontWeight: 600, color: "var(--muted)" }}>{t("nav.shiftMobileDrawerNowLabel")}</span>
						<strong style={{ fontSize: "17px", fontWeight: 800, color: "var(--ink)" }} data-testid="cash-out-drawer-balance">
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

					<div style={{ fontSize: "12px", color: "var(--muted)", padding: "8px 10px", borderRadius: "8px", background: "var(--paper-soft)", border: "1px solid var(--line-subtle)" }}>
						{t("nav.shiftMobileAcquiringCheck", {
							card: knownCardRub !== null ? fmtRub(knownCardRub) : "—",
							sbp: knownSbpRub !== null ? fmtRub(knownSbpRub) : "—",
						})}
					</div>
				</div>

				<div className="mobile-shift-sheet-footer">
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
				</div>
			</div>
		</div>
	);
};
