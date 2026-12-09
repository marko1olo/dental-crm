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
	rubToKopecks,
} from "@dental/shared";
import { useAppLogicContext } from "../../contexts/AppLogicContext";
import { createExpense } from "../../lib/expensesApi";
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
	{ label: "Коммуналка и свет", category: "utilities", vendor: "Мосэнергосбыт", description: "Электроэнергия и водоснабжение" },
	{ label: "Интернет и телефония", category: "utilities", vendor: "Провайдер связи", description: "Связь и интернет в клинике" },
	{ label: "Реклама и таргет", category: "marketing", vendor: "Яндекс Директ", description: "Контекстная реклама и лидогенерация" },
];

const EXPENSE_PAYMENT_METHODS: readonly ExpensePaymentMethod[] = [
	"cashless_invoice",
	"cash",
	"corporate_card",
	"bank_transfer",
];

const AMOUNT_PRESETS = [1000, 3000, 5000, 10000, 25000, 50000, 100000];

function toLocalIsoDate(date = new Date()): string {
	const y = date.getFullYear();
	const m = String(date.getMonth() + 1).padStart(2, "0");
	const d = String(date.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

export const QuickExpenseModal: React.FC<QuickExpenseModalProps> = ({
	isOpen,
	onClose,
	onSuccess,
	initialCategory = "supplies",
}) => {
	const appLogic = useAppLogicContext();
	const auth = appLogic.auth;

	const todayIso = toLocalIsoDate();

	const [category, setCategory] = useState<ExpenseCategory>(initialCategory);
	const [amountRubStr, setAmountRubStr] = useState<string>("");
	const [expenseDate, setExpenseDate] = useState<string>(todayIso);
	const [vendorName, setVendorName] = useState<string>("");
	const [description, setDescription] = useState<string>("");
	const [paymentMethod, setPaymentMethod] = useState<ExpensePaymentMethod>("cashless_invoice");
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	useEffect(() => {
		if (isOpen) {
			setCategory(initialCategory);
			setExpenseDate(toLocalIsoDate());
			setAmountRubStr("");
			setVendorName("");
			setDescription("");
			setPaymentMethod("cashless_invoice");
			setErrorMessage(null);
		}
	}, [isOpen, initialCategory]);

	// Desktop Keyboard Navigation: Esc closes modal
	useEffect(() => {
		const handleKeyDown = (e: globalThis.KeyboardEvent) => {
			if (e.key === "Escape" && isOpen && !isSubmitting) {
				onClose();
			}
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, isSubmitting, onClose]);

	const applyPreset = useCallback((preset: typeof COMMON_PRESETS[0]) => {
		setCategory(preset.category);
		if (preset.vendor && !vendorName) setVendorName(preset.vendor);
		if (preset.description && !description) setDescription(preset.description);
	}, [vendorName, description]);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (isSubmitting) return;
		setErrorMessage(null);

		const amountNum = parseFloat(amountRubStr.replace(/\s+/g, "").replace(",", "."));
		if (isNaN(amountNum) || amountNum <= 0) {
			setErrorMessage("Укажите корректную сумму расхода в рублях.");
			return;
		}

		if (!expenseDate || !/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) {
			setErrorMessage("Укажите корректную дату расхода (ГГГГ-ММ-ДД).");
			return;
		}

		try {
			setIsSubmitting(true);
			const headers = auth.denteClinicalMutationHeaders();
			const amountKopecks = rubToKopecks(amountNum);

			await createExpense(headers, {
				category,
				amountKopecks,
				expenseDate,
				vendorName: vendorName.trim() || null,
				description: description.trim() || null,
				paymentMethod,
				periodicity: "one_time",
			});

			showToast("Расход успешно внесен в кассу и P&L", "success");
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
			onClose={onClose}
			title="Внесение расхода клиники"
			subtitle="Операционные расходы, закупки и оплата поставщикам"
			size="md"
			testId="quick-expense-modal"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onClose}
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
						{isSubmitting ? "Сохранение..." : "Провести расход"}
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

				<div className="space-y-2">
					<DenteInput
						id="quick-expense-amount"
						label="Сумма расхода (₽) *"
						type="text"
						inputMode="decimal"
						required
						autoFocus
						placeholder="0.00"
						value={amountRubStr}
						onChange={(e) => setAmountRubStr(e.target.value)}
						rightSlot={<span className="text-xs font-semibold text-[var(--ink-muted)]">₽</span>}
						className="font-mono font-semibold"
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
								+{val.toLocaleString("ru-RU")} ₽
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
						options={Object.entries(EXPENSE_CATEGORY_LABELS_RU).map(([key, label]) => ({
							value: key,
							label,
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
							{ value: "cashless_invoice", label: "Безналичный расчет (по счету)" },
							{ value: "cash", label: "Наличные из кассы клиники" },
							{ value: "corporate_card", label: "Корпоративная карта" },
							{ value: "bank_transfer", label: "Банковский перевод" },
						]}
					/>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteDateInput
						id="quick-expense-date"
						label="Дата расхода *"
						required
						value={expenseDate}
						onChange={setExpenseDate}
					/>

					<DenteInput
						id="quick-expense-vendor"
						label="Поставщик / Контрагент"
						type="text"
						placeholder="Например: ООО Дентал Маркет"
						value={vendorName}
						onChange={(e) => setVendorName(e.target.value)}
					/>
				</div>

				<DenteTextarea
					id="quick-expense-desc"
					label="Назначение платежа / Примечание"
					placeholder="Краткое описание закупки или счета..."
					value={description}
					onChange={(e) => setDescription(e.target.value)}
					rows={2}
				/>
			</form>
		</ResponsiveModalSurface>
	);
};
