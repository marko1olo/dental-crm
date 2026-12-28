import React, { useMemo, useState } from "react";
import {
	Check,
	CheckCircle2,
	ClipboardList,
	Lock,
	Monitor,
	ShieldCheck,
	Sparkles,
	User,
	X,
} from "lucide-react";
import { kopecksToRubles, rublesToKopecks, percentageOfKopecks, splitKopecks } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { DenteBadge } from "../../../components/ui/DenteBadge";
import { DenteButton } from "../../../components/ui/DenteButton";
import { DenteEmptyState } from "../../../components/ui/DenteEmptyState";
import { DenteInput } from "../../../components/ui/DenteInput";
import { DenteMoney } from "../../../components/ui/DenteMoney";
import { DenteSegmented } from "../../../components/ui/DenteSegmented";
import { broadcastPatientDisplayPayload } from "../../../components/photography/presentationSyncProtocol";
import { useClinicBranding } from "../../../providers/ClinicBrandingProvider";
import { PatientVisitTimelineStrip } from "./PatientVisitTimelineStrip";
import { PhotoToothPinOverlay } from "./PhotoToothPinOverlay";
import type {
	PatientShowcasePayload,
	PatientShowcaseTier,
	ShowcaseTierKey,
} from "./types";

const NDFL_ANNUAL_CAP_KOPECKS = rublesToKopecks(150000);

const roundKopecksToWholeRubles = (kopecks: number): number =>
	rublesToKopecks(Math.round(kopecksToRubles(kopecks)));

function isRealCalendarDate(year: number, month: number, day: number): boolean {
	if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
	if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
	const probe = new Date(Date.UTC(year, month - 1, day));
	return (
		probe.getUTCFullYear() === year &&
		probe.getUTCMonth() === month - 1 &&
		probe.getUTCDate() === day
	);
}

function formatPriceFrozenUntilRu(
	raw: string | null | undefined,
	clinicTimezone?: string | null,
): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;

	const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
	if (ymdMatch) {
		const year = Number.parseInt(ymdMatch[1] ?? "", 10);
		const month = Number.parseInt(ymdMatch[2] ?? "", 10);
		const day = Number.parseInt(ymdMatch[3] ?? "", 10);
		if (!isRealCalendarDate(year, month, day)) return null;
		return `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${String(year).padStart(4, "0")}`;
	}

	const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})T/.exec(trimmed);
	if (isoPrefixMatch) {
		const year = Number.parseInt(isoPrefixMatch[1] ?? "", 10);
		const month = Number.parseInt(isoPrefixMatch[2] ?? "", 10);
		const day = Number.parseInt(isoPrefixMatch[3] ?? "", 10);
		if (!isRealCalendarDate(year, month, day)) return null;
	} else {
		return null;
	}

	const parsedMs = Date.parse(trimmed);
	if (!Number.isFinite(parsedMs)) return null;
	const safeTz =
		typeof clinicTimezone === "string" && isValidIanaTimeZone(clinicTimezone)
			? clinicTimezone
			: DEFAULT_CLINIC_TIMEZONE;
	return formatInClinicTz(parsedMs, safeTz, "DD.MM.YYYY");
}

type InstallmentPeriod = "0" | "3" | "6" | "12" | "24";

export interface PatientShowcaseStudioProps {
	readonly payload: PatientShowcasePayload;
	readonly selectedTierId?: ShowcaseTierKey | undefined;
	readonly onSelectTier?: ((tierId: ShowcaseTierKey) => void) | undefined;
	readonly onPrimaryAction?: ((tier: PatientShowcaseTier) => void) | undefined;
	readonly onEditPlan?: (() => void) | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly primaryActionLabel?: string | undefined;
	readonly showSecondDisplayControl?: boolean | undefined;
	readonly showTabletHandoffControl?: boolean | undefined;
	readonly onExitTabletHandoff?: ((pinCode: string) => Promise<boolean> | boolean) | undefined;
	readonly footerSlot?: React.ReactNode | undefined;
}

export const PatientShowcaseStudio: React.FC<PatientShowcaseStudioProps> = ({
	payload,
	selectedTierId: controlledTierId,
	onSelectTier,
	onPrimaryAction,
	onEditPlan,
	clinicTimezone,
	primaryActionLabel = "Выбрать этот вариант",
	showSecondDisplayControl = true,
	showTabletHandoffControl = false,
	onExitTabletHandoff,
	footerSlot,
}) => {
	const { branding } = useClinicBranding();
	const effectiveClinicName = payload.branding?.clinicName || branding.clinicName;
	const effectiveSlogan = payload.branding?.slogan || branding.slogan;
	const effectiveLogoUrl = payload.branding?.logoUrl ?? branding.logoUrl;

	const [internalTierId, setInternalTierId] = useState<ShowcaseTierKey>(payload.selectedTierId);
	const activeTierId = controlledTierId ?? internalTierId;

	const [installmentPeriod, setInstallmentPeriod] = useState<InstallmentPeriod>("12");
	const [selectedTooth, setSelectedTooth] = useState<string | null>(null);
	const [selectedStageId, setSelectedStageId] = useState<string | null>(null);
	const [isSecondDisplaySynced, setIsSecondDisplaySynced] = useState(false);

	// Tablet handoff lock (patient explores safely without seeing CRM medical records)
	const [isTabletLocked, setIsTabletLocked] = useState(false);
	const [showPinSheet, setShowPinSheet] = useState(false);
	const [exitPin, setExitPin] = useState("");
	const [exitPinError, setExitPinError] = useState<string | null>(null);

	const activeTier = useMemo<PatientShowcaseTier | null>(() => {
		return (
			payload.tiers.find((t) => t.id === activeTierId) ??
			payload.tiers.find((t) => t.isRecommended) ??
			payload.tiers[0] ??
			null
		);
	}, [activeTierId, payload.tiers]);

	const handleSelectTier = (nextTier: ShowcaseTierKey) => {
		setInternalTierId(nextTier);
		onSelectTier?.(nextTier);
	};

	const activeStageTeeth = useMemo<string[]>(() => {
		if (!selectedStageId) return [];
		const visit = payload.timelineVisits.find((v) => v.stageId === selectedStageId);
		return visit ? [...visit.toothNumbers] : [];
	}, [payload.timelineVisits, selectedStageId]);

	const planToothNumbers = useMemo<string[]>(() => {
		const seen = new Set<string>();
		for (const v of payload.timelineVisits) {
			for (const t of v.toothNumbers) {
				if (t) seen.add(t);
			}
		}
		for (const it of payload.items) {
			if (it.toothNumber != null) {
				seen.add(String(it.toothNumber));
			}
		}
		return Array.from(seen);
	}, [payload.items, payload.timelineVisits]);

	const filteredItems = useMemo(() => {
		let items = payload.items;
		if (selectedStageId) {
			const visit = payload.timelineVisits.find((v) => v.stageId === selectedStageId);
			if (visit) {
				items = items.filter((it) => {
					if (it.stageId && it.stageId === visit.stageId) return true;
					if (it.phase && it.phase === visit.visitNumber) return true;
					const toothStr = it.toothNumber != null ? String(it.toothNumber) : "";
					return toothStr ? visit.toothNumbers.includes(toothStr) : false;
				});
			}
		}
		if (selectedTooth) {
			items = items.filter((it) => String(it.toothNumber ?? "") === selectedTooth);
		}
		return items;
	}, [payload.items, payload.timelineVisits, selectedStageId, selectedTooth]);

	const monthsCount = Number.parseInt(installmentPeriod, 10);
	const monthlyPaymentKopecks = useMemo(() => {
		if (!activeTier || !Number.isFinite(monthsCount) || monthsCount <= 0) return 0;
		const parts = splitKopecks(Math.max(0, activeTier.netTotalKopecks), monthsCount);
		return parts[0] ?? 0;
	}, [activeTier, monthsCount]);

	const computedTaxDeductionKopecks = useMemo(() => {
		if (!activeTier) return 0;
		if (activeTier.taxDeduction13Kopecks > 0) return activeTier.taxDeduction13Kopecks;
		const taxableBase = Math.min(Math.max(0, activeTier.netTotalKopecks), NDFL_ANNUAL_CAP_KOPECKS);
		return percentageOfKopecks(taxableBase, 1300);
	}, [activeTier]);

	const handleSyncSecondDisplay = () => {
		const before = payload.beforeAfterPhotos.find((p) => p.stage === "before");
		const after =
			payload.beforeAfterPhotos.find((p) => p.stage === "after") ??
			payload.beforeAfterPhotos.find((p) => p.stage === "dsd");
		broadcastPatientDisplayPayload({
			clinicName: effectiveClinicName,
			patientName: payload.patientFirstName,
			beforeImageUrl: before?.imageUrl,
			afterImageUrl: after?.imageUrl,
			beforeLabel: before?.label ?? "До лечения",
			afterLabel: after?.label ?? "Прогноз результата",
			clinicalStages: payload.timelineVisits.map((v) => ({
				id: v.stageId,
				title: v.title,
				status: "planned",
				durationLabel: v.durationLabel,
			})),
		});
		setIsSecondDisplaySynced(true);
	};

	const handleVerifyExitPin = async () => {
		const cleaned = exitPin.trim();
		if (!cleaned) {
			setExitPinError("Введите PIN-код врача для возврата в рабочую карту");
			return;
		}
		if (onExitTabletHandoff) {
			const ok = await onExitTabletHandoff(cleaned);
			if (!ok) {
				setExitPinError("Неверный PIN-код. Попробуйте снова.");
				return;
			}
		}
		setExitPinError(null);
		setExitPin("");
		setShowPinSheet(false);
		setIsTabletLocked(false);
	};

	const tierSegmentedOptions = payload.tiers.map((tier) => ({
		value: tier.id,
		label: tier.badgeText || tier.title,
		shortLabel: tier.title,
	}));

	const hasAnyTierAmount = payload.tiers.some((t) => t.netTotalKopecks > 0);
	const isEmptyPlan = payload.items.length === 0 && !hasAnyTierAmount;
	const priceFrozenLabel = formatPriceFrozenUntilRu(payload.priceFrozenUntil, clinicTimezone);

	return (
		<div
			data-testid="patient-showcase-studio"
			className="w-full max-w-5xl mx-auto space-y-1.5 text-[var(--ink)]"
		>
			{/* Спокойный клинический заголовок клиники и пациента без градиентной рамки */}
			<section
				aria-label="Шапка витрины клиники"
				className="rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-2 sm:px-3 sm:py-1.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3"
			>
				<div className="flex items-center gap-3 min-w-0">
					<div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl border border-[var(--brand-accent-border,var(--line))] bg-[var(--brand-soft-bg,var(--paper-soft))] flex items-center justify-center shrink-0 overflow-hidden">
						{branding.showClinicLogo && effectiveLogoUrl ? (
							<img
								src={effectiveLogoUrl}
								alt={effectiveClinicName}
								className="w-full h-full object-contain p-1"
							/>
						) : (
							<span className="text-base sm:text-lg font-bold text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]">
								{effectiveClinicName.slice(0, 1).toUpperCase() || "Д"}
							</span>
						)}
					</div>
					<div className="min-w-0">
						<h1 className="text-base sm:text-lg font-semibold text-[var(--ink)] leading-tight truncate">
							{effectiveClinicName}
						</h1>
						{effectiveSlogan && (
							<p className="text-xs text-[var(--ink-muted)] truncate">
								{effectiveSlogan}
							</p>
						)}
						{(payload.patientFirstName || payload.doctorName) && (
							<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--ink-muted)] mt-0.5">
								{payload.patientFirstName && (
									<span className="inline-flex items-center gap-1 font-medium text-[var(--ink)]">
										<User className="w-3.5 h-3.5 shrink-0 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]" />
										Пациент: {payload.patientFirstName}
									</span>
								)}
								{payload.doctorName && <span>Врач: {payload.doctorName}</span>}
							</div>
						)}
					</div>
				</div>

				<div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
					{showSecondDisplayControl && !isTabletLocked && (
						<DenteButton
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px]"
							leftIcon={<Monitor className="w-4 h-4 shrink-0" />}
							onClick={handleSyncSecondDisplay}
						>
							<span className="sm:hidden">
								{isSecondDisplaySynced ? "Обновлено" : "На 2-й экран"}
							</span>
							<span className="hidden sm:inline">
								{isSecondDisplaySynced ? "Экран обновлён" : "На экран пациента"}
							</span>
						</DenteButton>
					)}
					{showTabletHandoffControl && (
						<DenteButton
							variant="secondary"
							size="sm"
							className="max-md:min-h-[44px]"
							leftIcon={<Lock className="w-4 h-4 shrink-0" />}
							onClick={() => {
								if (isTabletLocked) {
									setShowPinSheet(true);
								} else {
									setIsTabletLocked(true);
								}
							}}
						>
							<span className="sm:hidden">
								{isTabletLocked ? "Врачу" : "Пациенту"}
							</span>
							<span className="hidden sm:inline">
								{isTabletLocked ? "Вернуть врачу" : "Передать пациенту"}
							</span>
						</DenteButton>
					)}
				</div>
			</section>

			{/* Защитный оверлей возврата планшета врачу (Depth = 1) */}
			{showPinSheet && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Возврат в карту врача"
					className="rounded-2xl border-2 border-[var(--brand-primary,var(--primary))] bg-[var(--paper)] p-4 sm:p-5 space-y-3 shadow-lg"
				>
					<div className="flex items-center justify-between gap-2">
						<h2 className="text-base font-semibold text-[var(--ink)]">
							Возврат к карте пациента
						</h2>
						<DenteButton
							variant="ghost"
							size="sm"
							aria-label="Отменить возврат"
							onClick={() => {
								setShowPinSheet(false);
								setExitPinError(null);
							}}
						>
							<X className="w-4 h-4 shrink-0" />
						</DenteButton>
					</div>
					<p className="text-xs text-[var(--ink-muted)]">
						Введите ваш PIN-код сотрудника, чтобы завершить режим демонстрации на планшете.
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<div className="w-44">
							<DenteInput
								type="password"
								inputMode="numeric"
								maxLength={8}
								value={exitPin}
								onChange={(e) => setExitPin(e.target.value)}
								placeholder="PIN-код врача"
								containerClassName="min-w-0"
							/>
						</div>
						<DenteButton
							variant="secondary"
							size="md"
							className="max-md:min-h-[44px]"
							onClick={() => {
								void handleVerifyExitPin();
							}}
						>
							Подтвердить
						</DenteButton>
					</div>
					{exitPinError && <p className="text-xs text-[var(--bad-fg)]">{exitPinError}</p>}
				</div>
			)}

			{/* Фото «До / После» и интерактивные пины зубов */}
			<PhotoToothPinOverlay
				photos={payload.beforeAfterPhotos}
				selectedTooth={selectedTooth}
				onSelectTooth={setSelectedTooth}
				activeStageToothNumbers={activeStageTeeth}
				fallbackToothNumbers={planToothNumbers}
			/>

			{/* Таймлайн визитов */}
			<PatientVisitTimelineStrip
				visits={payload.timelineVisits}
				summaryText={payload.timelineSummaryText}
				selectedStageId={selectedStageId}
				selectedTooth={selectedTooth}
				onSelectStage={setSelectedStageId}
			/>

			{/* Пустое состояние: не показываем нулевые тарифы, рассрочку и кнопку выбора */}
			{isEmptyPlan ? (
				<section
					data-testid="showcase-empty-state"
					className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-6"
				>
					<DenteEmptyState
						variant="plain"
						icon={<ClipboardList className="w-10 h-10 text-[var(--ink-muted)]" />}
						title="В плане пока нет позиций для показа пациенту"
						description="Добавьте процедуры в этапы плана, чтобы показать варианты стоимости, график оплаты и гарантии."
						{...(onEditPlan
							? {
									actionLabel: "Вернуться к этапам плана",
									onAction: onEditPlan,
								}
							: {})}
					/>
				</section>
			) : (
				<>
					{/* Сравнение вариантов лечения */}
					{payload.tiers.length > 0 && (
						<section
							data-testid="showcase-tiers-section"
							className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-2.5 space-y-1.5"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
									<h2 className="text-sm sm:text-base font-semibold text-[var(--ink)] m-0">
										Варианты вашего плана лечения
									</h2>
									<p className="text-xs text-[var(--ink-muted)] m-0">
										Стоимость фиксируется на срок действия предложения
									</p>
								</div>
								{priceFrozenLabel && (
									<DenteBadge tone="info">
										Цена зафиксирована до {priceFrozenLabel}
									</DenteBadge>
								)}
							</div>

					{/* Мобильный Segmented переключатель (<=768px — 1 активная карточка) */}
					<div className="md:hidden">
						<DenteSegmented
							ariaLabel="Вариант лечения"
							fullWidth
							size="md"
							value={activeTier?.id ?? "optimum"}
							onChange={handleSelectTier}
							className="[&_[role=tab]]:min-h-[44px]"
							options={tierSegmentedOptions}
						/>
					</div>

					{/* Карточки вариантов: 3 колонки на десктопе/планшете, 1 активная на мобильном */}
					<div className="grid grid-cols-1 md:grid-cols-3 gap-2 sm:gap-2.5">
						{payload.tiers.map((tier) => {
							const isSelected = activeTier?.id === tier.id;
							return (
								<DenteButton
									key={tier.id}
									variant="ghost"
									size="md"
									multiline
									type="button"
									onClick={() => handleSelectTier(tier.id)}
									aria-pressed={isSelected}
									data-testid={`showcase-tier-card-${tier.id}`}
									className={`${isSelected ? "flex" : "hidden md:flex"} flex-col justify-between text-left rounded-2xl p-2.5 transition-colors ${
										isSelected
											? "border-2 border-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] bg-[var(--paper-soft)]"
											: "border border-[var(--line)] bg-[var(--paper)] hover:bg-[var(--paper-soft)]"
									}`}
								>
									<div className="space-y-1 w-full">
										<div className="flex items-center justify-between gap-2">
											<span className="text-sm sm:text-base font-semibold text-[var(--ink)]">
												{tier.title}
											</span>
											{tier.isRecommended ? (
												<DenteBadge tone="accent" icon={<Sparkles className="w-3 h-3" />}>
													Рекомендуем
												</DenteBadge>
											) : isSelected ? (
												<DenteBadge tone="success" icon={<Check className="w-3 h-3" />}>
													Выбрано
												</DenteBadge>
											) : null}
										</div>

										<p className="text-xs text-[var(--ink-muted)] leading-snug m-0">
											{tier.description}
										</p>

										<div className="pt-0.5">
											<DenteMoney
												kopecks={tier.netTotalKopecks}
												size="hero"
												className="text-lg sm:text-xl font-bold text-[var(--ink)]"
											/>
											{tier.discountKopecks > 0 && (
												<div className="text-xs text-[var(--ok-fg)] mt-0.5 inline-flex items-center gap-1">
													<span>Выгода</span>
													<DenteMoney kopecks={tier.discountKopecks} size="xs" emphasize="positive" />
												</div>
											)}
										</div>
									</div>

									<div className="pt-1.5 mt-1.5 border-t border-[var(--line-subtle)] w-full flex items-center justify-between text-xs text-[var(--ink-muted)]">
										<span>В рассрочку 12 мес</span>
										<span className="font-semibold text-[var(--ink)] inline-flex items-center gap-1">
											<DenteMoney kopecks={roundKopecksToWholeRubles(tier.monthly12mKopecks)} size="xs" /> / мес
										</span>
									</div>
								</DenteButton>
							);
						})}
					</div>

					{/* Калькулятор комфортной оплаты и налогового вычета 13% */}
					{activeTier && (
						<div className="rounded-xl bg-[var(--paper-soft)] px-3 py-1.5 grid grid-cols-1 lg:grid-cols-12 gap-2 items-center">
							<div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2.5">
								<div className="text-xs font-medium text-[var(--ink-muted)] shrink-0">
									График оплаты (0%):
								</div>
								<DenteSegmented
									ariaLabel="Срок рассрочки"
									size="sm"
									value={installmentPeriod}
									onChange={setInstallmentPeriod}
									className="[&_[role=tab]]:max-md:min-h-[44px] w-full sm:w-auto"
									options={[
										{ value: "0", label: "Сразу" },
										{ value: "3", label: "3 мес" },
										{ value: "6", label: "6 мес" },
										{ value: "12", label: "12 мес" },
										{ value: "24", label: "24 мес" },
									]}
								/>
							</div>

							<div className="lg:col-span-5 flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-4 border-t lg:border-t-0 pt-2 lg:pt-0 border-[var(--line)]">
								<div>
									<div className="text-xs text-[var(--ink-muted)]">
										{monthsCount > 0 ? `Платёж (${monthsCount} мес)` : "Итого к оплате"}
									</div>
									<DenteMoney
										kopecks={monthsCount > 0 ? roundKopecksToWholeRubles(monthlyPaymentKopecks) : activeTier.netTotalKopecks}
										size="md"
										className="text-base font-bold text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))]"
									/>
								</div>
								<div className="text-right">
									<div className="text-xs text-[var(--ink-muted)]">Налоговый вычет 13%</div>
									<DenteMoney
										kopecks={computedTaxDeductionKopecks}
										size="md"
										emphasize="positive"
										className="text-base font-semibold"
									/>
								</div>
							</div>
						</div>
					)}
				</section>
			)}

			{/* Состав этапов простым языком пациента (с фильтрацией по зубу/визиту) */}
			{payload.items.length > 0 && (
				<section
					data-testid="showcase-items-section"
					className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-6 space-y-3"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<h3 className="text-base font-semibold text-[var(--ink)]">
							Что входит в выбранный план
						</h3>
						{(selectedTooth || selectedStageId) && (
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => {
									setSelectedTooth(null);
									setSelectedStageId(null);
								}}
							>
								Показать все ({payload.items.length})
							</DenteButton>
						)}
					</div>

					<div className="divide-y divide-[var(--line-subtle)]">
						{filteredItems.map((item) => (
							<div
								key={item.id}
								className="py-3 flex flex-wrap items-center justify-between gap-3"
							>
								<div className="min-w-0 flex-1 space-y-1">
									<div className="text-sm font-medium text-[var(--ink)] break-words">
										{item.title}
									</div>
									<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
										{item.toothNumber != null && (
											<span className="px-2 py-0.5 rounded bg-[var(--paper-soft)] border border-[var(--line)] font-mono">
												Зуб {item.toothNumber}
											</span>
										)}
										{item.quantity > 1 && <span>Количество: {item.quantity}</span>}
									</div>
								</div>

								<div className="text-right shrink-0">
									<DenteMoney
										kopecks={item.totalKopecks}
										size="md"
										className="font-semibold text-[var(--ink)]"
									/>
									{item.discountKopecks > 0 && (
										<div className="text-xs text-[var(--ok-fg)]">
											Скидка <DenteMoney kopecks={item.discountKopecks} size="xs" emphasize="positive" />
										</div>
									)}
								</div>
							</div>
						))}
					</div>
				</section>
			)}

			{/* Гарантии клиники */}
			{payload.guarantees.length > 0 && (
				<section
					data-testid="showcase-guarantees-section"
					className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-3 gap-3"
				>
					{payload.guarantees.map((g, idx) => (
						<div
							key={`guarantee-${idx}`}
							className="rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] p-3.5 space-y-1.5"
						>
							<div className="flex items-center justify-between gap-2">
								<ShieldCheck className="w-4 h-4 text-[var(--brand-ink-accent,var(--brand-primary,var(--primary)))] shrink-0" />
								<DenteBadge tone="neutral">{g.periodLabel}</DenteBadge>
							</div>
							<div className="text-sm font-semibold text-[var(--ink)]">{g.title}</div>
							<p className="text-xs text-[var(--ink-muted)] leading-relaxed">{g.description}</p>
						</div>
					))}
				</section>
			)}

			{/* Единственный Primary CTA на весь экран презентации */}
			{onPrimaryAction && activeTier && !payload.isAccepted && (
				<div className="sticky bottom-0 z-20 rounded-2xl border border-[var(--line)] bg-[var(--paper)]/95 backdrop-blur-md p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-md">
					<div className="flex items-center justify-between sm:block gap-2">
						<div className="text-xs text-[var(--ink-muted)]">
							Выбран вариант: <span className="font-semibold text-[var(--ink)]">{activeTier.title}</span>
						</div>
						<DenteMoney
							kopecks={activeTier.netTotalKopecks}
							size="md"
							className="text-lg font-bold text-[var(--ink)]"
						/>
					</div>
					<DenteButton
						variant="primary"
						size="lg"
						clinicalAutonomy
						data-testid="showcase-primary-cta"
						className="w-full sm:w-auto min-h-[48px] max-md:min-h-[52px]"
						leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
						onClick={() => onPrimaryAction(activeTier)}
					>
						{primaryActionLabel}
					</DenteButton>
				</div>
			)}
				</>
			)}

			{footerSlot}

			{branding.customDisclaimer && (
				<p className="text-xs text-[var(--ink-muted)] text-center px-2">
					{branding.customDisclaimer}
				</p>
			)}
		</div>
	);
};
