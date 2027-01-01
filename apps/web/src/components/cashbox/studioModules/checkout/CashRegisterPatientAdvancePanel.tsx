/**
 * apps/web/src/components/cashbox/studioModules/checkout/CashRegisterPatientAdvancePanel.tsx
 *
 * Compact in-cashbox patient advance credit/debit, family wallet summary,
 * and non-blocking plan-to-invoice validation panel.
 * Strictly inside components/cashbox/** (never touches PatientFamilyAndInsuranceWidget).
 * Mandate 8bm: integer minor units only (formatMinorDisplayMoney, parseNonNegativeMajorDraft).
 * Mandate 8e: plan validation is purely advisory and never disables checkout CTA.
 */

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Users, Wallet } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import { requireSafeKopecksNumber } from "../../../../utils/strictNumberParsing.js";
import {
	creditPatientAdvanceApi,
	debitPatientAdvanceApi,
	fetchFamilyGroupByIdApi,
	validateInvoicePlanApi,
	type CreditAdvancePaymentMethod,
} from "../../../../services/cashboxApi.js";
import { isPlainRecord } from "../../../../lib/apiResponseHandler.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";

export interface CashRegisterPatientAdvancePanelProps {
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorFullName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly serviceTitle?: string | undefined;
	readonly effectiveTotalKopecks: bigint;
	readonly patientDepositKopecks: bigint;
	readonly patientFamilyBalanceKopecks: bigint;
	readonly pastDebtKopecks?: bigint | undefined;
	readonly familyGroupId?: string | null | undefined;
	readonly familyGroupName?: string | null | undefined;
	readonly onRefreshBalance?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
	readonly embedded?: boolean | undefined;
	readonly showPastDebtBadge?: boolean | undefined;
	readonly showZeroBalanceRow?: boolean | undefined;
}

interface FamilyGroupSummary {
	readonly name: string;
	readonly membersCount: number;
}

function parseRublesToPositiveKopecks(
	raw: string,
	currencyCode?: WorldCurrencyCode | undefined,
): number {
	const parsed = parseNonNegativeMajorDraft(raw, currencyCode);
	if (parsed.kind !== "valid" || parsed.minorUnits <= 0n) return 0;
	return requireSafeKopecksNumber(parsed.minorUnits, "amountKopecks");
}

function readRecordString(obj: Record<string, unknown>, key: string): string | undefined {
	const val = obj[key];
	return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

export const CashRegisterPatientAdvancePanel: React.FC<CashRegisterPatientAdvancePanelProps> = ({
	patientId,
	patientName,
	doctorFullName,
	visitId,
	invoiceId,
	serviceTitle,
	effectiveTotalKopecks,
	patientDepositKopecks,
	patientFamilyBalanceKopecks,
	pastDebtKopecks = 0n,
	familyGroupId,
	familyGroupName,
	onRefreshBalance,
	currencyCode,
	locale,
	embedded = false,
	showPastDebtBadge = true,
	showZeroBalanceRow = true,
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
		trimWholeFraction: true,
	};
	const zeroLabel = formatMinorDisplayMoney(0n, moneyOpts);
	const [isAdvanceOpen, setIsAdvanceOpen] = useState(false);
	const [advanceMode, setAdvanceMode] = useState<"credit" | "debit">("credit");
	const [advanceAmountRub, setAdvanceAmountRub] = useState("");
	const [advanceMethod, setAdvanceMethod] = useState<CreditAdvancePaymentMethod>("card");
	const [advanceNote, setAdvanceNote] = useState("");
	const [isBusyAdvance, setIsBusyAdvance] = useState(false);
	const [advanceError, setAdvanceError] = useState<string | null>(null);

	const [familySummary, setFamilySummary] = useState<FamilyGroupSummary | null>(null);
	const [isValidatingPlan, setIsValidatingPlan] = useState(false);
	const [planValidationBanner, setPlanValidationBanner] = useState<{
		readonly tone: "info" | "warning";
		readonly message: string;
	} | null>(null);

	const hasRealPatient = Boolean(patientId && patientId !== "pat-walkin");

	useEffect(() => {
		setIsAdvanceOpen(false);
		setAdvanceMode("credit");
		setAdvanceAmountRub("");
		setAdvanceMethod("card");
		setAdvanceNote("");
		setAdvanceError(null);
		setPlanValidationBanner(null);
	}, [patientId, invoiceId]);

	useEffect(() => {
		if (!familyGroupId || typeof fetch !== "function") {
			setFamilySummary(null);
			return;
		}
		const controller = new AbortController();
		void fetchFamilyGroupByIdApi(familyGroupId, { signal: controller.signal })
			.then((raw) => {
				if (controller.signal.aborted) return;
				const groupObj = isPlainRecord(raw.familyGroup)
					? raw.familyGroup
					: isPlainRecord(raw.group)
						? raw.group
						: raw;
				const resolvedName =
					readRecordString(groupObj, "name") ?? familyGroupName ?? "Семейный счёт";
				const members = Array.isArray(raw.members)
					? raw.members.length
					: Array.isArray(groupObj.members)
						? groupObj.members.length
						: 0;
				setFamilySummary({ name: resolvedName, membersCount: members });
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[CashRegisterPatientAdvancePanel] Не удалось загрузить состав семейного счёта", err, {
					module: "Cashbox",
				});
			});
		return () => controller.abort();
	}, [familyGroupId, familyGroupName]);

	const handleSubmitAdvance = useCallback(async () => {
		if (!patientId || !hasRealPatient) return;
		setAdvanceError(null);
		const amountKopecks = parseRublesToPositiveKopecks(advanceAmountRub, effectiveCurrency);
		if (amountKopecks <= 0) {
			setAdvanceError(`Укажите сумму операции больше ${zeroLabel}.`);
			return;
		}
		setIsBusyAdvance(true);
		try {
			const trimmedNote = advanceNote.trim();
			if (advanceMode === "credit") {
				await creditPatientAdvanceApi(patientId, {
					amountKopecks,
					method: advanceMethod,
					...(trimmedNote ? { notes: trimmedNote } : {}),
				});
				showToast(`Аванс пополнен на ${formatMinorDisplayMoney(amountKopecks, moneyOpts)}`, "success");
			} else {
				await debitPatientAdvanceApi(patientId, {
					amountKopecks,
					...(visitId ? { visitId } : {}),
					...(invoiceId ? { invoiceId } : {}),
					allowFamilyFallback: patientFamilyBalanceKopecks > 0n,
					...(trimmedNote ? { notes: trimmedNote } : {}),
				});
				showToast(`С аванса списано ${formatMinorDisplayMoney(amountKopecks, moneyOpts)}`, "success");
			}
			setAdvanceAmountRub("");
			setAdvanceNote("");
			onRefreshBalance?.();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось обновить аванс пациента. Повторите попытку.";
			setAdvanceError(msg);
			showToast(msg, "error");
		} finally {
			setIsBusyAdvance(false);
		}
	}, [
		patientId,
		hasRealPatient,
		advanceAmountRub,
		advanceNote,
		advanceMode,
		advanceMethod,
		visitId,
		invoiceId,
		patientFamilyBalanceKopecks,
		onRefreshBalance,
		effectiveCurrency,
		moneyOpts,
		zeroLabel,
	]);

	const handleValidateAgainstPlan = useCallback(async () => {
		if (!patientId || !hasRealPatient) return;
		setIsValidatingPlan(true);
		try {
			const result = await validateInvoicePlanApi({
				planId: invoiceId || `plan-check-${patientId}`,
				patientId,
				...(patientName ? { patientName } : {}),
				...(doctorFullName ? { doctorFullName } : {}),
				planCreatedAtIso: new Date().toISOString(),
				isDoctorAutonomy: true,
				items: [
					{
						itemId: invoiceId || "checkout-line-1",
						code804n: "A01.07.001",
						nameRu: serviceTitle || "Стоматологические услуги",
						quantity: 1,
						planUnitPriceKopecks: Number(effectiveTotalKopecks),
					},
				],
			});
			const warnings = Array.isArray(result.warnings) ? result.warnings : [];
			const discrepancies = Array.isArray(result.discrepancies) ? result.discrepancies : [];
			const issueCount = warnings.length + discrepancies.length;
			if (issueCount > 0) {
				setPlanValidationBanner({
					tone: "warning",
					message: `Сверка с планом: найдено расхождений — ${issueCount}. Вы всё равно можете принять оплату.`,
				});
			} else {
				setPlanValidationBanner({
					tone: "info",
					message: "Счёт совпадает с актуальным прайсом и планом лечения.",
				});
			}
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось сверить счёт с планом лечения.";
			setPlanValidationBanner({
				tone: "info",
				message: `${msg} Оплату можно продолжить без ожидания.`,
			});
		} finally {
			setIsValidatingPlan(false);
		}
	}, [patientId, hasRealPatient, invoiceId, patientName, doctorFullName, serviceTitle, effectiveTotalKopecks]);

	if (!hasRealPatient) return null;

	const hasAnyBalance =
		patientDepositKopecks > 0n || patientFamilyBalanceKopecks > 0n || Boolean(familySummary);
	const showBalanceText = hasAnyBalance || showZeroBalanceRow;
	const advanceToggleLabel = isAdvanceOpen
		? "Скрыть"
		: hasAnyBalance
			? "Операции"
			: "Пополнить аванс";

	return (
		<div
			className={
				embedded
					? "pt-2.5 border-t border-[var(--line-subtle)] space-y-2 text-xs"
					: "py-1.5 px-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] space-y-2 text-xs"
			}
			data-testid="cashbox-patient-advance-panel"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					{showBalanceText && (
						<span className="inline-flex items-center gap-1 font-semibold text-[var(--ink)]">
							<Wallet className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
							<span>Аванс:</span>
							<span
								className={`dente-money font-sans tabular-nums ${
									patientDepositKopecks > 0n ? "text-[var(--ink)]" : "text-[var(--ink-muted)]"
								}`}
							>
								{formatMinorDisplayMoney(patientDepositKopecks, moneyOpts)}
							</span>
						</span>
					)}
					{showPastDebtBadge && pastDebtKopecks > 0n && (
						<span
							className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--danger-soft)] border border-[var(--danger-line)]/40 text-[var(--danger-ink)] font-semibold"
							data-testid="cashbox-past-debt-badge"
						>
							<span>Долг:</span>
							<span className="dente-money font-sans tabular-nums">
								{formatMinorDisplayMoney(pastDebtKopecks, moneyOpts)}
							</span>
						</span>
					)}
					{(patientFamilyBalanceKopecks > 0n || familySummary) && (
						<span className="inline-flex items-center gap-1 text-[var(--ink-muted)]" data-testid="cashbox-family-group-summary">
							<Users className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
							<span>{familySummary?.name || familyGroupName || "Семейный счёт"}:</span>
							<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
								{formatMinorDisplayMoney(patientFamilyBalanceKopecks, moneyOpts)}
							</span>
							{familySummary && familySummary.membersCount > 0 && (
								<span>({familySummary.membersCount} чел.)</span>
							)}
						</span>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={isValidatingPlan}
						onClick={() => void handleValidateAgainstPlan()}
						data-testid="btn-validate-invoice-plan"
						className="max-[769px]:min-h-[44px] max-[769px]:h-11"
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
					>
						Сверить с планом
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsAdvanceOpen((prev) => !prev)}
						data-testid="btn-toggle-patient-advance"
						className="max-[769px]:min-h-[44px] max-[769px]:h-11"
						rightIcon={isAdvanceOpen ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
					>
						{advanceToggleLabel}
					</DenteButton>
				</div>
			</div>

			{planValidationBanner && (
				<DenteStatusBanner
					tone={planValidationBanner.tone}
					message={planValidationBanner.message}
					actionLabel="Скрыть"
					onAction={() => setPlanValidationBanner(null)}
				/>
			)}

			{isAdvanceOpen && (
				<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2" data-testid="cashbox-advance-editor">
					{advanceError && (
						<DenteStatusBanner
							tone="warning"
							message={advanceError}
							actionLabel="Скрыть"
							onAction={() => setAdvanceError(null)}
						/>
					)}
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						<DenteSelect
							ariaLabel="Действие с авансом"
							testId="select-cashbox-advance-mode"
							value={advanceMode}
							onChange={(val) => {
								if (val === "credit" || val === "debit") setAdvanceMode(val);
							}}
							options={[
								{ value: "credit", label: "Пополнить аванс" },
								{ value: "debit", label: "Списать с аванса" },
							]}
						/>
						<DenteInput
							type="number"
							min="0"
							step={inputMeta.step}
							inputMode={inputMeta.inputMode}
							value={advanceAmountRub}
							onChange={(e) => setAdvanceAmountRub(e.target.value)}
							placeholder={`Сумма, ${inputMeta.symbol}`}
							aria-label={`Сумма операции с авансом (${inputMeta.symbol})`}
							data-testid="input-cashbox-advance-amount"
							className="font-sans tabular-nums text-xs"
						/>
						{advanceMode === "credit" ? (
							<DenteSelect
								ariaLabel="Способ пополнения аванса"
								testId="select-cashbox-advance-method"
								value={advanceMethod}
								onChange={(val) => {
									if (val === "cash" || val === "card" || val === "sbp" || val === "bank_transfer") {
										setAdvanceMethod(val);
									}
								}}
								options={[
									{ value: "card", label: "Карта" },
									{ value: "cash", label: "Наличные" },
									{ value: "sbp", label: "СБП" },
									{ value: "bank_transfer", label: "Безналичный перевод" },
								]}
							/>
						) : (
							<DenteInput
								type="text"
								value={advanceNote}
								onChange={(e) => setAdvanceNote(e.target.value)}
								placeholder="Комментарий (необязательно)"
								aria-label="Комментарий к списанию аванса"
								data-testid="input-cashbox-advance-note"
								className="text-xs"
							/>
						)}
					</div>
					<div className="flex flex-wrap items-center justify-between gap-2">
						{advanceMode === "credit" ? (
							<DenteInput
								type="text"
								value={advanceNote}
								onChange={(e) => setAdvanceNote(e.target.value)}
								placeholder="Комментарий (необязательно)"
								aria-label="Комментарий к пополнению аванса"
								containerClassName="flex-1 min-w-[160px]"
								className="text-xs"
							/>
						) : (
							<span className="text-[11px] text-[var(--ink-muted)]">
								При нехватке личного аванса используется доступный семейный баланс.
							</span>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isBusyAdvance}
							onClick={() => void handleSubmitAdvance()}
							data-testid="btn-submit-cashbox-advance"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
						>
							{advanceMode === "credit" ? "Пополнить аванс" : "Списать аванс"}
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
};
