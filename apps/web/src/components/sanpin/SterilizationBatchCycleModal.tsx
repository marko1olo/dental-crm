/**
 * apps/web/src/components/sanpin/SterilizationBatchCycleModal.tsx
 * Каноническое модальное окно запуска цикла стерилизации в 1 клик (Мандаты 8b, 8e, 8n, 8x, Apple HIG).
 * - Живой клинический язык: «Запустить цикл стерилизации», «Основной автоклав клиники».
 * - Программы: 134°C / 2.1 бар / 5 мин (Класс B), 121°C / 1.15 бар / 20 мин, Прион 134°C / 2.1 бар / 18 мин.
 * - Быстрые пресеты [4, 8, 12, 16, 24] пакетов, норматив индикатора 4/5 класса (Пройден).
 * - Предстерилизационная очистка (ПСО): азопирамовая и фенолфталеиновая пробы отрицательные (норма).
 * - Автоматическое фоновое списание со склада (Soft Negative Stock, Мандат 8n).
 * - Печать журнала контроля стерилизации.
 * - Размер строго 250–350 строк (Мандат 8b Sweet Spot).
 */

import React, { useState, useCallback, useMemo, useEffect } from "react";
import { generateUuidV7 } from "@dental/shared";
import { ShieldCheck, X, User, CheckCircle2, PackageCheck, FlaskConical, Printer } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard, DenteInput, DenteSegmented, DenteSelect } from "../ui/index.js";
import { readApiErrorMessage } from "../../lib/apiResponseHandler";
import { denteClinicalMutationHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { showToast } from "../GlobalToast";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { getCachedActiveStaffUser } from "../../lib/offlineStorage";
import { isPlainRecord, readOptionalStringProp } from "../../utils/typeGuards";
import { DentePrintEngine } from "../print/DentePrintEngine";
import { AutoclaveLogImportCard } from "./AutoclaveLogImportCard";
import { generateSanpinPrintHtml, getSanpinBatchRecords, type SterilizationBatchCycleRecord } from "./sanpinCatalogData";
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

export function SterilizationBatchCycleModal({
	isOpen, onClose, onSuccess, onCycleApproved, onCycleCompleted, onCycleCreated,
	defaultAutoclaveName = "Основной автоклав клиники (Melag Vacuklav 23 B+)",
	defaultOperatorName, defaultBatchSize = 8, clinicDevices,
	operatorName: propOperatorName, initialTab: _initialTab, isDemo: _isDemo,
}: SterilizationBatchCycleModalProps) {
	const appLogic = useOptionalAppLogicContext();
	const resolvedOperator = useMemo(() => {
		if (propOperatorName?.trim()) return propOperatorName.trim();
		if (defaultOperatorName?.trim()) return defaultOperatorName.trim();
		const appUnknown: unknown = appLogic;
		const authNode = isPlainRecord(appUnknown) && isPlainRecord(appUnknown.auth) ? appUnknown.auth : null;
		const currentUserNode = authNode && isPlainRecord(authNode.currentUser) ? authNode.currentUser : null;
		const activeProfileNode = authNode && isPlainRecord(authNode.activeWorkspaceProfile) ? authNode.activeWorkspaceProfile : null;
		const userNode = isPlainRecord(appUnknown) && isPlainRecord(appUnknown.user) ? appUnknown.user : null;
		const fromAuth =
			readOptionalStringProp(currentUserNode, "fullName") ||
			readOptionalStringProp(currentUserNode, "name") ||
			readOptionalStringProp(userNode, "name") ||
			readOptionalStringProp(activeProfileNode, "title");
		if (fromAuth?.trim()) return fromAuth.trim();
		const cached = getCachedActiveStaffUser();
		return (
			readOptionalStringProp(cached, "fullName")?.trim() ||
			readOptionalStringProp(cached, "name")?.trim() ||
			"Дежурная медсестра"
		);
	}, [propOperatorName, defaultOperatorName, appLogic]);

	const [deviceName, setDeviceName] = useState(defaultAutoclaveName);
	const [autoclaveId, setAutoclaveId] = useState("АК-01");
	const [regime, setRegime] = useState<"standard_134" | "delicate_121" | "prion_134" | "quick_134">("standard_134");
	const [packagesCount, setPackagesCount] = useState<number>(defaultBatchSize);
	const [operatorName, setOperatorName] = useState(resolvedOperator);

	useEffect(() => {
		if (resolvedOperator) {
			setOperatorName((prev: string) => (!prev || prev === "Дежурный администратор / медицинская сестра" || prev === "Дежурная медсестра ЦСО" ? resolvedOperator : prev));
		}
	}, [resolvedOperator]);
	const [itemsDescription, setItemsDescription] = useState<string>("Терапевтический лоток базовый (10 шт: зеркала, зонды, пинцеты, боры)");
	const [selectedTemplateId, setSelectedTemplateId] = useState<string>("therapy");
	const [indicatorClass, setIndicatorClass] = useState<"4" | "5">("5");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
	const [activeSectionTab, setActiveSectionTab] = useState<"cycle" | "import">(
		_initialTab === "import" ? "import" : "cycle",
	);

	const isStandard = regime === "standard_134";
	const isDelicate = regime === "delicate_121";
	const isPrion = regime === "prion_134";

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
		const currentRecord: SterilizationBatchCycleRecord = {
			id: `cycle-${Date.now()}`, cycleNumber: 1, date: new Date().toLocaleDateString("ru-RU"),
			time: new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }),
			autoclaveId, autoclaveName: deviceName,
			programId: isPrion ? "prion_134" : isDelicate ? "delicate_121" : isStandard ? "standard_134" : "flash_134",
			temperatureCelsius: tempCelsius, pressureBar, exposureMinutes: durationMin,
			packagesCount, chemicalIndicatorVerdict: "ПРОЙДЕН", operatorName,
			itemsDescription: itemsDescription || `Партия стерилизации (${packagesCount} крафт-пакетов)`, status: "completed",
		};
		const html = generateSanpinPrintHtml([currentRecord, ...getSanpinBatchRecords(true)]);
		DentePrintEngine.printHtml(html, {
			title: "Журнал контроля стерилизации",
		});
	}, [isDelicate, isPrion, regime, autoclaveId, deviceName, packagesCount, operatorName, itemsDescription, isStandard]);

	const handleLaunchCycle = useCallback(async () => {
		setIsSubmitting(true);
		setFeedbackToast(null);
		const tempCelsius = isDelicate ? 121 : 134;
		const pressureBar = isDelicate ? 1.15 : 2.1;
		const durationMin = isDelicate ? 20 : isPrion ? 18 : regime === "quick_134" ? 3 : 5;
		const payload = {
			regime, packagesCount, batchSize: packagesCount, deviceName, autoclaveId,
			operatorName, temperatureCelsius: tempCelsius, pressureBar, durationMin,
			packagingType: isStandard ? "kraft_self_adhesive" : "kraft_heat_sealed",
			cycleName: isPrion ? "Антиприонный цикл 134°C (18 мин)" : isStandard ? "Стандартный цикл 134°C (5 мин)" : isDelicate ? "Деликатный цикл 121°C (20 мин)" : "Экспресс цикл 134°C",
			itemsDescription: itemsDescription || `Партия стерилизации (${packagesCount} крафт-пакетов)`,
			indicatorClass, indicatorType: indicatorClass === "4" ? "class4_multivariable" : "class5_integrating",
			barcode: undefined,
		};
		try {
			const idempotencyKey = generateUuidV7();
			const res = await fetch("/api/sanpin/sterilization/quick-norm", {
				method: "POST",
				headers: {
					...denteClinicalMutationHeaders(),
					"Idempotency-Key": idempotencyKey,
				},
				body: JSON.stringify(payload),
			});
			if (!res.ok) {
				throw new Error(await readApiErrorMessage(res, "Ошибка запуска цикла стерилизации"));
			}
			setFeedbackToast(`Цикл стерилизации запущен: ${packagesCount} пакетов списано со склада`);
			setTimeout(() => { onSuccess?.(); onCycleApproved?.(payload); onCycleCompleted?.(payload); onCycleCreated?.(payload); onClose(); }, 250);
		} catch (err) {
			clientLogger.error("[SanPiN] Error on cycle submission:", err);
			if (isDemoShowcaseMode()) {
				setFeedbackToast(`Цикл стерилизации запущен (демо): ${packagesCount} пакетов`);
				setTimeout(() => { onSuccess?.(); onCycleApproved?.(payload); onCycleCompleted?.(payload); onCycleCreated?.(payload); onClose(); }, 250);
			} else {
				showToast(err instanceof Error ? err.message : "Ошибка при запуске цикла стерилизации", "error");
			}
		} finally {
			setIsSubmitting(false);
		}
	}, [regime, packagesCount, deviceName, autoclaveId, operatorName, indicatorClass, isStandard, isDelicate, isPrion, itemsDescription, onSuccess, onCycleApproved, onCycleCompleted, onCycleCreated, onClose]);

	const handleLaunchShiftMacroBatch = useCallback(async () => {
		setIsSubmitting(true);
		setFeedbackToast(null);
		const payloadMacro = {
			regime: "standard_134" as const, packagesCount: 27, batchSize: 27, deviceName, autoclaveId,
			operatorName, temperatureCelsius: 134, pressureBar: 2.1, durationMin: 5, cyclesCount: 2,
			packagingType: "kraft_self_adhesive" as const, cycleName: "Автоклавирование смены (2 цикла 134°C + контроль очистки)",
			itemsDescription: "Автоклавирование смены: 2 цикла (27 наборов) + контроль очистки",
			indicatorClass: "5" as const, indicatorType: "class5_integrating" as const,
		};
		try {
			const idempotencyKey = generateUuidV7();
			const res = await fetch("/api/sanpin/sterilization/shift-batch", {
				method: "POST",
				headers: {
					...denteClinicalMutationHeaders(),
					"Idempotency-Key": idempotencyKey,
				},
				body: JSON.stringify(payloadMacro),
			});
			if (!res.ok) {
				throw new Error(await readApiErrorMessage(res, "Ошибка запуска стерилизации смены"));
			}
			setFeedbackToast("Автоклавирование смены запущено: 2 цикла 134°C (27 пакетов) + контроль очистки. Списано со склада.");
			setTimeout(() => { onSuccess?.(); onCycleApproved?.(payloadMacro); onCycleCompleted?.(payloadMacro); onCycleCreated?.(payloadMacro); onClose(); }, 250);
		} catch (err) {
			clientLogger.error("[SanPiN] Error on macro batch submission:", err);
			if (isDemoShowcaseMode()) {
				setFeedbackToast("Автоклавирование смены запущено (демо): 2 цикла 134°C");
				setTimeout(() => { onSuccess?.(); onCycleApproved?.(payloadMacro); onCycleCompleted?.(payloadMacro); onCycleCreated?.(payloadMacro); onClose(); }, 250);
			} else {
				showToast(err instanceof Error ? err.message : "Ошибка при запуске стерилизации смены", "error");
			}
		} finally {
			setIsSubmitting(false);
		}
	}, [deviceName, autoclaveId, operatorName, onSuccess, onCycleApproved, onCycleCompleted, onCycleCreated, onClose]);

	if (!isOpen) return null;

	const autoclaveOptions = [
		{ value: "АК-01", label: "АК-01 • Основной автоклав клиники (23 л)" },
		{ value: "АК-02", label: "АК-02 • Автоклав (17 л)" },
		{ value: "АК-03", label: "АК-03 • Автоклав (18 л)" },
		{ value: "АК-04", label: "АК-04 • Комбинированный автоклав" },
		{ value: "АК-05", label: "АК-05 • Сухожаровой шкаф (40 л)" },
	];

	return (
		<div className="sanpin-studio-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs" role="dialog" aria-modal="true" aria-label="Запуск цикла стерилизации" data-testid="sterilization-cycle-drawer" onClick={onClose}>
			<div className="sanpin-studio-modal w-full sm:max-w-lg max-h-[92dvh] overflow-hidden rounded-t-[24px] sm:rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xl flex flex-col text-[var(--ink)]" data-testid="sanpin-studio-modal" onClick={(e) => e.stopPropagation()}>
				<div className="flex sm:hidden justify-center pt-2.5 pb-1 sanpin-drag-handle pointer-events-none" aria-hidden="true"><div className="w-9 h-1.5 rounded-full bg-[var(--line)] opacity-70" /></div>
				<div className="flex items-center justify-between px-4 sm:px-5 min-h-14 py-2 border-b border-[var(--line)] gap-2 shrink-0">
					<div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
						<div className="w-9 h-9 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0"><ShieldCheck size={20} /></div>
						<div className="min-w-0">
							<h2 className="text-sm sm:text-base font-semibold m-0 text-[var(--ink)] leading-snug break-words">Утверждение цикла автоклава</h2>
							<p className="text-xs text-[var(--ink-muted)] m-0 break-words">Журнал стерилизации — режимы смены</p>
						</div>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						<DenteButton type="button" variant="secondary" size="sm" onClick={handlePrintJournal} data-testid="sterilization-print-journal-btn" title="Печать журнала контроля стерилизации" leftIcon={<Printer className="w-3.5 h-3.5" />}>
							<span className="hidden sm:inline">Печать журнала</span>
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Закрыть" leftIcon={<X className="w-4 h-4" />} />
					</div>
				</div>
				<div className="p-3 sm:p-5 pb-6 flex-1 min-h-0 overflow-y-auto flex flex-col gap-2.5 sm:gap-3 text-xs">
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
							<div className="flex flex-col gap-1 min-w-0">
						<span className="font-semibold text-[var(--ink)]">Клинический шаблон партии:</span>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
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
									<div className="flex flex-col gap-1">
										<span className="font-semibold text-xs leading-snug text-[var(--ink)]">{tpl.label}</span>
										<span className="text-xs leading-snug text-[var(--ink-muted)]">{tpl.count} пакетов</span>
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
								setDeviceName("Сухожаровой шкаф (40 л)");
							}
						}}
						options={autoclaveOptions}
					/>
					<div className="flex flex-col gap-1 min-w-0">
						<span className="font-semibold text-[var(--ink)]">Программа стерилизации:</span>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-standard_134_5" onClick={() => setRegime("standard_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("standard_134"); } }} className={`flex flex-col gap-1 min-w-0 ${isStandard ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-snug text-[var(--ink)] break-words whitespace-normal">134°C • Стандартная (2.1 бар, 5 мин)</div>
								<div className="text-xs leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Стандартный цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-delicate_121_20" onClick={() => setRegime("delicate_121")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("delicate_121"); } }} className={`flex flex-col gap-1 min-w-0 ${isDelicate ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-snug text-[var(--ink)] break-words whitespace-normal">121°C • Бережная (1.15 бар, 20 мин)</div>
								<div className="text-xs leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Бережный цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-quick_134_3" onClick={() => setRegime("quick_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("quick_134"); } }} className={`flex flex-col gap-1 min-w-0 ${regime === "quick_134" ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-snug text-[var(--ink)] break-words whitespace-normal">134°C • Экспресс (3 мин)</div>
								<div className="text-xs leading-snug text-[var(--ink-muted)] break-words whitespace-normal">Экспресс цикл</div>
							</DenteCard>
							<DenteCard as="div" interactive padding="sm" role="button" tabIndex={0} data-testid="drawer-preset-btn-prion_134_18" onClick={() => setRegime("prion_134")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setRegime("prion_134"); } }} className={`flex flex-col gap-1 min-w-0 ${isPrion ? "border-[var(--primary)] bg-[var(--primary-soft)]" : ""}`}>
								<div className="font-semibold text-xs leading-snug text-[var(--ink)] break-words whitespace-normal">Прион 134°C (18 мин)</div>
								<div className="text-xs leading-snug text-[var(--ink-muted)] break-words whitespace-normal">18 мин усиленный</div>
							</DenteCard>
						</div>
					</div>
					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between"><span className="font-semibold text-[var(--ink)]">Количество пакетов в партии:</span><span className="text-xs font-semibold text-[var(--primary)]">{packagesCount} крафт-пакетов</span></div>
						<div className="flex items-center gap-1.5 flex-wrap">
							{PRESET_BATCH_SIZES.map((size) => (
								<DenteButton
									key={size}
									type="button"
									size="sm"
									variant="secondary"
									onClick={() => setPackagesCount(size)}
									className={packagesCount === size ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold" : ""}
								>
									{size} шт
								</DenteButton>
							))}
							{!PRESET_BATCH_SIZES.includes(packagesCount as (typeof PRESET_BATCH_SIZES)[number]) && (
								<DenteInput
									id="packages-count-input"
									type="number"
									min={1}
									max={60}
									value={packagesCount}
									onChange={(e) => setPackagesCount(Math.max(1, Number(e.target.value) || 1))}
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
						label="Ответственная медсестра"
						leftIcon={<User className="w-3.5 h-3.5" />}
						value={operatorName}
						onChange={(e) => setOperatorName(e.target.value)}
						placeholder="Дежурная медсестра ЦСО"
						data-testid="sanpin-operator-input"
					/>
					<div className="p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center justify-between gap-2 flex-wrap">
						<span className="font-semibold text-xs text-[var(--ink)] inline-flex items-center gap-1.5"><FlaskConical size={13} className="text-[var(--primary)] shrink-0" />Предстерилизационная очистка: <span className="font-normal text-[var(--ink-muted)]">азопирам (−), фенолфталеин (−)</span></span>
						<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />}>100% норма</DenteBadge>
					</div>
					<div className="p-2 sm:p-2.5 rounded-xl bg-[var(--primary-soft)] border border-[var(--primary)]/20 flex flex-col gap-1">
						<div className="flex items-center justify-between text-xs font-semibold text-[var(--success)] flex-wrap gap-1.5">
							<span className="inline-flex items-center gap-1.5" title="Тест Бови-Дика и индикаторы: норма"><CheckCircle2 size={13} /><span>Химический индикатор {indicatorClass} класса: Пройден</span></span>
							<div className="flex items-center gap-1">
								<DenteButton type="button" size="sm" variant="secondary" onClick={() => setIndicatorClass("5")} className={indicatorClass === "5" ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold" : ""}>5 кл. (Интегратор)</DenteButton>
								<DenteButton type="button" size="sm" variant="secondary" onClick={() => setIndicatorClass("4")} className={indicatorClass === "4" ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)] font-semibold" : ""}>4 кл.</DenteButton>
							</div>
						</div>
						<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)]">
							<PackageCheck size={13} className="text-[var(--primary)] shrink-0" />
							<span>Будет списано со склада: <strong>{packagesCount} крафт-пакетов</strong> и <strong>1 индикатор {indicatorClass} класса</strong>.</span>
						</div>
					</div>
					{feedbackToast && (<div className="p-2 rounded-xl bg-[var(--success-soft)] border border-[var(--success)]/20 text-[var(--success)] text-xs font-semibold text-center">{feedbackToast}</div>)}
						</>
					)}
				</div>
				<div className="px-4 sm:px-6 py-2.5 sm:h-16 border-t border-[var(--line)] bg-[var(--paper-soft)]/50 grid grid-cols-2 sm:flex sm:items-center justify-between gap-2 sm:gap-2.5 shrink-0">
					<DenteButton type="button" variant="secondary" size="md" onClick={onClose} className="w-full sm:w-auto order-2 sm:order-1">Отмена</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={handleLaunchShiftMacroBatch}
						loading={isSubmitting}
						data-testid="sanpin-run-cycle-cta"
						data-action="shift-macro-batch"
						title="Запустить автоклавирование смены (2 цикла 134°C + очистка норма)"
						className="w-full sm:w-auto order-3 sm:order-2"
					>
						<span className="sm:hidden">Запустить цикл</span>
						<span className="hidden sm:inline">Запустить цикл стерилизации смены</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						onClick={handleLaunchCycle}
						loading={isSubmitting}
						id="approve-cycle-primary-cta"
						data-testid="confirm-sterilization-cycle-btn"
						data-action="approve-cycle-primary-cta"
						title="Утвердить цикл стерилизации"
						leftIcon={<CheckCircle2 className="w-4 h-4" />}
						className="sanpin-primary-cta col-span-2 sm:col-span-1 w-full sm:w-auto sm:h-9 order-1 sm:order-3"
					>
						{isSubmitting ? "Утверждение..." : "Утвердить цикл стерилизации"}
					</DenteButton>
				</div>
			</div>
		</div>
	);
}

export default SterilizationBatchCycleModal;
