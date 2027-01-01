import React, { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { validateRussianInn } from "../../../../packages/shared/src/finance/tax/validators";
import { ArrowRight, CheckCircle2, FileText, ShieldCheck } from "../components/Icons";
import {
	LEGAL_OPERATOR_CONFIG,
	hasPublishedLegalRequisites,
} from "../data/legalDocuments";
import {
	type BillingPeriodMonths,
	type DeploymentMode,
	TARIFF_PLANS,
	type TariffCode,
	calculateTariffQuote,
	getTariffPlan,
} from "../data/tariffsConfig";
import { formatChairsNominative } from "../data/lossCalculator";
import {
	type CheckoutOrderStatusSnapshot,
	type ConfirmedCheckoutOrder,
	type SavedCheckoutOrderAccess,
	buildCheckoutPayloadSignature,
	buildControlPlaneCheckoutPayload,
	clearSavedCheckoutOrderAccess,
	createCheckoutIdempotencyKey,
	fetchControlPlaneOrderStatus,
	formatCheckoutOrderStatusRu,
	mapDeploymentModeToControlPlane,
	mapPaymentMethodToControlPlane,
	mapTariffToControlPlanePlan,
	readSavedCheckoutOrderAccess,
	readStoredCheckoutAttribution,
	saveCheckoutOrderAccess,
	submitControlPlaneCheckout,
	toDisplayablePaymentUrl,
} from "../lib/checkoutClient";
import { buildLiveDemoUrl } from "../lib/demoLinks";
import { formatWebsiteRubles, rublesToKopecks } from "../lib/money";

export const CHECKOUT_PAYBACK_BENCHMARK_CHECK_RUBLES = 7_500;

export interface ParsedCheckoutDeepLink {
	readonly applied: boolean;
	readonly tariffCode: TariffCode;
	readonly chairsCount: number;
}

const PLAN_QUERY_ALIAS: Readonly<Record<string, TariffCode>> = {
	start_free: "start_free",
	start: "start_free",
	solo_1_3: "solo_1_3",
	solo: "solo_1_3",
	clinic_pro: "clinic_pro",
	clinic: "clinic_pro",
	network_enterprise: "network_enterprise",
	network: "network_enterprise",
};

export const MAX_CHECKOUT_CHAIRS = 200;

/**
 * Подбирает минимальный подходящий платный тариф под число кресел (1..200).
 */
export function recommendTariffForChairs(chairsCount: number): Exclude<TariffCode, "start_free"> {
	if (chairsCount <= 3) return "solo_1_3";
	if (chairsCount <= 10) return "clinic_pro";
	return "network_enterprise";
}

/**
 * Разбирает параметры `?chairs=N` (целое 1..200) и `?plan=...` из URL.
 * Невалидные значения (`0`, `999`, `abc`, дробные, отрицательные) безопасно игнорируются.
 * Если запрошенное число кресел превышает `maxChairs` выбранного тарифа, автоматически подбирается старший тариф.
 */
export function parseCheckoutDeepLinkParams(
	search: string,
	fallbackTariff: TariffCode = "clinic_pro",
	fallbackChairs = 3,
): ParsedCheckoutDeepLink {
	const fallbackPlan = getTariffPlan(fallbackTariff);
	const safeFallbackChairs = Math.max(
		fallbackPlan.minChairs,
		Math.min(Math.min(MAX_CHECKOUT_CHAIRS, fallbackPlan.maxChairs), Math.round(fallbackChairs)),
	);

	const params = new URLSearchParams(search);
	const rawPlan = params.get("plan")?.trim().toLowerCase() ?? "";
	const parsedPlan: TariffCode | undefined = rawPlan ? PLAN_QUERY_ALIAS[rawPlan] : undefined;

	const rawChairs = params.get("chairs")?.trim() ?? "";
	let parsedChairs: number | undefined;
	if (/^\d+$/.test(rawChairs)) {
		const candidate = Number.parseInt(rawChairs, 10);
		if (Number.isInteger(candidate) && candidate >= 1 && candidate <= MAX_CHECKOUT_CHAIRS) {
			parsedChairs = candidate;
		}
	}

	if (parsedPlan === undefined && parsedChairs === undefined) {
		return {
			applied: false,
			tariffCode: fallbackTariff,
			chairsCount: safeFallbackChairs,
		};
	}

	if (parsedChairs !== undefined && parsedPlan === undefined) {
		const matchedTariff = recommendTariffForChairs(parsedChairs);
		return {
			applied: true,
			tariffCode: matchedTariff,
			chairsCount: parsedChairs,
		};
	}

	const chosenTariff = parsedPlan ?? fallbackTariff;
	const chosenPlan = getTariffPlan(chosenTariff);

	if (parsedChairs !== undefined) {
		if (parsedChairs > chosenPlan.maxChairs) {
			const upgradedTariff = recommendTariffForChairs(parsedChairs);
			return {
				applied: true,
				tariffCode: upgradedTariff,
				chairsCount: parsedChairs,
			};
		}
		const clamped = Math.max(
			chosenPlan.minChairs,
			Math.min(Math.min(MAX_CHECKOUT_CHAIRS, chosenPlan.maxChairs), parsedChairs),
		);
		return {
			applied: true,
			tariffCode: chosenTariff,
			chairsCount: clamped,
		};
	}

	const clampedForPlan = Math.max(
		chosenPlan.minChairs,
		Math.min(Math.min(MAX_CHECKOUT_CHAIRS, chosenPlan.maxChairs), safeFallbackChairs),
	);
	return {
		applied: true,
		tariffCode: chosenTariff,
		chairsCount: clampedForPlan,
	};
}

export interface CheckoutPaybackNote {
	readonly visitsPerMonth: number;
	readonly text: string;
}

/**
 * Честная строка окупаемости тарифа в целых копейках (без хайпа и накруток).
 */
export function buildCheckoutPaybackNote(
	tariffCode: TariffCode,
	effectiveMonthlyKopecks: number,
	benchmarkCheckRubles = CHECKOUT_PAYBACK_BENCHMARK_CHECK_RUBLES,
): CheckoutPaybackNote {
	if (tariffCode === "start_free" || effectiveMonthlyKopecks <= 0) {
		return {
			visitsPerMonth: 0,
			text: "0 ₽ навсегда для одного врача — окупать нечего.",
		};
	}

	const safeBenchmarkRub = Math.max(1_000, Math.round(Number.isFinite(benchmarkCheckRubles) ? benchmarkCheckRubles : CHECKOUT_PAYBACK_BENCHMARK_CHECK_RUBLES));
	const benchmarkKopecks = rublesToKopecks(safeBenchmarkRub);
	const safeMonthly = Math.max(1, Math.round(Number.isFinite(effectiveMonthlyKopecks) ? effectiveMonthlyKopecks : 1));
	const visitsPerMonth = Math.max(1, Math.floor((safeMonthly + benchmarkKopecks - 1) / benchmarkKopecks));
	const mod10 = visitsPerMonth % 10;
	const mod100 = visitsPerMonth % 100;
	const phrase = mod10 === 1 && mod100 !== 11 ? "сохранённого приёма" : "сохранённых приёмов";

	return {
		visitsPerMonth,
		text: `При среднем чеке ${formatWebsiteRubles(benchmarkKopecks)} тариф окупается с ${visitsPerMonth} ${phrase} в месяц.`,
	};
}

/**
 * Проверка контрольного числа ИНН РФ (10 цифр для ООО, 12 цифр для ИП).
 * Отсекает опечатки в цифрах и нулевые заглушки до выставления счёта.
 */
export function isValidRussianInn(raw: string): boolean {
	return validateRussianInn(raw).isValid;
}

/**
 * Проверка контактного телефона: минимум 10 и не более 15 цифр (пропускает +7 (999) ..., 8999..., отсекает буквы).
 */
export function isValidCheckoutPhone(raw: string): boolean {
	const digits = raw.replace(/\D/g, "");
	return digits.length >= 10 && digits.length <= 15;
}

const DEPLOYMENT_MODE_LABELS: Readonly<Record<DeploymentMode, string>> = {
	desktop_local: "ПК клиники (офлайн)",
	cloud_saas: "Облако в РФ (152-ФЗ)",
	hybrid: "Гибрид (ПК клиники + шлюз РФ)",
};

export const PaidCheckoutFormSchema = z.object({
	clinicName: z.string().trim().min(2, "Укажите название клиники или ИП (от 2 символов)").max(160),
	clinicInn: z
		.string()
		.trim()
		.regex(/^\d{10}(\d{2})?$/, "Укажите ИНН организации (10 цифр) или ИП (12 цифр)")
		.refine(isValidRussianInn, "Проверьте цифры ИНН — контрольное число не сходится"),
	contactEmail: z
		.string()
		.trim()
		.email("Укажите корректную почту для счёта и лицензии")
		.max(160),
	contactPhone: z
		.string()
		.trim()
		.max(32)
		.refine(isValidCheckoutPhone, "Укажите контактный телефон (от 10 цифр, например +7 999 123-45-67)"),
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

type OrderStatusCheckState =
	| { readonly kind: "idle" }
	| { readonly kind: "loading" }
	| {
			readonly kind: "loaded";
			readonly order: CheckoutOrderStatusSnapshot;
			readonly safePaymentUrl: string | null;
	  }
	| { readonly kind: "error"; readonly message: string; readonly retryable: boolean };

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

	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [confirmed, setConfirmed] = useState<ConfirmedCheckoutState | null>(null);
	const [savedOrder, setSavedOrder] = useState<SavedCheckoutOrderAccess | null>(null);
	const [orderStatusState, setOrderStatusState] = useState<OrderStatusCheckState>({ kind: "idle" });

	const inFlightRef = useRef<boolean>(false);
	const statusInFlightRef = useRef<boolean>(false);
	const idemRef = useRef<{ signature: string; key: string } | null>(null);

	const invalidateConfirmed = () => {
		setConfirmed(null);
		setErrorMsg(null);
	};

	// Гидратация параметров `?chairs=N` и `?plan=...` и сохранённого заказа из sessionStorage строго после монтирования
	useEffect(() => {
		const saved = readSavedCheckoutOrderAccess();
		if (saved) {
			setSavedOrder(saved);
		}
		if (typeof window === "undefined" || !window.location?.search) return;
		const parsed = parseCheckoutDeepLinkParams(window.location.search, initialTariff, 3);
		if (!parsed.applied) return;
		setTariffCode(parsed.tariffCode);
		setChairsCount(parsed.chairsCount);
	}, [initialTariff]);

	const activePlan = useMemo(() => getTariffPlan(tariffCode), [tariffCode]);
	const hasValidTradeIn = tradeInVendor !== "none" && tradeInProofRef.trim().length >= 4;
	const quote = useMemo(
		() =>
			calculateTariffQuote({
				tariffCode,
				chairsCount,
				periodMonths,
				hasValidTradeIn,
				tradeInVerified: false,
			}),
		[tariffCode, chairsCount, periodMonths, hasValidTradeIn],
	);

	const isStartFree = mapTariffToControlPlanePlan(tariffCode) === null;
	const paybackNote = useMemo(
		() => buildCheckoutPaybackNote(tariffCode, quote.effectiveMonthlyKopecks),
		[tariffCode, quote.effectiveMonthlyKopecks],
	);

	const handlePlanChange = (nextCode: TariffCode) => {
		setTariffCode(nextCode);
		const plan = getTariffPlan(nextCode);
		setChairsCount((prev) => Math.max(plan.minChairs, Math.min(plan.maxChairs, prev)));
		invalidateConfirmed();
	};

	const handleCheckOrderStatus = async () => {
		if (!savedOrder || statusInFlightRef.current) return;
		statusInFlightRef.current = true;
		setOrderStatusState({ kind: "loading" });
		try {
			const res = await fetchControlPlaneOrderStatus({
				orderId: savedOrder.orderId,
				orderAccessToken: savedOrder.orderAccessToken,
			});
			if (!res.ok) {
				setOrderStatusState({
					kind: "error",
					message: res.message,
					retryable: res.retryable,
				});
				return;
			}
			setOrderStatusState({
				kind: "loaded",
				order: res.order,
				safePaymentUrl: toDisplayablePaymentUrl(res.safePaymentUrl),
			});
		} finally {
			statusInFlightRef.current = false;
		}
	};

	const handleClearSavedOrder = () => {
		clearSavedCheckoutOrderAccess();
		setSavedOrder(null);
		setOrderStatusState({ kind: "idle" });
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

		if (!hasPublishedLegalRequisites(LEGAL_OPERATOR_CONFIG)) {
			setErrorMsg(
				"Приём заявок и выставление счетов откроются после публикации реквизитов оператора. Пока проверьте программу в живом демо.",
			);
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

		const attribution = readStoredCheckoutAttribution();
		const payload = buildControlPlaneCheckoutPayload({
			clinicName: parsed.data.clinicName,
			inn: parsed.data.clinicInn,
			contactEmail: parsed.data.contactEmail,
			contactPhone: parsed.data.contactPhone,
			planCode: mappedPlan,
			chairsCount: quote.chairsCount,
			months: periodMonths,
			paymentMethod: mapPaymentMethodToControlPlane(paymentMethod),
			deploymentMode: mapDeploymentModeToControlPlane(deploymentMode),
			referralCode: parsed.data.partnerCode || undefined,
			tradeInSourceCrm: tradeInVendor !== "none" ? tradeInVendor : undefined,
			tradeInProofRef: trimmedProof || undefined,
			abVariant: attribution.abVariant,
			utmSource: attribution.utmSource,
			utmMedium: attribution.utmMedium,
			utmCampaign: attribution.utmCampaign,
			utmContent: attribution.utmContent,
			utmTerm: attribution.utmTerm,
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

			if (result.orderAccessToken) {
				const accessRef: SavedCheckoutOrderAccess = {
					orderId: result.order.id,
					orderAccessToken: result.orderAccessToken,
					...(result.order.invoiceNumber ? { invoiceNumber: result.order.invoiceNumber } : {}),
				};
				saveCheckoutOrderAccess(accessRef);
				setSavedOrder(accessRef);
				setOrderStatusState({ kind: "idle" });
			}

			setConfirmed({
				order: result.order,
				safePaymentUrl: toDisplayablePaymentUrl(result.safePaymentUrl),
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
					<div className="dente-segmented dente-segmented-grid-mobile w-full" role="group" aria-label="Выбор тарифа">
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

				{!isStartFree && (
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
						<label className="flex flex-col gap-1.5 text-sm">
							<div className="flex justify-between">
								<span className="font-medium text-[var(--ink-2)]">Кресел в клинике</span>
								<span className="dente-money font-bold text-[var(--ink)]" data-testid="checkout-chairs-value">
									{quote.chairsCount}
								</span>
							</div>
							<input
								type="range"
								min={activePlan.minChairs}
								max={Math.min(MAX_CHECKOUT_CHAIRS, activePlan.maxChairs)}
								value={quote.chairsCount}
								onChange={(e) => {
									setChairsCount(Number(e.target.value));
									invalidateConfirmed();
								}}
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
											invalidateConfirmed();
										}}
									>
										{m === 1 ? "1 мес" : m === 6 ? "6 мес" : "12 мес (-15%)"}
									</button>
								))}
							</div>
						</div>
					</div>
				)}

				<div className={`grid grid-cols-1 ${isStartFree ? "" : "sm:grid-cols-2"} gap-4`}>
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
									onClick={() => {
										setDeploymentMode(mode.id);
										invalidateConfirmed();
									}}
								>
									{mode.label}
								</button>
							))}
						</div>
					</div>

					{!isStartFree && (
						<div className="flex flex-col gap-1.5 text-sm">
							<span className="font-medium text-[var(--ink-2)]">Зачёт старой программы · по желанию</span>
							<select
								value={tradeInVendor}
								onChange={(e) => {
									setTradeInVendor(e.target.value);
									if (e.target.value === "none") setTradeInProofRef("");
									invalidateConfirmed();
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
					)}
				</div>

				{tradeInVendor !== "none" && !isStartFree && (
					<label className="flex flex-col gap-1 text-sm">
						<span className="font-medium text-[var(--ink-2)]">
							Номер договора или счёта старой программы (заявка на скидку до 20% после проверки)
						</span>
						<input
							type="text"
							maxLength={128}
							value={tradeInProofRef}
							onChange={(e) => {
								setTradeInProofRef(e.target.value);
								invalidateConfirmed();
							}}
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
								onChange={(e) => {
									setClinicName(e.target.value);
									invalidateConfirmed();
								}}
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
								onChange={(e) => {
									setClinicInn(e.target.value.replace(/\D/g, ""));
									invalidateConfirmed();
								}}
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
								onChange={(e) => {
									setContactEmail(e.target.value);
									invalidateConfirmed();
								}}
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
								onChange={(e) => {
									setContactPhone(e.target.value);
									invalidateConfirmed();
								}}
								placeholder="+7 900 000-00-00"
								className="dente-input"
								data-testid="checkout-phone"
							/>
						</label>
						<label className="flex flex-col gap-1 text-sm sm:col-span-2">
							<span className="font-medium text-[var(--ink-2)]">Код партнёра, если есть</span>
							<input
								type="text"
								maxLength={32}
								value={partnerCode}
								onChange={(e) => {
									setPartnerCode(e.target.value);
									invalidateConfirmed();
								}}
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
						<span className="text-xs text-[var(--ink-muted)]">Размещение базы</span>
						<span className="text-xs font-semibold text-[var(--ink)] text-right" data-testid="checkout-deployment-summary">
							{DEPLOYMENT_MODE_LABELS[deploymentMode]}
						</span>
					</div>
					{isStartFree ? (
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-xs text-[var(--ink-muted)]">Стоимость</span>
							<span className="dente-money text-2xl font-bold text-[var(--accent-text)]" data-testid="checkout-total">
								{quote.formattedTotal}
							</span>
						</div>
					) : (
						<>
							<div className="flex items-baseline justify-between gap-2">
								<span className="text-xs text-[var(--ink-muted)]">В пересчёте на месяц</span>
								<span className="dente-money text-lg font-bold text-[var(--ink)]" data-testid="checkout-monthly">
									{quote.formattedMonthly}
								</span>
							</div>
							<div className="flex items-baseline justify-between gap-2">
								<span className="text-xs text-[var(--ink-muted)]">Итого за {periodMonths} мес.</span>
								<span className="dente-money text-2xl font-bold text-[var(--accent-text)]" data-testid="checkout-total">
									{quote.formattedTotal}
								</span>
							</div>
						</>
					)}
					{quote.periodDiscountKopecks > 0 && (
						<div className="flex items-baseline justify-between text-xs text-[var(--success-fg)]">
							<span>Скидка 15% за оплату на 12 мес.</span>
							<span className="dente-money font-semibold">
								−{formatWebsiteRubles(quote.periodDiscountKopecks)}
							</span>
						</div>
					)}
					{quote.tradeInDiscountKopecks > 0 && (
						<div className="flex items-baseline justify-between text-xs text-[var(--success-fg)]">
							<span>Скидка 20% за переезд с другой программы</span>
							<span className="dente-money font-semibold">
								−{formatWebsiteRubles(quote.tradeInDiscountKopecks)}
							</span>
						</div>
					)}
					{quote.potentialTradeInDiscountKopecks > 0 && (
						<div
							className="flex items-baseline justify-between gap-2 text-xs text-[var(--ink-2)]"
							data-testid="checkout-tradein-potential"
						>
							<span>Возможная скидка Trade-In до −20% после проверки счёта или договора</span>
							<span className="dente-money font-semibold shrink-0">
								−{formatWebsiteRubles(quote.potentialTradeInDiscountKopecks)}
							</span>
						</div>
					)}
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-xs text-[var(--ink-2)] leading-snug"
						data-testid="checkout-payback-note"
					>
						{paybackNote.text}
					</div>
					{!isStartFree && (
						<p className="text-[11px] text-[var(--ink-muted)] leading-snug pt-1">
							Итоговую сумму и номер счёта фиксируем при оформлении.
						</p>
					)}
				</div>

				{isStartFree ? (
					<div className="space-y-3" data-testid="checkout-start-free-panel">
						<p className="text-xs text-[var(--ink-2)] leading-relaxed">
							Тариф «Старт 0 ₽ навсегда» для одного кресла (до 30 пациентов) работает на постоянной базе — не путайте с 2-часовой демонстрационной песочницей. Вы можете сначала проверить программу в живом демо без телефона, а затем установить постоянную локальную версию на ПК клиники.
						</p>
						<div className="flex flex-col gap-2">
							<a
								href={buildLiveDemoUrl({ role: "solo_doctor", scale: "solo", preset: "therapy" })}
								className="dente-btn-primary w-full"
							>
								<span>Открыть живое демо (2 ч без телефона)</span>
								<ArrowRight className="w-4 h-4" />
							</a>
							<a href="/demo" className="dente-btn-secondary w-full text-xs">
								<span>Все 4 способа старта и 14-дневный пилот</span>
							</a>
							<a href="/download" className="dente-btn-ghost w-full text-xs">
								<span>Загрузка версии для Windows</span>
							</a>
						</div>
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
									onClick={() => {
										setPaymentMethod("invoice_b2b");
										invalidateConfirmed();
									}}
								>
									Счёт по ИНН
								</button>
								<button
									type="button"
									className="dente-segmented-btn flex-1 text-xs"
									aria-pressed={paymentMethod === "sbp"}
									onClick={() => {
										setPaymentMethod("sbp");
										invalidateConfirmed();
									}}
								>
									СБП
								</button>
							</div>
						</div>

						<fieldset className="flex flex-col gap-2 text-xs text-[var(--ink-2)] border-0 p-0 m-0">
							<legend className="font-medium text-[var(--ink)] mb-1">
								Документы и согласия
							</legend>

							<div className="flex items-start gap-2.5 py-1">
								<input
									id="checkout-consent-offer"
									type="checkbox"
									checked={acceptedOffer}
									onChange={(e) => {
										setAcceptedOffer(e.target.checked);
										invalidateConfirmed();
									}}
									data-testid="consent-offer"
									className="mt-2.5 md:mt-3 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0 cursor-pointer"
								/>
								<span className="inline-flex flex-wrap items-center gap-x-1 leading-snug">
									<label htmlFor="checkout-consent-offer" className="inline-flex items-center min-h-[44px] cursor-pointer select-none">
										Принимаю условия
									</label>
									<a href="/legal/offer" className="inline-flex items-center min-h-[44px] text-[var(--accent-text)] underline underline-offset-2">
										лицензионного договора-оферты
									</a>
									<span>.</span>
								</span>
							</div>

							<div className="flex items-start gap-2.5 py-1">
								<input
									id="checkout-consent-pdn"
									type="checkbox"
									checked={acceptedPdn}
									onChange={(e) => {
										setAcceptedPdn(e.target.checked);
										invalidateConfirmed();
									}}
									data-testid="consent-pdn"
									className="mt-2.5 md:mt-3 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0 cursor-pointer"
								/>
								<span className="inline-flex flex-wrap items-center gap-x-1 leading-snug">
									<label htmlFor="checkout-consent-pdn" className="inline-flex items-center min-h-[44px] cursor-pointer select-none">
										Даю отдельное
									</label>
									<a href="/legal/pdn-consent" className="inline-flex items-center min-h-[44px] text-[var(--accent-text)] underline underline-offset-2">
										согласие на обработку персональных данных
									</a>
									<span>(ст. 9 152-ФЗ) и подтверждаю ознакомление с</span>
									<a href="/legal/privacy" className="inline-flex items-center min-h-[44px] text-[var(--accent-text)] underline underline-offset-2">
										Политикой обработки персональных данных
									</a>
									<span>.</span>
								</span>
							</div>

							<div className="flex items-start gap-2.5 py-1">
								<input
									id="checkout-consent-dpa"
									type="checkbox"
									checked={acceptedDpa}
									onChange={(e) => {
										setAcceptedDpa(e.target.checked);
										invalidateConfirmed();
									}}
									data-testid="consent-dpa"
									className="mt-2.5 md:mt-3 w-5 h-5 md:w-4 md:h-4 accent-[#0d9488] shrink-0 cursor-pointer"
								/>
								<span className="inline-flex flex-wrap items-center gap-x-1 leading-snug">
									<label htmlFor="checkout-consent-dpa" className="inline-flex items-center min-h-[44px] cursor-pointer select-none">
										Принимаю условия
									</label>
									<a href="/legal/dpa" className="inline-flex items-center min-h-[44px] text-[var(--accent-text)] underline underline-offset-2">
										поручения на обработку персональных данных
									</a>
									<span>для работы программы (ч. 3 ст. 6 152-ФЗ).</span>
								</span>
							</div>
						</fieldset>

						{errorMsg && (
							<div
								role="alert"
								data-testid="checkout-error"
								className="rounded-xl border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2.5 text-xs text-[var(--danger-fg)] flex flex-col gap-2"
							>
								<span>{errorMsg}</span>
								<button
									type="button"
									onClick={() => void executeCheckout()}
									disabled={isSubmitting}
									className="dente-btn-secondary dente-btn-sm px-3 text-xs w-fit"
								>
									Повторить
								</button>
							</div>
						)}

						{confirmed && (
							<div
								className="rounded-xl border border-[var(--success-border)] bg-[var(--success-soft)] px-3 py-2.5 text-xs text-[var(--success-fg)] flex flex-col gap-2"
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
											· {formatChairsNominative(confirmed.order.chairsCount)} · {confirmed.order.months} мес.
											{confirmed.idempotentReplay ? " (повторно возвращён уже созданный заказ)" : ""}
										</div>
									</div>
								</div>
								{confirmed.safePaymentUrl ? (
									<a
										href={confirmed.safePaymentUrl}
										rel="noopener noreferrer"
										className="dente-btn-secondary dente-btn-md text-xs w-fit"
									>
										Перейти к оплате
									</a>
								) : !confirmed.order.invoiceNumber ? (
									<p className="text-[11px] leading-snug">
										Ссылка на оплату по СБП появится после подключения платёжного шлюза. Статус заказа можно проверить кнопкой ниже.
									</p>
								) : null}
							</div>
						)}

						{!hasPublishedLegalRequisites(LEGAL_OPERATOR_CONFIG) && (
							<div
								role="status"
								data-testid="checkout-prelaunch-notice"
								className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-xs text-[var(--ink-2)] leading-snug"
							>
								Реквизиты оператора ещё не опубликованы: расчёт стоимости работает, а отправка счёта откроется перед запуском приёма платежей.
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
									? "Отправляем заказ"
									: paymentMethod === "invoice_b2b"
									? "Выставить счёт на клинику"
									: "Оформить заказ"}
							</span>
						</button>

						{savedOrder && (
							<div
								className="rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2.5 text-xs text-[var(--ink-2)] flex flex-col gap-2"
								data-testid="checkout-status-check-panel"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<span className="font-medium text-[var(--ink)]">
										{savedOrder.invoiceNumber
											? `Сохранён счёт ${savedOrder.invoiceNumber}`
											: "Сохранён последний заказ в этой вкладке"}
									</span>
									<button
										type="button"
										onClick={handleClearSavedOrder}
										data-testid="checkout-clear-saved-btn"
										className="dente-btn-ghost dente-btn-xs px-2 text-[11px]"
									>
										Убрать
									</button>
								</div>

								{orderStatusState.kind === "loaded" && (
									<div
										className="rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] px-2.5 py-2 space-y-1.5"
										data-testid="checkout-order-status-result"
									>
										<div className="flex items-center justify-between gap-2">
											<span className="font-semibold text-[var(--ink)]">
												{formatCheckoutOrderStatusRu(orderStatusState.order.status)}
											</span>
											<span className="dente-money font-semibold text-[var(--ink)]">
												{formatWebsiteRubles(orderStatusState.order.netAmountKopecks)}
											</span>
										</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{formatChairsNominative(orderStatusState.order.chairsCount)} · {orderStatusState.order.months} мес.
											{orderStatusState.order.invoiceNumber ? ` · счёт ${orderStatusState.order.invoiceNumber}` : ""}
										</div>
										{orderStatusState.safePaymentUrl && orderStatusState.order.status === "pending_payment" && (
											<a
												href={orderStatusState.safePaymentUrl}
												rel="noopener noreferrer"
												className="dente-btn-secondary dente-btn-sm px-3 text-xs w-fit"
											>
												Перейти к оплате
											</a>
										)}
									</div>
								)}

								{orderStatusState.kind === "error" && (
									<div
										role="alert"
										data-testid="checkout-order-status-error"
										className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-2.5 py-2 text-[var(--danger-fg)]"
									>
										{orderStatusState.message}
									</div>
								)}

								<button
									type="button"
									onClick={() => void handleCheckOrderStatus()}
									disabled={orderStatusState.kind === "loading"}
									data-testid="checkout-check-status-btn"
									className="dente-btn-secondary dente-btn-sm px-3 text-xs w-fit"
								>
									{orderStatusState.kind === "loading"
										? "Проверяем статус"
										: orderStatusState.kind === "error" && orderStatusState.retryable
										? "Повторить"
										: "Проверить статус заказа"}
								</button>
							</div>
						)}
					</>
				)}

				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<ShieldCheck className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
					<span>
						{isStartFree
							? "Постоянный бесплатный тариф до 30 пациентов — без банковской карты."
							: "Счёт фиксируется до оплаты. Хотите сначала 14-дневный пилот без карты — начните с живого демо."}
					</span>
				</div>
			</div>
		</form>
	);
};

export default SelfServiceCheckoutIsland;
