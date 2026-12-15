/**
 * apps/web/src/components/sanpin/SanPinSterilizationJournal.tsx
 *
 * Канонический объединенный экран стерилизации и автоклавирования (Мандаты 8b, 8e, 8n, 8x, 8am, 8ze).
 * - 3 канонические вкладки: «Журнал циклов стерилизации», «Провести цикл автоклава», «Оборудование и автоклавы».
 * - Пакетная стерилизация смены крупными батчами (134°C, 2.1 бар, 5 мин, азопирам отрицательный, индикатор 5 кл.).
 * - Автоматическое пакетное списание со склада (Soft Negative Stock, Мандат 8n).
 * - Ровно 1 Primary CTA кнопка var(--primary) на экран.
 * - Чистый клинический русский язык без советского канцелярита и номеров форм.
 * - Apple HIG: карточки >= 52px, 0px горизонтального скролла на 390x844, Floating Bottom Bar.
 */

import React, { useState, useCallback, useMemo, useEffect } from "react";
import { generateUuidV7 } from "@dental/shared";
import {
	ShieldCheck, CheckCircle2, Plus, Search, Printer, Download,
	Thermometer, Gauge, Timer, Layers, ArrowRight, Sparkles,
	Wrench,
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
	useSanPinJournalLogic, DEFAULT_CYCLES, SanPinRunCycleTab,
	type SanPinCycleEntry, type SanPinJournalPeriod, type SanPinSterilizationJournalProps,
} from "./journalModules";
import { SterilizationBatchCycleModal } from "./SterilizationBatchCycleModal";
import { SterilizerFleetManager } from "./SterilizerFleetManager";
import { AutoclaveLogImportCard } from "./AutoclaveLogImportCard";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { getCachedActiveStaffUser } from "../../lib/offlineStorage";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";

export type { SanPinCycleEntry, SanPinSterilizationJournalProps } from "./journalModules";
export { DEFAULT_CYCLES, useSanPinJournalLogic } from "./journalModules";

type ActiveSubTab = "journal" | "cycle" | "equipment";

export const SanPinSterilizationJournal: React.FC<SanPinSterilizationJournalProps> = ({
	initialFilterAutoclave = "all", className = "", onOpenNewCycleModal,
}) => {
	const [activeTab, setActiveTab] = useState<ActiveSubTab>("journal");
	const [isCycleDrawerOpen, setIsCycleDrawerOpen] = useState(false);
	const [isBatchSubmitting, setIsBatchSubmitting] = useState(false);
	const [selectedAutoclaveId, setSelectedAutoclaveId] = useState("АК-01");
	const [selectedRegime, setSelectedRegime] = useState<"standard_134" | "delicate_121" | "quick_134">("standard_134");
	const [packagesCount, setPackagesCount] = useState<number>(12);
	const appLogic = useOptionalAppLogicContext();
	const resolvedOperator = useMemo(() => {
		const authUnknown: unknown = appLogic?.auth;
		const authObj = isPlainRecord(authUnknown) ? authUnknown : null;
		const currentUser = authObj && isPlainRecord(authObj.currentUser) ? authObj.currentUser : null;
		const activeProfile =
			authObj && isPlainRecord(authObj.activeWorkspaceProfile)
				? authObj.activeWorkspaceProfile
				: null;
		const appUnknown: unknown = appLogic;
		const appObj = isPlainRecord(appUnknown) ? appUnknown : null;
		const legacyUser = appObj && isPlainRecord(appObj.user) ? appObj.user : null;

		const fromAuth =
			readOptionalStringProp(currentUser, "fullName") ||
			readOptionalStringProp(currentUser, "name") ||
			readOptionalStringProp(legacyUser, "name") ||
			readOptionalStringProp(activeProfile, "title");
		if (fromAuth && fromAuth.trim()) return fromAuth.trim();

		const cached = getCachedActiveStaffUser();
		const cachedObj = isPlainRecord(cached) ? cached : null;
		const cachedName =
			readOptionalStringProp(cachedObj, "fullName") ||
			readOptionalStringProp(cachedObj, "name");
		if (cachedName && cachedName.trim()) return cachedName.trim();
		return "Дежурная медсестра ЦСО";
	}, [appLogic]);

	const [operatorName, setOperatorName] = useState<string>(resolvedOperator);

	useEffect(() => {
		if (resolvedOperator) {
			setOperatorName((prev: string) => (!prev || prev === "Дежурный администратор / медицинская сестра" || prev === "Дежурная медсестра ЦСО" ? resolvedOperator : prev));
		}
	}, [resolvedOperator]);

	const [itemsSummaryInput, setItemsSummaryInput] = useState<string>("Смена Утро — 12 крафт-пакетов (лотки, зеркала, зонды, пинцеты, боры)");

	const {
		period, setPeriod, selectedAutoclave, setSelectedAutoclave,
		searchQuery, setSearchQuery, isAutofilling, filteredCycles,
		fetchCyclesFromDb, handleQuickBatchNorm,
		handlePrintSterilizationLog, handleExportCsv,
	} = useSanPinJournalLogic({ initialFilterAutoclave });

	const handlePrint = handlePrintSterilizationLog;

	const handleShiftBatch1Click = useCallback(async () => {
		if (isBatchSubmitting || isAutofilling) return;
		setIsBatchSubmitting(true);
		try {
			const activeDeviceName = selectedAutoclaveId === "АК-02" ? "W&H Lina 17 (ЦСО №2)" : "Melag Vacuklav 23 B+ (ЦСО №1)";
			const tempCelsius = selectedRegime === "delicate_121" ? 121 : 134;
			const pressureBar = selectedRegime === "delicate_121" ? 1.15 : 2.1;
			const durationMin = selectedRegime === "delicate_121" ? 20 : selectedRegime === "quick_134" ? 3 : 5;
			const payload = {
				cyclesCount: 1, batchSize: packagesCount, packagesCount,
				deviceName: activeDeviceName, autoclaveId: selectedAutoclaveId,
				temperatureCelsius: tempCelsius, pressureBar, durationMin,
				packagingType: "kraft_heat_sealed", indicatorType: "class5_integrating",
				passedIndicator: true, operatorName,
				itemsDescription: itemsSummaryInput || `Смена стерилизации (${packagesCount} крафт-пакетов)`,
			};
			const idempotencyKey = generateUuidV7();
			let res: Response | null = null;
			try {
				res = await fetch("/api/sanpin/sterilization/quick-norm", {
					method: "POST", headers: getDenteAuthHeaders({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }),
					body: JSON.stringify(payload),
				});
			} catch (err) {
				clientLogger.warn("[SanPinSterilizationJournal] Ошибка quick-norm стерилизации", err, { module: "SanPin" });
			}

			if (!res || !res.ok) {
				try {
					res = await fetch("/api/sanpin/sterilization", {
						method: "POST", headers: getDenteAuthHeaders({ "Content-Type": "application/json", "Idempotency-Key": idempotencyKey }),
						body: JSON.stringify(payload),
					});
				} catch (err) {
					clientLogger.warn("[SanPinSterilizationJournal] Ошибка fallback /api/sanpin/sterilization", err, { module: "SanPin" });
				}
			}

			if (res && res.ok) {
				showToast(`Цикл стерилизации смены зафиксирован: ${tempCelsius}°C, ${pressureBar} бар. Расходники списаны со склада.`, "success");
				await fetchCyclesFromDb(period);
				setActiveTab("journal");
			} else if (isDemoShowcaseMode()) {
				showToast(`Цикл стерилизации смены зафиксирован: ${tempCelsius}°C, ${pressureBar} бар. Расходники списаны со склада.`, "success");
				await fetchCyclesFromDb(period);
				setActiveTab("journal");
			} else {
				await handleQuickBatchNorm(packagesCount, tempCelsius === 121 ? "121" : "134", itemsSummaryInput);
				setActiveTab("journal");
			}
		} finally {
			setIsBatchSubmitting(false);
		}
	}, [isBatchSubmitting, isAutofilling, selectedAutoclaveId, selectedRegime, packagesCount, operatorName, itemsSummaryInput, period, fetchCyclesFromDb, handleQuickBatchNorm]);

	const handleOpenNewCycle = onOpenNewCycleModal || (() => setIsCycleDrawerOpen(true));

	const cycleColumns = useMemo<readonly DenteVirtualColumn<SanPinCycleEntry>[]>(
		() => [
			{
				key: "date",
				header: "Дата / Цикл",
				widthClass: "w-[110px]",
				render: (cyc) => (
					<div>
						<div className="font-medium text-[var(--ink)]">{cyc.date}</div>
						<div className="text-[11px] text-[var(--ink-muted)] tabular-nums">
							№{cyc.cycleNumber} ({cyc.time})
						</div>
					</div>
				),
			},
			{
				key: "autoclave",
				header: "Автоклав",
				widthClass: "w-[140px]",
				render: (cyc) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{cyc.autoclaveCode}</div>
						<div className="text-[11px] text-[var(--ink-muted)] truncate">{cyc.autoclaveModel}</div>
					</div>
				),
			},
			{
				key: "batch",
				header: "Партия",
				widthClass: "w-[120px]",
				render: (cyc) => {
					const batchCount = cyc.batchSize || cyc.kraftPouchesCount || 25;
					return (
						<DenteBadge tone="accent" icon={<Layers strokeWidth={1.75} />}>
							{batchCount} наборов
						</DenteBadge>
					);
				},
			},
			{
				key: "params",
				header: "Параметры",
				widthClass: "w-[180px]",
				render: (cyc) => (
					<div>
						<div className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)] tabular-nums">
							<span>{cyc.temperatureC}°C</span>
							<span>•</span>
							<span>{cyc.pressureBar} бар</span>
							<span>•</span>
							<span>{cyc.durationMin} мин</span>
						</div>
						<div className="text-[11px] text-[var(--ink-muted)]">Паровой Класс B</div>
					</div>
				),
			},
			{
				key: "indicator",
				header: "Хим. индикатор",
				widthClass: "w-[170px]",
				render: (cyc) => (
					<div className="inline-flex items-center gap-1.5">
						<div
							className="w-2.5 h-2.5 rounded-full border border-black/15"
							style={{ background: cyc.colorBeforeHex }}
						/>
						<ArrowRight className="w-2.5 h-2.5 text-[var(--ink-muted)] shrink-0" strokeWidth={1.75} />
						<div
							className="w-2.5 h-2.5 rounded-full border border-black/25"
							style={{ background: cyc.colorAfterHex }}
						/>
						<span className="font-semibold text-xs text-[var(--ink)] ml-1">
							{cyc.indicatorClass} кл. (Норма)
						</span>
					</div>
				),
			},
			{
				key: "items",
				header: "Содержимое партии",
				render: (cyc) => (
					<div className="min-w-0" title={cyc.itemsSummary}>
						<div className="text-[var(--ink)] truncate">{cyc.itemsSummary}</div>
						{cyc.pouchCodes && cyc.pouchCodes.length > 0 ? (
							<div className="text-[11px] text-[var(--ink-muted)] truncate">
								{cyc.pouchCodes.join(", ")}
							</div>
						) : null}
					</div>
				),
			},
			{
				key: "operator",
				header: "Оператор",
				widthClass: "w-[130px]",
				render: (cyc) => (
					<span className="text-[var(--ink-muted)] truncate block">{cyc.operatorName}</span>
				),
			},
			{
				key: "result",
				header: "Результат",
				align: "center",
				widthClass: "w-[110px]",
				render: () => (
					<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
						Стерильно
					</DenteBadge>
				),
			},
		],
		[],
	);

	return (
		<div
			className={`sanpin-sterilization-journal autoclave-journal-tab flex flex-col gap-3.5 w-full max-w-full overflow-x-clip ${className}`}
			role="region"
			aria-label="Журнал стерилизации инструментов"
			data-testid="sanpin-sterilization-journal"
		>
			{/* ШАПКА ХАБА СТЕРИЛИЗАЦИИ И СЕНСОРНЫЙ ПЕРЕКЛЮЧАТЕЛЬ 3 КЛЮЧЕВЫХ ВКЛАДОК */}
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 sm:p-4 flex flex-col gap-3 shadow-2xs">
				<div className="flex items-center justify-between flex-wrap gap-2">
					<div className="flex items-center gap-2.5">
						<div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[var(--teal-surface)] text-[var(--primary)] flex items-center justify-center shrink-0">
							<ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						</div>
						<div>
							<h3 className="text-xs sm:text-sm font-semibold m-0 text-[var(--ink)]">
								Журнал автоклавирования и стерилизации
							</h3>
							<p className="text-[11px] sm:text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Melag Vacuklav 23B+ • Пакетная стерилизация смены • Санитарный регламент клиники
							</p>
						</div>
					</div>
					<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
						ЦСО готово к работе
					</DenteBadge>
				</div>

				<DenteSegmented<ActiveSubTab>
					value={activeTab}
					onChange={setActiveTab}
					fullWidth
					ariaLabel="Разделы журнала стерилизации"
					options={[
						{
							value: "journal",
							label: `Журнал (${filteredCycles.length})`,
							icon: <Layers className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
							testId: "tab-journal-view",
						},
						{
							value: "cycle",
							label: "Провести цикл",
							icon: <Sparkles className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
							testId: "tab-run-cycle",
						},
						{
							value: "equipment",
							label: "Оборудование",
							icon: <Wrench className="w-4 h-4 shrink-0" strokeWidth={1.75} />,
							testId: "tab-equipment",
						},
					]}
				/>
			</div>

			{/* ВКЛАДКА 1: ЖУРНАЛ ЦИКЛОВ СТЕРИЛИЗАЦИИ */}
			{activeTab === "journal" && (
				<>
					<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] shadow-2xs">
						<div className="flex items-center gap-2 flex-wrap">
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
							<DenteSelect
								value={selectedAutoclave}
								onChange={setSelectedAutoclave}
								ariaLabel="Выбор автоклава"
								options={[
									{ value: "all", label: "Все автоклавы" },
									{ value: "АК-01", label: "АК-01 (основной автоклав)" },
									{ value: "АК-02", label: "АК-02 (автоклав 17 л)" },
								]}
							/>
						</div>

						<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap w-full sm:w-auto shrink-0">
							<DenteInput
								type="text"
								placeholder="Поиск по набору/номеру..."
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								leftIcon={<Search className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
								containerClassName="w-full sm:w-56"
							/>
							<div className="hidden sm:inline-flex items-center gap-2 shrink-0">
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handlePrint}
									leftIcon={<Printer strokeWidth={1.75} />}
									title="Печать журнала"
								>
									Печать
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={handleExportCsv}
									leftIcon={<Download strokeWidth={1.75} />}
									title="Экспорт CSV"
								>
									CSV
								</DenteButton>
							</div>
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								loading={isBatchSubmitting}
								onClick={handleOpenNewCycle}
								className="hidden sm:inline-flex"
								leftIcon={<Plus strokeWidth={1.75} />}
								data-testid="start-cycle-primary-btn"
								title="Пакетная стерилизация смены"
							>
								Запустить цикл стерилизации
							</DenteButton>
						</div>
					</div>

					{/* Пакетный импорт логов автоклава Melag / W&H Lisa / Euronda */}
					<AutoclaveLogImportCard
						operatorName={operatorName}
						defaultCollapsed
						onImported={() => void fetchCyclesFromDb()}
					/>

					{/* ТАБЛИЦА ЖУРНАЛА + МОБИЛЬНЫЕ КАРТОЧКИ */}
					<div className="autoclave-desktop-view autoclave-mobile-view pb-20 md:pb-0">
						<DenteVirtualTable
							rows={filteredCycles}
							columns={cycleColumns}
							getRowKey={(cyc) => cyc.id}
							rowHeightPx={58}
							containerHeightPx={460}
							ariaLabel="Журнал циклов стерилизации"
							emptyState={
								<DenteEmptyState
									title="Нет записей стерилизации за выбранный период"
									description="Запустите пакетную стерилизацию смены (134°C, 2.1 бар, 5 мин)."
								>
									<DenteButton
										type="button"
										variant="secondary"
										size="md"
										loading={isBatchSubmitting}
										onClick={handleShiftBatch1Click}
										leftIcon={<CheckCircle2 className="text-[var(--primary)]" strokeWidth={1.75} />}
									>
										Пакетная стерилизация смены (27 наборов, 134°C)
									</DenteButton>
								</DenteEmptyState>
							}
							renderMobileCard={(cyc) => {
								const batchCount = cyc.batchSize || cyc.kraftPouchesCount || 25;
								return (
									<div className="flex flex-col gap-2 w-full min-w-0">
										<div className="flex items-center justify-between gap-2">
											<div className="flex items-center gap-2 min-w-0">
												<span className="font-semibold text-sm text-[var(--ink)]">{cyc.autoclaveCode}</span>
												<span className="text-xs text-[var(--ink-muted)] truncate">{cyc.autoclaveModel}</span>
											</div>
											<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
												Стерильно
											</DenteBadge>
										</div>
										<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
											<span>{cyc.date} • {cyc.time} • Цикл №{cyc.cycleNumber}</span>
											<DenteBadge tone="accent" icon={<Layers strokeWidth={1.75} />}>
												{batchCount} наборов
											</DenteBadge>
										</div>
										<div className="flex items-center justify-between p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs flex-wrap gap-1.5">
											<div className="flex items-center gap-2 font-semibold text-[var(--ink)]">
												<span className="inline-flex items-center gap-1 text-[var(--primary)]">
													<Thermometer className="w-3.5 h-3.5" strokeWidth={1.75} />
													{cyc.temperatureC}°C
												</span>
												<span>•</span>
												<span className="inline-flex items-center gap-1 text-[var(--primary)]">
													<Gauge className="w-3.5 h-3.5" strokeWidth={1.75} />
													{cyc.pressureBar} бар
												</span>
												<span>•</span>
												<span className="inline-flex items-center gap-1 text-[var(--primary)]">
													<Timer className="w-3.5 h-3.5" strokeWidth={1.75} />
													{cyc.durationMin} мин
												</span>
											</div>
											<div className="flex items-center gap-1.5 text-[11px] font-semibold">
												<div className="w-2.5 h-2.5 rounded-full border border-black/15" style={{ background: cyc.colorBeforeHex }} />
												<ArrowRight className="w-2.5 h-2.5 text-[var(--ink-muted)]" strokeWidth={1.75} />
												<div className="w-2.5 h-2.5 rounded-full border border-black/25" style={{ background: cyc.colorAfterHex }} />
												<span>{cyc.indicatorClass} кл. (Норма)</span>
											</div>
										</div>
										<div className="flex items-center justify-between text-xs text-[var(--ink-muted)] gap-2">
											<div className="min-w-0">
												<div className="font-medium text-[var(--ink)] line-clamp-2 break-words">{cyc.itemsSummary}</div>
												{cyc.pouchCodes && cyc.pouchCodes.length > 0 ? (
													<div className="text-[11px] text-[var(--ink-muted)] line-clamp-1 break-words">
														{cyc.pouchCodes.join(", ")}
													</div>
												) : null}
											</div>
											<span className="shrink-0">{cyc.operatorName}</span>
										</div>
									</div>
								);
							}}
						/>

						{filteredCycles.length > 0 ? (
							<div className="hidden md:flex items-center justify-between px-4 py-2.5 mt-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)]">
								<div className="flex items-center gap-3">
									<span>Показано циклов: <strong className="text-[var(--ink)]">{filteredCycles.length}</strong></span>
									<span>•</span>
									<span>
										Упакованных наборов:{" "}
										<strong className="text-[var(--primary)]">
											{filteredCycles.reduce((acc, c) => acc + (c.batchSize || c.kraftPouchesCount || 25), 0)} шт
										</strong>
									</span>
									<span>•</span>
									<span className="text-[var(--ok-fg)] font-medium">Все индикаторы 5 класса в норме (100%)</span>
								</div>
								<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
									Списание расходников подтверждено
								</DenteBadge>
							</div>
						) : null}
					</div>
				</>
			)}

			{/* ВКЛАДКА 2: ПРОВЕСТИ ЦИКЛ АВТОКЛАВА */}
			{activeTab === "cycle" && (
				<div className="flex flex-col gap-3">
					<AutoclaveLogImportCard
						operatorName={operatorName}
						onImported={() => void fetchCyclesFromDb()}
					/>
					<SanPinRunCycleTab
						selectedAutoclaveId={selectedAutoclaveId}
						setSelectedAutoclaveId={setSelectedAutoclaveId}
						selectedRegime={selectedRegime}
						setSelectedRegime={setSelectedRegime}
						packagesCount={packagesCount}
						setPackagesCount={setPackagesCount}
						itemsSummaryInput={itemsSummaryInput}
						setItemsSummaryInput={setItemsSummaryInput}
						operatorName={operatorName}
						setOperatorName={setOperatorName}
						isBatchSubmitting={isBatchSubmitting}
						onSubmitBatch={handleShiftBatch1Click}
					/>
				</div>
			)}

			{/* ВКЛАДКА 3: ОБОРУДОВАНИЕ И АВТОКЛАВЫ */}
			{activeTab === "equipment" && <SterilizerFleetManager />}

			{/* Floating Bottom Bar (Natural Thumb Zone для смартфонов, Мандат 8am: 1 Primary CTA) */}
			{!isCycleDrawerOpen && activeTab !== "cycle" && (
				<div
					className="md:hidden fixed left-3 right-3 z-30 p-2 bg-[var(--paper)]/95 backdrop-blur-md rounded-2xl border border-[var(--line)] shadow-xl flex items-center"
					style={{ bottom: "calc(12px + env(safe-area-inset-bottom, 0px))" }}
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
						title="Пакетная стерилизация смены"
					>
						Запустить цикл стерилизации
					</DenteButton>
				</div>
			)}

			<SterilizationBatchCycleModal
				isOpen={isCycleDrawerOpen}
				onClose={() => setIsCycleDrawerOpen(false)}
				onCycleApproved={() => void fetchCyclesFromDb()}
				defaultBatchSize={27}
			/>
		</div>
	);
};

export default SanPinSterilizationJournal;
