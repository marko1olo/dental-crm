/**
 * ShiftAccountingAdjustmentsTab.tsx — Журнал бухгалтерских корректировочных записей
 * и создание новой записи (fetchAccountingAdjustmentNotesApi, createAccountingAdjustmentNoteApi).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileSpreadsheet, RefreshCw } from "lucide-react";
import { RU_MONEY_MINUS, todayDateKeyInTimeZone, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import {
	createAccountingAdjustmentNoteApi,
	fetchAccountingAdjustmentNotesApi,
} from "../../../../services/cashboxApi.js";
import { requireSafeKopecksNumber } from "../../../../utils/strictNumberParsing.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";
import { DenteTextarea } from "../../../ui/DenteTextarea.js";
import {
	computeDefaultPeriods,
	formatReferenceEntityTypeLabel,
	isValidUuidString,
	isValidYearMonthString,
	parseAccountingAdjustmentNotesPayload,
	type AccountingAdjustmentNoteDto,
} from "./shiftReconciliationHelpers.js";

export interface ShiftAccountingAdjustmentsTabProps {
	readonly shiftId?: string | undefined;
	readonly cashBoxId?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

type AdjustmentNoteKind = "debit_note" | "credit_note";
type AdjustmentEntityType =
	| "payment"
	| "invoice"
	| "lab_settlement_act"
	| "payroll_statement"
	| "dms_registry"
	| "expense";

const NOTE_KIND_OPTIONS: readonly { readonly value: AdjustmentNoteKind; readonly label: string }[] = [
	{ value: "debit_note", label: "Доплата / увеличение (+)" },
	{ value: "credit_note", label: "Списание / уменьшение (−)" },
];

const ENTITY_TYPE_OPTIONS: readonly { readonly value: AdjustmentEntityType; readonly label: string }[] = [
	{ value: "payment", label: "Платёж" },
	{ value: "invoice", label: "Счёт" },
	{ value: "lab_settlement_act", label: "Акт лаборатории" },
	{ value: "payroll_statement", label: "Зарплатная ведомость" },
	{ value: "dms_registry", label: "Реестр ДМС" },
	{ value: "expense", label: "Расход клиники" },
];

export const ShiftAccountingAdjustmentsTab: React.FC<ShiftAccountingAdjustmentsTabProps> = ({
	shiftId,
	cashBoxId,
	clinicTimezone,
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
	const exampleHint = effectiveCurrency === "RUB" ? "3 200" : inputMeta.example;
	const defaultPeriods = useMemo(
		() => computeDefaultPeriods(todayDateKeyInTimeZone(clinicTimezone)),
		[clinicTimezone],
	);
	const [notes, setNotes] = useState<readonly AccountingAdjustmentNoteDto[]>([]);
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [validationError, setValidationError] = useState<string | null>(null);

	const [noteKind, setNoteKind] = useState<AdjustmentNoteKind>("debit_note");
	const [targetClosedPeriodYm, setTargetClosedPeriodYm] = useState(defaultPeriods.closedYm);
	const [postingOpenPeriodYm, setPostingOpenPeriodYm] = useState(defaultPeriods.openYm);
	const [referenceEntityType, setReferenceEntityType] = useState<AdjustmentEntityType>("payment");
	const [referenceEntityId, setReferenceEntityId] = useState("");
	const [amountInput, setAmountInput] = useState("");
	const [reasonInput, setReasonInput] = useState("");
	const abortRef = useRef<AbortController | null>(null);

	const loadNotes = useCallback(async () => {
		if (typeof fetch !== "function") return;
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setLoading(true);
		setErrorMessage(null);
		try {
			const raw = await fetchAccountingAdjustmentNotesApi(
				{ limit: 50, ...(shiftId ? { cashShiftId: shiftId } : {}) },
				{ signal: controller.signal },
			);
			if (controller.signal.aborted) return;
			setNotes(parseAccountingAdjustmentNotesPayload(raw));
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			setErrorMessage(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить корректировочные записи. Повторите попытку.",
			);
		} finally {
			if (!controller.signal.aborted) {
				setLoading(false);
			}
		}
	}, [shiftId]);

	useEffect(() => {
		void loadNotes();
		return () => {
			abortRef.current?.abort();
		};
	}, [loadNotes]);

	const parsedAmount = useMemo(() => parseNonNegativeMajorDraft(amountInput, effectiveCurrency), [amountInput, effectiveCurrency]);

	const handleSubmit = async () => {
		setValidationError(null);
		setErrorMessage(null);

		if (!isValidYearMonthString(targetClosedPeriodYm) || !isValidYearMonthString(postingOpenPeriodYm)) {
			setValidationError("Укажите закрытый и открытый периоды в формате ГГГГ-ММ, например 2026-01.");
			return;
		}
		if (postingOpenPeriodYm.trim() <= targetClosedPeriodYm.trim()) {
			setValidationError("Период проводки должен быть позже закрытого периода.");
			return;
		}
		if (!isValidUuidString(referenceEntityId)) {
			setValidationError("Укажите корректный номер документа-основания для корректировки.");
			return;
		}
		if (parsedAmount.kind !== "valid" || parsedAmount.minorUnits <= 0n) {
			setValidationError(`Введите сумму корректировки больше ${zeroLabel}, например ${exampleHint}.`);
			return;
		}
		const trimmedReason = reasonInput.trim();
		if (trimmedReason.length < 3) {
			setValidationError("Укажите основание корректировки (минимум 3 символа).");
			return;
		}

		const absKopecks = requireSafeKopecksNumber(parsedAmount.minorUnits, "signedDeltaKopecks");
		const signedDeltaKopecks = noteKind === "credit_note" ? -absKopecks : absKopecks;

		setSubmitting(true);
		try {
			await createAccountingAdjustmentNoteApi({
				noteKind,
				targetClosedPeriodYm: targetClosedPeriodYm.trim(),
				postingOpenPeriodYm: postingOpenPeriodYm.trim(),
				referenceEntityType,
				referenceEntityId: referenceEntityId.trim(),
				signedDeltaKopecks,
				reason: trimmedReason,
				...(cashBoxId && isValidUuidString(cashBoxId) ? { cashBoxId } : {}),
				...(shiftId && isValidUuidString(shiftId) ? { shiftId } : {}),
			});
			showToast("Корректировочная запись проведена", "success");
			setAmountInput("");
			setReasonInput("");
			setReferenceEntityId("");
			await loadNotes();
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось провести корректировочную запись. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className="space-y-3 text-xs" data-testid="shift-accounting-adjustments-tab">
			{errorMessage ? (
				<DenteStatusBanner
					tone="warning"
					message={errorMessage}
					actionLabel="Повторить"
					onAction={() => void loadNotes()}
				/>
			) : null}
			{validationError ? (
				<DenteStatusBanner
					tone="warning"
					message={validationError}
					actionLabel="Скрыть"
					onAction={() => setValidationError(null)}
				/>
			) : null}

			<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
						<FileSpreadsheet className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
						<span>Новая корректировочная запись</span>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={loading}
						onClick={() => void loadNotes()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						data-testid="btn-reload-adjustment-notes"
						className="max-md:min-h-[44px]"
					>
						Обновить журнал
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteSelect
						label="Вид корректировки"
						ariaLabel="Вид корректировочной записи"
						testId="select-adjustment-kind"
						value={noteKind}
						onChange={(val) => {
							if (val === "debit_note" || val === "credit_note") setNoteKind(val);
						}}
						options={NOTE_KIND_OPTIONS}
					/>
					<DenteInput
						type="text"
						label="Закрытый период"
						value={targetClosedPeriodYm}
						onChange={(e) => setTargetClosedPeriodYm(e.target.value)}
						placeholder="ГГГГ-ММ"
						data-testid="input-adjustment-closed-period"
						className="font-mono text-xs max-md:min-h-[44px]"
					/>
					<DenteInput
						type="text"
						label="Открытый период"
						value={postingOpenPeriodYm}
						onChange={(e) => setPostingOpenPeriodYm(e.target.value)}
						placeholder="ГГГГ-ММ"
						data-testid="input-adjustment-open-period"
						className="font-mono text-xs max-md:min-h-[44px]"
					/>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteSelect
						label="Документ-основание"
						ariaLabel="Тип документа-основания"
						testId="select-adjustment-entity-type"
						value={referenceEntityType}
						onChange={(val) => {
							if (
								val === "payment" ||
								val === "invoice" ||
								val === "lab_settlement_act" ||
								val === "payroll_statement" ||
								val === "dms_registry" ||
								val === "expense"
							) {
								setReferenceEntityType(val);
							}
						}}
						options={ENTITY_TYPE_OPTIONS}
					/>
					<DenteInput
						type="text"
						label="Номер документа"
						value={referenceEntityId}
						onChange={(e) => setReferenceEntityId(e.target.value)}
						placeholder="Номер платежа или счёта"
						data-testid="input-adjustment-ref-id"
						className="font-mono text-xs max-md:min-h-[44px]"
					/>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						label={`Сумма, ${inputMeta.symbol}`}
						value={amountInput}
						onChange={(e) => setAmountInput(e.target.value)}
						error={
							parsedAmount.kind === "invalid"
								? `Введите сумму цифрами, например ${exampleHint}`
								: undefined
						}
						placeholder={`Например ${exampleHint}`}
						data-testid="input-adjustment-amount"
						className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
					/>
				</div>

				<DenteTextarea
					label="Основание корректировки"
					rows={2}
					value={reasonInput}
					onChange={(e) => setReasonInput(e.target.value)}
					placeholder="Например: уточнение суммы после сверки с актом лаборатории за прошлый месяц"
					data-testid="input-adjustment-reason"
					className="text-xs"
				/>

				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={() => void handleSubmit()}
						data-testid="btn-submit-adjustment-note"
						className="max-md:min-h-[44px] w-full sm:w-auto"
					>
						Провести корректировку
					</DenteButton>
				</div>
			</div>

			{notes.length === 0 ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--ink-muted)]"
					data-testid="adjustment-notes-empty"
				>
					Корректировочных записей пока нет. Когда бухгалтер проведёт поправку к закрытому месяцу, она появится здесь с номером и суммой.
				</div>
			) : (
				<div className="space-y-2" data-testid="adjustment-notes-list">
					{notes.map((note) => {
						const isPositive = note.signedDeltaKopecks > 0n;
						const absKop = note.signedDeltaKopecks < 0n ? -note.signedDeltaKopecks : note.signedDeltaKopecks;
						return (
							<div
								key={note.id}
								className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-1.5"
								data-testid={`adjustment-note-row-${note.id}`}
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-mono font-semibold text-[var(--ink)]">
											{note.noteNumber}
										</span>
										<DenteBadge tone={isPositive ? "accent" : "warning"}>
											{isPositive ? "Увеличение" : "Списание"}
										</DenteBadge>
										<span className="text-[var(--ink-muted)]">
											{formatReferenceEntityTypeLabel(note.referenceEntityType)}
										</span>
									</div>
									<span
										className={`dente-money font-semibold ${
											isPositive ? "text-[var(--ok-fg)]" : "text-[var(--warn-fg)]"
										}`}
									>
										{isPositive ? "+" : RU_MONEY_MINUS}
										{formatMinorDisplayMoney(absKop, moneyOpts)}
									</span>
								</div>
								<div className="text-[var(--ink-muted)]">
									Период: {note.targetClosedPeriodYm} → проводка в {note.postingOpenPeriodYm}
								</div>
								{note.reason ? (
									<p className="m-0 text-[var(--ink)] leading-snug">{note.reason}</p>
								) : null}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
