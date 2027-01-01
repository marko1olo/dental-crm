/**
 * apps/web/src/components/cashbox/studioModules/checkout/CheckoutSplitPaymentPanel.tsx
 *
 * Dedicated Combined Split Tender Panel for CashRegisterCheckoutSection.
 * BigInt exact kopeck balance checking without float drift (Mandates 8e, 8n, 8am, 8ap, 8bm).
 */

import React, { useState } from "react";
import { CreditCard, QrCode, Split, Banknote, Wallet, Gift, Sparkles } from "lucide-react";
import { majorToMinorUnits, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import {
	type CashChangeResult,
	formatMinorUnitsForInput,
	rubToKopecks,
} from "../../cashRegisterCatalogData.js";

type SplitAmountFieldKey =
	| "card"
	| "cash"
	| "sbp"
	| "deposit"
	| "certificate"
	| "bonus"
	| "cashReceived";

export interface CheckoutSplitPaymentPanelProps {
	readonly effectiveTotalKopecks: bigint;
	readonly isSplitBalanced: boolean;
	readonly splitDiffKopecks: bigint;
	readonly splitCardKopecks: bigint;
	readonly setSplitCardKopecks: (val: bigint) => void;
	readonly splitCashKopecks: bigint;
	readonly setSplitCashKopecks: (val: bigint) => void;
	readonly splitSbpKopecks: bigint;
	readonly setSplitSbpKopecks: (val: bigint) => void;
	readonly splitDepositKopecks: bigint;
	readonly setSplitDepositKopecks: (val: bigint) => void;
	readonly splitBonusKopecks?: bigint | undefined;
	readonly setSplitBonusKopecks?: ((val: bigint) => void) | undefined;
	readonly splitCertificateKopecks?: bigint | undefined;
	readonly setSplitCertificateKopecks?: ((val: bigint) => void) | undefined;
	readonly certificateNumber?: string | undefined;
	readonly setCertificateNumber?: ((val: string) => void) | undefined;
	readonly patientBonusPoints?: number | undefined;
	readonly splitCashReceivedKopecks: bigint;
	readonly setSplitCashReceivedKopecks: (val: bigint) => void;
	readonly splitCashChange: CashChangeResult | null;
	readonly handleBalanceSplit: (field: "cash" | "card" | "sbp" | "deposit" | "bonus" | "certificate") => void;
	readonly patientDepositKopecks?: bigint | undefined;
	readonly patientFamilyBalanceKopecks?: bigint | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CheckoutSplitPaymentPanel: React.FC<CheckoutSplitPaymentPanelProps> = ({
	effectiveTotalKopecks,
	isSplitBalanced,
	splitDiffKopecks,
	splitCardKopecks,
	setSplitCardKopecks,
	splitCashKopecks,
	setSplitCashKopecks,
	splitSbpKopecks,
	setSplitSbpKopecks,
	splitDepositKopecks,
	setSplitDepositKopecks,
	splitBonusKopecks = 0n,
	setSplitBonusKopecks,
	splitCertificateKopecks = 0n,
	setSplitCertificateKopecks,
	certificateNumber = "",
	setCertificateNumber,
	patientBonusPoints = 0,
	splitCashReceivedKopecks,
	setSplitCashReceivedKopecks,
	splitCashChange,
	handleBalanceSplit,
	patientDepositKopecks = 0n,
	patientFamilyBalanceKopecks = 0n,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const zeroLabel = formatMinorDisplayMoney(0n, { ...moneyOpts, trimWholeFraction: true });
	const invalidMoneyMsg =
		effectiveCurrency === "RUB"
			? "Введите сумму цифрами, например 1 500 или 1 500,50"
			: `Введите сумму цифрами, например ${inputMeta.example}`;
	const totalAvailableDepositKopecks = patientDepositKopecks + patientFamilyBalanceKopecks;
	const [draftInputs, setDraftInputs] = useState<Partial<Record<SplitAmountFieldKey, string>>>({});
	const [fieldErrors, setFieldErrors] = useState<Partial<Record<SplitAmountFieldKey, string>>>({});

	const clearAllDrafts = () => {
		setDraftInputs({});
		setFieldErrors({});
	};

	const clearFieldDraft = (field: SplitAmountFieldKey) => {
		setDraftInputs((prev) => {
			if (!(field in prev)) return prev;
			const next = { ...prev };
			delete next[field];
			return next;
		});
		setFieldErrors((prev) => {
			if (!(field in prev)) return prev;
			const next = { ...prev };
			delete next[field];
			return next;
		});
	};

	const handleAmountChange = (
		field: SplitAmountFieldKey,
		rawValue: string,
		onValidKopecks: (kopecks: bigint) => void,
	) => {
		const parsed = parseNonNegativeMajorDraft(rawValue, effectiveCurrency);
		if (parsed.kind === "empty") {
			clearFieldDraft(field);
			onValidKopecks(0n);
			return;
		}
		if (parsed.kind === "valid") {
			setDraftInputs((prev) => ({ ...prev, [field]: rawValue }));
			setFieldErrors((prev) => {
				if (!(field in prev)) return prev;
				const next = { ...prev };
				delete next[field];
				return next;
			});
			onValidKopecks(parsed.minorUnits);
			return;
		}
		setDraftInputs((prev) => ({ ...prev, [field]: rawValue }));
		setFieldErrors((prev) => ({ ...prev, [field]: invalidMoneyMsg }));
	};

	const splitCardDisplay = draftInputs.card ?? (splitCardKopecks > 0n ? formatMinorUnitsForInput(splitCardKopecks, effectiveCurrency) : "");
	const splitCashDisplay = draftInputs.cash ?? (splitCashKopecks > 0n ? formatMinorUnitsForInput(splitCashKopecks, effectiveCurrency) : "");
	const splitSbpDisplay = draftInputs.sbp ?? (splitSbpKopecks > 0n ? formatMinorUnitsForInput(splitSbpKopecks, effectiveCurrency) : "");
	const splitDepositDisplay = draftInputs.deposit ?? (splitDepositKopecks > 0n ? formatMinorUnitsForInput(splitDepositKopecks, effectiveCurrency) : "");
	const splitCertDisplay = draftInputs.certificate ?? (splitCertificateKopecks > 0n ? formatMinorUnitsForInput(splitCertificateKopecks, effectiveCurrency) : "");
	const splitBonusDisplay = draftInputs.bonus ?? (splitBonusKopecks > 0n ? formatMinorUnitsForInput(splitBonusKopecks, effectiveCurrency) : "");
	const splitCashReceivedDisplay = draftInputs.cashReceived ?? formatMinorUnitsForInput(splitCashReceivedKopecks, effectiveCurrency);

	return (
		<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3" data-testid="split-tender-panel">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<Split className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-bold text-[var(--ink)]">Комбинированная оплата (сплит)</span>
				</div>
				<span
					className={`dente-money text-xs font-sans tabular-nums font-semibold ${
						isSplitBalanced
							? "text-[var(--success-ink)] font-sans"
							: splitDiffKopecks > 0n
								? "text-[var(--warning-ink)]"
								: "text-[var(--danger-ink)]"
					}`}
					data-testid="split-balance-status"
				>
					{isSplitBalanced
						? "Сумма сходится точно ✓"
						: splitDiffKopecks > 0n
							? `Осталось распределить: ${formatMinorDisplayMoney(splitDiffKopecks, moneyOpts)}`
							: `Превышение: ${formatMinorDisplayMoney(-splitDiffKopecks, moneyOpts)}`}
				</span>
			</div>

			<div className="flex flex-wrap gap-1.5" data-testid="quick-presets-section">
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="btn-checkout-split-50-50"
					onClick={() => {
						clearAllDrafts();
						const halfKop = effectiveTotalKopecks / 2n;
						const restKop = effectiveTotalKopecks - halfKop;
						setSplitCardKopecks(halfKop);
						setSplitCashKopecks(restKop);
						setSplitCashReceivedKopecks(restKop);
						setSplitSbpKopecks(0n);
						setSplitDepositKopecks(0n);
						setSplitBonusKopecks?.(0n);
						setSplitCertificateKopecks?.(0n);
					}}
					className="dente-btn dente-btn-secondary px-2.5 text-xs font-semibold"
				>
					50% карта / 50% нал
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="btn-checkout-100-card"
					onClick={() => {
						clearAllDrafts();
						setSplitCardKopecks(effectiveTotalKopecks);
						setSplitCashKopecks(0n);
						setSplitSbpKopecks(0n);
						setSplitDepositKopecks(0n);
						setSplitBonusKopecks?.(0n);
						setSplitCertificateKopecks?.(0n);
					}}
					className="dente-btn dente-btn-secondary px-2.5 text-xs font-semibold"
				>
					100% карта
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="btn-checkout-100-cash"
					onClick={() => {
						clearAllDrafts();
						setSplitCashKopecks(effectiveTotalKopecks);
						setSplitCashReceivedKopecks(effectiveTotalKopecks);
						setSplitCardKopecks(0n);
						setSplitSbpKopecks(0n);
						setSplitDepositKopecks(0n);
						setSplitBonusKopecks?.(0n);
						setSplitCertificateKopecks?.(0n);
					}}
					className="dente-btn dente-btn-secondary px-2.5 text-xs font-semibold"
				>
					100% нал
				</DenteButton>
				<DenteButton
					variant="secondary"
					size="md"
					data-testid="btn-checkout-100-sbp"
					onClick={() => {
						clearAllDrafts();
						setSplitSbpKopecks(effectiveTotalKopecks);
						setSplitCardKopecks(0n);
						setSplitCashKopecks(0n);
						setSplitDepositKopecks(0n);
						setSplitBonusKopecks?.(0n);
						setSplitCertificateKopecks?.(0n);
					}}
					className="dente-btn dente-btn-secondary px-2.5 text-xs font-semibold"
				>
					100% СБП
				</DenteButton>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Карта (POS)</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								clearFieldDraft("card");
								handleBalanceSplit("card");
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							Остаток
						</DenteButton>
					</div>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-card"
						value={splitCardDisplay}
						error={fieldErrors.card}
						onChange={(e) => handleAmountChange("card", e.target.value, setSplitCardKopecks)}
						placeholder={zeroLabel}
						aria-label="Сумма оплаты картой"
						className="font-sans tabular-nums text-sm font-bold"
					/>
				</div>

				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<Banknote className="w-3.5 h-3.5 text-[var(--success-ink)] shrink-0" />
							<span>Наличные</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								clearFieldDraft("cash");
								clearFieldDraft("cashReceived");
								handleBalanceSplit("cash");
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							Остаток
						</DenteButton>
					</div>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-cash"
						value={splitCashDisplay}
						error={fieldErrors.cash}
						onChange={(e) =>
							handleAmountChange("cash", e.target.value, (nextKop) => {
								setSplitCashKopecks(nextKop);
								setSplitCashReceivedKopecks(nextKop);
								clearFieldDraft("cashReceived");
							})
						}
						placeholder={zeroLabel}
						aria-label="Сумма оплаты наличными"
						className="font-sans tabular-nums text-sm font-bold"
					/>
				</div>

				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<QrCode className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>СБП QR</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								clearFieldDraft("sbp");
								handleBalanceSplit("sbp");
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							Остаток
						</DenteButton>
					</div>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-sbp"
						value={splitSbpDisplay}
						error={fieldErrors.sbp}
						onChange={(e) => handleAmountChange("sbp", e.target.value, setSplitSbpKopecks)}
						placeholder={zeroLabel}
						aria-label="Сумма оплаты по СБП"
						className="font-sans tabular-nums text-sm font-bold"
					/>
				</div>

				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<Wallet className="w-3.5 h-3.5 text-[var(--warning-ink)] shrink-0" />
							<span>Аванс / Семья ({formatMinorDisplayMoney(totalAvailableDepositKopecks, moneyOpts)})</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								clearFieldDraft("deposit");
								const maxTargetKop = splitDepositKopecks + splitDiffKopecks;
								const cappedKop = totalAvailableDepositKopecks < maxTargetKop ? totalAvailableDepositKopecks : maxTargetKop;
								setSplitDepositKopecks(cappedKop > 0n ? cappedKop : 0n);
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							Макс
						</DenteButton>
					</div>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-deposit"
						value={splitDepositDisplay}
						error={fieldErrors.deposit}
						onChange={(e) => handleAmountChange("deposit", e.target.value, setSplitDepositKopecks)}
						placeholder={zeroLabel}
						aria-label="Сумма списания с депозита"
						className="font-sans tabular-nums text-sm font-bold"
					/>
				</div>

				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5" data-testid="split-row-certificate">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<Gift className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Сертификат</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="btn-split-balance-cert"
							onClick={() => {
								clearFieldDraft("certificate");
								handleBalanceSplit("certificate");
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							Остаток
						</DenteButton>
					</div>
					<div className="space-y-1.5">
						{setCertificateNumber && (
							<DenteInput
								type="text"
								data-testid="split-input-cert-number"
								value={certificateNumber || ""}
								onChange={(e) => setCertificateNumber(e.target.value)}
								placeholder="№ сертификата"
								aria-label="Номер сертификата"
								className="font-mono text-xs"
							/>
						)}
						<DenteInput
							type="text"
							inputMode={inputMeta.inputMode}
							data-testid="split-input-certificate"
							value={splitCertDisplay}
							error={fieldErrors.certificate}
							onChange={(e) =>
								handleAmountChange("certificate", e.target.value, (kop) => {
									setSplitCertificateKopecks?.(kop);
								})
							}
							placeholder={zeroLabel}
							aria-label="Сумма оплаты сертификатом"
							className="font-sans tabular-nums text-sm font-bold"
						/>
					</div>
				</div>

				<div className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-1.5" data-testid="split-row-bonus">
					<div className="flex items-center justify-between">
						<span className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Бонусы {patientBonusPoints > 0 ? `(${patientBonusPoints} б.)` : ""}</span>
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							data-testid="btn-split-balance-bonus"
							onClick={() => {
								clearFieldDraft("bonus");
								if (patientBonusPoints > 0) {
									const maxBonusKop =
										effectiveCurrency !== "RUB"
											? majorToMinorUnits(patientBonusPoints, effectiveCurrency)
											: rubToKopecks(patientBonusPoints);
									const targetKop = splitBonusKopecks + splitDiffKopecks;
									const capped = maxBonusKop < targetKop ? maxBonusKop : targetKop;
									setSplitBonusKopecks?.(capped > 0n ? capped : 0n);
								} else {
									handleBalanceSplit("bonus");
								}
							}}
							className="dente-btn dente-btn-secondary h-auto min-h-0 px-2 py-0.5 rounded text-xs font-medium bg-[var(--paper-soft)] hover:bg-[var(--line)]"
						>
							{patientBonusPoints > 0 ? "Макс" : "Остаток"}
						</DenteButton>
					</div>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-bonus"
						value={splitBonusDisplay}
						error={fieldErrors.bonus}
						onChange={(e) =>
							handleAmountChange("bonus", e.target.value, (kop) => {
								setSplitBonusKopecks?.(kop);
							})
						}
						placeholder={zeroLabel}
						aria-label="Сумма списания бонусами"
						className="font-sans tabular-nums text-sm font-bold"
					/>
				</div>
			</div>

			{splitCashKopecks > 0n && (
				<div className="pt-2 border-t border-[var(--line)] flex items-center gap-3">
					<span className="text-xs text-[var(--ink-muted)] shrink-0">Внесено наличными:</span>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						data-testid="split-input-cash-received"
						value={splitCashReceivedDisplay}
						error={fieldErrors.cashReceived}
						onChange={(e) => handleAmountChange("cashReceived", e.target.value, setSplitCashReceivedKopecks)}
						containerClassName="!w-28"
						aria-label="Внесено наличными при сплите"
						className="font-sans tabular-nums text-xs font-bold"
					/>
					{splitCashChange && (
						<span className="text-xs font-sans tabular-nums">
							{splitCashChange.isSurplus && (
								<span className="text-[var(--success-ink)] font-bold">
									Сдача: {splitCashChange.formattedChange}
								</span>
							)}
							{splitCashChange.isExact && <span className="text-[var(--ink-muted)] font-sans">Без сдачи ✓</span>}
							{splitCashChange.isShortage && (
								<span className="text-[var(--danger-ink)]">
									Не хватает: {splitCashChange.formattedShortage}
								</span>
							)}
						</span>
					)}
				</div>
			)}
		</div>
	);
};
