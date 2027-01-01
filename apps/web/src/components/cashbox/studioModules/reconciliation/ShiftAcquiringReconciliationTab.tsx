/**
 * ShiftAcquiringReconciliationTab.tsx — Сверка эквайрингового терминала по смене
 * и урегулирование расхождений по позициям (fetchShiftAcquiringReconciliationsApi,
 * reconcileShiftAcquiringApi, resolveAcquiringReconciliationItemApi).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, CreditCard, RefreshCw } from "lucide-react";
import { todayDateKeyInTimeZone, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../../i18n/formatDisplayMoney.js";
import {
	fetchShiftAcquiringReconciliationsApi,
	reconcileShiftAcquiringApi,
	resolveAcquiringReconciliationItemApi,
} from "../../../../services/cashboxApi.js";
import { requireSafeKopecksNumber } from "../../../../utils/strictNumberParsing.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteDateInput } from "../../../ui/DenteDateInput.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteMoney } from "../../../ui/DenteMoney.js";
import { DenteSelect } from "../../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";
import { DenteTextarea } from "../../../ui/DenteTextarea.js";
import {
	formatAcquiringMatchStatusLabel,
	formatAcquiringProviderLabel,
	parseAcquiringReconciliationsPayload,
	type AcquiringReconciliationItemDto,
	type AcquiringReconciliationSummary,
} from "./shiftReconciliationHelpers.js";

export interface ShiftAcquiringReconciliationTabProps {
	readonly shiftId: string;
	readonly clinicTimezone?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

type ProviderCode = "sberbank" | "tbank" | "sbp" | "manual_csv" | "other";

const PROVIDER_OPTIONS: readonly { readonly value: ProviderCode; readonly label: string }[] = [
	{ value: "sberbank", label: "Сбербанк" },
	{ value: "tbank", label: "Т-Банк" },
	{ value: "sbp", label: "СБП" },
	{ value: "manual_csv", label: "Выгрузка CSV" },
	{ value: "other", label: "Другой терминал" },
];

export const ShiftAcquiringReconciliationTab: React.FC<ShiftAcquiringReconciliationTabProps> = ({
	shiftId,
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
	const exampleHint = effectiveCurrency === "RUB" ? "42 500" : inputMeta.example;
	const [provider, setProvider] = useState<ProviderCode>("sberbank");
	const [reconciliationDate, setReconciliationDate] = useState(() =>
		todayDateKeyInTimeZone(clinicTimezone),
	);
	const [terminalTotalInput, setTerminalTotalInput] = useState("");
	const [rawCsvInput, setRawCsvInput] = useState("");
	const [reconciliations, setReconciliations] = useState<readonly AcquiringReconciliationSummary[]>([]);
	const [items, setItems] = useState<readonly AcquiringReconciliationItemDto[]>([]);
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [resolvingItemId, setResolvingItemId] = useState<string | null>(null);
	const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [validationError, setValidationError] = useState<string | null>(null);
	const abortRef = useRef<AbortController | null>(null);

	const loadReconciliations = useCallback(async () => {
		const trimmedShiftId = shiftId.trim();
		if (!trimmedShiftId || typeof fetch !== "function") return;
		abortRef.current?.abort();
		const controller = new AbortController();
		abortRef.current = controller;
		setLoading(true);
		setErrorMessage(null);
		try {
			const raw = await fetchShiftAcquiringReconciliationsApi(trimmedShiftId, {
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			const parsed = parseAcquiringReconciliationsPayload(raw);
			setReconciliations(parsed.reconciliations);
			setItems(parsed.items);
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			setErrorMessage(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить сверки терминала. Повторите попытку.",
			);
		} finally {
			if (!controller.signal.aborted) {
				setLoading(false);
			}
		}
	}, [shiftId]);

	useEffect(() => {
		void loadReconciliations();
		return () => {
			abortRef.current?.abort();
		};
	}, [loadReconciliations]);

	const parsedTerminalTotal = useMemo(
		() => parseNonNegativeMajorDraft(terminalTotalInput, effectiveCurrency),
		[terminalTotalInput, effectiveCurrency],
	);

	const handleSubmitReconcile = async () => {
		setValidationError(null);
		setErrorMessage(null);
		const trimmedShiftId = shiftId.trim();
		if (!trimmedShiftId) {
			setValidationError("Выберите кассовую смену для сверки терминала.");
			return;
		}
		if (parsedTerminalTotal.kind === "invalid") {
			setValidationError(`Введите итоговую сумму терминала цифрами, например ${exampleHint}.`);
			return;
		}
		const trimmedCsv = rawCsvInput.trim();
		if (parsedTerminalTotal.kind === "empty" && !trimmedCsv) {
			setValidationError("Укажите итог по терминалу или вставьте строки выгрузки сверки.");
			return;
		}
		const payload: Record<string, unknown> = {
			provider,
			...(reconciliationDate.trim() ? { reconciliationDate: reconciliationDate.trim() } : {}),
			...(parsedTerminalTotal.kind === "valid"
				? { terminalTotalKopecks: requireSafeKopecksNumber(parsedTerminalTotal.minorUnits, "terminalTotalKopecks") }
				: {}),
			...(trimmedCsv ? { rawCsv: trimmedCsv } : {}),
		};

		setSubmitting(true);
		try {
			await reconcileShiftAcquiringApi(trimmedShiftId, payload);
			showToast("Сверка терминала по смене сохранена", "success");
			setTerminalTotalInput("");
			setRawCsvInput("");
			await loadReconciliations();
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось провести сверку терминала. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setSubmitting(false);
		}
	};

	const handleResolveItem = async (
		item: AcquiringReconciliationItemDto,
		resolvedStatus: "resolved" | "ignored",
	) => {
		const note = (resolutionNotes[item.id] ?? "").trim();
		if (note.length < 2) {
			setValidationError("Укажите короткий комментарий причины урегулирования (от 2 символов).");
			return;
		}
		setValidationError(null);
		setResolvingItemId(item.id);
		try {
			await resolveAcquiringReconciliationItemApi(item.reconciliationId, item.id, {
				resolutionNote: note,
				resolvedStatus,
			});
			showToast(
				resolvedStatus === "resolved"
					? "Расхождение отмечено как урегулированное"
					: "Расхождение помечено как не требующее действий",
				"success",
			);
			setResolutionNotes((prev) => {
				const next = { ...prev };
				delete next[item.id];
				return next;
			});
			await loadReconciliations();
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось обновить статус расхождения. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setResolvingItemId(null);
		}
	};

	const unresolvedItems = useMemo(
		() => items.filter((item) => item.matchStatus !== "matched" && !item.resolvedAt),
		[items],
	);

	return (
		<div className="space-y-3 text-xs" data-testid="shift-acquiring-reconciliation-tab">
			{errorMessage ? (
				<DenteStatusBanner
					tone="warning"
					message={errorMessage}
					actionLabel="Повторить"
					onAction={() => void loadReconciliations()}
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
						<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
						<span>Новая сверка терминала</span>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={loading}
						onClick={() => void loadReconciliations()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						data-testid="btn-reload-acquiring-reconciliations"
						className="max-md:min-h-[44px]"
					>
						Обновить список
					</DenteButton>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
					<DenteSelect
						label="Банк или терминал"
						ariaLabel="Банк или терминал оплаты"
						testId="select-acquiring-provider"
						value={provider}
						onChange={(val) => {
							if (
								val === "sberbank" ||
								val === "tbank" ||
								val === "sbp" ||
								val === "manual_csv" ||
								val === "other"
							) {
								setProvider(val);
							}
						}}
						options={PROVIDER_OPTIONS}
					/>
					<DenteDateInput
						mode="date"
						label="Дата сверки"
						clinicTimezone={clinicTimezone}
						value={reconciliationDate}
						onChange={setReconciliationDate}
						data-testid="input-acquiring-reconcile-date"
						className="text-xs max-md:min-h-[44px]"
					/>
					<DenteInput
						type="text"
						inputMode={inputMeta.inputMode}
						label={`Итог на терминале, ${inputMeta.symbol}`}
						value={terminalTotalInput}
						onChange={(e) => setTerminalTotalInput(e.target.value)}
						error={
							parsedTerminalTotal.kind === "invalid"
								? `Введите сумму цифрами, например ${exampleHint}`
								: undefined
						}
						placeholder={`Например ${exampleHint}`}
						data-testid="input-acquiring-terminal-total"
						className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
					/>
				</div>

				<DenteTextarea
					label="Строки выгрузки терминала (необязательно)"
					rows={2}
					value={rawCsvInput}
					onChange={(e) => setRawCsvInput(e.target.value)}
					placeholder="Вставьте строки реестра с терминала, если нужно сверить по операциям"
					data-testid="input-acquiring-raw-csv"
					className="text-xs font-mono"
				/>

				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={submitting}
						onClick={() => void handleSubmitReconcile()}
						data-testid="btn-submit-acquiring-reconcile"
						className="max-md:min-h-[44px] w-full sm:w-auto"
					>
						Сверить терминал
					</DenteButton>
				</div>
			</div>

			{reconciliations.length === 0 ? (
				<div
					className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line-subtle)] text-[var(--ink-muted)]"
					data-testid="acquiring-reconciliations-empty"
				>
					По этой смене сверок терминала ещё не было. Введите итог из закрытия дня на терминале и нажмите «Сверить терминал».
				</div>
			) : (
				<div className="space-y-2" data-testid="acquiring-reconciliations-list">
					{reconciliations.map((rec) => {
						const hasDelta = rec.deltaKopecks !== 0n;
						return (
							<div
								key={rec.id}
								className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2"
								data-testid={`acquiring-reconciliation-row-${rec.id}`}
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-semibold text-[var(--ink)]">
											{formatAcquiringProviderLabel(rec.provider)}
										</span>
										{rec.reconciliationDate ? (
											<span className="text-[var(--ink-muted)] font-mono">
												{rec.reconciliationDate}
											</span>
										) : null}
									</div>
									<DenteBadge
										tone={
											rec.status === "matched" || rec.status === "resolved"
												? "success"
												: "warning"
										}
									>
										{rec.status === "matched"
											? "Сходится"
											: rec.status === "resolved"
												? "Урегулировано"
												: "Есть расхождение"}
									</DenteBadge>
								</div>

								<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
									<div className="p-2 rounded-lg bg-[var(--paper-soft)]">
										<div className="text-[11px] text-[var(--ink-muted)]">По программе</div>
										<DenteMoney kopecks={rec.crmCardTotalKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="sm" align="left" />
									</div>
									<div className="p-2 rounded-lg bg-[var(--paper-soft)]">
										<div className="text-[11px] text-[var(--ink-muted)]">По терминалу</div>
										<DenteMoney kopecks={rec.terminalTotalKopecks} currencyCode={effectiveCurrency} locale={effectiveLocale} size="sm" align="left" />
									</div>
									<div className="p-2 rounded-lg bg-[var(--paper-soft)]">
										<div className="text-[11px] text-[var(--ink-muted)]">Разница</div>
										<span
											className={`dente-money text-sm font-semibold ${
												hasDelta ? "text-[var(--warn-fg)]" : "text-[var(--ok-fg)]"
											}`}
										>
											{formatMinorDisplayMoney(rec.deltaKopecks, moneyOpts)}
										</span>
									</div>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{unresolvedItems.length > 0 ? (
				<div className="space-y-2" data-testid="acquiring-unresolved-items">
					<div className="font-semibold text-[var(--ink)]">
						Расхождения к разбору ({unresolvedItems.length})
					</div>
					{unresolvedItems.map((item) => {
						const statusMeta = formatAcquiringMatchStatusLabel(item.matchStatus);
						const isBusy = resolvingItemId === item.id;
						return (
							<div
								key={item.id}
								className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2"
								data-testid={`acquiring-item-row-${item.id}`}
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<DenteBadge tone={statusMeta.tone}>{statusMeta.label}</DenteBadge>
									<div className="flex flex-wrap items-center gap-3 tabular-nums">
										{item.externalRrn ? (
											<span className="font-mono text-[var(--ink-muted)]">Код: {item.externalRrn}</span>
										) : null}
										{item.terminalAmountKopecks !== null ? (
											<span className="dente-money font-sans tabular-nums text-[var(--ink)]">
												Терминал: {formatMinorDisplayMoney(item.terminalAmountKopecks, moneyOpts)}
											</span>
										) : null}
										{item.crmAmountKopecks !== null ? (
											<span className="dente-money font-sans tabular-nums text-[var(--ink-muted)]">
												Программа: {formatMinorDisplayMoney(item.crmAmountKopecks, moneyOpts)}
											</span>
										) : null}
									</div>
								</div>

								<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
									<DenteInput
										type="text"
										value={resolutionNotes[item.id] ?? ""}
										onChange={(e) =>
											setResolutionNotes((prev) => ({
												...prev,
												[item.id]: e.target.value,
											}))
										}
										placeholder="Комментарий: например, отмена на терминале или платёж внесён вручную"
										aria-label="Комментарий к урегулированию расхождения"
										data-testid={`input-resolve-acquiring-note-${item.id}`}
										containerClassName="flex-1"
										className="text-xs max-md:min-h-[44px]"
									/>
									<div className="flex flex-wrap items-center gap-1.5 shrink-0">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isBusy}
											onClick={() => void handleResolveItem(item, "resolved")}
											leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
											data-testid={`btn-resolve-acquiring-item-${item.id}`}
											className="max-md:min-h-[44px]"
										>
											Урегулировать
										</DenteButton>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											loading={isBusy}
											onClick={() => void handleResolveItem(item, "ignored")}
											data-testid={`btn-ignore-acquiring-item-${item.id}`}
											className="max-md:min-h-[44px]"
										>
											Пропустить
										</DenteButton>
									</div>
								</div>
							</div>
						);
					})}
				</div>
			) : null}
		</div>
	);
};
