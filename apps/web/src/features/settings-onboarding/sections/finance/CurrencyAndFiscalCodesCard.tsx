/**
 * CurrencyAndFiscalCodesCard.tsx — Компактный аккордеон «Валюта, курсы и фискальные коды»
 * в разделе Настройки → Финансы → Налоги, касса и СБП.
 *
 * Подключает 5 валютных экспортов settingsApi.ts и 2 экспорта documentsApi.ts:
 * - fetchClinicCurrencySettingsApi / updateClinicCurrencySettingsApi
 * - fetchCurrencyExchangeSnapshotsApi / upsertCurrencyExchangeSnapshotApi / consolidateMultiCurrencyApi
 * - fetchCisFiscalCodesApi / upsertCisFiscalCodeApi
 *
 * Строго 0px для роли doctor (8n), свёрнут по умолчанию для solo_doctor РФ (0px шума).
 * Использует только Secondary/Ghost кнопки (не конкурирует с Primary CTA экрана).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Calculator, ChevronDown, ChevronUp, Coins, Globe2, RefreshCw } from "lucide-react";
import {
	CIS_CURRENCY_CODES,
	CIS_CURRENCY_CONFIGS,
	formatMinorUnits,
	todayDateKeyInTimeZone,
	type CisCurrencyCode,
	type MinorUnitDigits,
	type RegulatoryProfile,
} from "@dental/shared";
import { showToast } from "../../../../components/GlobalToast";
import { DenteBadge } from "../../../../components/ui/DenteBadge";
import { DenteButton } from "../../../../components/ui/DenteButton";
import { DenteCard } from "../../../../components/ui/DenteCard";
import { DenteDateInput } from "../../../../components/ui/DenteDateInput";
import { DenteInput } from "../../../../components/ui/DenteInput";
import { DenteSegmented } from "../../../../components/ui/DenteSegmented";
import { DenteSelect } from "../../../../components/ui/DenteSelect";
import { DenteStatusBanner } from "../../../../components/ui/DenteStatusBanner";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { useIsMobile } from "../../../../hooks/useIsMobile";
import { defaultClinicI18nStore } from "../../../../i18n/i18nStore";
import {
	fetchCisFiscalCodesApi,
	upsertCisFiscalCodeApi,
} from "../../../../services/documentsApi";
import {
	consolidateMultiCurrencyApi,
	fetchClinicCurrencySettingsApi,
	fetchCurrencyExchangeSnapshotsApi,
	updateClinicCurrencySettingsApi,
	upsertCurrencyExchangeSnapshotApi,
} from "../../../../services/settingsApi";
import { useSettingsStore } from "../../../../store/settingsStore";
import { parseNonNegativeRublesDraft } from "../../../../utils/strictNumberParsing";
import type { SettingsVisibilityContext } from "../../shell/types";
import {
	canAccessCurrencyAndFiscalSettings,
	CIS_COUNTRY_OPTIONS,
	CIS_CURRENCY_OPTIONS,
	formatExchangeSourceLabel,
	formatRateMicros,
	isCisCountryCodeUi,
	isCisCurrencyCode,
	isRegulatoryProfile,
	parseCisFiscalCodesList,
	parseClinicCurrencySettings,
	parseConsolidationResponse,
	parseExchangeRateToMicros,
	parseExchangeSnapshotsResponse,
	REGULATORY_PROFILE_OPTIONS,
	type CisCountryCodeUi,
	type CisFiscalCodeItemDto,
	type ClinicCurrencySettingsDto,
	type ConsolidatedCurrencyResultDto,
	type CurrencyExchangeSnapshotDto,
} from "./currencyAndFiscalHelpers";

export type CurrencyAndFiscalTab = "currency" | "rates" | "fiscal_codes";

export interface CurrencyAndFiscalCodesCardProps {
	readonly visibility?: SettingsVisibilityContext | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly defaultExpanded?: boolean | undefined;
	readonly initialTab?: CurrencyAndFiscalTab | undefined;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TABS: readonly {
	readonly value: CurrencyAndFiscalTab;
	readonly label: string;
	readonly shortLabel: string;
	readonly testId: string;
}[] = [
	{ value: "currency", label: "Валюта клиники", shortLabel: "Валюта", testId: "currency-tab-main" },
	{ value: "rates", label: "Курсы и сводка", shortLabel: "Курсы", testId: "currency-tab-rates" },
	{ value: "fiscal_codes", label: "Фискальные коды", shortLabel: "Коды услуг", testId: "currency-tab-fiscal" },
];

export const CurrencyAndFiscalCodesCard: React.FC<CurrencyAndFiscalCodesCardProps> = ({
	visibility,
	clinicTimezone,
	defaultExpanded = false,
	initialTab = "currency",
}) => {
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const isMobile = useIsMobile(768);
	const canAccess = canAccessCurrencyAndFiscalSettings(visibility, storeClinicMode);
	const todayIso = useMemo(
		() => todayDateKeyInTimeZone(clinicTimezone ?? undefined),
		[clinicTimezone],
	);

	const [isExpanded, setIsExpanded] = useState(defaultExpanded);
	const [activeTab, setActiveTab] = useState<CurrencyAndFiscalTab>(initialTab);

	// Currency settings state
	const [currencySettings, setCurrencySettings] = useState<ClinicCurrencySettingsDto | null>(null);
	const [draftCurrency, setDraftCurrency] = useState<CisCurrencyCode>("RUB");
	const [draftProfile, setDraftProfile] = useState<RegulatoryProfile>("rf_323fz");
	const [draftDisplayDigits, setDraftDisplayDigits] = useState<MinorUnitDigits>(2);
	const [isCurrencyDirty, setIsCurrencyDirty] = useState(false);
	const isCurrencyDirtyRef = useRef(false);
	const [isSavingCurrency, setIsSavingCurrency] = useState(false);

	// Exchange snapshots & consolidation state
	const [snapshots, setSnapshots] = useState<readonly CurrencyExchangeSnapshotDto[]>([]);
	const [baseCurrency, setBaseCurrency] = useState<CisCurrencyCode>("RUB");
	const [quoteCurrency, setQuoteCurrency] = useState<CisCurrencyCode>("KZT");
	const [rateInput, setRateInput] = useState("");
	const [rateDate, setRateDate] = useState(todayIso);
	const [sourceCode, setSourceCode] = useState("manual");
	const [isSavingRate, setIsSavingRate] = useState(false);

	const [consolidateTarget, setConsolidateTarget] = useState<CisCurrencyCode>("RUB");
	const [consolidateDate, setConsolidateDate] = useState(todayIso);
	const [branchLabelInput, setBranchLabelInput] = useState("Филиал Алматы");
	const [branchCurrency, setBranchCurrency] = useState<CisCurrencyCode>("KZT");
	const [branchAmountInput, setBranchAmountInput] = useState("");
	const [isConsolidating, setIsConsolidating] = useState(false);
	const [consolidationResult, setConsolidationResult] =
		useState<ConsolidatedCurrencyResultDto | null>(null);

	// CIS fiscal codes state
	const [fiscalCountry, setFiscalCountry] = useState<CisCountryCodeUi>("UZ");
	const [fiscalCodes, setFiscalCodes] = useState<readonly CisFiscalCodeItemDto[]>([]);
	const [serviceIdInput, setServiceIdInput] = useState("");
	const [fiscalCodeInput, setFiscalCodeInput] = useState("");
	const [packageCodeInput, setPackageCodeInput] = useState("");
	const [taxDeductionCode, setTaxDeductionCode] = useState<"" | "1" | "2">("");
	const [isSavingFiscalCode, setIsSavingFiscalCode] = useState(false);

	// Shared loading/errors
	const [isLoading, setIsLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
	const [validationError, setValidationError] = useState<string | null>(null);
	const loadAbortRef = useRef<AbortController | null>(null);
	const fiscalAbortRef = useRef<AbortController | null>(null);

	const loadCurrencyAndSnapshots = useCallback(async () => {
		if (!canAccess || typeof fetch !== "function") return;
		loadAbortRef.current?.abort();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		setIsLoading(true);
		setErrorMessage(null);
		setAccessDeniedMessage(null);
		try {
			const [settingsRaw, snapshotsRaw] = await Promise.all([
				fetchClinicCurrencySettingsApi({ signal: controller.signal }),
				fetchCurrencyExchangeSnapshotsApi({ signal: controller.signal }),
			]);
			if (controller.signal.aborted) return;
			const parsedSettings = parseClinicCurrencySettings(settingsRaw);
			setCurrencySettings(parsedSettings);
			if (!isCurrencyDirtyRef.current) {
				setDraftCurrency(parsedSettings.currencyCode);
				setDraftProfile(parsedSettings.regulatoryProfile);
				setDraftDisplayDigits(parsedSettings.displayFractionDigits);
			}
			setSnapshots(parseExchangeSnapshotsResponse(snapshotsRaw));
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось загрузить валюту и курсы обмена. Повторите попытку.";
			if (err instanceof HttpResponseError && err.status === 403) {
				setAccessDeniedMessage(msg);
			} else {
				setErrorMessage(msg);
			}
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [canAccess]);

	const loadFiscalCodes = useCallback(
		async (country: CisCountryCodeUi) => {
			if (!canAccess || typeof fetch !== "function") return;
			fiscalAbortRef.current?.abort();
			const controller = new AbortController();
			fiscalAbortRef.current = controller;
			setIsLoading(true);
			setErrorMessage(null);
			setAccessDeniedMessage(null);
			try {
				const list = await fetchCisFiscalCodesApi(
					{ countryCode: country, limit: 100 },
					{ signal: controller.signal },
				);
				if (controller.signal.aborted) return;
				setFiscalCodes(parseCisFiscalCodesList(list));
			} catch (err: unknown) {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить фискальные коды услуг. Повторите попытку.";
				if (err instanceof HttpResponseError && err.status === 403) {
					setAccessDeniedMessage(msg);
				} else {
					setErrorMessage(msg);
				}
			} finally {
				if (!controller.signal.aborted) {
					setIsLoading(false);
				}
			}
		},
		[canAccess],
	);

	useEffect(() => {
		if (!isExpanded || !canAccess) return;
		if (activeTab === "fiscal_codes") {
			void loadFiscalCodes(fiscalCountry);
		} else {
			void loadCurrencyAndSnapshots();
		}
		return () => {
			loadAbortRef.current?.abort();
			fiscalAbortRef.current?.abort();
		};
	}, [isExpanded, canAccess, activeTab, fiscalCountry, loadCurrencyAndSnapshots, loadFiscalCodes]);

	const parsedRateMicros = useMemo(
		() => (rateInput.trim() === "" ? null : parseExchangeRateToMicros(rateInput)),
		[rateInput],
	);
	const isRateInvalid = rateInput.trim() !== "" && parsedRateMicros === null;

	const parsedBranchAmount = useMemo(
		() => parseNonNegativeRublesDraft(branchAmountInput),
		[branchAmountInput],
	);

	if (!canAccess) {
		return null;
	}

	const handleSaveCurrency = async () => {
		setValidationError(null);
		setErrorMessage(null);
		setIsSavingCurrency(true);
		try {
			const updatedRaw = await updateClinicCurrencySettingsApi({
				currencyCode: draftCurrency,
				displayFractionDigits: draftDisplayDigits,
				regulatoryProfile: draftProfile,
			});
			const parsed = parseClinicCurrencySettings(updatedRaw);
			setCurrencySettings(parsed);
			defaultClinicI18nStore.setCurrencyCode(parsed.currencyCode);
			defaultClinicI18nStore.setPatientCurrencyCode(parsed.currencyCode);
			isCurrencyDirtyRef.current = false;
			setIsCurrencyDirty(false);
			showToast(`Настройки валюты (${parsed.currencyCode}) сохранены`, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить валюту клиники. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingCurrency(false);
		}
	};

	const handleSaveExchangeRate = async () => {
		setValidationError(null);
		setErrorMessage(null);
		if (baseCurrency === quoteCurrency) {
			setValidationError("Выберите две разные валюты для снимка курса.");
			return;
		}
		if (parsedRateMicros === null) {
			setValidationError("Введите положительный курс цифрами, например 5,45.");
			return;
		}
		if (!/^\d{4}-\d{2}-\d{2}$/.test(rateDate.trim())) {
			setValidationError("Укажите дату курса в формате ДД.ММ.ГГГГ.");
			return;
		}
		setIsSavingRate(true);
		try {
			await upsertCurrencyExchangeSnapshotApi({
				baseCurrency,
				quoteCurrency,
				rateMicros: parsedRateMicros,
				effectiveDate: rateDate.trim(),
				sourceCode,
			});
			showToast(`Курс ${baseCurrency}/${quoteCurrency} сохранён`, "success");
			setRateInput("");
			await loadCurrencyAndSnapshots();
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить курс обмена. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingRate(false);
		}
	};

	const handleConsolidate = async () => {
		setValidationError(null);
		setErrorMessage(null);
		if (!branchLabelInput.trim()) {
			setValidationError("Укажите название филиала для пересчёта сводки.");
			return;
		}
		if (parsedBranchAmount.kind !== "valid") {
			setValidationError("Введите сумму выручки филиала цифрами, например 150 000.");
			return;
		}
		setIsConsolidating(true);
		try {
			const raw = await consolidateMultiCurrencyApi({
				targetCurrency: consolidateTarget,
				effectiveDate: consolidateDate.trim() || todayIso,
				entries: [
					{
						branchLabel: branchLabelInput.trim(),
						currencyCode: branchCurrency,
						amountMinor: Number(parsedBranchAmount.kopecks),
					},
				],
			});
			setConsolidationResult(
				parseConsolidationResponse(raw, consolidateTarget, consolidateDate.trim() || todayIso),
			);
			showToast("Мультивалютная сводка пересчитана", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось пересчитать выручку филиала. Проверьте наличие курса на выбранную дату.";
			setErrorMessage(msg);
		} finally {
			setIsConsolidating(false);
		}
	};

	const handleSaveFiscalCode = async () => {
		setValidationError(null);
		setErrorMessage(null);
		const cleanServiceId = serviceIdInput.trim();
		if (!UUID_RE.test(cleanServiceId)) {
			setValidationError("Укажите идентификатор позиции из прайс-листа услуг.");
			return;
		}
		const cleanCode = fiscalCodeInput.trim();
		if (!cleanCode) {
			setValidationError("Введите фискальный код услуги.");
			return;
		}
		if (fiscalCountry === "UZ" && !/^\d{17}$/.test(cleanCode)) {
			setValidationError("Для Узбекистана требуется 17-значный цифровой код ИКПУ.");
			return;
		}
		setIsSavingFiscalCode(true);
		try {
			await upsertCisFiscalCodeApi({
				serviceCatalogItemId: cleanServiceId,
				countryCode: fiscalCountry,
				fiscalCode: cleanCode,
				packageCode: packageCodeInput.trim() || null,
				taxDeductionCode: taxDeductionCode === "" ? null : taxDeductionCode,
			});
			showToast("Фискальный код услуги сохранён", "success");
			setFiscalCodeInput("");
			setPackageCodeInput("");
			await loadFiscalCodes(fiscalCountry);
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить фискальный код услуги. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingFiscalCode(false);
		}
	};

	const activeCurrencyCfg = CIS_CURRENCY_CONFIGS[currencySettings?.currencyCode ?? draftCurrency];

	return (
		<DenteCard
			padding="md"
			data-testid="settings-currency-and-fiscal-card"
		>
			<div className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5">
					<div className="flex items-start gap-2.5 min-w-0">
						<span className="mt-0.5 text-[var(--primary-text)] shrink-0" aria-hidden="true">
							<Globe2 className="w-4 h-4 shrink-0" />
						</span>
						<div className="min-w-0 space-y-0.5">
							<h3 className="m-0 text-sm sm:text-base font-semibold leading-snug text-[var(--ink)]">
								Валюта, курсы и фискальные коды
							</h3>
							<p className="m-0 text-xs leading-relaxed text-[var(--ink-muted)]">
								{isExpanded
									? "Основная валюта клиники, курсы пересчёта филиалов и коды услуг для стран СНГ"
									: `${activeCurrencyCfg.code} (${activeCurrencyCfg.symbol}) · ${activeCurrencyCfg.fiscalProviderHint}`}
							</p>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsExpanded((prev) => !prev)}
						rightIcon={
							isExpanded ? (
								<ChevronUp className="w-3.5 h-3.5 shrink-0" />
							) : (
								<ChevronDown className="w-3.5 h-3.5 shrink-0" />
							)
						}
						data-testid="btn-toggle-currency-fiscal-card"
						className="w-full sm:w-auto shrink-0 max-md:min-h-[44px]"
					>
						{isExpanded ? "Свернуть" : "Настроить"}
					</DenteButton>
				</div>

				{isExpanded ? (
					accessDeniedMessage ? (
						<DenteStatusBanner
							tone="warning"
							message={accessDeniedMessage}
						/>
					) : (
					<div className="space-y-4 pt-3 border-t border-[var(--line-subtle)]">
					{errorMessage ? (
						<DenteStatusBanner
							tone="warning"
							message={errorMessage}
							actionLabel="Повторить"
							onAction={() => {
								if (activeTab === "fiscal_codes") {
									void loadFiscalCodes(fiscalCountry);
								} else {
									void loadCurrencyAndSnapshots();
								}
							}}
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

					<div className="flex flex-wrap items-center justify-between gap-2">
						{isMobile ? (
							<div className="w-full">
								<DenteSelect
									ariaLabel="Подраздел валюты и кодов"
									testId="select-currency-fiscal-subtab"
									value={activeTab}
									onChange={(val) => {
										const found = TABS.find((t) => t.value === val);
										if (found) setActiveTab(found.value);
									}}
									options={TABS.map((t) => ({ value: t.value, label: t.label }))}
								/>
							</div>
						) : (
							<DenteSegmented
								size="sm"
								value={activeTab}
								onChange={setActiveTab}
								ariaLabel="Подразделы валюты и фискальных кодов"
								options={TABS}
							/>
						)}

						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							loading={isLoading}
							onClick={() => {
								if (activeTab === "fiscal_codes") {
									void loadFiscalCodes(fiscalCountry);
								} else {
									void loadCurrencyAndSnapshots();
								}
							}}
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
							data-testid="btn-reload-currency-fiscal"
							className="max-md:min-h-[44px]"
						>
							Обновить
						</DenteButton>
					</div>

					{activeTab === "currency" ? (
						<div className="space-y-3" data-testid="currency-settings-pane">
							{currencySettings?.currencyLocked ? (
								<DenteStatusBanner
									tone="info"
									message="В клинике уже есть проведённые платежи — сменить базовую валюту нельзя, но можно обновить формат отображения и профиль."
								/>
							) : null}

							<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
								<DenteSelect
									label="Основная валюта"
									ariaLabel="Основная валюта клиники"
									testId="select-clinic-currency"
									value={draftCurrency}
									onChange={(val) => {
										if (isCisCurrencyCode(val)) {
											isCurrencyDirtyRef.current = true;
											setIsCurrencyDirty(true);
											setDraftCurrency(val);
											const cfg = CIS_CURRENCY_CONFIGS[val];
											setDraftProfile(cfg.defaultRegulatoryProfile);
											setDraftDisplayDigits(cfg.displayFractionDigits);
										}
									}}
									options={CIS_CURRENCY_OPTIONS}
								/>
								<DenteSelect
									label="Региональный профиль"
									ariaLabel="Региональный профиль клиники"
									testId="select-clinic-regulatory-profile"
									value={draftProfile}
									onChange={(val) => {
										if (isRegulatoryProfile(val)) {
											isCurrencyDirtyRef.current = true;
											setIsCurrencyDirty(true);
											setDraftProfile(val);
										}
									}}
									options={REGULATORY_PROFILE_OPTIONS}
								/>
								<DenteSelect
									label="Знаков после запятой"
									ariaLabel="Формат отображения копеек"
									testId="select-clinic-fraction-digits"
									value={String(draftDisplayDigits)}
									onChange={(val) => {
										isCurrencyDirtyRef.current = true;
										setIsCurrencyDirty(true);
										setDraftDisplayDigits(val === "0" ? 0 : val === "3" ? 3 : 2);
									}}
									options={[
										{ value: "2", label: "2 знака (например 1 250,00)" },
										{ value: "3", label: "3 знака (например 1 250,000)" },
										{ value: "0", label: "Без дробной части (1 250)" },
									]}
								/>
							</div>

							<div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line-subtle)]">
								<div className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
									<Coins className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
									<span>
										Пример суммы:{" "}
										<span className="font-mono tabular-nums font-semibold text-[var(--ink)]">
											{formatMinorUnits(1250000n, draftCurrency, {
												displayFractionDigits: draftDisplayDigits,
											})}
										</span>
									</span>
									{isCurrencyDirty ? (
										<DenteBadge tone="warning">Есть несохранённые правки</DenteBadge>
									) : null}
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isSavingCurrency}
									onClick={() => void handleSaveCurrency()}
									data-testid="btn-save-clinic-currency"
									className="max-md:min-h-[44px] w-full sm:w-auto"
								>
									Сохранить валюту клиники
								</DenteButton>
							</div>
						</div>
					) : null}

					{activeTab === "rates" ? (
						<div className="space-y-4" data-testid="currency-rates-pane">
							<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Добавить курс обмена
								</div>
								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
									<DenteSelect
										label="Из валюты"
										ariaLabel="Базовая валюта курса"
										testId="select-rate-base-currency"
										value={baseCurrency}
										onChange={(val) => {
											if (isCisCurrencyCode(val)) setBaseCurrency(val);
										}}
										options={CIS_CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
									/>
									<DenteSelect
										label="В валюту"
										ariaLabel="Котируемая валюта курса"
										testId="select-rate-quote-currency"
										value={quoteCurrency}
										onChange={(val) => {
											if (isCisCurrencyCode(val)) setQuoteCurrency(val);
										}}
										options={CIS_CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
									/>
									<DenteInput
										type="text"
										inputMode="decimal"
										label="Курс"
										value={rateInput}
										onChange={(e) => setRateInput(e.target.value)}
										error={isRateInvalid ? "Введите число больше 0, например 5,45" : undefined}
										placeholder="Например 5,45"
										data-testid="input-exchange-rate"
										className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
									/>
									<DenteDateInput
										mode="date"
										label="Дата курса"
										clinicTimezone={clinicTimezone ?? undefined}
										value={rateDate}
										onChange={setRateDate}
										data-testid="input-exchange-rate-date"
										className="text-xs max-md:min-h-[44px]"
									/>
									<DenteSelect
										label="Источник"
										ariaLabel="Источник курса обмена"
										testId="select-exchange-rate-source"
										value={sourceCode}
										onChange={setSourceCode}
										options={[
											{ value: "manual", label: "Вручную" },
											{ value: "cbr", label: "ЦБ РФ" },
											{ value: "nbrk", label: "НБ РК" },
											{ value: "nbrb", label: "НБ РБ" },
											{ value: "cbu", label: "ЦБ РУз" },
										]}
									/>
								</div>
								<div className="flex justify-end">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isSavingRate}
										onClick={() => void handleSaveExchangeRate()}
										data-testid="btn-save-exchange-rate"
										className="max-md:min-h-[44px] w-full sm:w-auto"
									>
										Сохранить курс
									</DenteButton>
								</div>
							</div>

							{snapshots.length === 0 ? (
								<div
									className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-xs text-[var(--ink-muted)]"
									data-testid="exchange-snapshots-empty"
								>
									Снимков курсов обмена пока нет. Добавьте курс выше, чтобы пересчитывать выручку филиалов в разных валютах.
								</div>
							) : (
								<div className="space-y-1.5" data-testid="exchange-snapshots-list">
									{snapshots.slice(0, 12).map((snap) => (
										<div
											key={snap.id}
											className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs"
											data-testid={`exchange-snapshot-row-${snap.id}`}
										>
											<div className="flex flex-wrap items-center gap-2">
												<span className="font-mono font-semibold text-[var(--ink)]">
													1 {snap.baseCurrency} = {formatRateMicros(snap.rateMicros)}{" "}
													{snap.quoteCurrency}
												</span>
												<DenteBadge tone="neutral">
													{formatExchangeSourceLabel(snap.sourceCode)}
												</DenteBadge>
											</div>
											<span className="font-mono text-[var(--ink-muted)]">
												{snap.effectiveDate}
											</span>
										</div>
									))}
								</div>
							)}

							<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
								<div className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
									<Calculator className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
									<span>Пересчитать сводку филиала</span>
								</div>
								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
									<DenteInput
										type="text"
										label="Филиал"
										value={branchLabelInput}
										onChange={(e) => setBranchLabelInput(e.target.value)}
										placeholder="Название филиала"
										data-testid="input-consolidate-branch-label"
										className="text-xs max-md:min-h-[44px]"
									/>
									<DenteSelect
										label="Валюта филиала"
										ariaLabel="Валюта выручки филиала"
										testId="select-consolidate-branch-currency"
										value={branchCurrency}
										onChange={(val) => {
											if (isCisCurrencyCode(val)) setBranchCurrency(val);
										}}
										options={CIS_CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
									/>
									<DenteInput
										type="text"
										inputMode="decimal"
										label="Выручка филиала"
										value={branchAmountInput}
										onChange={(e) => setBranchAmountInput(e.target.value)}
										error={
											parsedBranchAmount.kind === "invalid"
												? "Введите сумму цифрами"
												: undefined
										}
										placeholder="Например 150 000"
										data-testid="input-consolidate-branch-amount"
										className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
									/>
									<DenteSelect
										label="Валюта отчёта"
										ariaLabel="Целевая валюта сводки"
										testId="select-consolidate-target-currency"
										value={consolidateTarget}
										onChange={(val) => {
											if (isCisCurrencyCode(val)) setConsolidateTarget(val);
										}}
										options={CIS_CURRENCY_CODES.map((c) => ({ value: c, label: c }))}
									/>
									<DenteDateInput
										mode="date"
										label="На дату"
										clinicTimezone={clinicTimezone ?? undefined}
										value={consolidateDate}
										onChange={setConsolidateDate}
										data-testid="input-consolidate-date"
										className="text-xs max-md:min-h-[44px]"
									/>
								</div>
								<div className="flex flex-wrap items-center justify-between gap-2">
									{consolidationResult ? (
										<div
											className="text-xs text-[var(--ink)] flex flex-wrap items-center gap-2"
											data-testid="currency-consolidation-result"
										>
											<span className="text-[var(--ink-muted)]">Итого в отчёте:</span>
											<span className="dente-money font-semibold">
												{formatMinorUnits(
													consolidationResult.totalTargetMinor,
													consolidationResult.targetCurrency,
												)}
											</span>
										</div>
									) : (
										<span className="text-xs text-[var(--ink-muted)]">
											Пересчёт использует сохранённые снимки курсов на выбранную дату
										</span>
									)}
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isConsolidating}
										onClick={() => void handleConsolidate()}
										data-testid="btn-consolidate-currency"
										className="max-md:min-h-[44px] w-full sm:w-auto"
									>
										Пересчитать сводку
									</DenteButton>
								</div>
							</div>
						</div>
					) : null}

					{activeTab === "fiscal_codes" ? (
						<div className="space-y-3" data-testid="cis-fiscal-codes-pane">
							<div className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Привязать фискальный код к услуге прейскуранта
								</div>
								<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
									<DenteSelect
										label="Страна"
										ariaLabel="Страна фискального справочника"
										testId="select-cis-fiscal-country"
										value={fiscalCountry}
										onChange={(val) => {
											if (isCisCountryCodeUi(val)) setFiscalCountry(val);
										}}
										options={CIS_COUNTRY_OPTIONS}
									/>
									<DenteInput
										type="text"
										label="Позиция прейскуранта"
										value={serviceIdInput}
										onChange={(e) => setServiceIdInput(e.target.value)}
										placeholder="Номер услуги из прайс-листа"
										data-testid="input-cis-service-id"
										className="font-mono text-xs max-md:min-h-[44px]"
									/>
									<DenteInput
										type="text"
										label={fiscalCountry === "UZ" ? "Код ИКПУ (17 цифр)" : "Код услуги для чека"}
										value={fiscalCodeInput}
										onChange={(e) => setFiscalCodeInput(e.target.value)}
										placeholder={
											fiscalCountry === "UZ"
												? "Например 10602001001000000"
												: "Например A16.07.002"
										}
										data-testid="input-cis-fiscal-code"
										className="font-mono text-xs max-md:min-h-[44px]"
									/>
									<DenteInput
										type="text"
										label="Код упаковки (необязательно)"
										value={packageCodeInput}
										onChange={(e) => setPackageCodeInput(e.target.value)}
										placeholder="Если требуется кассой"
										data-testid="input-cis-package-code"
										className="font-mono text-xs max-md:min-h-[44px]"
									/>
									<DenteSelect
										label="Налоговый вычет"
										ariaLabel="Категория налогового вычета услуги"
										testId="select-cis-tax-deduction"
										value={taxDeductionCode}
										onChange={(val) => {
											if (val === "" || val === "1" || val === "2") {
												setTaxDeductionCode(val);
											}
										}}
										options={[
											{ value: "", label: "Не указана" },
											{ value: "1", label: "Обычное лечение (код 1)" },
											{ value: "2", label: "Дорогостоящее лечение (код 2)" },
										]}
									/>
									<div className="flex items-end">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											loading={isSavingFiscalCode}
											onClick={() => void handleSaveFiscalCode()}
											data-testid="btn-save-cis-fiscal-code"
											className="w-full max-md:min-h-[44px]"
										>
											Сохранить код услуги
										</DenteButton>
									</div>
								</div>
							</div>

							{fiscalCodes.length === 0 ? (
								<div
									className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-xs text-[var(--ink-muted)]"
									data-testid="cis-fiscal-codes-empty"
								>
									Для выбранной страны коды услуг ещё не заданы. Добавьте привязку выше, чтобы касса и справки подставляли нужный код автоматически.
								</div>
							) : (
								<div className="space-y-1.5" data-testid="cis-fiscal-codes-list">
									{fiscalCodes.map((item) => (
										<div
											key={item.id}
											className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2 text-xs"
											data-testid={`cis-fiscal-code-row-${item.id}`}
										>
											<div className="min-w-0 space-y-0.5">
												<div className="flex flex-wrap items-center gap-2">
													<DenteBadge tone="neutral">{item.countryCode}</DenteBadge>
													<span className="font-mono font-semibold text-[var(--ink)]">
														{item.fiscalCode}
													</span>
													{item.packageCode ? (
														<span className="text-[var(--ink-muted)] font-mono">
															Упак.: {item.packageCode}
														</span>
													) : null}
												</div>
												<div className="text-[11px] font-mono text-[var(--ink-muted)] truncate">
													Услуга: {item.serviceCatalogItemId}
												</div>
											</div>
											{item.taxDeductionCode ? (
												<DenteBadge
													tone={item.taxDeductionCode === "2" ? "accent" : "neutral"}
												>
													{item.taxDeductionCode === "2"
														? "Дорогостоящее (2)"
														: "Обычное (1)"}
												</DenteBadge>
											) : null}
										</div>
									))}
								</div>
							)}
						</div>
					) : null}
					</div>
					)
				) : null}
			</div>
		</DenteCard>
	);
};
