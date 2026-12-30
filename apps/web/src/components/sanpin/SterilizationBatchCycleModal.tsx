/**
 * apps/web/src/components/sanpin/SterilizationBatchCycleModal.tsx
 * Каноническое модальное окно запуска пакетного цикла стерилизации (Мандаты 8b, 8e, 8n, 8x, Apple HIG).
 * - Живой клинический язык: «Запуск цикла стерилизации», «Основной автоклав клиники».
 * - Программы: 134°C / 2.1 бар / 5 мин (Класс B), 121°C / 1.15 бар / 20 мин, Прион 134°C / 2.1 бар / 18 мин.
 * - Быстрые пресеты [4, 8, 12, 16, 24] пакетов, индикатор 4/5 класса.
 * - Отметка проб очистки (азопирамовая и фенолфталеиновая) без навязанных дефолтов.
 * - Автоматическое фоновое списание со склада (Soft Negative Stock, Мандат 8n).
 * - Печать журнала контроля стерилизации.
 * - Размер строго 250–350 строк (Мандат 8b Sweet Spot).
 */

import React, { useState, useCallback, useMemo, useEffect } from "react";
import { generateUuidV7 } from "@dental/shared";
import { ShieldCheck, User, CheckCircle2, PackageCheck, FlaskConical, Printer } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard, DenteInput, DenteSegmented, DenteSelect, ResponsiveModalSurface } from "../ui/index.js";
import { readApiErrorMessage } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { createSterilizationQuickNormApi } from "../../services/sanpinApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { showToast } from "../GlobalToast";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { useAppSessionBridgeStore } from "../../store/appSessionBridgeStore";
import { getCachedActiveStaffUser } from "../../services/offline/offlineStorage";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { AutoclaveLogImportCard } from "./AutoclaveLogImportCard";
import {
	buildSanpinJournalPrintRecords,
	createDraftSterilizationCycleRecord,
	generateSanpinPrintHtml,
	isDraftSterilizationRecord,
	mapApiSterilizationLogToRecord,
	type SterilizationBatchCycleRecord,
} from "./sanpinCatalogData";
import "./sanpin.css";

export interface SterilizationBatchCycleModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: string | undefined;
	readonly isDemo?: boolean | undefined;
	readonly operatorName?: string | undefined;
	readonly onSuccess?: () => void;
	readonly onCycleApproved?: ((record?: unknown) => void) | undefined;
	readonly onCycleCompleted?: ((result?: unknown) => void) | undefined;
	readonly onCycleCreated?: ((result?: unknown) => void) | undefined;
	readonly defaultAutoclaveName?: string;
	readonly defaultOperatorName?: string;
	readonly defaultBatchSize?: number;
	readonly clinicDevices?: readonly { id: string; brandModelRu: string }[] | undefined;
	readonly organizationId?: string;
}

const PRESET_BATCH_SIZES = [4, 8, 12, 16, 24] as const;

export const CLINICAL_BATCH_TEMPLATES = [
	{ id: "therapy", label: "Терапевтический лоток × 10", count: 10, regime: "standard_134" as const, desc: "Терапевтический лоток базовый (10 шт: зеркала, зонды, пинцеты, боры)" },
	{ id: "surgery", label: "Хирургический набор × 3", count: 3, regime: "standard_134" as const, desc: "Хирургический набор (3 набора: щипцы, элеваторы, скальпели)" },
	{ id: "exam", label: "Смотровой лоток × 15", count: 15, regime: "standard_134" as const, desc: "Смотровой лоток базовый (15 наборов: зеркало, зонд, пинцет)" },
	{ id: "handpieces", label: "Наконечники и оптика × 8", count: 8, regime: "delicate_121" as const, desc: "Наконечники и оптика (8 шт: турбинные, угловые, оптика микроскопа)" },
] as const;

function formatPackagesLabelRu(count: number): string {
	const abs = Math.abs(count);
	const mod10 = abs % 10;
	const mod100 = abs % 100;
	if (mod10 === 1 && mod100 !== 11) return `${count} набор`;
	if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} набора`;
	return `${count} наборов`;
}

export function SterilizationBatchCycleModal({
	isOpen, onClose, onSuccess, onCycleApproved, onCycleCompleted, onCycleCreated,
	defaultAutoclaveName = "Основной автоклав клиники (23 л)",
	defaultOperatorName, defaultBatchSize = 8, clinicDevices,
	operatorName: propOperatorName, initialTab: _initialTab, isDemo,
}: SterilizationBatchCycleModalProps) {
	const isDemoMode = isDemoShowcaseMode(isDemo);
	const appLogic = useOptionalAppLogicContext();
	const activeSessionStaff = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser ?? null,
	);
	const resolvedOperator = useMemo(() => {
		if (propOperatorName?.trim()) return propOperatorName.trim();
		if (defaultOperatorName?.trim()) return defaultOperatorName.trim();
		const sessionName = activeSessionStaff?.fullName?.trim();
		if (sessionName) return sessionName;
		const appUnknown: unknown = appLogic;
		const authNode = isPlainRecord(appUnknown) && isPlainRecord(appUnknown.auth) ? appUnknown.auth : null;
		const currentUserNode = authNode && isPlainRecord(authNode.currentUser) ? authNode.currentUser : null;
		const userNode = isPlainRecord(appUnknown) && isPlainRecord(appUnknown.user) ? appUnknown.user : null;
		const fromAuth =
			readOptionalStringProp(currentUserNode, "fullName") ||
			readOptionalStringProp(currentUserNode, "name") ||
			readOptionalStringProp(userNode, "name");
		if (fromAuth?.trim()) return fromAuth.trim();
		const cached = getCachedActiveStaffUser();
		return (
			readOptionalStringProp(cached, "fullName")?.trim() ||
			readOptionalStringProp(cached, "name")?.trim() ||
			""
		);
	}, [propOperatorName, defaultOperatorName, activeSessionStaff, appLogic]);

	const [deviceName, setDeviceName] = useState(defaultAutoclaveName);
	const [autoclaveId, setAutoclaveId] = useState("АК-01");
	const [regime, setRegime] = useState<"standard_134" | "delicate_121" | "prion_134" | "quick_134">("standard_134");
	const [packagesCount, setPackagesCount] = useState<number>(defaultBatchSize);
	const [operatorName, setOperatorName] = useState(resolvedOperator);

	useEffect(() => {
		if (resolvedOperator) {
			setOperatorName((prev: string) => (!prev ? resolvedOperator : prev));
		}
	}, [resolvedOperator]);
	const [itemsDescription, setItemsDescription] = useState<string>("");
	const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");
	const [indicatorClass, setIndicatorClass] = useState<"4" | "5">("5");
	const [psoStatus, setPsoStatus] = useState<"unchecked" | "passed" | "failed">("unchecked");
	const [indicatorStatus, setIndicatorStatus] = useState<"unchecked" | "passed" | "failed">("unchecked");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
	const [savedCycles, setSavedCycles] = useState<readonly SterilizationBatchCycleRecord[]>([]);
	const [activeSectionTab, setActiveSectionTab] = useState<"cycle" | "import">(
		_initialTab === "import" ? "import" : "cycle",
	);

	useEffect(() => {
		if (!isOpen) {
			setSavedCycles([]);
			setFeedbackToast(null);
			setSelectedTemplateId("");
			setItemsDescription("");
			setPackagesCount(defaultBatchSize);
			setPsoStatus("unchecked");
			setIndicatorStatus("unchecked");
		}
	}, [isOpen, defaultBatchSize]);

	const isStandard = regime === "standard_134";
	const isDelicate = regime === "delicate_121";
	const isPrion = regime === "prion_134";

	const handleManualPackagesCountChange = useCallback((nextCount: number) => {
		const normalized = Math.max(1, Math.min(60, Math.round(nextCount) || 1));
		setPackagesCount(normalized);
		setSelectedTemplateId((prevId) => {
			if (!prevId) return "";
			const activeTpl = CLINICAL_BATCH_TEMPLATES.find((t) => t.id === prevId);
			return activeTpl && activeTpl.count === normalized ? prevId : "";
		});
	}, []);

	const applyTemplate = (tpl: typeof CLINICAL_BATCH_TEMPLATES[number]) => {
		setSelectedTemplateId(tpl.id);
		setPackagesCount(tpl.count);
		setRegime(tpl.regime);
		setItemsDescription(tpl.desc);
	};

	const handlePrintJournal = useCallback(() => {
		const tempCelsius = isDelicate ? 121 : 134;
		const pressureBar = isDelicate ? 1.15 : 2.1;
		const durationMin = isDelicate ? 20 : isPrion ? 18 : regime === "quick_134" ? 3 : 5;
		const programId = isPrion ? "prion_134" : isDelicate ? "delicate_121" : isStandard ? "standard_134" : "flash_134";
		const draftRecord = savedCycles.length === 0
			? createDraftSterilizationCycleRecord({
					autoclaveId,
					autoclaveName: deviceName,
					programId,
					temperatureCelsius: tempCelsius,
					pressureBar,
					exposureMinutes: durationMin,
					packagesCount,
					operatorName,
					itemsDescription,
				})
			: undefined;
		const records = buildSanpinJournalPrintRecords({
			savedRecords: savedCycles,
			draftCandidate: draftRecord,
			isDemo: isDemoMode,
		});
		const html = generateSanpinPrintHtml(records);
		DentePrintEngine.printHtml(html, {
			title: "Журнал контроля стерилизации",
		});
		if (records.some(isDraftSterilizationRecord)) {
			showToast("Распечатан черновик журнала — цикл ещё не сохранён", "info");
		}
	}, [isDelicate, isPrion, regime, autoclaveId, deviceName, packagesCount, operatorName, itemsDescription, isStandard, savedCycles, isDemoMode]);

	const handleLaunchCycle = useCallback(async () => {
		setIsSubmitting(true);
		setFeedbackToast(null);
		const tempCelsius = isDelicate ? 121 : 134;
		const pressureBar = isDelicate ? 1.15 : 2.1;
		const durationMin = isDelicate ? 20 : isPrion ? 18 : regime === "quick_134" ? 3 : 5;
		const programId = isPrion ? "prion_134" : isDelicate ? "delicate_121" : isStandard ? "standard_134" : "flash_134";
		const indicatorSuffix =
			indicatorStatus === "failed"
				? " | Индикатор: брак"
				: indicatorStatus === "passed"
					? " | Индикатор: норма"
					: "";
		const psoSuffix =
			psoStatus === "failed"
				? " | Очистка: отклонение"
				: psoStatus === "passed"
					? " | Очистка: пробы (−)"
					: "";
		const effectiveItemsDescription =
			`${itemsDescription || `Партия стерилизации (${formatPackagesLabelRu(packagesCount)})`}${psoSuffix}${indicatorSuffix}`.trim();
		const apiPayload = {
			regime,
			packagesCount,
			batchSize: packagesCount,
			deviceName,
			autoclaveId,
			temperatureCelsius: tempCelsius,
			pressureBar,
			durationMin,
			packagingType: isStandard ? "kraft_self_adhesive" : "kraft_heat_sealed",
			cycleName: isPrion ? "Антиприонный цикл 134°C (18 мин)" : isStandard ? "Стандартный цикл 134°C (5 мин)" : isDelicate ? "Деликатный цикл 121°C (20 мин)" : "Экспресс цикл 134°C",
			itemsDescription: effectiveItemsDescription,
			indicatorClass,
			indicatorType: indicatorClass === "4" ? "class4_multivariable" : "class5_integrating",
		};
		const callbackPayload = {
			...apiPayload,
			operatorName,
			passedIndicator: indicatorStatus !== "failed",
			indicatorStatus,
			psoStatus,
		};
		try {
			const idempotencyKey = generateUuidV7();
			const apiResponse = await createSterilizationQuickNormApi(apiPayload, { idempotencyKey });
			const verifiedRecord = mapApiSterilizationLogToRecord(apiResponse, {
				autoclaveId,
				autoclaveName: deviceName,
				programId,
				temperatureCelsius: tempCelsius,
				pressureBar,
				exposureMinutes: durationMin,
				packagesCount,
				operatorName,
				itemsDescription: effectiveItemsDescription,
			});
			if (verifiedRecord) {
				setSavedCycles((prev) => [verifiedRecord, ...prev]);
			}
			setFeedbackToast(`Цикл стерилизации сохранён: ${packagesCount} пакетов списано со склада`);
			setTimeout(() => { onSuccess?.(); onCycleApproved?.(callbackPayload); onCycleCompleted?.(callbackPayload); onCycleCreated?.(callbackPayload); onClose(); }, 250);
		} catch (err) {
			clientLogger.error("[SanPiN] Error on cycle submission:", err);
			if (isDemoMode) {
				setFeedbackToast(`Цикл стерилизации показан в демо-режиме: ${packagesCount} пакетов`);
				setTimeout(() => { onSuccess?.(); onCycleApproved?.(callbackPayload); onCycleCompleted?.(callbackPayload); onCycleCreated?.(callbackPayload); onClose(); }, 250);
			} else {
				showToast(err instanceof Error ? err.message : "Не удалось сохранить цикл стерилизации", "error");
			}
		} finally {
			setIsSubmitting(false);
		}
	}, [regime, packagesCount, deviceName, autoclaveId, operatorName, indicatorClass, indicatorStatus, psoStatus, isStandard, isDelicate, isPrion, itemsDescription, onSuccess, onCycleApproved, onCycleCompleted, onCycleCreated, onClose, isDemoMode]);

	if (!isOpen) return null;

	const autoclaveOptions = [
		{ value: "АК-01", label: "АК-01 • Основной автоклав клиники (23 л)" },
		{ value: "АК-02", label: "АК-02 • Автоклав (17 л)" },
		{ value: "АК-03", label: "АК-03 • Автоклав (18 л)" },
		{ value: "АК-04", label: "АК-04 • Комбинированный автоклав" },
		{ value: "АК-05", label: "АК-05 • Воздушный стерилизатор (40 л)" },
	];

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Запуск цикла стерилизации"
			subtitle="Автоклав и режимы смены"
			size="lg"
			testId="sterilization-cycle-drawer"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton type="button" variant="secondary" size="md" onClick={onClose} className="shrink-0">Отмена</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleLaunchCycle}
						loading={isSubmitting}
						id="approve-cycle-primary-cta"
						data-testid="confirm-sterilization-cycle-btn"
						data-action="approve-cycle-primary-cta"
						title="Сохранить цикл"
						leftIcon={<CheckCircle2 className="w-4 h-4" />}
						className="sanpin-primary-cta flex-1 sm:flex-initial sm:h-9"
					>
						{isSubmitting ? "Сохраняем цикл" : "Сохранить цикл"}
					</DenteButton>
				</div>
			}
		>
			<div className="relative z-50 flex flex-col gap-3 pb-4 text-xs" data-testid="sanpin-studio-modal">
				<div className="hidden sm:flex items-center gap-2 text-xs text-[var(--ink-muted)]">
					<ShieldCheck size={16} className="text-[var(--primary-text)] shrink-0" />
					<span>Контроль очистки, индикаторов 4/5 класса и журналов автоклава</span>
				</div>
				<DenteSegmented<"cycle" | "import">
						value={activeSectionTab}
						onChange={setActiveSectionTab}
						size="sm"
						fullWidth
						ariaLabel="Режим работы со стерилизацией"
						options={[
							{
								value: "cycle",
								label: "Цикл смены",
								testId: "tab-sterilization-cycle",
							},
							{
								value: "import",
								label: "Импорт логов автоклава",
								shortLabel: "Импорт логов",
								testId: "tab-sterilization-autoclave-import",
							},
						]}
					/>
					{activeSectionTab === "import" ? (
						<AutoclaveLogImportCard
							operatorName={operatorName}
							defaultCollapsed={false}
							onImported={(res) => {
								onCycleApproved?.(res);
							}}
						/>
					) : (
						<>
							<div className="flex flex-col gap-0.5 min-w-0">
						<span className="font-semibold text-[var(--ink)]">Клинический шаблон партии</span>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-1 sm:gap-2">
							{CLINICAL_BATCH_TEMPLATES.map((tpl) => (
								<DenteCard
									key={tpl.id}
									as="div"
									interactive
									padding="sm"
									role="button"
									tabIndex={0}
									onClick={() => applyTemplate(tpl)}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											applyTemplate(tpl);
										}
									}}
									className={selectedTemplateId === tpl.id ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}
								>
									<div className="flex flex-col gap-0.5 sm:gap-1">
										<span className="font-semibold text-xs leading-tight sm:leading-snug text-[var(--ink)]">
											{tpl.label.replace(/\s*×\s*\d+$/, "")}{" "}
											<span className="whitespace-nowrap">× {tpl.count}</span>
										</span>
										<span className="text-xs leading-tight sm:leading-snug text-[var(--ink-muted)]">{formatPackagesLabelRu(tpl.count)}</span>
									</div>
								</DenteCard>
							))}
						</div>
					</div>
					<DenteSelect
						id="autoclave-select"
						label="Автоклав клиники"
						value={autoclaveId}
						onChange={(val) => {
							setAutoclaveId(val);
							if (clinicDevices?.length) {
								const dev = clinicDevices.find((d) => d.id === val);
								if (dev) setDeviceName(dev.brandModelRu);
							} else if (val === "АК-01") {
								setDeviceName("Основной автоклав клиники (23 л)");
							} else if (val === "АК-02") {
								setDeviceName("Автоклав клиники (17 л)");
							} else if (val === "АК-03") {
								setDeviceName("Автоклав клиники (18 л)");
							} else if (val === "АК-04") {
								setDeviceName("Комбинированный автоклав");
							} else {
								setDeviceName("Воздушный стерилизатор (40 л)");
							}
						}}
						options={autoclaveOptions}
					/>
					<div className="flex flex-col gap-0.5 min-w-0">
						<span className="font-semibold text-[var(--ink)]">Программа стерилизации</span>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-1 sm:gap-2">
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-standard_134_5" onClick={() => setRegime("standard_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("standard_134"); } }} className={`flex flex-col gap-0.5 sm:gap-1 min-w-0 ${isStandard ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-tight sm:leading-snug text-[var(--ink)] break-words whitespace-normal">134°C • Стандартная (2.1 бар, 5 мин)</div>
								<div className="text-xs leading-tight sm:leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Стандартный цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-delicate_121_20" onClick={() => setRegime("delicate_121")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("delicate_121"); } }} className={`flex flex-col gap-0.5 sm:gap-1 min-w-0 ${isDelicate ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-tight sm:leading-snug text-[var(--ink)] break-words whitespace-normal">121°C • Бережная (1.15 бар, 20 мин)</div>
								<div className="text-xs leading-tight sm:leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Бережный цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-quick_134_3" onClick={() => setRegime("quick_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("quick_134"); } }} className={`flex flex-col gap-0.5 sm:gap-1 min-w-0 ${regime === "quick_134" ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-tight sm:leading-snug text-[var(--ink)] break-words whitespace-normal">134°C • Экспресс (3 мин)</div>
								<div className="text-xs leading-tight sm:leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Экспресс цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-prion_134_18" onClick={() => setRegime("prion_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("prion_134"); } }} className={`flex flex-col gap-0.5 sm:gap-1 min-w-0 ${isPrion ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-tight sm:leading-snug text-[var(--ink)] break-words whitespace-normal">Прион 134°C (18 мин)</div>
								<div className="text-xs leading-tight sm:leading-snug text-[var(--ink-muted)] break-words whitespace-normal">18 мин усиленный</div>
							</DenteCard>
						</div>
					</div>
					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between"><span className="font-semibold text-[var(--ink)]">Количество наборов в партии</span><span className="text-xs font-semibold text-[var(--primary-text)]">{formatPackagesLabelRu(packagesCount)}</span></div>
						<div className="flex items-center gap-2 flex-wrap">
							<DenteSegmented
								size="md"
								ariaLabel="Количество пакетов в партии"
								className="max-md:[&_button]:min-h-[44px]"
								value={String(packagesCount)}
								onChange={(val) => handleManualPackagesCountChange(Number(val))}
								options={PRESET_BATCH_SIZES.map((size) => ({
									value: String(size),
									label: String(size),
								}))}
							/>
							{!PRESET_BATCH_SIZES.includes(packagesCount as (typeof PRESET_BATCH_SIZES)[number]) && (
								<DenteInput
									id="packages-count-input"
									type="number"
									min={1}
									max={60}
									value={packagesCount}
									onChange={(e) => handleManualPackagesCountChange(Number(e.target.value))}
									aria-label="Точное количество пакетов"
									containerClassName="w-20"
									className="text-center font-semibold"
								/>
							)}
						</div>
					</div>
					<DenteInput
						id="nurse-name-input"
						type="text"
						label="Ответственный сотрудник"
						leftIcon={<User className="w-3.5 h-3.5" />}
						value={operatorName}
						onChange={(e) => setOperatorName(e.target.value)}
						placeholder="Укажите ФИО сотрудника"
						data-testid="sanpin-operator-input"
					/>
					<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col gap-2">
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<span
								className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
									indicatorStatus === "passed"
										? "text-[var(--ok-fg)]"
										: indicatorStatus === "failed"
											? "text-[var(--danger)]"
											: "text-[var(--ink)]"
								}`}
								data-testid="sanpin-indicator-status-label"
							>
								<CheckCircle2 size={13} className="shrink-0" />
								<span>
									Химический индикатор
									{indicatorStatus === "passed"
										? " · норма"
										: indicatorStatus === "failed"
											? " · брак"
											: ""}
								</span>
							</span>
						</div>
						<div className="flex items-center justify-between gap-2 flex-wrap">
							<div className="flex items-center gap-1.5 flex-wrap">
								<span className="text-xs text-[var(--ink-muted)]">Результат</span>
								<DenteButton
									type="button"
									size="sm"
									variant="secondary"
									aria-pressed={indicatorStatus === "passed"}
									onClick={() => setIndicatorStatus((prev) => (prev === "passed" ? "unchecked" : "passed"))}
									className={`max-md:min-h-[44px] ${indicatorStatus === "passed" ? "border-[var(--primary)] bg-[var(--paper)] text-[var(--primary-text)] font-semibold" : "bg-[var(--paper)]/70"}`}
									data-testid="sanpin-indicator-pass-btn"
								>
									Норма
								</DenteButton>
								<DenteButton
									type="button"
									size="sm"
									variant="secondary"
									aria-pressed={indicatorStatus === "failed"}
									onClick={() => setIndicatorStatus((prev) => (prev === "failed" ? "unchecked" : "failed"))}
									className={`max-md:min-h-[44px] ${indicatorStatus === "failed" ? "border-[var(--danger)] bg-[var(--paper)] text-[var(--danger)] font-semibold" : "bg-[var(--paper)]/70"}`}
									data-testid="sanpin-indicator-fail-btn"
								>
									Брак
								</DenteButton>
							</div>
							<div className="flex items-center gap-1.5 flex-wrap">
								<span className="text-xs text-[var(--ink-muted)]">Класс</span>
								<DenteButton type="button" size="sm" variant="secondary" onClick={() => setIndicatorClass("5")} className={`max-md:min-h-[44px] ${indicatorClass === "5" ? "border-[var(--primary)] bg-[var(--paper)] text-[var(--primary-text)] font-semibold shadow-xs" : "bg-[var(--paper)]/70"}`}>5 кл.</DenteButton>
								<DenteButton type="button" size="sm" variant="secondary" onClick={() => setIndicatorClass("4")} className={`max-md:min-h-[44px] ${indicatorClass === "4" ? "border-[var(--primary)] bg-[var(--paper)] text-[var(--primary-text)] font-semibold shadow-xs" : "bg-[var(--paper)]/70"}`}>4 кл.</DenteButton>
							</div>
						</div>
					</div>
					{feedbackToast && (<div className="p-2 rounded-xl bg-[var(--success-soft)] border border-[var(--success)]/20 text-[var(--success)] text-xs font-semibold text-center">{feedbackToast}</div>)}
						</>
					)}
			</div>
		</ResponsiveModalSurface>
	);
}

export default SterilizationBatchCycleModal;
