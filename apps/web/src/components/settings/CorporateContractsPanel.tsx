/**
 * CorporateContractsPanel.tsx — Управление корпоративными договорами (B2B и сооплата сотрудников).
 *
 * Инварианты:
 * - Ролевая изоляция (8n): скрыт (0px) для `solo_doctor` и рядового врача (`doctor`).
 * - Primary CTA (8e): не блокируется (`disabled` не ставится на главные действия), валидация даёт ясное сообщение.
 * - Денежные суммы: строго `@dental/shared` (`formatKopecksToRub`, `rublesToKopecks`) и `.dente-money`.
 * - Полный контур 5 маршрутов `corporateContractsApi`: список, создание, добавление сотрудника, сооплата, ежемесячный акт.
 */

import {
	basisPointsFromPercent,
	formatDateRu,
	normalizeDateOnlyString,
	type CreateCorporateContractInput,
	type WorldCurrencyCode,
} from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicWallClockParts,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { Building2, FileText, Plus, RefreshCw, UserPlus, Wallet } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { showToast } from "../GlobalToast";
import { useClinicCapabilities } from "../../hooks/useClinicCapabilities";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	parseStrictFiniteNumber,
	parseStrictKopecksBigInt,
} from "../../utils/strictNumberParsing";
import {
	addCorporateContractMemberApi,
	createCorporateContractApi,
	fetchCorporateContractsApi,
	generateCorporateMonthlyActApi,
	settleCorporateCopayApi,
	type CorporateContractDto,
	type CorporateMonthlyActResponse,
	type SettleCorporateCopayResponse,
} from "../../services/corporateContractsApi";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteDateInput,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
} from "../ui";

export interface CorporateContractsPanelProps {
	readonly userRole?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly initialContracts?: readonly CorporateContractDto[] | undefined;
	readonly skipInitialFetch?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const ALLOWED_B2B_ROLES = new Set([
	"owner",
	"admin",
	"senior_admin",
	"head_doctor",
	"accountant",
	"curator",
]);

function canManageCorporateContracts(
	role: string | undefined,
	isSoloDoctor: boolean,
): boolean {
	if (isSoloDoctor) return false;
	if (!role) return false;
	return ALLOWED_B2B_ROLES.has(role.trim().toLowerCase());
}

function toSafeKopecks(val: number | string | null | undefined): bigint | null {
	if (val === null || val === undefined || val === "") return null;
	const parsed = parseStrictKopecksBigInt(val);
	if (parsed === null) {
		clientLogger.warn("[CorporateContractsPanel] Некорректная сумма копеек в договоре", { rawValue: val });
		return null;
	}
	return parsed;
}

export type ValidatedDateRangeResult =
	| { readonly ok: true; readonly start: string; readonly end: string }
	| { readonly ok: false; readonly message: string };

export function validateDateRangeBounds(
	startRaw: string,
	endRaw: string,
	messages: {
		readonly missingOrInvalid: string;
		readonly reversed: string;
	},
): ValidatedDateRangeResult {
	const start = normalizeDateOnlyString(startRaw);
	const end = normalizeDateOnlyString(endRaw);
	if (!start || !end) {
		return { ok: false, message: messages.missingOrInvalid };
	}
	if (end < start) {
		return { ok: false, message: messages.reversed };
	}
	return { ok: true, start, end };
}

function defaultPeriodBounds(
	clinicTimezone?: string | null,
): { start: string; end: string; yearEnd: string } {
	const candidateTz = clinicTimezone?.trim();
	const effectiveTz =
		candidateTz && isValidIanaTimeZone(candidateTz)
			? candidateTz
			: DEFAULT_CLINIC_TIMEZONE;
	const { year, month } = getClinicWallClockParts(new Date(), effectiveTz);
	const yStr = String(year).padStart(4, "0");
	const mStr = String(month).padStart(2, "0");
	const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
	return {
		start: `${yStr}-${mStr}-01`,
		end: `${yStr}-${mStr}-${String(lastDay).padStart(2, "0")}`,
		yearEnd: `${yStr}-12-31`,
	};
}

export const CorporateContractsPanel: React.FC<CorporateContractsPanelProps> = ({
	userRole,
	isSoloDoctor: isSoloDoctorProp,
	clinicTimezone,
	initialContracts,
	skipInitialFetch = false,
	currencyCode,
	locale,
}) => {
	const capabilities = useClinicCapabilities();
	const effectiveSolo = isSoloDoctorProp ?? capabilities.isSoloDoctor;
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = { currencyCode: effectiveCurrency, locale: effectiveLocale };
	const zeroLabel = formatMinorDisplayMoney(0n, { ...moneyOpts, trimWholeFraction: true });

	const [contracts, setContracts] = useState<readonly CorporateContractDto[]>(
		initialContracts ?? [],
	);
	const [isLoading, setIsLoading] = useState(!skipInitialFetch && !initialContracts);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const [showCreateForm, setShowCreateForm] = useState(false);
	const [companyName, setCompanyName] = useState("");
	const [companyInn, setCompanyInn] = useState("");
	const [depositRub, setDepositRub] = useState("");
	const [employeeLimitRub, setEmployeeLimitRub] = useState("");
	const [companySharePercent, setCompanySharePercent] = useState("");
	const [validFrom, setValidFrom] = useState(
		() => defaultPeriodBounds(clinicTimezone).start,
	);
	const [validTo, setValidTo] = useState(
		() => defaultPeriodBounds(clinicTimezone).yearEnd,
	);

	const [selectedContractId, setSelectedContractId] = useState<string>(
		initialContracts?.[0]?.id ?? "",
	);
	const [memberPatientId, setMemberPatientId] = useState("");
	const [memberLimitRub, setMemberLimitRub] = useState("");

	const [copayPatientId, setCopayPatientId] = useState("");
	const [copayAmountRub, setCopayAmountRub] = useState("");
	const [copayMethod, setCopayMethod] = useState<"cash" | "card" | "sbp">("card");
	const [copayNote, setCopayNote] = useState("");
	const [lastCopayResult, setLastCopayResult] =
		useState<SettleCorporateCopayResponse | null>(null);

	const [actStart, setActStart] = useState(
		() => defaultPeriodBounds(clinicTimezone).start,
	);
	const [actEnd, setActEnd] = useState(
		() => defaultPeriodBounds(clinicTimezone).end,
	);
	const [lastAct, setLastAct] = useState<CorporateMonthlyActResponse | null>(null);
	const [formError, setFormError] = useState<string | null>(null);

	const loadContracts = useCallback(async (signal?: AbortSignal) => {
		setIsLoading(true);
		setLoadError(null);
		try {
			const rows = await fetchCorporateContractsApi(signal ? { signal } : undefined);
			setContracts(rows);
			setSelectedContractId((prev) => prev || rows[0]?.id || "");
		} catch (err: unknown) {
			if (err instanceof Error && err.name === "AbortError") return;
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить корпоративные договоры.",
			);
		} finally {
			setIsLoading(false);
		}
	}, []);

	useEffect(() => {
		if (skipInitialFetch || !canManageCorporateContracts(userRole, effectiveSolo)) {
			return;
		}
		const controller = new AbortController();
		void loadContracts(controller.signal);
		return () => controller.abort();
	}, [effectiveSolo, loadContracts, skipInitialFetch, userRole]);

	if (!canManageCorporateContracts(userRole, effectiveSolo)) {
		return null;
	}

	const handleCreateContract = async (event: React.FormEvent) => {
		event.preventDefault();
		const cleanName = companyName.trim();
		if (cleanName.length < 2) {
			setFormError("Укажите название организации от 2 символов.");
			return;
		}
		const cleanInn = companyInn.trim();
		if (cleanInn && !/^\d{10}$|^\d{12}$/.test(cleanInn)) {
			setFormError("ИНН компании должен содержать 10 или 12 цифр.");
			return;
		}
		const validPeriod = validateDateRangeBounds(validFrom, validTo, {
			missingOrInvalid: "Укажите корректные даты начала и окончания договора.",
			reversed: "Дата окончания не может быть раньше даты начала договора.",
		});
		if (!validPeriod.ok) {
			setFormError(validPeriod.message);
			return;
		}
		const shareParsed = companySharePercent.trim() === ""
			? 0
			: parseStrictFiniteNumber(companySharePercent);
		if (shareParsed === null || shareParsed < 0 || shareParsed > 100) {
			setFormError("Укажите долю компании от 0 до 100%, например 70 или 50,5.");
			return;
		}
		const depositParsed = parseNonNegativeMajorDraft(depositRub, effectiveCurrency);
		if (depositParsed.kind === "invalid") {
			setFormError(`Проверьте начальный депозит: введите сумму цифрами, например ${currencyMeta.example}.`);
			return;
		}
		const employeeLimitParsed = parseNonNegativeMajorDraft(employeeLimitRub, effectiveCurrency);
		if (employeeLimitParsed.kind === "invalid") {
			setFormError(`Проверьте лимит на сотрудника: введите сумму цифрами, например ${currencyMeta.example}.`);
			return;
		}
		setFormError(null);
		setIsSubmitting(true);
		try {
			const payload: CreateCorporateContractInput = {
				companyName: cleanName,
				companyInn: cleanInn || null,
				depositBalanceKopecks: depositParsed.kind === "valid" ? Number(depositParsed.minorUnits) : 0,
				defaultEmployeeLimitKopecks: employeeLimitParsed.kind === "valid"
					? Number(employeeLimitParsed.minorUnits)
					: null,
				defaultCopayCompanyBps: basisPointsFromPercent(shareParsed),
				validFrom: validPeriod.start,
				validTo: validPeriod.end,
				isActive: true,
			};
			const created = await createCorporateContractApi(payload);
			setCompanyName("");
			setCompanyInn("");
			setShowCreateForm(false);
			setSelectedContractId(created.contract.id);
			showToast(`Договор с «${created.contract.companyName}» сохранён`, "success");
			await loadContracts();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось создать корпоративный договор.";
			setFormError(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleAddMember = async (event: React.FormEvent) => {
		event.preventDefault();
		if (!selectedContractId || !memberPatientId.trim()) {
			setFormError("Выберите договор и укажите код карты сотрудника.");
			return;
		}
		const memberLimitParsed = parseNonNegativeMajorDraft(memberLimitRub, effectiveCurrency);
		if (memberLimitParsed.kind === "invalid") {
			setFormError(`Проверьте личный лимит: введите сумму цифрами, например ${currencyMeta.example}.`);
			return;
		}
		setFormError(null);
		setIsSubmitting(true);
		try {
			await addCorporateContractMemberApi(selectedContractId, {
				patientId: memberPatientId.trim(),
				personalLimitKopecks: memberLimitParsed.kind === "valid"
					? Number(memberLimitParsed.minorUnits)
					: null,
				isActive: true,
			});
			setMemberPatientId("");
			setMemberLimitRub("");
			showToast("Сотрудник добавлен в корпоративный договор", "success");
			await loadContracts();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось добавить сотрудника в договор.";
			setFormError(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleSettleCopay = async (event: React.FormEvent) => {
		event.preventDefault();
		const copayParsed = parseNonNegativeMajorDraft(copayAmountRub, effectiveCurrency);
		const amountKop = copayParsed.kind === "valid" ? Number(copayParsed.minorUnits) : 0;
		if (!selectedContractId || !copayPatientId.trim() || copayParsed.kind !== "valid" || amountKop <= 0) {
			setFormError(`Выберите договор, сотрудника и введите сумму приёма цифрами больше ${zeroLabel}.`);
			return;
		}
		setFormError(null);
		setIsSubmitting(true);
		try {
			const res = await settleCorporateCopayApi(selectedContractId, {
				patientId: copayPatientId.trim(),
				totalAmountKopecks: amountKop,
				employeePaymentMethod: copayMethod,
				note: copayNote.trim() || null,
			});
			setLastCopayResult(res);
			setCopayNote("");
			showToast("Корпоративная сооплата проведена", "success");
			await loadContracts();
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось провести корпоративную сооплату.";
			setFormError(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const handleGenerateAct = async () => {
		if (!selectedContractId) {
			setFormError("Выберите договор для формирования акта.");
			return;
		}
		const actPeriod = validateDateRangeBounds(actStart, actEnd, {
			missingOrInvalid: "Укажите корректные даты начала и конца периода акта.",
			reversed: "Конец периода акта не может быть раньше начала.",
		});
		if (!actPeriod.ok) {
			setFormError(actPeriod.message);
			return;
		}
		setFormError(null);
		setIsSubmitting(true);
		try {
			const act = await generateCorporateMonthlyActApi(selectedContractId, {
				periodStart: actPeriod.start,
				periodEnd: actPeriod.end,
			});
			setLastAct(act);
			showToast(`Акт ${act.actNumber} сформирован`, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error ? err.message : "Не удалось сформировать ежемесячный акт.";
			setFormError(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmitting(false);
		}
	};

	const activeContract =
		contracts.find((item) => item.id === selectedContractId) ?? contracts[0] ?? null;

	return (
		<DenteCard
			title="Корпоративные договоры с организациями"
			subtitle="Депозиты компаний-партнёров, сооплата сотрудников и закрывающие акты за месяц."
			data-testid="corporate-contracts-panel"
			headerActions={
				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadContracts()}
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
						data-testid="btn-refresh-corporate-contracts"
					>
						Обновить
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						clinicalAutonomy={true}
						onClick={() => setShowCreateForm((prev) => !prev)}
						leftIcon={<Plus className="w-4 h-4 shrink-0" />}
						data-testid="btn-toggle-create-corporate-contract"
					>
						{showCreateForm ? "Скрыть форму" : "Новый договор"}
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4">
				{showCreateForm ? (
					<form
						onSubmit={(e) => void handleCreateContract(e)}
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/50 p-4 space-y-3"
						data-testid="corporate-contract-create-form"
					>
						<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
							<DenteInput
								label="Название компании"
								value={companyName}
								onChange={(e) => setCompanyName(e.target.value)}
								placeholder="ООО Вектор"
								data-testid="corporate-company-name-input"
							/>
							<DenteInput
								label="ИНН компании (необязательно)"
								value={companyInn}
								onChange={(e) => setCompanyInn(e.target.value)}
								placeholder="10 или 12 цифр"
							/>
							<DenteInput
								label="Доля компании, %"
								type="text"
								inputMode="decimal"
								value={companySharePercent}
								onChange={(e) => setCompanySharePercent(e.target.value)}
								placeholder="Например, 70"
							/>
							<DenteInput
								label={`Начальный депозит, ${currencyMeta.symbol}`}
								type="text"
								inputMode={currencyMeta.inputMode}
								value={depositRub}
								onChange={(e) => setDepositRub(e.target.value)}
								placeholder={`Например, ${currencyMeta.example}`}
							/>
							<DenteInput
								label={`Лимит на сотрудника, ${currencyMeta.symbol}`}
								type="text"
								inputMode={currencyMeta.inputMode}
								value={employeeLimitRub}
								onChange={(e) => setEmployeeLimitRub(e.target.value)}
								placeholder={`Например, ${currencyMeta.example}`}
							/>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
								<DenteDateInput
									mode="date"
									label="Действует с"
									clinicTimezone={clinicTimezone ?? undefined}
									value={validFrom}
									onChange={setValidFrom}
								/>
								<DenteDateInput
									mode="date"
									label="Действует по"
									clinicTimezone={clinicTimezone ?? undefined}
									value={validTo}
									onChange={setValidTo}
								/>
							</div>
						</div>
						<div className="flex justify-end gap-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setShowCreateForm(false)}
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="submit"
								variant="secondary"
								size="sm"
								clinicalAutonomy={true}
								loading={isSubmitting}
								data-testid="btn-submit-corporate-contract"
							>
								Сохранить договор
							</DenteButton>
						</div>
					</form>
				) : null}

				{formError ? (
					<div
						className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-3 text-xs text-[var(--bad-fg)]"
						role="alert"
					>
						{formError}
					</div>
				) : null}

				{loadError ? (
					<div
						className="rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] p-4 flex flex-wrap items-center justify-between gap-3"
						role="alert"
					>
						<span className="text-sm text-[var(--bad-fg)]">
							{loadError} Данные клиники не затронуты.
						</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadContracts()}
							data-testid="btn-retry-corporate-contracts"
						>
							Повторить
						</DenteButton>
					</div>
				) : isLoading ? (
					<div className="py-6 text-sm text-[var(--ink-muted)] text-center">
						Загружаем корпоративные договоры
					</div>
				) : contracts.length === 0 ? (
					<DenteEmptyState
						icon={<Building2 className="w-10 h-10" />}
						title="Корпоративных договоров пока нет"
						description="Нажмите «Новый договор» выше, чтобы вести депозит компании-партнёра, лимиты сотрудников и ежемесячные акты."
					/>
				) : (
					<div className="space-y-4">
						<div className="space-y-2" data-testid="corporate-contracts-list">
							{contracts.map((contract) => {
								const isSelected = contract.id === (activeContract?.id ?? "");
								const sharePercent = Math.round(contract.defaultCopayCompanyBps / 100);
								return (
									<div
										key={contract.id}
										className={`rounded-xl border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
											isSelected
												? "border-[var(--primary)] bg-[var(--paper-soft)]"
												: "border-[var(--line)] bg-[var(--paper)]"
										}`}
									>
										<div className="min-w-0 space-y-1">
											<div className="flex flex-wrap items-center gap-2">
												<span className="text-sm font-semibold text-[var(--ink)]">
													{contract.companyName}
												</span>
												<DenteBadge tone={contract.isActive ? "success" : "neutral"}>
													{contract.isActive ? "Активен" : "Архив"}
												</DenteBadge>
												<DenteBadge tone="info">Компания {sharePercent}%</DenteBadge>
											</div>
											<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
												<span>
													Срок: {formatDateRu(contract.validFrom)} — {formatDateRu(contract.validTo)}
												</span>
												{contract.companyInn ? (
													<span>· ИНН {contract.companyInn}</span>
												) : null}
												<span>· Сотрудников: {contract.members?.length ?? 0}</span>
											</div>
										</div>
										<div className="flex items-center gap-3 shrink-0">
											<div className="text-right">
												<div className="text-xs text-[var(--ink-muted)]">
													Остаток депозита
												</div>
												<div className="dente-money font-sans tabular-nums text-sm font-semibold text-[var(--ink)]">
													<DenteMoney
														kopecks={toSafeKopecks(contract.depositBalanceKopecks)}
														currencyCode={effectiveCurrency}
														locale={effectiveLocale}
														size="sm"
													/>
												</div>
											</div>
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												onClick={() => setSelectedContractId(contract.id)}
											>
												{isSelected ? "Выбран" : "Открыть"}
											</DenteButton>
										</div>
									</div>
								);
							})}
						</div>

						{activeContract ? (
							<div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
								<form
									onSubmit={(e) => void handleAddMember(e)}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 space-y-2.5"
								>
									<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
										<UserPlus className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
										<span>Добавить сотрудника</span>
									</div>
									<DenteInput
										label="Код карты пациента"
										value={memberPatientId}
										onChange={(e) => setMemberPatientId(e.target.value)}
										placeholder="Вставьте идентификатор карты"
									/>
									<DenteInput
										label={`Личный лимит, ${currencyMeta.symbol} (необязательно)`}
										type="text"
										inputMode={currencyMeta.inputMode}
										value={memberLimitRub}
										onChange={(e) => setMemberLimitRub(e.target.value)}
										placeholder="По условиям договора"
									/>
									<DenteButton
										type="submit"
										variant="secondary"
										size="sm"
										loading={isSubmitting}
										data-testid="btn-add-corporate-member"
									>
										Прикрепить сотрудника
									</DenteButton>
								</form>

								<form
									onSubmit={(e) => void handleSettleCopay(e)}
									className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 space-y-2.5"
								>
									<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
										<Wallet className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
										<span>Провести сооплату</span>
									</div>
									<DenteInput
										label="Код карты сотрудника"
										value={copayPatientId}
										onChange={(e) => setCopayPatientId(e.target.value)}
										placeholder="Идентификатор сотрудника"
									/>
									<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
										<DenteInput
											label={`Сумма приёма, ${currencyMeta.symbol}`}
											type="text"
											inputMode={currencyMeta.inputMode}
											value={copayAmountRub}
											onChange={(e) => setCopayAmountRub(e.target.value)}
											placeholder={`Например, ${currencyMeta.example}`}
										/>
										<div className="flex flex-col gap-1.5">
											<span className="text-xs font-medium text-[var(--ink-2)]">
												Доплата сотрудника
											</span>
											<DenteSelect
												ariaLabel="Способ доплаты сотрудника"
												value={copayMethod}
												onChange={(val) => {
													if (val === "cash" || val === "card" || val === "sbp") {
														setCopayMethod(val);
													}
												}}
												options={[
													{ value: "card", label: "Карта" },
													{ value: "sbp", label: "СБП" },
													{ value: "cash", label: "Наличные" },
												]}
											/>
										</div>
									</div>
									<DenteInput
										label="Комментарий (необязательно)"
										value={copayNote}
										onChange={(e) => setCopayNote(e.target.value)}
										placeholder="Терапия по договору"
									/>
									<DenteButton
										type="submit"
										variant="secondary"
										size="sm"
										loading={isSubmitting}
										data-testid="btn-settle-corporate-copay"
									>
										Списать долю компании
									</DenteButton>
									{lastCopayResult ? (
										<p className="m-0 text-xs text-[var(--ink-muted)] dente-money font-sans tabular-nums">
											Компания: {formatMinorDisplayMoney(lastCopayResult.companyShareKopecks, moneyOpts)} ·
											Сотрудник: {formatMinorDisplayMoney(lastCopayResult.employeeShareKopecks, moneyOpts)}
										</p>
									) : null}
								</form>

								<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/40 p-3 space-y-2.5">
									<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
										<FileText className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
										<span>Акт за период</span>
									</div>
									<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
										<DenteDateInput
											mode="date"
											label="Начало периода"
											clinicTimezone={clinicTimezone ?? undefined}
											value={actStart}
											onChange={setActStart}
										/>
										<DenteDateInput
											mode="date"
											label="Конец периода"
											clinicTimezone={clinicTimezone ?? undefined}
											value={actEnd}
											onChange={setActEnd}
										/>
									</div>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isSubmitting}
										onClick={() => void handleGenerateAct()}
										data-testid="btn-generate-corporate-act"
									>
										Сформировать акт
									</DenteButton>
									{lastAct ? (
										<div className="text-xs text-[var(--ink-muted)] space-y-0.5">
											<div className="font-semibold text-[var(--ink)]">
												Акт {lastAct.actNumber} ({lastAct.operationsCount} операций)
											</div>
											<div className="dente-money font-sans tabular-nums">
												К оплате по акту:{" "}
												{formatMinorDisplayMoney(lastAct.totalB2bCoveredKopecks, moneyOpts)}
											</div>
										</div>
									) : null}
								</div>
							</div>
						) : null}
					</div>
				)}
			</div>
		</DenteCard>
	);
};
