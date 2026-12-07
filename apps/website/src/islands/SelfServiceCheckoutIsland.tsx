import React, { useMemo, useState } from "react";
import { CheckCircle2, FileText, ShieldCheck } from "../components/Icons";
import { z } from "zod";
import {
	type BillingPeriodMonths,
	type DeploymentMode,
	TARIFF_PLANS,
	type TariffCode,
	calculateTariffQuote,
	getTariffPlan,
} from "../data/tariffsConfig";
import { formatWebsiteRubles } from "../lib/money";

const CheckoutFormSchema = z.object({
	contactName: z.string().trim().min(2, "Укажите имя или должность руководителя"),
	clinicInn: z
		.string()
		.trim()
		.regex(/^$|^\d{10}$|^\d{12}$/, "ИНН должен содержать 10 цифр для ООО или 12 цифр для ИП"),
	contactEmail: z.string().trim().email("Укажите корректную почту для счёта и лицензии"),
	accepted152FzAndEula: z.literal(true, {
		errorMap: () => ({ message: "Необходимо подтвердить согласие с лицензионной офертой и поручением по 152-ФЗ" }),
	}),
});

export interface SelfServiceCheckoutIslandProps {
	readonly initialTariff?: TariffCode | undefined;
}

export const SelfServiceCheckoutIsland: React.FC<SelfServiceCheckoutIslandProps> = ({
	initialTariff = "clinic_pro",
}) => {
	const [tariffCode, setTariffCode] = useState<TariffCode>(initialTariff);
	const [chairsCount, setChairsCount] = useState<number>(3);
	const [periodMonths, setPeriodMonths] = useState<BillingPeriodMonths>(12);
	const [deploymentMode, setDeploymentMode] = useState<DeploymentMode>("hybrid");
	const [paymentMethod, setPaymentMethod] = useState<"sbp" | "invoice_b2b">("invoice_b2b");
	const [tradeInVendor, setTradeInVendor] = useState<string>("none");
	const [tradeInMonths, setTradeInMonths] = useState<number>(0);
	const [partnerCode, setPartnerCode] = useState<string>("");
	const [contactName, setContactName] = useState<string>("");
	const [clinicInn, setClinicInn] = useState<string>("");
	const [contactEmail, setContactEmail] = useState<string>("");
	const [accepted152Fz, setAccepted152Fz] = useState<boolean>(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [submittedSummary, setSubmittedSummary] = useState<string | null>(null);

	const activePlan = useMemo(() => getTariffPlan(tariffCode), [tariffCode]);
	const quote = useMemo(
		() =>
			calculateTariffQuote({
				tariffCode,
				chairsCount,
				periodMonths,
				applyTrialQuickPayDiscount: false,
			}),
		[tariffCode, chairsCount, periodMonths],
	);

	const handlePlanChange = (nextCode: TariffCode) => {
		setTariffCode(nextCode);
		const plan = getTariffPlan(nextCode);
		setChairsCount((prev) => Math.max(plan.minChairs, Math.min(plan.maxChairs, prev)));
		setSubmittedSummary(null);
	};

	const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		setErrorMsg(null);
		const parsed = CheckoutFormSchema.safeParse({
			contactName,
			clinicInn,
			contactEmail,
			accepted152FzAndEula: accepted152Fz,
		});
		if (!parsed.success) {
			setErrorMsg(parsed.error.issues[0]?.message ?? "Проверьте заполнение формы");
			return;
		}
		if (paymentMethod === "invoice_b2b" && !parsed.data.clinicInn) {
			setErrorMsg("Для автосчёта на ООО или ИП укажите ИНН организации (10 или 12 цифр)");
			return;
		}

		const bonusNote =
			tradeInVendor !== "none" && tradeInMonths > 0 && periodMonths === 12
				? ` + зачёт до ${Math.min(6, tradeInMonths)} мес. при переезде`
				: "";
		const partnerNote = partnerCode.trim() ? ` (код партнёра: ${partnerCode.trim()})` : "";
		const actionLabel =
			tariffCode === "start_free"
				? "Доступ «Старт» готов к активации"
				: paymentMethod === "invoice_b2b"
				? `Сформирована заявка на автосчёт для ИНН ${parsed.data.clinicInn}`
				: "Сформирована ссылка на оплату по СБП или картой";

		setSubmittedSummary(
			`${actionLabel}: тариф «${activePlan.name}», ${quote.chairsCount} кресел, ${periodMonths} мес. — ${quote.formattedTotal}${bonusNote}${partnerNote}. Подтверждение и поручение по 152-ФЗ направим на ${parsed.data.contactEmail}.`,
		);
	};

	return (
		<form
			onSubmit={handleSubmit}
			className="dente-card p-5 sm:p-7 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
			data-testid="checkout-island"
			noValidate
		>
			<div className="lg:col-span-7 flex flex-col gap-5">
				<div>
					<h2 className="text-xl font-bold text-[var(--ink)]">
						Калькулятор тарифа и оформление без менеджера
					</h2>
					<p className="text-sm text-[var(--ink-2)] mt-1">
						Оплатите по СБП или получите счёт на ООО и ИП по ИНН — никаких сканов паспорта и ожидания в рабочие часы.
					</p>
				</div>

				<div className="flex flex-col gap-2">
					<span className="text-sm font-medium text-[var(--ink-2)]">1. Выберите тариф</span>
					<div className="dente-segmented w-full" role="group" aria-label="Выбор тарифа">
						{TARIFF_PLANS.map((plan) => (
							<button
								key={plan.code}
								type="button"
								className="dente-segmented-btn flex-1 text-xs sm:text-sm"
								aria-pressed={tariffCode === plan.code}
								onClick={() => handlePlanChange(plan.code)}
							>
								{plan.name}
							</button>
						))}
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<label className="flex flex-col gap-1.5 text-sm">
						<div className="flex justify-between">
							<span className="font-medium text-[var(--ink-2)]">Кресел в клинике</span>
							<span className="dente-money font-bold text-[var(--ink)]">{quote.chairsCount}</span>
						</div>
						<input
							type="range"
							min={activePlan.minChairs}
							max={Math.min(30, activePlan.maxChairs)}
							value={quote.chairsCount}
							disabled={tariffCode === "start_free"}
							onChange={(e) => setChairsCount(Number(e.target.value))}
							aria-label="Количество кресел"
							className="w-full accent-[#0d9488] h-6"
						/>
					</label>

					<div className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Период оплаты</span>
						<div className="dente-segmented w-full" role="group" aria-label="Период оплаты">
							{([1, 6, 12] as const).map((m) => (
								<button
									key={m}
									type="button"
									className="dente-segmented-btn flex-1 text-xs"
									aria-pressed={periodMonths === m}
									onClick={() => setPeriodMonths(m)}
								>
									{m === 1 ? "1 мес" : m === 6 ? "6 мес (-10%)" : "12 мес (-20%)"}
								</button>
							))}
						</div>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Режим работы базы</span>
						<div className="dente-segmented w-full" role="group" aria-label="Режим работы">
							{(
								[
									{ id: "desktop_local", label: "ПК клиники" },
									{ id: "cloud_saas", label: "Облако РФ" },
									{ id: "hybrid", label: "Гибрид" },
								] as const
							).map((mode) => (
								<button
									key={mode.id}
									type="button"
									className="dente-segmented-btn flex-1 text-xs"
									aria-pressed={deploymentMode === mode.id}
									onClick={() => setDeploymentMode(mode.id)}
								>
									{mode.label}
								</button>
							))}
						</div>
					</div>

					<div className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Зачёт остатка старой программы</span>
						<div className="flex gap-2">
							<select
								value={tradeInVendor}
								onChange={(e) => {
									setTradeInVendor(e.target.value);
									if (e.target.value !== "none" && tradeInMonths === 0) setTradeInMonths(3);
								}}
								aria-label="Текущая программа для зачёта"
								className="dente-input flex-1"
							>
								<option value="none">Без зачёта</option>
								<option value="ident">IDENT</option>
								<option value="dentalpro">DentalPRO</option>
								<option value="1c">1С:Стоматология</option>
								<option value="macdent">MacDent</option>
								<option value="infodent">Инфодент</option>
							</select>
							{tradeInVendor !== "none" && (
								<input
									type="number"
									min={1}
									max={6}
									value={tradeInMonths}
									onChange={(e) => setTradeInMonths(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
									aria-label="Осталось оплаченных месяцев"
									className="dente-input !w-20 text-center"
								/>
							)}
						</div>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Контактное лицо</span>
						<input
							type="text"
							value={contactName}
							onChange={(e) => setContactName(e.target.value)}
							placeholder="Ирина Соколова, управляющая"
							className="dente-input"
						/>
					</label>
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Почта для счёта и лицензии</span>
						<input
							type="email"
							value={contactEmail}
							onChange={(e) => setContactEmail(e.target.value)}
							placeholder="clinic@example.ru"
							className="dente-input"
						/>
					</label>
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">ИНН клиники (для ООО или ИП)</span>
						<input
							type="text"
							inputMode="numeric"
							maxLength={12}
							value={clinicInn}
							onChange={(e) => setClinicInn(e.target.value.replace(/\D/g, ""))}
							placeholder="10 или 12 цифр"
							className="dente-input"
						/>
					</label>
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Код партнёра (если есть)</span>
						<input
							type="text"
							maxLength={32}
							value={partnerCode}
							onChange={(e) => setPartnerCode(e.target.value)}
							placeholder="Необязательно"
							className="dente-input"
						/>
					</label>
				</div>
			</div>

			<div className="lg:col-span-5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 flex flex-col gap-4">
				<div className="flex items-center justify-between">
					<span className="text-sm font-semibold text-[var(--ink)]">{activePlan.name}</span>
					<span className="dente-badge">{activePlan.chairsLabel}</span>
				</div>

				<div className="border-y border-[var(--line)] py-3 space-y-2">
					<div className="flex items-baseline justify-between">
						<span className="text-xs text-[var(--ink-muted)]">В пересчёте на месяц</span>
						<span className="dente-money text-lg font-bold text-[var(--ink)]" data-testid="checkout-monthly">
							{quote.formattedMonthly}
						</span>
					</div>
					<div className="flex items-baseline justify-between">
						<span className="text-xs text-[var(--ink-muted)]">Итого к оплате ({periodMonths} мес.)</span>
						<span className="dente-money text-2xl font-bold text-[var(--primary)]" data-testid="checkout-total">
							{quote.formattedTotal}
						</span>
					</div>
					{quote.periodDiscountKopecks > 0 && (
						<div className="flex items-baseline justify-between text-xs text-[var(--success-fg)]">
							<span>Ваша экономия за период</span>
							<span className="dente-money font-semibold">
								{formatWebsiteRubles(quote.periodDiscountKopecks)}
							</span>
						</div>
					)}
				</div>

				<div className="flex flex-col gap-1.5 text-sm">
					<span className="font-medium text-[var(--ink-2)]">Способ оплаты</span>
					<div className="dente-segmented w-full" role="group" aria-label="Способ оплаты">
						<button
							type="button"
							className="dente-segmented-btn flex-1 text-xs"
							aria-pressed={paymentMethod === "invoice_b2b"}
							onClick={() => setPaymentMethod("invoice_b2b")}
						>
							Счёт по ИНН
						</button>
						<button
							type="button"
							className="dente-segmented-btn flex-1 text-xs"
							aria-pressed={paymentMethod === "sbp"}
							onClick={() => setPaymentMethod("sbp")}
						>
							СБП или карта
						</button>
					</div>
				</div>

				<label className="flex items-start gap-2.5 text-xs text-[var(--ink-2)] cursor-pointer select-none">
					<input
						type="checkbox"
						checked={accepted152Fz}
						onChange={(e) => setAccepted152Fz(e.target.checked)}
						className="mt-0.5 w-4 h-4 accent-[#0d9488] shrink-0"
					/>
					<span>
						Принимаю условия лицензионного договора-оферты и двустороннего поручения на обработку персональных данных по 152-ФЗ (ч. 3 ст. 6).
					</span>
				</label>

				{errorMsg && (
					<div className="rounded-xl border border-[var(--danger-fg)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger-fg)]">
						{errorMsg}
					</div>
				)}

				{submittedSummary && (
					<div
						className="rounded-xl border border-[var(--success-fg)]/30 bg-[var(--success-soft)] px-3 py-2.5 text-xs text-[var(--success-fg)] flex items-start gap-2"
						data-testid="checkout-confirmation"
					>
						<CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
						<span>{submittedSummary}</span>
					</div>
				)}

				<button type="submit" className="dente-btn-primary w-full">
					<FileText className="w-4 h-4" />
					<span>
						{tariffCode === "start_free"
							? "Открыть бесплатный старт"
							: paymentMethod === "invoice_b2b"
							? "Сформировать счёт на клинику"
							: "Перейти к оплате по СБП"}
					</span>
				</button>

				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" />
					<span>14 дней полного тест-драйва без привязки банковской карты.</span>
				</div>
			</div>
		</form>
	);
};

export default SelfServiceCheckoutIsland;
