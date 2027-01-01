/**
 * W18FiscalArmorWorkspace.tsx — Billing Fiscal, Acquiring & Clearing Workspace
 *
 * Strictly complies with:
 * - Calm clinical Russian copy without technical jargon
 * - Multi-branch clearing tab hidden for solo_doctor
 * - 1 Primary CTA per screen, .dente-money aligned numbers, >=44px mobile touch targets
 * - CSS variable tokens (--paper, --paper-soft, --ink, --line, --primary)
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	AlertTriangle,
	ArrowLeft,
	ArrowLeftRight,
	Building2,
	CheckCircle2,
	FileSpreadsheet,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteFileDropzone,
	DenteInput,
	DenteMoney,
	DenteSegmented,
	DenteSelect,
	type DenteSegmentedOption,
} from "../ui";
import { type WorldCurrencyCode } from "@dental/shared";
import {
	getClinicWallClockParts,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import {
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../i18n/formatDisplayMoney.js";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi.js";
import { useAppStore } from "../../store/appStore.js";
import { showToast } from "../GlobalToast.js";
import { AcquiringGatewayControlPanel } from "./AcquiringGatewayControlPanel.js";
import {
	createW18ClearingChain,
	encodeUint8ArrayToBase64,
	fetchW18AcquiringReconcile,
	fetchW18ClearingSummary,
	fetchW18FiscalJobs,
	retryW18FiscalJob,
	safeBigIntFromKopecksText,
	settleW18ClearingBatch,
	uploadW18AcquiringStatement,
	type W18UiAcquiringBatch,
	type W18UiAcquiringRow,
	type W18UiClearingSummary,
	type W18UiFiscalJob,
} from "./w18FiscalClearingApi.js";

type W18SubTab = "receipts" | "acquiring" | "clearing";

export interface W18FiscalArmorWorkspaceProps {
	readonly onBackToInvoices: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

function getFiscalStateBadge(state: W18UiFiscalJob["state"]): {
	readonly tone: "success" | "warning" | "danger" | "neutral";
	readonly label: string;
} {
	switch (state) {
		case "FISCAL_CONFIRMED":
			return { tone: "success", label: "Чек подтверждён" };
		case "SHIFT_ROTATION_REQUIRED":
			return { tone: "warning", label: "Закрыть смену 24 ч" };
		case "KKT_UNKNOWN_TIMEOUT":
			return { tone: "warning", label: "Ожидает ответа кассы" };
		case "LOCAL_RESERVED":
		case "KKT_DISPATCHING":
			return { tone: "neutral", label: "Отправляется" };
		case "DEAD_LETTER":
			return { tone: "danger", label: "Требует внимания" };
		case "FAILED_REVERSIBLE":
		default:
			return { tone: "danger", label: "Ошибка отправки" };
	}
}

function getAcquiringStatusBadge(status: W18UiAcquiringRow["discrepancyStatus"]): {
	readonly tone: "success" | "warning" | "danger";
	readonly label: string;
} {
	switch (status) {
		case "matched":
			return { tone: "success", label: "Совпало" };
		case "missing_in_crm_bank_has_money":
			return { tone: "warning", label: "Есть в банке, нет в кассе" };
		case "missing_in_bank_crm_fake_paid":
			return { tone: "danger", label: "Нет в выписке банка" };
		case "amount_mismatch":
		default:
			return { tone: "danger", label: "Расхождение суммы" };
	}
}

function formatOperationLabel(op: W18UiFiscalJob["operationType"]): string {
	switch (op) {
		case "income_return":
			return "Возврат прихода";
		case "income_correction":
			return "Чек коррекции";
		case "income_return_correction":
			return "Коррекция возврата";
		case "income":
		default:
			return "Приход";
	}
}

function formatRuShortDate(raw: string): string {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
	if (!m) return raw;
	return `${m[3]}.${m[2]}.${m[1]}`;
}

function formatPeriodYmRu(periodYm: string): string {
	const m = /^(\d{4})-(\d{2})$/.exec(periodYm.trim());
	if (!m) return periodYm;
	const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15));
	return new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" })
		.format(dt)
		.replace(/\s*г\.$/, "");
}

function formatFiscalErrorForClinic(raw: string): string {
	const trimmed = raw.trim();
	const kktMatch = /^KKT unreachable on ([^:]+:\d+):\s*(.+)$/i.exec(trimmed);
	if (kktMatch) {
		const endpoint = kktMatch[1] ?? "";
		const detail = kktMatch[2] ?? "";
		const reason = /timed out|ETIMEDOUT/i.test(detail)
			? "превышено время ожидания"
			: /refused|ECONNREFUSED/i.test(detail)
				? "касса не отвечает"
				: "проверьте подключение";
		return `Нет связи с кассовым аппаратом (${endpoint}): ${reason}`;
	}
	if (/timed out|ETIMEDOUT/i.test(trimmed)) {
		return "Превышено время ожидания ответа от кассового аппарата";
	}
	if (/ECONNREFUSED|unreachable/i.test(trimmed)) {
		return "Кассовый аппарат не отвечает. Проверьте подключение и повторите отправку";
	}
	return trimmed;
}

function formatAcquiringDetailsForClinic(raw: string): string {
	return raw
		.replace(/\(RRN\s+([^)]+)\)/gi, "(код операции $1)")
		.replace(/(?<![\p{L}\p{N}_])по\s+RRN(?![\p{L}\p{N}_])/giu, "по коду операции")
		.replace(/\bRRN\b/gi, "код операции")
		.replace(/в CRM\b/gi, "в кассе")
		.replace(/CRM=/gi, "касса=");
}

function parseRublesInputToKopecksString(
	raw: string,
	currencyCode: WorldCurrencyCode = "RUB",
): string | null {
	const parsed = parseNonNegativeMajorDraft(raw, currencyCode);
	if (parsed.kind !== "valid" || parsed.minorUnits <= 0n) return null;
	return parsed.minorUnits.toString(10);
}

export const W18FiscalArmorWorkspace: React.FC<W18FiscalArmorWorkspaceProps> = ({
	onBackToInvoices,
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
	const { isSoloDoctor, isMultiBranch, branches, activeClinicId } = useActiveBranchContext();
	const showClearingTab = !isSoloDoctor && (isMultiBranch || branches.length >= 2);
	const filterClinicId = activeClinicId || null;
	const uploadClinicId = activeClinicId || branches[0]?.id || null;

	const [activeTab, setActiveTab] = useState<W18SubTab>("receipts");
	const [isLoading, setIsLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	// Receipts state
	const [fiscalJobs, setFiscalJobs] = useState<readonly W18UiFiscalJob[]>([]);
	const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

	// Acquiring state
	const [bankProvider, setBankProvider] = useState<string>("sberbank");
	const [acquiringBatches, setAcquiringBatches] = useState<readonly W18UiAcquiringBatch[]>([]);
	const [acquiringRows, setAcquiringRows] = useState<readonly W18UiAcquiringRow[]>([]);
	const [isUploadingStatement, setIsUploadingStatement] = useState(false);

	// Clearing state
	const clinicTimezone = resolveClinicTimeZone(
		useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone),
	);
	const currentPeriodYm = useMemo(() => {
		const { year, month } = getClinicWallClockParts(new Date(), clinicTimezone);
		return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
	}, [clinicTimezone]);

	const currentPeriodLabel = useMemo(
		() => formatPeriodYmRu(currentPeriodYm),
		[currentPeriodYm],
	);
	const [clearingSummary, setClearingSummary] = useState<W18UiClearingSummary | null>(null);
	const [fromClinicId, setFromClinicId] = useState<string>("");
	const [viaClinicId, setViaClinicId] = useState<string>("");
	const [toClinicId, setToClinicId] = useState<string>("");
	const [clearingAmountRub, setClearingAmountRub] = useState<string>("10000");
	const [clearingMemo, setClearingMemo] = useState<string>("");
	const [isSubmittingClearing, setIsSubmittingClearing] = useState(false);

	useEffect(() => {
		if (!showClearingTab && activeTab === "clearing") {
			setActiveTab("receipts");
		}
	}, [showClearingTab, activeTab]);

	useEffect(() => {
		if (branches.length >= 2 && !fromClinicId && !toClinicId) {
			setFromClinicId(branches[0]?.id ?? "");
			setToClinicId(branches[1]?.id ?? "");
		}
	}, [branches, fromClinicId, toClinicId]);

	const loadActiveSection = useCallback(async () => {
		setIsLoading(true);
		setErrorMessage(null);
		try {
			if (activeTab === "receipts") {
				const jobs = await fetchW18FiscalJobs(filterClinicId);
				setFiscalJobs(jobs);
			} else if (activeTab === "acquiring") {
				const data = await fetchW18AcquiringReconcile(filterClinicId);
				setAcquiringBatches(data.batches);
				setAcquiringRows(data.latestRows);
			} else if (activeTab === "clearing" && showClearingTab) {
				const data = await fetchW18ClearingSummary(currentPeriodYm);
				setClearingSummary(data);
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить данные";
			setErrorMessage(msg);
		} finally {
			setIsLoading(false);
		}
	}, [activeTab, filterClinicId, showClearingTab, currentPeriodYm]);

	useEffect(() => {
		void loadActiveSection();
	}, [loadActiveSection]);

	const subTabOptions: readonly DenteSegmentedOption<W18SubTab>[] = useMemo(() => {
		const opts: DenteSegmentedOption<W18SubTab>[] = [
			{
				value: "receipts",
				label: "Фискальные чеки",
				shortLabel: "Чеки",
				count: fiscalJobs.length > 0 ? fiscalJobs.length : undefined,
				testId: "w18-tab-receipts",
			},
			{
				value: "acquiring",
				label: "Сверка с банком",
				shortLabel: "Эквайринг",
				count: acquiringBatches.length > 0 ? acquiringBatches.length : undefined,
				testId: "w18-tab-acquiring",
			},
		];
		if (showClearingTab) {
			opts.push({
				value: "clearing",
				label: "Клиринг филиалов",
				shortLabel: "Клиринг",
				testId: "w18-tab-clearing",
			});
		}
		return opts;
	}, [fiscalJobs.length, acquiringBatches.length, showClearingTab]);

	const handleRetryJob = async (job: W18UiFiscalJob) => {
		setRetryingJobId(job.id);
		try {
			const updated = await retryW18FiscalJob({ job });
			setFiscalJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
			showToast("Статус фискального чека обновлён", "success");
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось повторить отправку чека";
			showToast(msg, "error");
		} finally {
			setRetryingJobId(null);
		}
	};

	const handleStatementFileSelected = async (file: File) => {
		if (!uploadClinicId) {
			showToast("Выберите филиал перед загрузкой банковской выписки", "warning");
			return;
		}
		const lower = file.name.toLowerCase();
		const sourceFormat: "csv" | "xlsx" | "json" | null = lower.endsWith(".xlsx")
			? "xlsx"
			: lower.endsWith(".json")
				? "json"
				: lower.endsWith(".csv")
					? "csv"
					: null;

		if (!sourceFormat) {
			showToast("Поддерживаются только банковские выписки CSV, XLSX или JSON", "warning");
			return;
		}

		setIsUploadingStatement(true);
		setErrorMessage(null);
		try {
			const buffer = await file.arrayBuffer();
			const contentBase64 = encodeUint8ArrayToBase64(new Uint8Array(buffer));
			const uploaded = await uploadW18AcquiringStatement({
				clinicId: uploadClinicId,
				bankProvider,
				sourceFormat,
				sourceFilename: file.name,
				contentBase64,
			});
			showToast(
				`Сверка завершена: совпало ${uploaded.matchedCount} из ${uploaded.totalRows}`,
				uploaded.missingInCrmCount + uploaded.missingInBankCount + uploaded.amountMismatchCount > 0
					? "warning"
					: "success",
			);
			await loadActiveSection();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка при разборе банковской выписки";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsUploadingStatement(false);
		}
	};

	const handleCreateClearing = async (e: React.FormEvent) => {
		e.preventDefault();
		const amountKopecks = parseRublesInputToKopecksString(clearingAmountRub, effectiveCurrency);
		if (!amountKopecks) {
			showToast("Введите корректную сумму больше нуля", "warning");
			return;
		}
		if (!fromClinicId || !toClinicId || fromClinicId === toClinicId) {
			showToast("Выберите два разных филиала для расчёта", "warning");
			return;
		}
		setIsSubmittingClearing(true);
		try {
			await createW18ClearingChain({
				fromClinicId,
				viaClinicId: viaClinicId || null,
				toClinicId,
				amountKopecks,
				memo: clearingMemo,
			});
			setClearingMemo("");
			showToast("Межфилиальная проводка учтена без влияния на Z-отчёт кассы", "success");
			await loadActiveSection();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Ошибка оформления проводки";
			showToast(msg, "error");
		} finally {
			setIsSubmittingClearing(false);
		}
	};

	const handleSettleMonthBatch = async () => {
		if (!uploadClinicId || !fromClinicId || !toClinicId || fromClinicId === toClinicId) {
			showToast("Выберите пару филиалов для акта взаимозачёта", "warning");
			return;
		}
		setIsSubmittingClearing(true);
		try {
			await settleW18ClearingBatch({
				clinicId: uploadClinicId,
				fromClinicId,
				toClinicId,
				periodYm: currentPeriodYm,
			});
			showToast("Ежемесячный акт взаимозачёта сформирован и закрыт", "success");
			await loadActiveSection();
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Нет незакрытых проводок за период";
			showToast(msg, "warning");
		} finally {
			setIsSubmittingClearing(false);
		}
	};

	const latestBatch = acquiringBatches[0] ?? null;
	const branchSelectOptions = useMemo(
		() =>
			branches.map((b) => ({
				value: b.id,
				label: b.name,
			})),
		[branches],
	);

	return (
		<div
			className="w-full flex flex-col gap-4 overflow-x-clip"
			data-testid="w18-fiscal-armor-workspace"
		>
			{/* Single unified responsive bar: 1 row on desktop, compact 2-row layout on mobile */}
			<div className="p-4 sm:py-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-wrap lg:flex-nowrap items-center justify-between gap-3">
				<div className="flex items-center gap-1.5 sm:gap-2 min-w-0 order-1">
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onBackToInvoices}
						clinicalAutonomy
						data-testid="btn-w18-back-to-invoices"
						className="max-sm:px-3"
						leftIcon={<ArrowLeft className="w-4 h-4" />}
					>
						<span className="sm:hidden">Счета</span>
						<span className="hidden sm:inline">К счетам</span>
					</DenteButton>
					<div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
						<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<h2 className="text-sm sm:text-base font-semibold text-[var(--ink)] leading-snug whitespace-nowrap m-0">
							<span className="sm:hidden">Фискальный контроль</span>
							<span className="hidden sm:inline">Фискальный контроль и сверка</span>
						</h2>
					</div>
				</div>

				<DenteButton
					variant="secondary"
					size="md"
					onClick={() => void loadActiveSection()}
					disabled={isLoading}
					clinicalAutonomy
					data-testid="btn-w18-refresh"
					aria-label="Обновить данные"
					className="order-2 lg:order-3 shrink-0"
					leftIcon={<RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />}
				/>

				<DenteSegmented
					options={subTabOptions}
					value={activeTab}
					onChange={setActiveTab}
					size="md"
					fullWidth
					mobileLayout="default"
					ariaLabel="Разделы финансового контроля"
					className="order-3 basis-full lg:order-2 lg:basis-auto lg:w-auto"
				/>
			</div>

			{/* Error alert banner (no silent catches) */}
			{errorMessage && (
				<div className="px-4 py-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-[var(--bad-fg)] flex items-center justify-between gap-3">
					<div className="flex items-center gap-2 text-sm min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span className="truncate">{errorMessage}</span>
					</div>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void loadActiveSection()}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			{/* Main body (scrolls naturally inside ResponsiveModalSurface without nested scroll clipping) */}
			<div className="space-y-4">
				{activeTab === "receipts" && (
					<div className="space-y-4">
						{fiscalJobs.length === 0 ? (
							<DenteEmptyState
								icon={<ShieldCheck className="w-6 h-6" />}
								title="Фискальных операций пока нет"
								description="После оплаты счёта здесь отобразится статус отправки чека на кассу и проверка 24-часовой смены."
							/>
						) : (
							<div className="grid gap-3" data-testid="w18-fiscal-jobs-list">
								{fiscalJobs.map((job) => {
									const badge = getFiscalStateBadge(job.state);
									const canRetry =
										job.state !== "FISCAL_CONFIRMED" &&
										job.state !== "LOCAL_RESERVED" &&
										job.state !== "KKT_DISPATCHING";
									return (
										<div
											key={job.id}
											className="p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
										>
											<div className="space-y-1 min-w-0">
												<div className="flex flex-wrap items-center gap-2">
													<span className="text-sm font-semibold text-[var(--ink)]">
														{formatOperationLabel(job.operationType)}
													</span>
													<DenteBadge tone={badge.tone} dot>
														{badge.label}
													</DenteBadge>
													{job.shiftAutoRotated && (
														<DenteBadge tone="info">Смена обновлена автоматически</DenteBadge>
													)}
												</div>
												<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-x-4 gap-y-1">
													<span>
														{job.fiscalReceiptNumber
															? `Чек ${job.fiscalReceiptNumber}`
															: "Номер чека ожидается"}
													</span>
													{job.fpd && <span>Фискальный признак: {job.fpd}</span>}
													{job.lastKktError && (
														<span className="text-[var(--bad-fg)]">
															{formatFiscalErrorForClinic(job.lastKktError)}
														</span>
													)}
												</div>
											</div>

											<div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
												<DenteMoney
													kopecks={safeBigIntFromKopecksText(job.receiptTotalKopecks)}
													currencyCode={effectiveCurrency}
													locale={effectiveLocale}
													showKopecks
													size="md"
												/>
												{canRetry && (
													<DenteButton
														variant="secondary"
														size="md"
														onClick={() => void handleRetryJob(job)}
														disabled={retryingJobId === job.id}
														clinicalAutonomy
														data-testid={`btn-retry-fiscal-${job.id}`}
													>
														{retryingJobId === job.id ? "Отправка..." : "Повторить отправку"}
													</DenteButton>
												)}
											</div>
										</div>
									);
								})}
							</div>
						)}
					</div>
				)}

				{activeTab === "acquiring" && (
					<div className="space-y-3">
						<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3">
							<DenteSelect
								label="Банк-эквайер"
								hint="Сверка по коду операции, точной сумме и дате (±1 день в часовом поясе клиники)"
								value={bankProvider}
								onChange={setBankProvider}
								options={[
									{ value: "sberbank", label: "Сбербанк" },
									{ value: "tbank", label: "Т-Банк" },
									{ value: "alfa", label: "Альфа-Банк" },
									{ value: "vtb", label: "ВТБ" },
									{ value: "generic_csv", label: "Другой банк (CSV / XLSX / JSON)" },
								]}
								testId="select-w18-bank-provider"
							/>

							<DenteFileDropzone
								accept=".csv,.xlsx,.json"
								multiple={false}
								disabled={isUploadingStatement}
								title={
									isUploadingStatement
										? "Выполняется потоковая сверка выписки..."
										: "Загрузить выписку банка"
								}
								description="Поддерживаются файлы реестра в форматах CSV, XLSX и JSON"
								onFilesSelected={(files) => {
									const selected = files[0];
									if (selected) void handleStatementFileSelected(selected);
								}}
								onReject={(reason) => showToast(reason, "warning")}
								testId="dropzone-w18-acquiring"
							/>
						</div>

						<AcquiringGatewayControlPanel
							initialBankProvider={bankProvider}
							currencyCode={effectiveCurrency}
							locale={effectiveLocale}
						/>

						{latestBatch ? (
							<>
								<div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="w18-acquiring-kpis">
									<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-1">
										<div className="text-xs text-[var(--ink-muted)]">Оборот по выписке</div>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(latestBatch.grossTotalKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											size="md"
										/>
									</div>
									<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-1">
										<div className="text-xs text-[var(--ink-muted)]">Комиссия банка</div>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(latestBatch.feeTotalKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											size="md"
											emphasize="muted"
										/>
									</div>
									<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-1">
										<div className="text-xs text-[var(--ink-muted)]">К зачислению</div>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(latestBatch.netTotalKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											size="md"
											emphasize="positive"
										/>
									</div>
									<div className="p-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-1">
										<div className="text-xs text-[var(--ink-muted)]">Расхождения</div>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(latestBatch.discrepancyTotalKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											size="md"
											emphasize={
												safeBigIntFromKopecksText(latestBatch.discrepancyTotalKopecks) > 0n
													? "debt"
													: "default"
											}
										/>
									</div>
								</div>

								<div className="rounded-xl bg-[var(--paper)] border border-[var(--line)] overflow-hidden">
									<div className="px-4 py-3 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
										<span className="text-sm font-semibold text-[var(--ink)]">
											{latestBatch.sourceFilename}
										</span>
										<div className="flex flex-wrap items-center gap-2">
											<DenteBadge tone="success">
												Совпало: {latestBatch.matchedCount}
											</DenteBadge>
											{latestBatch.missingInCrmCount > 0 && (
												<DenteBadge tone="warning">
													Нет в кассе: {latestBatch.missingInCrmCount}
												</DenteBadge>
											)}
											{latestBatch.missingInBankCount > 0 && (
												<DenteBadge tone="danger">
													Нет в банке: {latestBatch.missingInBankCount}
												</DenteBadge>
											)}
										</div>
									</div>

									<div className="divide-y divide-[var(--line-subtle)]">
										{acquiringRows.map((row) => {
											const st = getAcquiringStatusBadge(row.discrepancyStatus);
											return (
												<div
													key={row.id}
													className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
												>
													<div className="space-y-1 min-w-0">
														<div className="flex flex-wrap items-center gap-2">
															<span className="text-sm font-medium text-[var(--ink)] font-mono">
																{row.externalRrn || "Без номера операции"}
															</span>
															<DenteBadge tone={st.tone}>{st.label}</DenteBadge>
															{row.transactedDate && (
																<span className="text-xs text-[var(--ink-muted)]">
																	{formatRuShortDate(row.transactedDate)}
																</span>
															)}
														</div>
														{row.details && (
															<p className="text-xs text-[var(--ink-muted)] m-0">
																{formatAcquiringDetailsForClinic(row.details)}
															</p>
														)}
													</div>
													<div className="flex items-center gap-4 shrink-0">
														<div className="text-right">
															<div className="text-[11px] text-[var(--ink-muted)]">Банк</div>
															<DenteMoney
																kopecks={safeBigIntFromKopecksText(row.grossKopecks)}
																currencyCode={effectiveCurrency}
																locale={effectiveLocale}
																showKopecks
																size="sm"
															/>
														</div>
														{row.crmAmountKopecks !== null && (
															<div className="text-right">
																<div className="text-[11px] text-[var(--ink-muted)]">Касса</div>
																<DenteMoney
																	kopecks={safeBigIntFromKopecksText(row.crmAmountKopecks)}
																	currencyCode={effectiveCurrency}
																	locale={effectiveLocale}
																	showKopecks
																	size="sm"
																/>
															</div>
														)}
													</div>
												</div>
											);
										})}
									</div>
								</div>
							</>
						) : (
							<DenteEmptyState
								icon={<FileSpreadsheet className="w-6 h-6" />}
								title="Выписки эквайринга ещё не загружались"
								description="Загрузите реестр операций из банка в формате CSV, XLSX или JSON для автоматической сверки безналичных оплат."
							/>
						)}
					</div>
				)}

				{activeTab === "clearing" && showClearingTab && (
					<div className="space-y-5">
						{/* Z-report integrity note + standalone monthly act button */}
						<div className="px-4 py-3.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
							<div className="flex items-center gap-2 text-sm text-[var(--ink)]">
								<CheckCircle2 className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
								<span>Межфилиальный клиринг учитывается отдельно и не искажает Z-отчёты касс</span>
							</div>
							<div className="flex flex-wrap items-center gap-3 shrink-0">
								{clearingSummary && (
									<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
										<span>Кассовые смены (Z-отчёты):</span>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(clearingSummary.cashboxZReportTotalKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											showKopecks
											size="sm"
										/>
									</div>
								)}
								<DenteButton
									variant="secondary"
									size="md"
									type="button"
									onClick={() => void handleSettleMonthBatch()}
									disabled={isSubmittingClearing}
									clinicalAutonomy
									data-testid="btn-w18-settle-batch"
								>
									Закрыть акт за {currentPeriodLabel}
								</DenteButton>
							</div>
						</div>

						{/* Clinic balances */}
						{clearingSummary && clearingSummary.clinics.length > 0 ? (
							<div
								className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
								data-testid="w18-clearing-balances-grid"
							>
								{clearingSummary.clinics.map((c) => {
									const net = safeBigIntFromKopecksText(c.netBalanceKopecks);
									return (
										<div
											key={c.clinicId}
											className="p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2"
										>
											<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
												<Building2 className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
												<span className="truncate">{c.clinicName}</span>
											</div>
											<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
												<span>К получению</span>
												<DenteMoney
													kopecks={safeBigIntFromKopecksText(c.receivableKopecks)}
													currencyCode={effectiveCurrency}
													locale={effectiveLocale}
													showKopecks
													size="xs"
													emphasize="positive"
												/>
											</div>
											<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
												<span>К зачёту</span>
												<DenteMoney
													kopecks={safeBigIntFromKopecksText(c.payableKopecks)}
													currencyCode={effectiveCurrency}
													locale={effectiveLocale}
													showKopecks
													size="xs"
													emphasize="muted"
												/>
											</div>
											<div className="pt-2 border-t border-[var(--line-subtle)] flex items-center justify-between">
												<span className="text-xs font-medium text-[var(--ink)]">Сальдо</span>
												<DenteMoney
													kopecks={net}
													currencyCode={effectiveCurrency}
													locale={effectiveLocale}
													showKopecks
													size="sm"
													showSign
													emphasize={net > 0n ? "positive" : net < 0n ? "debt" : "default"}
												/>
											</div>
										</div>
									);
								})}
							</div>
						) : (
							<DenteEmptyState
								icon={<Building2 className="w-6 h-6" />}
								title="Межфилиальных проводок за период пока нет"
								description="Оформите первую проводку ниже, чтобы зафиксировать взаиморасчёт между филиалами без влияния на кассу."
							/>
						)}

						{/* Create paired A->B->C entry */}
						<form
							onSubmit={(e) => void handleCreateClearing(e)}
							className="p-4 sm:p-5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-4"
						>
							<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
								<ArrowLeftRight className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
								<span>Межфилиальная проводка</span>
							</div>

							<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
								<DenteSelect
									label="Откуда (филиал А)"
									value={fromClinicId}
									onChange={setFromClinicId}
									options={branchSelectOptions}
									testId="select-w18-clearing-from"
								/>
								<DenteSelect
									label="Транзит (филиал Б)"
									value={viaClinicId}
									onChange={setViaClinicId}
									options={[
										{ value: "", label: "Напрямую (без транзита)" },
										...branchSelectOptions.filter(
											(b) => b.value !== fromClinicId && b.value !== toClinicId,
										),
									]}
									testId="select-w18-clearing-via"
								/>
								<DenteSelect
									label="Куда (филиал В)"
									value={toClinicId}
									onChange={setToClinicId}
									options={branchSelectOptions}
									testId="select-w18-clearing-to"
								/>
								<DenteInput
									label={`Сумма, ${inputMeta.symbol}`}
									inputMode={inputMeta.inputMode}
									value={clearingAmountRub}
									onChange={(e) => setClearingAmountRub(e.target.value)}
									placeholder={effectiveCurrency === "RUB" ? "10000" : inputMeta.example}
									className="text-right font-mono tabular-nums"
									data-testid="input-w18-clearing-amount"
								/>
							</div>

							<DenteInput
								label="Основание проводки"
								value={clearingMemo}
								onChange={(e) => setClearingMemo(e.target.value)}
								placeholder="Например: лечение по авансу другого филиала"
								data-testid="input-w18-clearing-memo"
							/>

							<div className="flex justify-end pt-1">
								<DenteButton
									variant="primary"
									size="md"
									type="submit"
									disabled={isSubmittingClearing}
									clinicalAutonomy
									data-testid="btn-w18-create-clearing"
								>
									Оформить проводку
								</DenteButton>
							</div>
						</form>

						{clearingSummary && clearingSummary.batches.length > 0 && (
							<div className="rounded-xl bg-[var(--paper)] border border-[var(--line)] divide-y divide-[var(--line-subtle)]">
								{clearingSummary.batches.map((b) => (
									<div
										key={b.id}
										className="px-4 py-3 flex items-center justify-between gap-3"
									>
										<div className="space-y-0.5">
											<div className="text-sm font-medium text-[var(--ink)]">
												Акт {b.actNumber} · за {formatPeriodYmRu(b.periodYm)}
											</div>
											<div className="text-xs text-[var(--ink-muted)]">
												Проводок в акте: {b.entriesCount}
											</div>
										</div>
										<DenteMoney
											kopecks={safeBigIntFromKopecksText(b.totalClearedKopecks)}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											showKopecks
											size="md"
											emphasize="positive"
										/>
									</div>
								))}
							</div>
						)}
					</div>
				)}
			</div>
		</div>
	);
};
