import React, { useMemo, useRef, useState } from "react";
import { z } from "zod";
import { ArrowRight, CheckCircle2, FileText, ShieldCheck } from "../components/Icons";
import {
	type BillingPeriodMonths,
	type DeploymentMode,
	TARIFF_PLANS,
	type TariffCode,
	calculateTariffQuote,
	getTariffPlan,
} from "../data/tariffsConfig";
import {
	type ConfirmedCheckoutOrder,
	buildCheckoutPayloadSignature,
	buildControlPlaneCheckoutPayload,
	createCheckoutIdempotencyKey,
	mapPaymentMethodToControlPlane,
	mapTariffToControlPlanePlan,
	submitControlPlaneCheckout,
} from "../lib/checkoutClient";
import { formatWebsiteRubles } from "../lib/money";

const PaidCheckoutFormSchema = z.object({
	clinicName: z.string().trim().min(2, "Укажите название клиники или ИП (от 2 символов)").max(160),
	clinicInn: z
		.string()
		.trim()
		.regex(/^\d{10}(\d{2})?$/, "Укажите ИНН организации (10 цифр) или ИП (12 цифр)"),
	contactEmail: z
		.string()
		.trim()
		.email("Укажите корректную почту для счёта и лицензии")
		.max(160),
	contactPhone: z
		.string()
		.trim()
		.min(7, "Укажите контактный телефон (не короче 7 символов)")
		.max(32),
	partnerCode: z
		.string()
		.trim()
		.transform((v) => v.toUpperCase())
		.refine(
			(v) => v.length === 0 || /^[A-Z0-9_-]{3,32}$/.test(v),
			"Код партнёра может содержать латиницу, цифры, «-» и «_» (от 3 до 32 символов)",
		),
	acceptedOffer: z.literal(true, {
		errorMap: () => ({ message: "Отметьте принятие лицензионного договора-оферты" }),
	}),
	acceptedPdn: z.literal(true, {
		errorMap: () => ({ message: "Отметьте отдельное согласие на обработку персональных данных" }),
	}),
	acceptedDpa: z.literal(true, {
		errorMap: () => ({
			message: "Отметьте принятие поручения на обработку персональных данных (ч. 3 ст. 6 152-ФЗ)",
		}),
	}),
});

export interface SelfServiceCheckoutIslandProps {
	readonly initialTariff?: TariffCode | undefined;
}

interface ConfirmedCheckoutState {
	readonly order: ConfirmedCheckoutOrder;
	readonly safePaymentUrl: string | null;
	readonly idempotentReplay: boolean;
}

export const SelfServiceCheckoutIsland: React.FC<SelfServiceCheckoutIslandProps> = ({
	initialTariff = "clinic_pro",
}) => {
	const [tariffCode, setTariffCode] = useState<TariffCode>(initialTariff);
	const [chairsCount, setChairsCount] = useState<number>(() => {
		const plan = getTariffPlan(initialTariff);
		return Math.max(plan.minChairs, Math.min(plan.maxChairs, 3));
	});
	const [periodMonths, setPeriodMonths] = useState<BillingPeriodMonths>(12);
	const [deploymentMode, setDeploymentMode] = useState<DeploymentMode>("hybrid");
	const [paymentMethod, setPaymentMethod] = useState<"sbp" | "invoice_b2b">("invoice_b2b");
	const [tradeInVendor, setTradeInVendor] = useState<string>("none");
	const [tradeInProofRef, setTradeInProofRef] = useState<string>("");
	const [partnerCode, setPartnerCode] = useState<string>("");
	const [clinicName, setClinicName] = useState<string>("");
	const [clinicInn, setClinicInn] = useState<string>("");
	const [contactEmail, setContactEmail] = useState<string>("");
	const [contactPhone, setContactPhone] = useState<string>("");

	// Отдельные, изначально НЕ отмеченные согласия (152-ФЗ, поправки 2025 № 156-ФЗ)
	const [acceptedOffer, setAcceptedOffer] = useState<boolean>(false);
	const [acceptedPdn, setAcceptedPdn] = useState<boolean>(false);
	const [acceptedDpa, setAcceptedDpa] = useState<boolean>(false);
	const [acceptedMarketing, setAcceptedMarketing] = useState<boolean>(false);

	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [confirmed, setConfirmed] = useState<ConfirmedCheckoutState | null>(null);

	const inFlightRef = useRef<boolean>(false);
	const idemRef = useRef<{ signature: string; key: string } | null>(null);

	const activePlan = useMemo(() => getTariffPlan(tariffCode), [tariffCode]);
	const hasValidTradeIn = tradeInVendor !== "none" && tradeInProofRef.trim().length >= 4;
	const quote = useMemo(
		() =>
			calculateTariffQuote({
				tariffCode,
				chairsCount,
				periodMonths,
				hasValidTradeIn,
			}),
		[tariffCode, chairsCount, periodMonths, hasValidTradeIn],
	);

	const isStartFree = mapTariffToControlPlanePlan(tariffCode) === null;

	const handlePlanChange = (nextCode: TariffCode) => {
		setTariffCode(nextCode);
		const plan = getTariffPlan(nextCode);
		setChairsCount((prev) => Math.max(plan.minChairs, Math.min(plan.maxChairs, prev)));
		setConfirmed(null);
		setErrorMsg(null);
	};

	const executeCheckout = async () => {
		if (inFlightRef.current) return;

		setErrorMsg(null);
		setConfirmed(null);

		const mappedPlan = mapTariffToControlPlanePlan(tariffCode);
		if (!mappedPlan) {
			setErrorMsg("Тариф «Старт» открывается через бесплатную песочницу без оформления счёта.");
			return;
		}

		const parsed = PaidCheckoutFormSchema.safeParse({
			clinicName,
			clinicInn,
			contactEmail,
			contactPhone,
			partnerCode,
			acceptedOffer,
			acceptedPdn,
			acceptedDpa,
		});
		if (!parsed.success) {
			setErrorMsg(parsed.error.issues[0]?.message ?? "Проверьте заполнение формы");
			return;
		}

		const trimmedProof = tradeInProofRef.trim();
		if (tradeInVendor !== "none" && trimmedProof.length > 0 && trimmedProof.length < 4) {
			setErrorMsg("Номер договора или счёта старой программы должен содержать минимум 4 символа");
			return;
		}

		const payload = buildControlPlaneCheckoutPayload({
			clinicName: parsed.data.clinicName,
			inn: parsed.data.clinicInn,
			contactEmail: parsed.data.contactEmail,
			contactPhone: parsed.data.contactPhone,
			planCode: mappedPlan,
			chairsCount: quote.chairsCount,
			months: periodMonths,
			paymentMethod: mapPaymentMethodToControlPlane(paymentMethod),
			referralCode: parsed.data.partnerCode || undefined,
			tradeInSourceCrm: tradeInVendor !== "none" ? tradeInVendor : undefined,
			tradeInProofRef: trimmedProof || undefined,
		});

		const signature = buildCheckoutPayloadSignature(payload);
		const idempotencyKey =
			idemRef.current && idemRef.current.signature === signature
				? idemRef.current.key
				: createCheckoutIdempotencyKey();
		idemRef.current = { signature, key: idempotencyKey };

		inFlightRef.current = true;
		setIsSubmitting(true);

		try {
			const result = await submitControlPlaneCheckout({
				payload,
				idempotencyKey,
			});

			if (!result.ok) {
				setErrorMsg(result.message);
				return;
			}

			setConfirmed({
				order: result.order,
				safePaymentUrl: result.safePaymentUrl,
				idempotentReplay: result.idempotentReplay,
			});
		} finally {
			inFlightRef.current = false;
			setIsSubmitting(false);
		}
	};

	const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
		e.preventDefault();
		void executeCheckout();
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
						Выставьте счёт на ООО или ИП либо выберите оплату по СБП — без сканов паспорта и ожидания звонка.
					</p>
				</div>

				<div className="flex flex-col gap-2">
					<span className="text-sm font-medium text-[var(--ink-2)]">1. Выберите тариф</span>
					<div className="dente-segmented w-full !grid grid-cols-2 sm:!inline-flex" role="group" aria-label="Выбор тарифа">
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
							disabled={isStartFree}
							onChange={(e) => setChairsCount(Number(e.target.value))}
							aria-label="Количество кресел"
							className="w-full accent-[#0d9488] h-11 md:h-6"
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
									onClick={() => {
										setPeriodMonths(m);
										setConfirmed(null);
									}}
								>
									{m === 1 ? "1 мес" : m === 6 ? "6 мес" : "12 мес (-15%)"}
								</button>
							))}
						</div>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					<div className="flex flex-col gap-1.5 text-sm">
						<span className="font-medium text-[var(--ink-2)]">Где работает база</span>
						<div className="dente-segmented w-full" role="group" aria-label="Где работает база">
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
						<span className="font-medium text-[var(--ink-2)]">Зачёт старой программы (по желанию)</span>
						<select
							value={tradeInVendor}
							onChange={(e) => {
								setTradeInVendor(e.target.value);
								if (e.target.value === "none") setTradeInProofRef("");
							}}
							aria-label="Текущая программа для зачёта"
							className="dente-input"
						>
							<option value="none">Без зачёта</option>
							<option value="ident">IDENT</option>
							<option value="dentalpro">DentalPRO</option>
							<option value="1c">1С:Стоматология</option>
							<option value="macdent">MacDent</option>
							<option value="infodent">Инфодент</option>
						</select>
					</div>
				</div>

				{tradeInVendor !== "none" && !isStartFree && (
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">
							Номер договора или счёта старой программы (скидка 20% за переезд)
						</span>
						<input
							type="text"
							maxLength={128}
							value={tradeInProofRef}
							onChange={(e) => setTradeInProofRef(e.target.value)}
							placeholder="Например: Счёт № 1245 от 10.10.2026"
							className="dente-input"
						/>
					</label>
				)}

				{!isStartFree && (
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<label className="flex flex-col gap-1 text-sm">
							<span className="font-medium text-[var(--ink-2)]">Название клиники или ИП</span>
							<input
								type="text"
								maxLength={160}
								value={clinicName}
								onChange={(e) => setClinicName(e.target.value)}
								placeholder="Стоматология или ФИО ИП"
								className="dente-input"
								data-testid="checkout-clinic-name"
							/>
						</label>
						<label className="flex flex-col gap-1 text-sm">
							<span className="font-medium text-[var(--ink-2)]">ИНН клиники (ООО или ИП)</span>
							<input
								type="text"
								inputMode="numeric"
								maxLength={12}
								value={clinicInn}
								onChange={(e) => setClinicInn(e.target.value.replace(/\D/g, ""))}
								placeholder="10 или 12 цифр"
								className="dente-input"
								data-testid="checkout-inn"
							/>
						</label>
						<label className="flex flex-col gap-1 text-sm">
							<span className="font-medium text-[var(--ink-2)]">Почта для счёта и лицензии</span>
							<input
								type="email"
								maxLength={160}
								value={contactEmail}
								onChange={(e) => setContactEmail(e.target.value)}
								placeholder="clinic@example.ru"
								className="dente-input"
								data-testid="checkout-email"
							/>
						</label>
						<label className="flex flex-col gap-1 text-sm">
							<span className="font-medium text-[var(--ink-2)]">Телефон для связи по счёту</span>
							<input
								type="tel"
								maxLength={32}
								value={contactPhone}
								onChange={(e) => setContactPhone(e.target.value)}
								placeholder="+7 900 000-00-00"
								className="dente-input"
								data-testid="checkout-phone"
							/>
						</label>
						<label className="flex flex-col gap-1 text-sm sm:col-span-2">
							<span className="font-medium text-[var(--ink-2)]">Код партнёра (необязательно)</span>
							<input
								type="text"
								maxLength={32}
								value={partnerCode}
								onChange={(e) => setPartnerCode(e.target.value)}
								placeholder="Например: PARTNER-01"
								className="dente-input"
							/>
						</label>
					</div>
				)}
			</div>

			<div className="lg:col-span-5 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-5 flex flex-col gap-4">
				<div className="flex items-center justify-between gap-2">
					<span className="text-sm font-semibold text-[var(--ink)]">{activePlan.name}</span>
					<span className="dente-badge">{activePlan.chairsLabel}</span>
				</div>

				<div className="border-y border-[var(--line)] py-3 space-y-2">
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-xs text-[var(--ink-muted)]">В пересчёте на месяц</span>
						<span className="dente-money text-lg font-bold text-[var(--ink)]" data-testid="checkout-monthly">
							{quote.formattedMonthly}
						</span>
					</div>
					<div className="flex items-baseline justify-between gap-2">
						<span className="text-xs text-[var(--ink-muted)]">Предварительный расчёт ({periodMonths} мес.)</span>
						<span className="dente-money text-2xl font-bold text-[var(--accent-text)]" data-testid="checkout-total">
							{quote.formattedTotal}
						</span>
					</div>
					{quote.periodDiscountKopecks > 0 && (
						<div className="flex items-baseline justify-between text-xs text-[var(--success-fg)]">
							<span>Скидка за оплату на 12 мес. (15%)</span>
							<span className="dente-money font-semibold">
								−{formatWebsiteRubles(quote.periodDiscountKopecks)}
							</span>
						</div>
					)}
					{quote.tradeInDiscountKopecks > 0 && (
						<div className="flex items-baseline justify-between text-xs text-[var(--success-fg)]">
							<span>Скидка за переезд с другой программы (20%)</span>
							<span className="dente-money font-semibold">
								−{formatWebsiteRubles(quote.tradeInDiscountKopecks)}
							</span>
						</div>
					)}
					{!isStartFree && (
						<p className="text-[11px] text-[var(--ink-muted)] leading-snug pt-1">
							Итоговую сумму и номер счёта система фиксирует в момент оформления.
						</p>
					)}
				</div>

				{isStartFree ? (
					<div className="space-y-3">
						<p className="text-xs text-[var(--ink-2)] leading-relaxed">
							Тариф «Старт» работает в браузерной песочнице без счёта, карты и ввода контактов. Автоматическое создание отдельного бесплатного рабочего пространства подключается отдельно.
						</p>
						<a href="/demo" className="dente-btn-primary w-full">
							<span>Открыть бесплатную песочницу</span>
							<ArrowRight className="w-4 h-4" />
						</a>
					</div>
				) : (
					<>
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

						<fieldset className="flex flex-col gap-2 text-xs text-[var(--ink-2)] border-0 p-0 m-0">
							<legend className="font-medium text-[var(--ink)] mb-1">
								Документы и согласия (отмечаются отдельно)
							</legend>

							<label className="flex items-start gap-2.5 cursor-pointer select-none min-h-[44px] py-1.5">
								<input
									type="checkbox"
									checked={acceptedOffer}
									onChange={(e) => setAcceptedOffer(e.target.checked)}
									data-testid="consent-offer"
									className="mt-0.5 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
								/>
								<span>
									Принимаю условия{" "}
									<a href="/legal/offer" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">
										лицензионного договора-оферты
									</a>
									.
								</span>
							</label>

							<label className="flex items-start gap-2.5 cursor-pointer select-none min-h-[44px] py-1.5">
								<input
									type="checkbox"
									checked={acceptedPdn}
									onChange={(e) => setAcceptedPdn(e.target.checked)}
									data-testid="consent-pdn"
									className="mt-0.5 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
								/>
								<span>
									Даю отдельное{" "}
									<a href="/legal/pdn-consent" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">
										согласие на обработку персональных данных
									</a>{" "}
									(ст. 9 152-ФЗ) и подтверждаю ознакомление с{" "}
									<a href="/legal/privacy" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">
										Политикой обработки персональных данных
									</a>
									.
								</span>
							</label>

							<label className="flex items-start gap-2.5 cursor-pointer select-none min-h-[44px] py-1.5">
								<input
									type="checkbox"
									checked={acceptedDpa}
									onChange={(e) => setAcceptedDpa(e.target.checked)}
									data-testid="consent-dpa"
									className="mt-0.5 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
								/>
								<span>
									Принимаю условия{" "}
									<a href="/legal/dpa" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">
										поручения на обработку персональных данных
									</a>{" "}
									для работы программы (ч. 3 ст. 6 152-ФЗ).
								</span>
							</label>

							<label className="flex items-start gap-2.5 cursor-pointer select-none min-h-[44px] py-1.5">
								<input
									type="checkbox"
									checked={acceptedMarketing}
									onChange={(e) => setAcceptedMarketing(e.target.checked)}
									data-testid="consent-marketing"
									className="mt-0.5 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0"
								/>
								<span>
									Необязательно: согласен получать{" "}
									<a href="/legal/consent-comms" className="text-[var(--accent-text)] underline underline-offset-2 py-0.5">
										новости обновлений и спецпредложения
									</a>
									.
								</span>
							</label>
						</fieldset>

						{errorMsg && (
							<div
								role="alert"
								data-testid="checkout-error"
								className="rounded-xl border border-[var(--danger-fg)]/30 bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger-fg)] flex flex-col gap-2"
							>
								<span>{errorMsg}</span>
								<button
									type="button"
									onClick={() => void executeCheckout()}
									disabled={isSubmitting}
									className="dente-btn-secondary md:!h-8 !px-3 text-xs w-fit"
								>
									Повторить
								</button>
							</div>
						)}

						{confirmed && (
							<div
								className="rounded-xl border border-[var(--success-fg)]/30 bg-[var(--success-soft)] px-3 py-2.5 text-xs text-[var(--success-fg)] flex flex-col gap-2"
								data-testid="checkout-confirmation"
							>
								<div className="flex items-start gap-2">
									<CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
									<div className="space-y-1">
										<div className="font-semibold">
											{confirmed.order.invoiceNumber
												? `Заказ оформлен: счёт ${confirmed.order.invoiceNumber}`
												: `Заказ оформлен: № ${confirmed.order.id}`}
										</div>
										<div>
											Итоговая сумма:{" "}
											<strong className="dente-money">
												{formatWebsiteRubles(confirmed.order.netAmountKopecks)}
											</strong>{" "}
											· {confirmed.order.chairsCount} кресел · {confirmed.order.months} мес.
											{confirmed.idempotentReplay ? " (повторно возвращён уже созданный заказ)" : ""}
										</div>
									</div>
								</div>
								{confirmed.safePaymentUrl && (
									<a
										href={confirmed.safePaymentUrl}
										rel="noopener noreferrer"
										className="dente-btn-primary md:!h-9 text-xs w-fit"
									>
										Перейти к оплате
									</a>
								)}
							</div>
						)}

						<button
							type="submit"
							aria-busy={isSubmitting}
							disabled={isSubmitting}
							className="dente-btn-primary w-full"
						>
							<FileText className="w-4 h-4" />
							<span>
								{isSubmitting
									? "Отправляем заказ…"
									: paymentMethod === "invoice_b2b"
									? "Выставить счёт на клинику"
									: "Оформить заказ и перейти к оплате"}
							</span>
						</button>
					</>
				)}

				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
					<span>14 дней тест-драйва без привязки банковской карты.</span>
				</div>
			</div>
		</form>
	);
};

export default SelfServiceCheckoutIsland;
