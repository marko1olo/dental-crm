import type React from "react";
import { useCallback, useEffect, useState } from "react";
import {
	CheckCircle,
	Tag,
} from "lucide-react";
import {
	EXPENSE_CATEGORY_LABELS_RU,
	type ExpenseCategory,
	type ExpensePaymentMethod,
	getCurrencySpec,
	normalizeDateOnlyString,
	resolveValidIanaTimeZone,
	rubToKopecks,
	todayDateKeyInTimeZone,
	type WorldCurrencyCode,
} from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE } from "@dental/shared/time/clinicTime";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import {
	createExpense,
	fetchCashExpenseReasonsApi,
	type CashExpenseReason,
} from "../../lib/expensesApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { isRecordKey, isStringUnionValue } from "../../utils/typeGuards";
import { showToast } from "../GlobalToast";
import {
	DenteButton,
	DenteDateInput,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../ui";
import "./QuickExpenseModal.css";

export interface QuickExpenseModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onSuccess?: () => void;
	readonly initialCategory?: ExpenseCategory;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const COMMON_PRESETS: ReadonlyArray<{
	readonly label: string;
	readonly category: ExpenseCategory;
	readonly vendor: string;
	readonly description: string;
}> = [
	{ label: "Расходники и перчатки", category: "supplies", vendor: "МедСнаб", description: "Перчатки, салфетки, маски" },
	{ label: "Аренда клиники", category: "rent", vendor: "Арендодатель", description: "Аренда помещения за текущий месяц" },
	{ label: "Оплата ЗТЛ (Коронки)", category: "lab_costs", vendor: "ЗТЛ Дент", description: "Оплата зуботехнических работ" },
	{ label: "Коммуналка и свет", category: "utilities", vendor: "Коммунальная служба", description: "Электроэнергия и водоснабжение" },
	{ label: "Интернет и телефония", category: "utilities", vendor: "Провайдер связи", description: "Связь и интернет в клинике" },
	{ label: "Реклама и таргет", category: "marketing", vendor: "Рекламная площадка", description: "Реклама и привлечение пациентов" },
];

const EXPENSE_PAYMENT_METHODS: readonly ExpensePaymentMethod[] = [
	"cashless_invoice",
	"cash",
	"corporate_card",
	"bank_transfer",
];

const QUICK_EXPENSE_CATEGORY_LABELS_RU: Readonly<Partial<Record<ExpenseCategory, string>>> = {
	rent: "Аренда помещений",
	salaries: "Зарплата персонала",
	lab_costs: "Лаборатория (ЗТЛ)",
	supplies: "Материалы и медикаменты",
	utilities: "Коммуналка и клининг",
	taxes_fees: "Налоги и эквайринг",
	marketing: "Реклама и маркетинг",
	equipment_lease: "Лизинг и сервис техники",
	insurance: "Страхование клиники",
	maintenance: "Ремонт и обслуживание",
	license_software: "Лицензии и ПО",
	other: "Прочие расходы",
};

const AMOUNT_PRESETS = [1000, 3000, 5000, 10000, 25000, 50000, 100000];

function resolveExpenseTodayIso(clinicTimezone?: string | null): string {
	return todayDateKeyInTimeZone(resolveValidIanaTimeZone(clinicTimezone, DEFAULT_CLINIC_TIMEZONE));
}

export type QuickExpenseValidationResult =
	| { readonly ok: true; readonly amountKopecks: number; readonly expenseDate: string }
	| { readonly ok: false; readonly message: string };

export function validateQuickExpenseDraft(
	amountRubStr: string,
	expenseDate: string,
): QuickExpenseValidationResult {
	const amountNum = parseStrictFiniteNumber(amountRubStr);
	if (amountNum === null || amountNum <= 0) {
		return { ok: false, message: "Укажите корректную сумму расхода." };
	}
	const normalizedDate = normalizeDateOnlyString(expenseDate);
	if (!normalizedDate) {
		return { ok: false, message: "Укажите корректную дату расхода в формате ДД.ММ.ГГГГ." };
	}
	return { ok: true, amountKopecks: rubToKopecks(amountNum), expenseDate: normalizedDate };
}

export function resolveReasonDescriptionDraft(
	reasons: readonly CashExpenseReason[],
	selectedReasonId: string,
	currentDescription: string,
): string {
	if (currentDescription.trim()) return currentDescription;
	const chosen = reasons.find((r) => r.id === selectedReasonId);
	return chosen ? chosen.name : currentDescription;
}

export const QuickExpenseModal: React.FC<QuickExpenseModalProps> = ({
	isOpen,
	onClose,
	onSuccess,
	initialCategory = "supplies",
	currencyCode,
	locale,
}) => {
	const appLogic = useAppLogicContext();
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencySpec = getCurrencySpec(effectiveCurrency);
	const amountPlaceholder =
		currencySpec.minorUnitDigits === 0
			? "0"
			: currencySpec.minorUnitDigits === 3
				? "0.000"
				: "0.00";
	const currencySymbol = currencySpec.symbol;
	const auth = appLogic.auth;
	const clinicTimezone = appLogic.dashboard?.clinicSettings?.profile?.timezone;

	const todayIso = resolveExpenseTodayIso(clinicTimezone);

	const [category, setCategory] = useState<ExpenseCategory>(initialCategory);
	const [amountRubStr, setAmountRubStr] = useState<string>("");
	const [expenseDate, setExpenseDate] = useState<string>(todayIso);
	const [vendorName, setVendorName] = useState<string>("");
	const [description, setDescription] = useState<string>("");
	const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>("cashless_invoice");
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [expenseReasons, setExpenseReasons] = useState<readonly CashExpenseReason[]>([]);
	const [selectedReasonId, setSelectedReasonId] = useState<string>("");
	const [reasonsError, setReasonsError] = useState<string | null>(null);

	const loadExpenseReasons = useCallback(async (signal?: AbortSignal) => {
		setReasonsError(null);
		try {
			const res = await fetchCashExpenseReasonsApi(signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setExpenseReasons(res.data);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[QuickExpenseModal] Ошибка загрузки справочника статей расхода", err, {
				module: "Finance",
			});
			setReasonsError(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить справочник статей расхода — категорию можно выбрать вручную.",
			);
		}
	}, []);

	useEffect(() => {
		if (!isOpen) return;
		setCategory(initialCategory);
		setExpenseDate(resolveExpenseTodayIso(clinicTimezone));
		setAmountRubStr("");
		setVendorName("");
		setDescription("");
		setPaymentMethod("cashless_invoice");
		setSelectedReasonId("");
		setErrorMessage(null);
		const controller = new AbortController();
		void loadExpenseReasons(controller.signal);
		return () => {
			controller.abort();
		};
	}, [isOpen, initialCategory, clinicTimezone, loadExpenseReasons]);

	const handleSafeClose = useCallback(() => {
		if (!isSubmitting) {
			onClose();
		}
	}, [isSubmitting, onClose]);

	const applyPreset = useCallback((preset: typeof COMMON_PRESETS[0]) => {
		setCategory(preset.category);
		if (preset.vendor && !vendorName) setVendorName(preset.vendor);
		if (preset.description && !description) setDescription(preset.description);
	}, [vendorName, description]);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (isSubmitting) return;
		setErrorMessage(null);

		const validation = validateQuickExpenseDraft(amountRubStr, expenseDate);
		if (!validation.ok) {
			setErrorMessage(validation.message);
			return;
		}

		try {
			setIsSubmitting(true);
			const headers = auth.denteClinicalMutationHeaders();

			await createExpense(headers, {
				category,
				amountKopecks: validation.amountKopecks,
				expenseDate: validation.expenseDate,
				vendorName: vendorName.trim() || null,
				description: description.trim() || null,
				paymentMethod,
				periodicity: "one_time",
			});

			showToast("Расход внесён в кассу и управленческий учёт", "success");
			onSuccess?.();
			onClose();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : String(err ?? "Ошибка при сохранении расхода");
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleSafeClose}
			title="Внесение расхода клиники"
			subtitle="Операционные расходы, закупки и оплата поставщикам"
			size="md"
			testId="quick-expense-modal"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={handleSafeClose}
						aria-busy={isSubmitting}
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form="quick-expense-form"
						variant="primary"
						loading={isSubmitting}
						leftIcon={<CheckCircle className="w-4 h-4 shrink-0" />}
					>
						{isSubmitting ? "Сохраняем" : "Провести расход"}
					</DenteButton>
				</div>
			}
		>
			<form id="quick-expense-form" onSubmit={handleSubmit} className="space-y-4">
				{errorMessage && (
					<DenteStatusBanner tone="warning" message="Не удалось провести расход" detail={errorMessage} />
				)}

				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)] inline-flex items-center gap-1.5">
						<Tag size={13} />
						Быстрые шаблоны:
					</span>
					<div className="flex flex-wrap gap-1.5">
						{COMMON_PRESETS.map((p) => (
							<DenteButton
								key={p.label}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => applyPreset(p)}
							>
								{p.label}
							</DenteButton>
						))}
					</div>
				</div>

				{expenseReasons.length > 0 ? (
					<DenteSelect
						id="quick-expense-reason"
						label="Подставить из справочника статей"
						hint="Подставляется только в описание расхода"
						value={selectedReasonId}
						onChange={(val) => {
							setSelectedReasonId(val);
							setDescription((prev) => resolveReasonDescriptionDraft(expenseReasons, val, prev));
						}}
						options={[
							{ value: "", label: "Выберите статью из справочника" },
							...expenseReasons.map((reason) => ({
								value: reason.id,
								label: reason.name,
							})),
						]}
					/>
				) : reasonsError ? (
					<div
						role="alert"
						className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-muted)]"
					>
						<span>{reasonsError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadExpenseReasons()}
						>
							Повторить
						</DenteButton>
					</div>
				) : null}

				<div className="space-y-2">
					<DenteInput
						id="quick-expense-amount"
						label={`Сумма расхода (${currencySymbol}) *`}
						type="text"
						inputMode="decimal"
						required
						autoFocus
						placeholder={amountPlaceholder}
						value={amountRubStr}
						onChange={(e) => setAmountRubStr(e.target.value)}
						rightSlot={
							<span className="pr-2.5 text-xs font-semibold text-[var(--ink-muted)] pointer-events-none select-none">
								{currencySymbol}
							</span>
						}
						className="dente-money font-sans tabular-nums font-semibold"
					/>
					<div className="flex flex-wrap gap-1.5">
						{AMOUNT_PRESETS.map((val) => (
							<DenteButton
								key={val}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setAmountRubStr(String(val))}
							>
								+{formatMajorDisplayMoney(val, {
									currencyCode: effectiveCurrency,
									locale: effectiveLocale,
									trimWholeFraction: true,
								})}
							</DenteButton>
						))}
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteSelect
						id="quick-expense-category"
						label="Статья расхода *"
						value={category}
						onChange={(val) => {
							if (isRecordKey(val, EXPENSE_CATEGORY_LABELS_RU)) {
								setCategory(val);
							}
						}}
						options={(Object.keys(EXPENSE_CATEGORY_LABELS_RU) as ExpenseCategory[]).map((key) => ({
							value: key,
							label: QUICK_EXPENSE_CATEGORY_LABELS_RU[key] ?? EXPENSE_CATEGORY_LABELS_RU[key],
						}))}
					/>

					<DenteSelect
						id="quick-expense-payment-method"
						label="Источник списания *"
						value={paymentMethod}
						onChange={(val) => {
							if (isStringUnionValue(val, EXPENSE_PAYMENT_METHODS)) {
								setPaymentMethod(val);
							}
						}}
						options={[
							{ value: "cashless_invoice", label: "По счёту (безнал)" },
							{ value: "cash", label: "Наличные из кассы" },
							{ value: "corporate_card", label: "Корп. карта" },
							{ value: "bank_transfer", label: "Банк. перевод" },
						]}
					/>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteDateInput
						id="quick-expense-date"
						label="Дата расхода *"
						required
						clinicTimezone={clinicTimezone ?? undefined}
						value={expenseDate}
						onChange={setExpenseDate}
					/>

					<DenteInput
						id="quick-expense-vendor"
						label="Поставщик / Контрагент"
						type="text"
						placeholder="Например: поставщик материалов"
						value={vendorName}
						onChange={(e) => setVendorName(e.target.value)}
					/>
				</div>

				<DenteTextarea
					id="quick-expense-desc"
					label="Назначение платежа / Примечание"
					placeholder="Например: перчатки нитриловые, счёт за апрель"
					value={description}
					onChange={(e) => setDescription(e.target.value)}
					rows={2}
				/>
			</form>
		</ResponsiveModalSurface>
	);
};
