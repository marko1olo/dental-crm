/**
 * ShiftHandoverDiscrepancyTab.tsx — Акт расхождения наличных при передаче кассовой смены
 * (recordShiftHandoverDiscrepancyApi).
 */

import React, { useMemo, useState } from "react";
import { Scale } from "lucide-react";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import { recordShiftHandoverDiscrepancyApi } from "../../../../services/cashboxApi.js";
import { requireSafeKopecksNumber } from "../../../../utils/strictNumberParsing.js";
import { formatMinorUnitsForInput } from "../../cashRegisterCatalogData.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";
import { DenteTextarea } from "../../../ui/DenteTextarea.js";

export interface ShiftHandoverDiscrepancyTabProps {
	readonly shiftId: string;
	readonly cashBoxId?: string | undefined;
	readonly expectedCashKopecks: bigint;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

type HandoverResolutionMode =
	| "pending_review"
	| "writeoff_clinic"
	| "staff_liability"
	| "found_next_shift";

const RESOLUTION_OPTIONS: readonly { readonly value: HandoverResolutionMode; readonly label: string }[] = [
	{ value: "pending_review", label: "На разборе у руководителя" },
	{ value: "writeoff_clinic", label: "Списать на клинику" },
	{ value: "staff_liability", label: "Удержать с кассира" },
	{ value: "found_next_shift", label: "Найдено в следующей смене" },
];

export type ShiftHandoverDeltaState =
	| { readonly kind: "uncounted" }
	| { readonly kind: "invalid" }
	| { readonly kind: "exact"; readonly deltaKopecks: 0n }
	| { readonly kind: "surplus"; readonly deltaKopecks: bigint }
	| { readonly kind: "shortage"; readonly deltaKopecks: bigint };

export function computeShiftHandoverDelta(
	countedInput: string,
	expectedInput: string,
	fallbackExpectedKopecks: bigint,
	currencyCode?: WorldCurrencyCode | undefined,
): ShiftHandoverDeltaState {
	const parsedCounted = parseNonNegativeMajorDraft(countedInput, currencyCode);
	const parsedExpected = parseNonNegativeMajorDraft(expectedInput, currencyCode);
	if (parsedCounted.kind === "empty") return { kind: "uncounted" };
	if (parsedCounted.kind === "invalid" || parsedExpected.kind === "invalid") {
		return { kind: "invalid" };
	}
	const exp = parsedExpected.kind === "valid" ? parsedExpected.minorUnits : fallbackExpectedKopecks;
	const diff = parsedCounted.minorUnits - exp;
	if (diff === 0n) return { kind: "exact", deltaKopecks: 0n };
	return diff > 0n
		? { kind: "surplus", deltaKopecks: diff }
		: { kind: "shortage", deltaKopecks: diff };
}

export const ShiftHandoverDiscrepancyTab: React.FC<ShiftHandoverDiscrepancyTabProps> = ({
	shiftId,
	cashBoxId,
	expectedCashKopecks,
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
	const exampleHint = effectiveCurrency === "RUB" ? "14 500" : inputMeta.example;
	const [countedInput, setCountedInput] = useState("");
	const [expectedInput, setExpectedInput] = useState(() =>
		formatMinorUnitsForInput(expectedCashKopecks, effectiveCurrency),
	);
	const [resolutionMode, setResolutionMode] = useState<HandoverResolutionMode>("pending_review");
	const [commentInput, setCommentInput] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [successMessage, setSuccessMessage] = useState<string | null>(null);

	const parsedCounted = useMemo(() => parseNonNegativeMajorDraft(countedInput, effectiveCurrency), [countedInput, effectiveCurrency]);
	const parsedExpected = useMemo(() => parseNonNegativeMajorDraft(expectedInput, effectiveCurrency), [expectedInput, effectiveCurrency]);

	const deltaState = useMemo(
		() => computeShiftHandoverDelta(countedInput, expectedInput, expectedCashKopecks, effectiveCurrency),
		[countedInput, expectedInput, expectedCashKopecks, effectiveCurrency],
	);
	const deltaKopecks =
		deltaState.kind === "exact" || deltaState.kind === "surplus" || deltaState.kind === "shortage"
			? deltaState.deltaKopecks
			: null;

	const handleSubmit = async () => {
		setErrorMessage(null);
		setSuccessMessage(null);
		const trimmedShiftId = shiftId.trim();
		if (!trimmedShiftId) {
			setErrorMessage("Выберите кассовую смену для фиксации расхождения.");
			return;
		}
		if (parsedCounted.kind !== "valid") {
			setErrorMessage(`Введите фактическую сумму наличных в ящике цифрами, например ${exampleHint}.`);
			return;
		}
		if (parsedExpected.kind === "invalid") {
			setErrorMessage("Проверьте расчётный остаток наличных: допустимы только цифры.");
			return;
		}
		const expKopecks =
			parsedExpected.kind === "valid" ? parsedExpected.minorUnits : expectedCashKopecks;
		if (parsedCounted.minorUnits === expKopecks) {
			setErrorMessage("Фактический остаток совпадает с расчётным — акт расхождения не требуется.");
			return;
		}

		setSubmitting(true);
		try {
			await recordShiftHandoverDiscrepancyApi(trimmedShiftId, {
				...(cashBoxId ? { cashBoxId } : {}),
				countedCashKopecks: requireSafeKopecksNumber(parsedCounted.minorUnits, "countedCashKopecks"),
				expectedCashKopecks: requireSafeKopecksNumber(expKopecks, "expectedCashKopecks"),
				resolutionMode,
				...(commentInput.trim() ? { comment: commentInput.trim() } : {}),
			});
			const diff = parsedCounted.minorUnits - expKopecks;
			const kindLabel = diff > 0n ? "Излишек" : "Недостача";
			const absDiff = diff < 0n ? -diff : diff;
			const msg = `Акт расхождения зафиксирован: ${kindLabel.toLowerCase()} ${formatMinorDisplayMoney(absDiff, moneyOpts)}.`;
			setSuccessMessage(msg);
			showToast(msg, "success");
			setCountedInput("");
			setCommentInput("");
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось зафиксировать акт расхождения. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setSubmitting(false);
		}
	};

	const absDelta = deltaKopecks === null ? 0n : deltaKopecks < 0n ? -deltaKopecks : deltaKopecks;

	return (
		<div className="space-y-3 text-xs" data-testid="shift-handover-discrepancy-tab">
			{errorMessage ? (
				<DenteStatusBanner
					tone="warning"
					message={errorMessage}
					actionLabel="Скрыть"
					onAction={() => setErrorMessage(null)}
				/>
			) : null}
			{successMessage ? (
				<DenteStatusBanner
					tone="info"
					message={successMessage}
					actionLabel="Скрыть"
					onAction={() => setSuccessMessage(null)}
				/>
			) : null}

			<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
						<Scale className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
						<span>Акт расхождения при передаче смены</span>
					</div>
					{deltaState.kind === "uncounted" ? (
						<DenteBadge tone="neutral">Ещё не пересчитано</DenteBadge>
					) : deltaState.kind === "invalid" ? (
						<DenteBadge tone="warning">Проверьте сумму</DenteBadge>
					) : (
						<DenteBadge
							tone={
								deltaState.kind === "exact"
									? "success"
									: deltaState.kind === "surplus"
										? "accent"
										: "warning"
							}
						>
							{deltaState.kind === "exact"
								? "Расхождения нет"
								: deltaState.kind === "surplus"
									? `Излишек +${formatMinorDisplayMoney(absDelta, moneyOpts)}`
									: `Недостача ${RU_MONEY_MINUS}${formatMinorDisplayMoney(absDelta, moneyOpts)}`}
						</DenteBadge>
					)}
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						label={`По кассе, ${inputMeta.symbol}`}
						value={expectedInput}
						onChange={(e) => setExpectedInput(e.target.value)}
						error={
							parsedExpected.kind === "invalid"
								? "Введите сумму цифрами"
								: undefined
						}
						placeholder="Расчётный остаток"
						data-testid="input-discrepancy-expected"
						className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
					/>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						label={`Факт в ящике, ${inputMeta.symbol}`}
						value={countedInput}
						onChange={(e) => setCountedInput(e.target.value)}
						error={
							parsedCounted.kind === "invalid"
								? `Введите сумму цифрами, например ${exampleHint}`
								: undefined
						}
						placeholder={`Например ${exampleHint}`}
						data-testid="input-discrepancy-counted"
						className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
					/>
					<DenteSelect
						label="Решение по акту"
						ariaLabel="Решение по расхождению смены"
						testId="select-discrepancy-resolution"
						value={resolutionMode}
						onChange={(val) => {
							if (
								val === "pending_review" ||
								val === "writeoff_clinic" ||
								val === "staff_liability" ||
								val === "found_next_shift"
							) {
								setResolutionMode(val);
							}
						}}
						options={RESOLUTION_OPTIONS}
					/>
				</div>

				<DenteTextarea
					label="Причина расхождения"
					rows={2}
					value={commentInput}
					onChange={(e) => setCommentInput(e.target.value)}
					placeholder="Опишите причину излишка или недостачи при пересчёте наличных"
					data-testid="input-discrepancy-comment"
					className="text-xs"
				/>

				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={() => void handleSubmit()}
						data-testid="btn-submit-handover-discrepancy"
						className="max-md:min-h-[44px] w-full sm:w-auto"
					>
						Зафиксировать акт расхождения
					</DenteButton>
				</div>
			</div>
		</div>
	);
};
