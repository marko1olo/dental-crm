/**
 * apps/web/src/components/sanpin/SanPinSterilizationJournal.tsx
 *
 * Канонический объединенный экран стерилизации и автоклавирования (Мандаты 8b, 8e, 8n, 8x, 8am, 8ze).
 * - 2 канонические вкладки: «Журнал», «Провести цикл» (оборудование в верхней навигации).
 * - Пакетная стерилизация смены крупными батчами (134°C, 2.1 бар, 5 мин, азопирам отрицательный, индикатор 5 кл.).
 * - Автоматическое пакетное списание со склада (Soft Negative Stock, Мандат 8n).
 * - Ровно 1 Primary CTA кнопка var(--primary) на экран.
 * - Чистый клинический русский язык без советского канцелярита и номеров форм.
 * - Apple HIG: карточки >= 52px, 0px горизонтального скролла на 390x844, Floating Bottom Bar.
 */

import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	CheckCircle2, AlertTriangle, XCircle, Plus, Search, Printer, Download,
	Thermometer, Gauge, Timer, Layers, ArrowRight,
} from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
	DenteSelect,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui/index.js";
import {
	useSanPinJournalLogic,
	formatCycleBatchLabel, formatCycleNumberLabel, formatCycleTelemetryValue,
	formatShiftBatchButtonLabel, resolveCycleBatchCount,
	resolveCycleStatusPresentation, summarizeCycleStatuses,
	type SanPinCycleEntry, type SanPinJournalPeriod, type SanPinSterilizationJournalProps,
} from "./journalModules";
import { Upload } from "lucide-react";
import { SterilizationBatchCycleModal } from "./SterilizationBatchCycleModal";
import { AutoclaveLogImportCard } from "./AutoclaveLogImportCard";
import { createSterilizationQuickNormApi } from "../../services/sanpinApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { useAppSessionBridgeStore } from "../../store/appSessionBridgeStore";
import { getCachedActiveStaffUser } from "../../services/offline/offlineStorage";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { useAppStore } from "../../store/appStore";

export type { SanPinCycleEntry, SanPinSterilizationJournalProps } from "./journalModules";
export { useSanPinJournalLogic } from "./journalModules";

function parseJournalPeriod(val: string): SanPinJournalPeriod {
	if (val === "week" || val === "month") return val;
	return "day";
}

function formatCycleItemsDisplay(summary: string): string {
	const cleaned = summary
		.replace(/^Партия стерилизации\s*\(([^)]+)\)\s*/i, "$1")
		.replace(/\s*\|\s*Партия\s+\d+\s*(?:шт\.?|набор(?:а|ов)?)\s*$/i, "")
		.replace(/\s*\|\s*$/g, "")
		.trim();
	return cleaned || summary;
}

export const SanPinSterilizationJournal: React.FC<SanPinSterilizationJournalProps> = ({
	initialFilterAutoclave = "all", className = "", onOpenNewCycleModal, isCycleModalOpen = false,
}) => {
	const [isCycleDrawerOpen, setIsCycleDrawerOpen] = useState(false);
	const [isImportOpen, setIsImportOpen] = useState(false);
	const [isBatchSubmitting, setIsBatchSubmitting] = useState(false);
	const isAnyCycleModalOpen = isCycleDrawerOpen || isCycleModalOpen;
	const [selectedRegime, setSelectedRegime] = useState<"standard_134" | "delicate_121" | "quick_134">("standard_134");
	const [packagesCount, setPackagesCount] = useState<number | null>(null);
	const appLogic = useOptionalAppLogicContext();
	const activeSessionStaff = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser ?? null,
	);
	const resolvedOperator = useMemo(() => {
		const sessionName = activeSessionStaff?.fullName?.trim();
		if (sessionName) return sessionName;
		const authUnknown: unknown = appLogic?.auth;
		const authObj = isPlainRecord(authUnknown) ? authUnknown : null;
		const currentUser = authObj && isPlainRecord(authObj.currentUser) ? authObj.currentUser : null;
		const appUnknown: unknown = appLogic;
		const appObj = isPlainRecord(appUnknown) ? appUnknown : null;
		const legacyUser = appObj && isPlainRecord(appObj.user) ? appObj.user : null;

		const fromAuth =
			readOptionalStringProp(currentUser, "fullName") ||
			readOptionalStringProp(currentUser, "name") ||
			readOptionalStringProp(legacyUser, "name");
		if (fromAuth && fromAuth.trim()) return fromAuth.trim();

		const cached = getCachedActiveStaffUser();
		const cachedObj = isPlainRecord(cached) ? cached : null;
		const cachedName =
			readOptionalStringProp(cachedObj, "fullName") ||
			readOptionalStringProp(cachedObj, "name");
		if (cachedName && cachedName.trim()) return cachedName.trim();
		return "";
	}, [activeSessionStaff, appLogic]);

	const [operatorName, setOperatorName] = useState<string>(resolvedOperator);

	useEffect(() => {
		if (resolvedOperator) {
			setOperatorName((prev: string) => (!prev ? resolvedOperator : prev));
		}
	}, [resolvedOperator]);

	const [itemsSummaryInput, setItemsSummaryInput] = useState<string>("");
	const pendingIdempotencyKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

	const clinicTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);

	const {
		period, setPeriod, selectedAutoclave, setSelectedAutoclave,
		searchQuery, setSearchQuery, isAutofilling, loadError, devices, filteredCycles,
		fetchCyclesFromDb,
		handlePrintSterilizationLog, handleExportCsv,
	} = useSanPinJournalLogic({ initialFilterAutoclave, clinicTimezone });

	const [selectedAutoclaveId, setSelectedAutoclaveId] = useState<string>(() => devices[0]?.id?.trim() || "");

	useEffect(() => {
		if (!selectedAutoclaveId && devices[0]?.id?.trim()) {
			setSelectedAutoclaveId(devices[0].id.trim());
		}
	}, [devices, selectedAutoclaveId]);

	const statusSummary = useMemo(() => summarizeCycleStatuses(filteredCycles), [filteredCycles]);

	const handlePrint = handlePrintSterilizationLog;
	const shiftBatchTempC: 121 | 134 = selectedRegime === "delicate_121" ? 121 : 134;
	const shiftBatchButtonLabel =
		packagesCount !== null && packagesCount > 0
			? formatShiftBatchButtonLabel(packagesCount, shiftBatchTempC)
			: `Создать черновик цикла (${shiftBatchTempC}°C)`;

	const handleShiftBatch1Click = useCallback(async () => {
		if (isBatchSubmitting || isAutofilling) return;
		const matchedDevice = devices.find((dv) => dv.id === selectedAutoclaveId) ?? devices[0];
		const targetAutoclaveId = selectedAutoclaveId.trim() || matchedDevice?.id?.trim() || "";
		if (!targetAutoclaveId) {
			showToast("Сначала добавьте автоклав в разделе «Оборудование стерилизации», затем запустите цикл.", "error");
			return;
		}
		const activeDeviceName = matchedDevice?.brandModelRu?.trim() || "";
		const trimmedItems = itemsSummaryInput.trim();
		const effectivePackagesCount = packagesCount ?? 0;
		const payload = {
			regime: selectedRegime,
			batchSize: effectivePackagesCount,
			packagesCount: effectivePackagesCount,
			...(activeDeviceName ? { deviceName: activeDeviceName } : {}),
			autoclaveId: targetAutoclaveId,
			indicatorType: "class5_integrating",
			...(trimmedItems
				? { itemsDescription: trimmedItems }
				: {}),
		};
		const fingerprint = JSON.stringify(payload);
		const idempotencyKey =
			pendingIdempotencyKeyRef.current?.fingerprint === fingerprint
				? pendingIdempotencyKeyRef.current.key
				: generateUuidV7();
		pendingIdempotencyKeyRef.current = { fingerprint, key: idempotencyKey };

		setIsBatchSubmitting(true);
		try {
			await createSterilizationQuickNormApi(payload, { idempotencyKey });
			pendingIdempotencyKeyRef.current = null;
			showToast("Черновик цикла стерилизации смены сохранён — укажите фактические параметры и индикатор в журнале.", "success");
			await fetchCyclesFromDb(period);
		} catch (err: unknown) {
			clientLogger.warn("[SanPinSterilizationJournal] Ошибка фиксации цикла стерилизации", err, { module: "SanPin" });
			const message = err instanceof Error && err.message.trim()
				? err.message
				: "Не удалось зафиксировать цикл стерилизации. Данные формы сохранены.";
			showToast(message, "error", 8000, {
				label: "Повторить",
				ariaLabel: "Повторить фиксацию цикла стерилизации",
				onAction: () => {
					void handleShiftBatch1Click();
				},
			});
		} finally {
			setIsBatchSubmitting(false);
		}
	}, [isBatchSubmitting, isAutofilling, devices, selectedAutoclaveId, selectedRegime, packagesCount, itemsSummaryInput, period, fetchCyclesFromDb]);

	const handleOpenNewCycle = onOpenNewCycleModal || (() => setIsCycleDrawerOpen(true));

	const cycleColumns = useMemo<readonly DenteVirtualColumn<SanPinCycleEntry>[]>(
		() => [
			{
				key: "date",
				header: "Дата и цикл",
				widthClass: "w-[104px]",
				render: (cyc) => (
					<div className="leading-snug">
						<div className="font-medium text-[var(--ink)] tabular-nums text-xs">{cyc.date}</div>
						<div className="text-[11px] text-[var(--ink-muted)] tabular-nums">
							{formatCycleNumberLabel(cyc.cycleNumber)} · {cyc.time}
						</div>
					</div>
				),
			},
			{
				key: "autoclave",
				header: "Автоклав",
				widthClass: "w-[140px]",
				render: (cyc) => (
					<div className="min-w-0 leading-snug">
						<div className="font-semibold text-[var(--ink)] truncate text-xs">{cyc.autoclaveCode}</div>
						<div className="text-[11px] text-[var(--ink-muted)] truncate">{cyc.autoclaveModel}</div>
					</div>
				),
			},
			{
				key: "batch",
				header: "Партия",
				widthClass: "w-[92px]",
				render: (cyc) => (
					<DenteBadge tone="accent" icon={<Layers strokeWidth={1.75} />}>
						{formatCycleBatchLabel(cyc, "наборов")}
					</DenteBadge>
				),
			},
			{
				key: "params",
				header: "Параметры",
				widthClass: "w-[162px]",
				render: (cyc) => (
					<div className="whitespace-nowrap font-medium text-[var(--ink)] tabular-nums text-xs">
						{formatCycleTelemetryValue(cyc.temperatureC, " °C")} · {formatCycleTelemetryValue(cyc.pressureBar, " бар")} · {formatCycleTelemetryValue(cyc.durationMin, " мин")}
					</div>
				),
			},
			{
				key: "indicator",
				header: "Индикатор",
				widthClass: "w-[128px]",
				render: (cyc) => {
					const statusUi = resolveCycleStatusPresentation(cyc);
					const statusClass = statusUi.kind === "passed"
						? "text-[var(--ok-fg)]"
						: statusUi.kind === "failed"
							? "text-[var(--danger)]"
							: "text-[var(--warning)]";
					return (
						<div className="inline-flex items-center gap-1 whitespace-nowrap">
							<div
								className="w-2.5 h-2.5 rounded-full border border-[var(--line)] shrink-0"
								style={{ background: cyc.colorBeforeHex }}
							/>
							<ArrowRight className="w-2.5 h-2.5 text-[var(--ink-muted)] shrink-0" strokeWidth={1.75} />
							<div
								className="w-2.5 h-2.5 rounded-full border border-[var(--line)] shrink-0"
								style={{ background: cyc.colorAfterHex }}
							/>
							<span className={`font-semibold text-xs ml-0.5 ${statusClass}`}>
								{cyc.indicatorClass} кл. · {statusUi.indicatorStatusLabel}
							</span>
						</div>
					);
				},
			},
			{
				key: "items",
				header: "Содержимое",
				render: (cyc) => {
					const displayText = formatCycleItemsDisplay(cyc.itemsSummary);
					return (
						<div className="min-w-0" title={cyc.itemsSummary}>
							<div className="text-[var(--ink)] line-clamp-2 break-words text-xs leading-snug">{displayText}</div>
						</div>
					);
				},
			},
			{
				key: "operator",
				header: "Оператор",
				widthClass: "w-[116px]",
				render: (cyc) => (
					<span className="text-[var(--ink-muted)] truncate block text-xs">{cyc.operatorName}</span>
				),
			},
			{
				key: "result",
				header: "Результат",
				align: "right",
				widthClass: "w-[106px]",
				render: (cyc) => {
					const statusUi = resolveCycleStatusPresentation(cyc);
					const StatusIcon = statusUi.kind === "passed"
						? CheckCircle2
						: statusUi.kind === "failed"
							? XCircle
							: AlertTriangle;
					return (
						<DenteBadge tone={statusUi.badgeTone} icon={<StatusIcon strokeWidth={1.75} />}>
							{statusUi.resultLabel}
						</DenteBadge>
					);
				},
			},
		],
		[],
	);

	return (
		<div
			className={`sanpin-sterilization-journal autoclave-journal-tab flex flex-col gap-2 w-full max-w-full overflow-x-clip ${className}`}
			role="region"
			aria-label="Журнал стерилизации инструментов"
			data-testid="sanpin-sterilization-journal"
		>
			{/* Компактная единая панель фильтров и действий (1 строка на ПК, компактная сетка без обрезки на мобильном) */}
			<div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] shadow-2xs">
				<div className="flex items-center gap-1.5 flex-wrap lg:flex-nowrap min-w-0">
					<div className="md:hidden flex-1 min-w-[120px]">
						<DenteSelect
							ariaLabel="Период журнала"
							value={period}
							onChange={(val) => setPeriod(parseJournalPeriod(val))}
							options={[
								{ value: "day", label: "Сегодня" },
								{ value: "week", label: "Неделя" },
								{ value: "month", label: "Месяц" },
							]}
							testId="sanpin-mobile-period-select"
						/>
					</div>
					<div className="hidden md:block shrink-0">
						<DenteSegmented<SanPinJournalPeriod>
							value={period}
							onChange={setPeriod}
							ariaLabel="Период журнала"
							options={[
								{ value: "day", label: "Сегодня" },
								{ value: "week", label: "Неделя" },
								{ value: "month", label: "Месяц" },
							]}
						/>
					</div>
					<DenteSelect
						value={selectedAutoclave}
						onChange={setSelectedAutoclave}
						ariaLabel="Выбор автоклава"
						className="max-md:flex-1 max-md:min-w-[140px] lg:max-w-[175px] shrink-0"
						options={[
							{ value: "all", label: "Все автоклавы" },
							...devices.map((dv) => ({
								value: dv.id,
								label:
									dv.code && dv.brandModelRu && dv.code !== dv.brandModelRu
										? `${dv.code} (${dv.brandModelRu})`
										: dv.brandModelRu || dv.code || "Автоклав",
							})),
						]}
					/>
					<DenteInput
						type="text"
						placeholder="Цикл или набор"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						containerClassName="w-full sm:w-44 max-md:hidden shrink-0"
					/>
				</div>

				<div className="flex items-center gap-1.5 flex-nowrap shrink-0">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsImportOpen((prev) => !prev)}
						className="flex-auto sm:flex-none max-md:min-h-[44px] max-md:px-2 whitespace-nowrap"
						leftIcon={<Upload strokeWidth={1.75} />}
						data-testid="btn-toggle-autoclave-import"
						title="Загрузить файл журнала с флешки автоклава"
					>
						Импорт
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handlePrint}
						className="flex-auto sm:flex-none max-md:min-h-[44px] max-md:px-2 whitespace-nowrap"
						leftIcon={<Printer strokeWidth={1.75} />}
						data-testid="sanpin-toolbar-print-btn"
						title="Печать журнала"
					>
						Печать
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleExportCsv}
						className="flex-auto sm:flex-none max-md:min-h-[44px] max-md:px-2 whitespace-nowrap"
						leftIcon={<Download strokeWidth={1.75} />}
						title="Экспорт CSV"
					>
						CSV
					</DenteButton>
					<div className="hidden md:inline-flex shrink-0">
						<DenteButton
							type="button"
							variant={isAnyCycleModalOpen ? "secondary" : "primary"}
							size="sm"
							loading={isBatchSubmitting}
							onClick={handleOpenNewCycle}
							leftIcon={<Plus strokeWidth={1.75} />}
							data-testid="start-cycle-primary-btn"
							title="Новый цикл стерилизации"
						>
							Новый цикл
						</DenteButton>
					</div>
				</div>
			</div>

			{/* Пакетный импорт логов автоклава — раскрывается по кнопке «Импорт» */}
			{isImportOpen && (
				<AutoclaveLogImportCard
					operatorName={operatorName}
					defaultCollapsed={false}
					onImported={() => {
						void fetchCyclesFromDb();
						setIsImportOpen(false);
					}}
				/>
			)}

			{/* ТАБЛИЦА ЖУРНАЛА + МОБИЛЬНЫЕ КАРТОЧКИ */}
			<div className="autoclave-desktop-view autoclave-mobile-view pb-32 md:pb-0">
				<DenteVirtualTable
					rows={filteredCycles}
					columns={cycleColumns}
					getRowKey={(cyc) => cyc.id}
					rowHeightPx={56}
					containerHeightPx={610}
					ariaLabel="Журнал циклов стерилизации"
					emptyState={
						loadError ? (
							<DenteEmptyState
								title="Не удалось загрузить журнал автоклавирования"
								description={loadError}
							>
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									onClick={() => void fetchCyclesFromDb(period)}
									data-testid="retry-load-cycles-btn"
								>
									Повторить
								</DenteButton>
							</DenteEmptyState>
						) : (
							<DenteEmptyState
								title="Нет записей стерилизации за выбранный период"
								description="Добавьте новый цикл стерилизации или зарегистрируйте автоклав во вкладке «Оборудование»."
							>
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									loading={isBatchSubmitting}
									onClick={handleShiftBatch1Click}
									data-testid="empty-shift-batch-btn"
									leftIcon={<CheckCircle2 className="text-[var(--primary-text)]" strokeWidth={1.75} />}
								>
									{shiftBatchButtonLabel}
								</DenteButton>
							</DenteEmptyState>
						)
					}
					renderMobileCard={(cyc) => {
						const statusUi = resolveCycleStatusPresentation(cyc);
						const StatusIcon = statusUi.kind === "passed"
							? CheckCircle2
							: statusUi.kind === "failed"
								? XCircle
								: AlertTriangle;
						const indicatorClassName = statusUi.kind === "passed"
							? "text-[var(--ok-fg)]"
							: statusUi.kind === "failed"
								? "text-[var(--danger)]"
								: "text-[var(--warning)]";
						return (
							<div className="flex flex-col gap-2 w-full min-w-0">
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0 flex-1">
										<div className="font-semibold text-sm text-[var(--ink)] leading-snug break-words">{cyc.autoclaveCode}</div>
										<div className="text-xs text-[var(--ink-muted)] leading-snug break-words">{cyc.autoclaveModel}</div>
									</div>
									<div className="shrink-0">
										<DenteBadge tone={statusUi.badgeTone} icon={<StatusIcon strokeWidth={1.75} />}>
											{statusUi.resultLabel}
										</DenteBadge>
									</div>
								</div>
								<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] gap-2 flex-wrap">
									<span className="tabular-nums">{cyc.date} · {cyc.time} · Цикл {formatCycleNumberLabel(cyc.cycleNumber)}</span>
									<DenteBadge tone="accent" icon={<Layers strokeWidth={1.75} />}>
										{formatCycleBatchLabel(cyc, "наборов")}
									</DenteBadge>
								</div>
								<div className="flex items-center justify-between p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex-wrap gap-1.5">
									<div className="flex items-center gap-2 font-semibold text-[var(--ink)] tabular-nums">
										<span className="inline-flex items-center gap-1 text-[var(--primary-text)]">
											<Thermometer className="w-3.5 h-3.5" strokeWidth={1.75} />
											{formatCycleTelemetryValue(cyc.temperatureC, " °C")}
										</span>
										<span>·</span>
										<span className="inline-flex items-center gap-1 text-[var(--primary-text)]">
											<Gauge className="w-3.5 h-3.5" strokeWidth={1.75} />
											{formatCycleTelemetryValue(cyc.pressureBar, " бар")}
										</span>
										<span>·</span>
										<span className="inline-flex items-center gap-1 text-[var(--primary-text)]">
											<Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
											{formatCycleTelemetryValue(cyc.durationMin, " мин")}
										</span>
									</div>
									<div className="flex items-center gap-1.5 text-[11px] font-semibold">
										<div className="w-2.5 h-2.5 rounded-full border border-[var(--line)]" style={{ background: cyc.colorBeforeHex }} />
										<ArrowRight className="w-2.5 h-2.5 text-[var(--ink-muted)]" strokeWidth={1.75} />
										<div className="w-2.5 h-2.5 rounded-full border border-[var(--line)]" style={{ background: cyc.colorAfterHex }} />
										<span className={indicatorClassName}>
											{cyc.indicatorClass} кл. · {statusUi.indicatorStatusLabel}
										</span>
									</div>
								</div>
								<div className="flex items-end justify-between text-xs text-[var(--ink-muted)] gap-2">
									<div className="min-w-0 flex-1">
										<div className="font-medium text-[var(--ink)] leading-snug break-words">{formatCycleItemsDisplay(cyc.itemsSummary)}</div>
									</div>
									<span className="shrink-0 text-right">{cyc.operatorName}</span>
								</div>
							</div>
						);
					}}
				/>

				<div className="hidden md:flex items-center justify-between px-4 py-2 mt-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)]">
					<div className="flex items-center gap-3">
						<span>Показано циклов: <strong className="text-[var(--ink)]">{statusSummary.total}</strong></span>
						<span>·</span>
						<span>
							Упакованных наборов:{" "}
							<strong className="text-[var(--primary-text)]">
								{filteredCycles.reduce((acc, c) => acc + (resolveCycleBatchCount(c) ?? 0), 0)} шт
							</strong>
						</span>
						<span>·</span>
						<span
							className={
								statusSummary.failed > 0
									? "text-[var(--danger)] font-medium"
									: statusSummary.quarantine > 0
										? "text-[var(--warning)] font-medium"
										: statusSummary.total > 0
											? "text-[var(--ok-fg)] font-medium"
											: "text-[var(--ink-muted)] font-medium"
							}
							data-testid="sanpin-journal-status-summary"
						>
							{statusSummary.text}
						</span>
					</div>
					<DenteBadge
						tone={statusSummary.badgeTone}
						icon={
							statusSummary.failed > 0
								? <XCircle strokeWidth={1.75} />
								: statusSummary.quarantine > 0
									? <AlertTriangle strokeWidth={1.75} />
									: <CheckCircle2 strokeWidth={1.75} />
						}
					>
						{statusSummary.badgeLabel}
					</DenteBadge>
				</div>
			</div>

			{/* Docked Bottom Action Bar (Natural Thumb Zone, строго над MobileTabBar без перекрытий) */}
			{!isAnyCycleModalOpen && (
				<div
					data-mobile-sticky-cta="true"
					className="md:hidden fixed left-0 right-0 z-20 px-3 py-2 bg-[var(--paper)] border-t border-[var(--line)] shadow-md flex items-center"
					style={{ bottom: "calc(var(--bottom-nav-height, 68px) + env(safe-area-inset-bottom, 0px))" }}
				>
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						fullWidth
						loading={isBatchSubmitting}
						onClick={handleOpenNewCycle}
						leftIcon={<Plus strokeWidth={1.75} />}
						data-testid="sanpin-mobile-start-cycle-cta"
						title="Новый цикл стерилизации"
					>
						Новый цикл
					</DenteButton>
				</div>
			)}

			<SterilizationBatchCycleModal
				isOpen={isCycleDrawerOpen}
				onClose={() => setIsCycleDrawerOpen(false)}
				onCycleApproved={() => void fetchCyclesFromDb()}
				{...(packagesCount !== null ? { defaultBatchSize: packagesCount } : {})}
				clinicDevices={devices}
			/>
		</div>
	);
};

export default SanPinSterilizationJournal;
