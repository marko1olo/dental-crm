import {
	generateUuidV7,
	getFfd1054Label,
	CASH_EXPENSE_CATALOG,
	CASH_RECEIPT_CATALOG,
} from "@dental/shared";
import { useEffect, useState } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
	type FormatDisplayMoneyOptions,
} from "../../../i18n/formatDisplayMoney";
import {
	isPlainRecord,
	readApiErrorMessage,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
} from "../../../lib/denteRequestHeaders";
import { fetchCashBoxesRawRequest } from "../../../services/cashboxApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	type CashBoxSummary,
	type CashFlowModalProps,
	type CashFlowMode,
} from "./types";

export function validateAndFormatCashFlowAmount(
	rawAmount: string,
	currencyOptions?: FormatDisplayMoneyOptions,
):
	| { readonly ok: true; readonly amount: number; readonly minorUnits: bigint; readonly formatted: string }
	| { readonly ok: false; readonly message: string } {
	const effectiveCurrency = currencyOptions?.currencyCode ?? "RUB";
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const parsed = parseNonNegativeMajorDraft(rawAmount, effectiveCurrency);
	if (parsed.kind !== "valid") {
		return {
			ok: false,
			message: `Укажите корректную сумму операции (например, ${inputMeta.example} ${inputMeta.symbol})`,
		};
	}
	if (parsed.minorUnits <= 0n) {
		return {
			ok: false,
			message: `Укажите корректную сумму операции (больше ${formatMajorDisplayMoney(0, { ...currencyOptions, currencyCode: effectiveCurrency, trimWholeFraction: true })})`,
		};
	}
	return {
		ok: true,
		amount: parsed.majorAmount,
		minorUnits: parsed.minorUnits,
		formatted: formatMinorDisplayMoney(parsed.minorUnits, {
			...currencyOptions,
			currencyCode: effectiveCurrency,
		}),
	};
}

export function useCashFlowLogic(
	props: CashFlowModalProps,
	currencyOptions?: FormatDisplayMoneyOptions,
) {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyOptions?.currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		currencyOptions?.locale ??
		(currencyOptions?.currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts: FormatDisplayMoneyOptions = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
	};
	const {
		isOpen,
		initialMode = "cash_in",
		onCashIn,
		onCashOut,
		onTransferComplete,
		onClose,
	} = props;
	const [cashFlowMode, setCashFlowMode] = useState<CashFlowMode>(initialMode);
	const [selectedTypeAlias, setSelectedTypeAlias] = useState<string>(
		initialMode === "cash_in" ? "cash_deposit" : "collection",
	);
	const [cashFlowAmount, setCashFlowAmount] = useState<string>("");
	const [cashFlowBasis, setCashFlowBasis] = useState<string>(
		initialMode === "transfer"
			? "Межкассовое перемещение средств"
			: initialMode === "cash_in"
				? "Внесение разменной монеты"
				: "Инкассация выручки в банк",
	);
	const [cashFlowPerson, setCashFlowPerson] = useState<string>("");
	const [isProcessing, setIsProcessing] = useState<boolean>(false);
	const [cashBoxes, setCashBoxes] = useState<CashBoxSummary[]>([]);
	const [cashBoxesLoadError, setCashBoxesLoadError] = useState<string | null>(null);
	const [fromCashBoxId, setFromCashBoxId] = useState<string>("");
	const [toCashBoxId, setToCashBoxId] = useState<string>("");

	useEffect(() => {
		if (!isOpen) return;
		let active = true;
		setCashBoxesLoadError(null);
		const loadCashBoxes = async () => {
			try {
				const res = await fetchCashBoxesRawRequest();
				if (!res.ok) {
					const errMsg = await readApiErrorMessage(res, "Не удалось загрузить список касс");
					clientLogger.warn("[useCashFlowLogic] Ошибка загрузки касс", { status: res.status, message: errMsg }, { module: "Finance" });
					if (active) {
						setCashBoxesLoadError(errMsg);
						showToast(errMsg, "error");
					}
					return;
				}
				const json: unknown = await res.json();
				const raw = isPlainRecord(json) && json.data !== undefined ? json.data : json;
				if (!active || !Array.isArray(raw)) return;
				const parsed: CashBoxSummary[] = raw
					.filter(isPlainRecord)
					.map((item) => {
						const rawBalance = item.balanceRub;
						const parsedBalance =
							typeof rawBalance === "number"
								? rawBalance
								: typeof rawBalance === "string" && rawBalance.trim().length > 0
									? Number(rawBalance.replace(/[\s\u00a0]+/g, "").replace(",", "."))
									: Number.NaN;
						if (!Number.isFinite(parsedBalance)) {
							clientLogger.warn(
								"[useCashFlowLogic] Некорректный баланс кассы в ответе сервера",
								{ cashBoxId: String(item.id ?? ""), rawBalance },
								{ module: "Finance" },
							);
						}
						return {
							id: String(item.id ?? ""),
							name: String(item.name ?? "Касса"),
							type: String(item.type ?? "main"),
							balanceRub: Number.isFinite(parsedBalance) ? parsedBalance : 0,
						};
					})
					.filter((b) => b.id.length > 0);
				setCashBoxes(parsed);
				if (parsed.length > 0) {
					setFromCashBoxId((prev) => prev || parsed[0]?.id || "");
					setToCashBoxId((prev) => prev || parsed[1]?.id || parsed[0]?.id || "");
				}
			} catch (err: unknown) {
				clientLogger.warn("[useCashFlowLogic] Сетевая ошибка загрузки списка касс", err, {
					module: "Finance",
				});
				if (active) {
					const msg = "Не удалось загрузить список касс (проверьте сеть)";
					setCashBoxesLoadError(msg);
					showToast(msg, "error");
				}
			}
		};
		void loadCashBoxes();
		return () => {
			active = false;
		};
	}, [isOpen]);

	const handleSelectReceiptPreset = (alias: string) => {
		setSelectedTypeAlias(alias);
		const preset = CASH_RECEIPT_CATALOG.find((r) => r.alias === alias);
		if (preset) setCashFlowBasis(preset.name);
	};

	const handleSelectExpensePreset = (alias: string) => {
		setSelectedTypeAlias(alias);
		const preset = CASH_EXPENSE_CATALOG.find((e) => e.alias === alias);
		if (preset) setCashFlowBasis(preset.name);
	};

	const handleSubmit = async (e?: React.FormEvent) => {
		if (e) e.preventDefault();
		const validated = validateAndFormatCashFlowAmount(cashFlowAmount, moneyOpts);
		if (!validated.ok) {
			showToast(validated.message, "warning");
			return;
		}
		const amount = validated.amount;
		const formattedAmount = validated.formatted;

		if (cashFlowMode === "transfer") {
			if (!fromCashBoxId || !toCashBoxId) {
				showToast("Выберите исходную и целевую кассу", "warning");
				return;
			}
			if (fromCashBoxId === toCashBoxId) {
				showToast("Исходная и целевая кассы должны различаться", "warning");
				return;
			}
		}

		setIsProcessing(true);
		try {
			if (cashFlowMode === "transfer") {
				const mutationId = generateUuidV7();
				const res = await fetch("/api/cash/cash-transfer", {
					method: "POST",
					credentials: "same-origin",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": mutationId,
						"X-Idempotency-Key": mutationId,
					}),
					body: JSON.stringify({
						fromCashBoxId,
						toCashBoxId,
						amountRub: amount,
						reasonText: cashFlowBasis.trim() || "Межкассовое перемещение средств",
					}),
				});
				if (!res.ok) {
					throw new Error(
						await readApiErrorMessage(
							res,
							"Не удалось выполнить перевод между кассами",
						),
					);
				}
				showToast(
					`Перевели ${formattedAmount} между кассами`,
					"success",
					3500,
				);
				if (onTransferComplete) {
					await onTransferComplete();
				}
			} else if (cashFlowMode === "cash_in") {
				if (onCashIn)
					await onCashIn(
						amount,
						cashFlowBasis || "Внесение наличных",
						selectedTypeAlias,
					);
				const item = CASH_RECEIPT_CATALOG.find(
					(r) => r.alias === selectedTypeAlias,
				);
				const ffdLabel =
					item?.ffdTag1054 != null
						? ` (Кассовый чек: ${getFfd1054Label(item.ffdTag1054)})`
						: " (Нефискально)";
				showToast(
					`Внесение ${formattedAmount} зафиксировано${ffdLabel}`,
					"success",
					3500,
				);
			} else {
				if (onCashOut)
					await onCashOut(
						amount,
						cashFlowBasis || "Изъятие наличных",
						cashFlowPerson || undefined,
						selectedTypeAlias,
					);
				const item = CASH_EXPENSE_CATALOG.find(
					(e) => e.alias === selectedTypeAlias,
				);
				const ffdLabel =
					item?.ffdTag1054 != null
						? ` (Кассовый чек: ${getFfd1054Label(item.ffdTag1054)})`
						: " (Нефискально)";
				showToast(
					`Изъятие ${formattedAmount} зафиксировано${ffdLabel}`,
					"success",
					3500,
				);
			}
			onClose();
		} catch (flowErr: unknown) {
			clientLogger.error("[useCashFlowLogic] Ошибка при фиксации кассовой операции", flowErr, {
				module: "Finance",
			});
			const msg = flowErr instanceof Error ? flowErr.message : "Ошибка при фиксации кассовой операции";
			showToast(msg, "error");
		} finally {
			setIsProcessing(false);
		}
	};

	return {
		cashFlowMode,
		setCashFlowMode,
		selectedTypeAlias,
		setSelectedTypeAlias,
		cashFlowAmount,
		setCashFlowAmount,
		cashFlowBasis,
		setCashFlowBasis,
		cashFlowPerson,
		setCashFlowPerson,
		cashBoxes,
		cashBoxesLoadError,
		fromCashBoxId,
		setFromCashBoxId,
		toCashBoxId,
		setToCashBoxId,
		isProcessing,
		handleSelectReceiptPreset,
		handleSelectExpensePreset,
		handleSubmit,
	};
}
