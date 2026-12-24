import React from "react";
import { Printer, X } from "lucide-react";
import { money } from "../../../AppHelpers";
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

const scenarioOptions: Array<{ mode: CashOutMode; title: string; desc: (cash: number | null) => string }> = [
	{
		mode: "keep_float",
		title: "Оставить размен 3 000 ₽, остальное изъять",
		desc: (c) => (c === null ? "Сумма изъятия уточнится после сверки ящика кассы" : `Инкассировать ${money(Math.max(0, c - 3000))} в сейф клиники`),
	},
	{
		mode: "full",
		title: "Полная инкассация (изъять 100% наличности)",
		desc: (c) => (c === null ? "Инкассировать весь фактический остаток наличных" : `Инкассировать всю сумму ${money(c)}`),
	},
	{ mode: "z_only", title: "Только Z-отчёт без изъятия наличных", desc: () => "Закрытие смены на кассе без оформления расходного ордера" },
];

export const MobileShiftCashOutSheet: React.FC<MobileShiftCashOutSheetProps> = ({
	isOpen, onClose, cashInDrawerRub, cardSumRub, sbpSumRub, cashOutMode,
	setCashOutMode, isSubmittingCashOut, handleConfirmCashOutAndZReport,
}) => {
	if (!isOpen) return null;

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
					<h3 className="mobile-shift-sheet-title">Инкассация и Z-отчёт</h3>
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
					<div style={{ padding: "12px 14px", borderRadius: "12px", background: "var(--paper-soft)", border: "1px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
						<span style={{ fontSize: "13px", fontWeight: 600, color: "var(--muted)" }}>Наличных в ящике сейчас:</span>
						<strong style={{ fontSize: "17px", fontWeight: 800, color: "var(--ink)" }} data-testid="cash-out-drawer-balance">
							{knownCashRub !== null ? money(knownCashRub) : "—"}
						</strong>
					</div>

					<DenteRadioGroup
						variant="card"
						name="cashOutMode"
						label="Сценарий закрытия смены:"
						value={cashOutMode}
						onChange={setCashOutMode}
						options={scenarioOptions.map((opt) => ({
							value: opt.mode,
							label: opt.title,
							description: opt.desc(knownCashRub),
						}))}
					/>

					<div style={{ fontSize: "12px", color: "var(--muted)", padding: "8px 10px", borderRadius: "8px", background: "var(--paper-soft)", border: "1px solid var(--line-subtle)" }}>
						Сверка эквайринга: Терминал {knownCardRub !== null ? money(knownCardRub) : "—"} · СБП {knownSbpRub !== null ? money(knownSbpRub) : "—"}.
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
						<span>Снять Z-отчет и закрыть смену</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
