import React, { useEffect, useMemo, useState } from "react";
import {
	AlertTriangle,
	Calendar,
	Check,
	ChevronDown,
	ChevronUp,
	Clock,
	Copy,
	Eye,
	PenTool,
	Printer,
	Send,
	Settings,
	ShieldCheck,
} from "lucide-react";
import {
	kopecksToRubles,
	rublesToKopecks,
	toExactKopecks,
	type Synthesize3TierPlanResponse,
	type TreatmentPlanTierVariant,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { calculateInstallmentScheduleKopecks } from "../treatmentPlanPricingEngine";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteEmptyState } from "../../ui/DenteEmptyState";
import { DenteMoney } from "../../ui/DenteMoney";
import { DenteSegmented, type DenteSegmentedOption } from "../../ui/DenteSegmented";
import { DenteSelect } from "../../ui/DenteSelect";
import type { TreatmentPlanTier, TreatmentPlanTierId } from "../treatmentPlanTypes";
import {
	normalizeThreeTierComparisonInput,
	type NormalizedThreeTierOption,
} from "./threeTierMapper";

export type PaymentDisplayMode = "installment" | "staged" | "discount";
export type InstallmentTermMonths = 3 | 6 | 12 | 24;

export interface ThreeTierComparisonPanelProps {
	readonly data?: Synthesize3TierPlanResponse | null | undefined;
	readonly tiers?: readonly TreatmentPlanTier[] | undefined;
	readonly selectedTierId: TreatmentPlanTierId | null;
	readonly highlightedTooth?: number | null | undefined;
	readonly onHighlightTooth?: ((toothNumber: number | null) => void) | undefined;
	readonly onSelectTier: (tierId: TreatmentPlanTierId) => void;
	readonly onSelectVariant?: ((variant: TreatmentPlanTierVariant) => void) | undefined;
	readonly onApproveAndSign?: ((tierId: TreatmentPlanTierId) => void) | undefined;
	readonly onPrintContract?: ((tierId: TreatmentPlanTierId) => void) | undefined;
	readonly onCopyMessenger?: ((tierId: TreatmentPlanTierId) => void) | undefined;
	readonly onSendTelegramFollowup?: ((tierId: TreatmentPlanTierId) => void) | undefined;
	readonly isSendingTelegram?: boolean | undefined;
	readonly onOpenCatalogPicker?: (() => void) | undefined;
	readonly onOpenComparatorStudio?: (() => void) | undefined;
	readonly onOpenStagePaymentStudio?: (() => void) | undefined;
	readonly onOpenPriceValidatorStudio?: (() => void) | undefined;
	readonly planAgeDays?: number | undefined;
	readonly hideMobileThumbBar?: boolean | undefined;
	readonly primaryActionAllowed?: boolean | undefined;
	readonly installmentMonths?: InstallmentTermMonths | undefined;
	readonly onChangeInstallmentMonths?: ((months: InstallmentTermMonths) => void) | undefined;
	readonly className?: string | undefined;
}

const PAYMENT_MODE_OPTIONS: readonly DenteSegmentedOption<PaymentDisplayMode>[] = [
	{ value: "installment", label: "Рассрочка", shortLabel: "Рассрочка" },
	{ value: "staged", label: "Этапами", shortLabel: "Этапами" },
	{ value: "discount", label: "Сразу (-5%)", shortLabel: "Сразу (-5%)" },
];

export function formatVisitsDurationRu(visitCount: number, durationLabelRu: string): string {
	const safeCount = Math.max(0, Math.round(visitCount));
	const visitsLabel = formatPlural("ru-RU", safeCount, {
		one: "{count} визит",
		few: "{count} визита",
		many: "{count} визитов",
		other: "{count} визитов",
	});
	const cleanDuration = durationLabelRu.trim();
	if (!cleanDuration || cleanDuration === "по плану") {
		return visitsLabel;
	}
	return `${visitsLabel} · ${cleanDuration}`;
}

function formatCleanStageHeading(stageOrder: number, rawTitle: string): string {
	const stripped = rawTitle
		.trim()
		.replace(/^Этап\s+\d+\s*[:·—-]\s*/i, "")
		.replace(/^\d+\.\s*/, "")
		.trim();
	return stripped ? `Этап ${stageOrder} · ${stripped}` : `Этап ${stageOrder}`;
}

const INSTALLMENT_TERMS: readonly InstallmentTermMonths[] = [3, 6, 12, 24];
const INSTALLMENT_TERM_OPTIONS = INSTALLMENT_TERMS.map((m) => ({
	value: String(m),
	label: `${m} мес.`,
}));
const COPY_FEEDBACK_RESET_MS = 2200;

export const ThreeTierComparisonPanel: React.FC<ThreeTierComparisonPanelProps> = ({
	data,
	tiers,
	selectedTierId,
	highlightedTooth = null,
	onHighlightTooth,
	onSelectTier,
	onSelectVariant,
	onApproveAndSign,
	onPrintContract,
	onCopyMessenger,
	onSendTelegramFollowup,
	isSendingTelegram = false,
	onOpenCatalogPicker,
	onOpenComparatorStudio,
	onOpenStagePaymentStudio,
	onOpenPriceValidatorStudio,
	planAgeDays = 0,
	hideMobileThumbBar = false,
	primaryActionAllowed = true,
	installmentMonths: controlledInstallmentMonths,
	onChangeInstallmentMonths,
	className = "",
}) => {
	const [paymentMode, setPaymentMode] = useState<PaymentDisplayMode>("installment");
	const [internalInstallmentMonths, setInternalInstallmentMonths] = useState<InstallmentTermMonths>(12);
	const installmentMonths = controlledInstallmentMonths ?? internalInstallmentMonths;
	const setInstallmentMonths = (next: InstallmentTermMonths) => {
		setInternalInstallmentMonths(next);
		onChangeInstallmentMonths?.(next);
	};
	const [showNdflBreakdown, setShowNdflBreakdown] = useState<boolean>(false);
	const [isParamsOpen, setIsParamsOpen] = useState<boolean>(false);
	const [highlightedFindingId, setHighlightedFindingId] = useState<string | null>(null);
	const [expandedDetails, setExpandedDetails] = useState<boolean>(false);
	const [copiedTierId, setCopiedTierId] = useState<TreatmentPlanTierId | null>(null);

	const normalizedTiers = useMemo(
		() => normalizeThreeTierComparisonInput({ data, tiers }),
		[data, tiers],
	);

	const activeOption = useMemo(
		() =>
			selectedTierId === null
				? null
				: (normalizedTiers.find((t) => t.tierId === selectedTierId) ?? null),
		[normalizedTiers, selectedTierId],
	);

	const hasAnyPricedContent = useMemo(
		() => normalizedTiers.some((t) => t.totalKopecks > 0 || t.itemsCount > 0),
		[normalizedTiers],
	);

	// Когда план один и у позиций нет дифференцированных tierPrices,
	// не дублируем одну цену в 3 псевдо-тарифа — честно показываем один план.
	const isSingleIdenticalPlan = useMemo(() => {
		if (data || normalizedTiers.length < 2) return false;
		const first = normalizedTiers[0];
		if (!first || first.totalKopecks <= 0) return false;
		const getSignature = (opt: NormalizedThreeTierOption) =>
			opt.stages
				.flatMap((s) => s.items.map((it) => `${it.title}:${it.totalKopecks}`))
				.join("|");
		const firstSignature = getSignature(first);
		return normalizedTiers.every(
			(t) => t.totalKopecks === first.totalKopecks && getSignature(t) === firstSignature,
		);
	}, [data, normalizedTiers]);

	const singlePlanDisplayOption = useMemo(
		() => (isSingleIdenticalPlan ? (activeOption ?? normalizedTiers[0] ?? null) : null),
		[isSingleIdenticalPlan, activeOption, normalizedTiers],
	);
	const mobileDisplayOption = activeOption ?? singlePlanDisplayOption;

	const mobileTierOptions = useMemo<readonly DenteSegmentedOption<TreatmentPlanTierId>[]>(
		() =>
			normalizedTiers.map((t) => ({
				value: t.tierId,
				label: t.shortLabelRu,
				testId: `segmented-tab-${t.tierId}`,
			})),
		[normalizedTiers],
	);

	const handleSelectOption = (option: NormalizedThreeTierOption) => {
		onSelectTier(option.tierId);
		if (option.rawVariant && onSelectVariant) {
			onSelectVariant(option.rawVariant);
		}
	};

	const handleToggleTooth = (tooth: number) => {
		const next = highlightedTooth === tooth ? null : tooth;
		setHighlightedFindingId(null);
		onHighlightTooth?.(next);
	};

	useEffect(() => {
		if (!copiedTierId || typeof window === "undefined") return;
		const timerId = window.setTimeout(() => setCopiedTierId(null), COPY_FEEDBACK_RESET_MS);
		return () => window.clearTimeout(timerId);
	}, [copiedTierId]);

	const handleCopy = (option: NormalizedThreeTierOption) => {
		if (onCopyMessenger) {
			onCopyMessenger(option.tierId);
		}
		setCopiedTierId(option.tierId);
	};

	if (normalizedTiers.length === 0 || !hasAnyPricedContent) {
		return (
			<section className={`space-y-3 ${className}`} data-testid="treatment-3tier-comparison">
				<DenteEmptyState
					illustration="generic"
					testId="treatment-plan-empty-state"
					className="border-dashed w-full"
					title="План лечения ещё не составлен"
					description="Добавьте услуги из активного прейскуранта клиники или опишите клинические задачи выше, чтобы рассчитать три варианта сметы."
					actionLabel={onOpenCatalogPicker ? "Подобрать из прейскуранта" : undefined}
					onAction={onOpenCatalogPicker}
				/>
			</section>
		);
	}

	const renderTierCard = (
		variant: NormalizedThreeTierOption,
		testIdPrefix: string,
		options?: { readonly singlePlanMode?: boolean },
	) => {
		const isSingleMode = Boolean(options?.singlePlanMode);
		const isSelected = variant.tierId === activeOption?.tierId;
		const isHighlightMatch =
			highlightedTooth !== null && variant.highlightedTeeth.includes(highlightedTooth);
		const rawMonthlyKopecks = calculateInstallmentScheduleKopecks(
			toExactKopecks(variant.totalKopecks),
			installmentMonths,
		).monthlyPaymentKopecks;
		const monthlyKopecks = rublesToKopecks(Math.round(kopecksToRubles(rawMonthlyKopecks)));

		return (
			<article
				key={`${testIdPrefix}-${variant.tierId}`}
				data-testid={`${testIdPrefix}-${variant.tierId}`}
				onClick={() => handleSelectOption(variant)}
				className={`flex flex-col justify-between rounded-2xl border p-2.5 transition-colors bg-[var(--paper)] cursor-pointer ${
					isSelected
						? "border-[var(--primary)] bg-[var(--teal-surface)]"
						: isHighlightMatch
							? "border-[var(--primary)]/60"
							: "border-[var(--line)] hover:border-[var(--line-strong)]"
				}`}
			>
				<div className="flex flex-col flex-1 space-y-1 sm:space-y-1.5">
					<div className="flex items-start justify-between gap-2 lg:min-h-[60px]">
						<div className="min-w-0">
							<h4 className="text-sm sm:text-base font-semibold text-[var(--ink)] m-0">
								{isSingleMode ? (variant.stages[0]?.titleRu || variant.labelRu) : variant.labelRu}
							</h4>
							{variant.materialFocusRu && (
								<p className="text-xs text-[var(--ink-muted)] mt-0.5 m-0 leading-snug line-clamp-2">
									{variant.materialFocusRu}
								</p>
							)}
						</div>
						{isSingleMode ? (
							<DenteBadge tone="neutral">1 вариант</DenteBadge>
						) : variant.isRecommended ? (
							<DenteBadge tone="accent">Рекомендуемый</DenteBadge>
						) : null}
					</div>

					<div
						className="rounded-xl bg-[var(--paper-soft)] px-2.5 py-1.5 space-y-0.5"
						data-testid={`${testIdPrefix}-price-box`}
					>
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-xs text-[var(--ink-muted)]">
								{paymentMode === "discount" ? "При оплате сразу (-5%)" : "Итого по смете"}
							</span>
							<DenteMoney
								kopecks={
									paymentMode === "discount"
										? variant.discount5PayKopecks
										: variant.totalKopecks
								}
								size="md"
								className="text-base sm:text-lg font-bold text-[var(--ink)]"
							/>
						</div>

						{paymentMode === "installment" && (
							<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
								<span>Платёж в месяц ({installmentMonths} мес.)</span>
								<DenteMoney kopecks={monthlyKopecks} size="xs" />
							</div>
						)}

						{paymentMode === "staged" && (
							<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
								<span>Первый этап (30%)</span>
								<DenteMoney kopecks={variant.stagedStart30Kopecks} size="xs" />
							</div>
						)}

						{showNdflBreakdown && variant.ndfl13DeductionKopecks > 0 && (
							<div className="flex items-center justify-between gap-2 text-xs text-[var(--primary-text)] font-medium">
								<span>Вычет 13% НДФЛ</span>
								<DenteMoney
									kopecks={variant.ndfl13DeductionKopecks}
									size="xs"
									className="text-[var(--primary-text)]"
								/>
							</div>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1">
							<Calendar className="w-3.5 h-3.5 shrink-0" />
							{formatVisitsDurationRu(variant.visitCount, variant.durationLabelRu)}
						</span>
						<span className="inline-flex items-center gap-1">
							<ShieldCheck className="w-3.5 h-3.5 shrink-0" />
							{variant.warrantyLabelRu}
						</span>
					</div>

					<div className="space-y-0.5 border-t border-[var(--line)] pt-1 flex-1">
						{variant.stages.length === 0 ? (
							<p className="text-xs text-[var(--ink-muted)] m-0">
								В активном прейскуранте не найдены подходящие позиции для этого варианта.
							</p>
						) : (
							<>
								<div className={`${expandedDetails || isSingleMode ? "block" : "hidden lg:block"} space-y-1`}>
									{variant.stages.map((stage) => {
										const stageMatchesHighlight = stage.items.some(
											(item) =>
												(highlightedTooth !== null && item.toothNumber === highlightedTooth) ||
												(highlightedFindingId !== null &&
													item.sourceVisionFindingId === highlightedFindingId),
										);
										return (
											<div
												key={stage.stageOrder}
												className={`rounded-lg px-2 py-0.5 text-xs transition-colors ${
													stageMatchesHighlight
														? "bg-[var(--teal-surface)] text-[var(--ink)]"
														: "text-[var(--ink-2)]"
												}`}
											>
												<div className="flex items-center justify-between gap-2 font-medium">
													<span className="min-w-0 leading-snug">
														{formatCleanStageHeading(stage.stageOrder, stage.titleRu || stage.specialtyRu)}
													</span>
													<DenteMoney
														kopecks={stage.subtotalKopecks}
														size="xs"
														className="shrink-0"
													/>
												</div>

												{(expandedDetails || stageMatchesHighlight || isSingleMode) && (
													<ul className="mt-0.5 space-y-0.5 m-0 p-0 list-none border-t border-[var(--line)]/60 pt-0.5">
														{stage.items.map((item) => {
															const isItemHighlighted =
																(highlightedTooth !== null &&
																	item.toothNumber === highlightedTooth) ||
																(highlightedFindingId !== null &&
																	item.sourceVisionFindingId === highlightedFindingId);
															return (
																<li
																	key={item.key}
																	className={`flex items-start justify-between gap-2 rounded px-1.5 py-0.5 text-xs ${
																		isItemHighlighted
																			? "bg-[var(--paper)] font-medium text-[var(--ink)]"
																			: "text-[var(--ink-muted)]"
																	}`}
																>
																	<div className="flex flex-row flex-wrap items-baseline gap-1.5 min-w-0">
																		<span className="leading-snug break-words text-[var(--ink-2)]">
																			{item.title}
																		</span>
																		{item.toothNumber !== null &&
																			!item.title.includes(String(item.toothNumber)) && (
																			<span className="text-[11px] leading-tight text-[var(--accent-text)] font-semibold shrink-0">
																				Зуб {item.toothNumber}
																				{item.surfaces.length > 0
																					? ` · ${item.surfaces.join("")}`
																					: ""}
																			</span>
																		)}
																	</div>
																	<DenteMoney
																		kopecks={item.totalKopecks}
																		size="xs"
																		className="shrink-0"
																	/>
																</li>
															);
														})}
													</ul>
												)}
											</div>
										);
									})}
								</div>
							</>
						)}
					</div>
				</div>

				<div className="mt-auto pt-1 border-t border-[var(--line)] flex items-center gap-2">
					{variant.stages.length > 0 && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={(e) => {
								e.stopPropagation();
								setExpandedDetails((prev) => !prev);
							}}
							className="shrink-0 max-md:min-h-[44px] text-[var(--accent-text)]"
							leftIcon={
								expandedDetails ? (
									<ChevronUp className="w-4 h-4 shrink-0" />
								) : (
									<ChevronDown className="w-4 h-4 shrink-0" />
								)
							}
						>
							<span>{expandedDetails ? "Скрыть" : "Этапы лечения"}</span>
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						fullWidth
						onClick={(e) => {
							e.stopPropagation();
							handleSelectOption(variant);
						}}
						className={`flex-1 max-md:min-h-[44px] ${
							isSelected
								? "!bg-[var(--teal-soft)]/55 !text-[#115e59] !border-[#0f766e]/60 dark:!bg-[#0f766e]/35 dark:!text-[#99f6e4] dark:!border-[#5eead4]/70 font-semibold"
								: ""
						}`}
						data-testid={`select-tier-${variant.tierId}`}
						leftIcon={isSelected ? <Check className="w-4 h-4 shrink-0" /> : undefined}
					>
						<span>{isSelected ? "Выбран" : "Выбрать"}</span>
					</DenteButton>
				</div>
			</article>
		);
	};

	const hasExtraTools = Boolean(
		onOpenComparatorStudio || onOpenStagePaymentStudio || onOpenPriceValidatorStudio,
	);

	return (
		<section
			className={`space-y-1 ${className}`}
			data-testid="treatment-3tier-comparison"
		>
			{planAgeDays > 30 && (
				<div
					className="flex items-center gap-2.5 p-3 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-line,#fde68a)] text-[var(--warning-ink,#92400e)] text-xs font-medium"
					data-testid="comparison-expired-unblocked-badge"
				>
					<Clock size={15} className="text-[var(--warning,#d97706)] shrink-0" />
					<span>
						План составлен более 30 дней назад ({planAgeDays} дн.). Актуальная стоимость согласовывается с врачом без ограничений.
					</span>
				</div>
			)}

			{data &&
				(data.extractedTeeth.length > 0 ||
					data.visionReferences.length > 0 ||
					data.styleNoteRu) && (
					<div className="flex flex-wrap items-center justify-between gap-1.5">
						<div className="flex flex-wrap items-center gap-1.5">
							{data.extractedTeeth.map((tooth) => {
								const active = highlightedTooth === tooth;
								return (
									<DenteButton
										key={tooth}
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => handleToggleTooth(tooth)}
										className={`rounded-lg max-md:min-h-[44px] ${
											active
												? "!bg-[var(--teal-surface)] !text-[var(--accent-text)] font-semibold"
												: "bg-[var(--paper-soft)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
										}`}
									>
										Зуб {tooth}
									</DenteButton>
								);
							})}

							{data.visionReferences.map((ref, idx) => {
								const isRefActive =
									highlightedFindingId === ref.findingId ||
									(ref.toothNumber !== null && highlightedTooth === ref.toothNumber);
								return (
									<DenteButton
										key={`${ref.findingId}-${ref.toothNumber ?? idx}`}
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => {
											setHighlightedFindingId(
												highlightedFindingId === ref.findingId ? null : ref.findingId,
											);
											if (ref.toothNumber !== null) {
												onHighlightTooth?.(ref.toothNumber);
											}
										}}
										className={`rounded-full max-md:min-h-[44px] ${
											isRefActive
												? "!bg-[var(--teal-surface)] !text-[var(--accent-text)] !border-[var(--primary)]"
												: ""
										}`}
										leftIcon={<Eye className="w-3.5 h-3.5 shrink-0" />}
									>
										<span>
											{ref.toothNumber !== null ? `Снимок ${ref.toothNumber}: ` : "Снимок: "}
											{ref.findingLabelRu}
										</span>
									</DenteButton>
								);
							})}
						</div>

						{data.styleNoteRu && (
							<span className="text-xs text-[var(--ink-muted)]">{data.styleNoteRu}</span>
						)}
					</div>
				)}

			{/* Единый спокойный тулбар условий оплаты и вычета НДФЛ (на мобильных оплата/рассрочка — во вкладке «Рассрочка») */}
			<div
				className="hidden lg:flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 rounded-xl bg-[var(--paper-soft)]/70"
			>
				<div className="flex flex-wrap items-center gap-2 min-w-0">
					<DenteSegmented<PaymentDisplayMode>
						size="sm"
						value={paymentMode}
						onChange={setPaymentMode}
						ariaLabel="Режим расчёта оплаты"
						options={PAYMENT_MODE_OPTIONS}
					/>

					{paymentMode === "installment" && (
						<DenteSelect
							ariaLabel="Срок рассрочки"
							placeholder="Срок рассрочки"
							value={String(installmentMonths)}
							options={INSTALLMENT_TERM_OPTIONS}
							onChange={(val) => {
								const next = Number(val);
								if (next === 3 || next === 6 || next === 12 || next === 24) {
									setInstallmentMonths(next);
								}
							}}
							className="min-w-[104px]"
						/>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-1.5 shrink-0 relative">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setShowNdflBreakdown((prev) => !prev)}
						aria-pressed={showNdflBreakdown}
						leftIcon={showNdflBreakdown ? <Check className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" /> : undefined}
						className={
							showNdflBreakdown
								? "text-[var(--ink)] font-medium"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}
					>
						Вычет 13% НДФЛ
					</DenteButton>

					{activeOption && onCopyMessenger && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => handleCopy(activeOption)}
							data-testid="top-copy-messenger-btn"
							leftIcon={
								copiedTierId === activeOption.tierId ? (
									<Check className="w-3.5 h-3.5 text-[var(--accent-text)]" />
								) : (
									<Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
								)
							}
						>
							{copiedTierId === activeOption.tierId ? "Скопировано" : "В мессенджер"}
						</DenteButton>
					)}

					{activeOption && onSendTelegramFollowup && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isSendingTelegram}
							onClick={() => onSendTelegramFollowup(activeOption.tierId)}
							data-testid="top-send-telegram-followup-btn"
							leftIcon={<Send className="w-3.5 h-3.5 text-[var(--accent-text)]" />}
						>
							Отправить
						</DenteButton>
					)}

					{hasExtraTools && (
						<div className="relative">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setIsParamsOpen((prev) => !prev)}
								data-testid="tp-3tier-params-btn"
								leftIcon={<Settings className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
							>
								Параметры сметы
							</DenteButton>
							{isParamsOpen && (
								<div className="absolute right-0 top-full mt-1.5 z-50 flex flex-col gap-1 p-1.5 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-lg min-w-[220px]">
									{onOpenComparatorStudio && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsParamsOpen(false);
												onOpenComparatorStudio();
											}}
										>
											Студия сравнения планов
										</DenteButton>
									)}
									{onOpenStagePaymentStudio && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsParamsOpen(false);
												onOpenStagePaymentStudio();
											}}
										>
											График поэтапных оплат
										</DenteButton>
									)}
									{onOpenPriceValidatorStudio && (
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											className="!justify-start"
											onClick={() => {
												setIsParamsOpen(false);
												onOpenPriceValidatorStudio();
											}}
										>
											Проверка позиций прейскуранта
										</DenteButton>
									)}
								</div>
							)}
						</div>
					)}
				</div>
			</div>

			{/* Мобильный и планшетный (<1024px) Apple HIG Segmented Control: ровно 1 активная карточка + условия оплаты */}
			<div className="lg:hidden space-y-2">
				{!isSingleIdenticalPlan && (
					<div data-testid="treatment-3tier-segmented-control">
						<DenteSegmented
							size="sm"
							options={mobileTierOptions}
							value={selectedTierId}
							onChange={(nextId) => {
								const match = normalizedTiers.find((t) => t.tierId === nextId);
								if (match) handleSelectOption(match);
							}}
							fullWidth
							ariaLabel="Выбор варианта плана лечения"
						/>
					</div>
				)}
				<div
					className="space-y-1.5"
					data-testid="treatment-3tier-mobile-payment-controls"
				>
					<DenteSegmented<PaymentDisplayMode>
						size="sm"
						fullWidth
						value={paymentMode}
						onChange={setPaymentMode}
						ariaLabel="Режим расчёта оплаты"
						options={PAYMENT_MODE_OPTIONS}
					/>
					<div className="flex items-center justify-between gap-2">
						{paymentMode === "installment" ? (
							<div className="w-28 shrink-0">
								<DenteSelect
									ariaLabel="Срок рассрочки"
									placeholder="Срок"
									value={String(installmentMonths)}
									options={INSTALLMENT_TERM_OPTIONS}
									onChange={(val) => {
										const next = Number(val);
										if (next === 3 || next === 6 || next === 12 || next === 24) {
											setInstallmentMonths(next);
										}
									}}
								/>
							</div>
						) : (
							<span className="text-xs text-[var(--ink-muted)] pl-1">
								{paymentMode === "discount" ? "Скидка 5% при полной оплате" : "График оплаты этапами"}
							</span>
						)}
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setShowNdflBreakdown((prev) => !prev)}
							aria-pressed={showNdflBreakdown}
							data-testid="mobile-ndfl-toggle-btn"
							leftIcon={showNdflBreakdown ? <Check className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" /> : undefined}
							className={`max-md:min-h-[44px] shrink-0 ${
								showNdflBreakdown
									? "text-[var(--ink)] font-semibold"
									: "text-[var(--ink-muted)]"
							}`}
						>
							Вычет 13% НДФЛ
						</DenteButton>
					</div>
				</div>
				{mobileDisplayOption ? (
					renderTierCard(mobileDisplayOption, "tier-card-mobile", {
						singlePlanMode: isSingleIdenticalPlan,
					})
				) : (
					<div
						className="rounded-xl bg-[var(--paper-soft)] px-3 py-2.5 text-xs text-[var(--ink-muted)]"
						data-testid="three-tier-unselected-mobile"
					>
						Выберите вариант выше, чтобы посмотреть состав этапов и стоимость.
					</div>
				)}
			</div>

			{/* Десктоп: 3 варианта рядом либо честная 1 карточка при одном плане без tierPrices */}
			<div
				className={
					isSingleIdenticalPlan
						? "hidden lg:grid lg:grid-cols-1 max-w-2xl mx-auto gap-3 items-stretch"
						: normalizedTiers.length === 2
							? "hidden lg:grid lg:grid-cols-2 gap-3 items-stretch"
							: "hidden lg:grid lg:grid-cols-3 gap-3 items-stretch"
				}
				data-testid="three-tier-comparison-panel"
			>
				{singlePlanDisplayOption
					? renderTierCard(singlePlanDisplayOption, "tier-card", { singlePlanMode: true })
					: normalizedTiers.map((variant) => renderTierCard(variant, "tier-card"))}
			</div>

			{/* Десктопная панель утверждения выбранного тарифа (ровно 1 Primary CTA #0d9488) */}
			{activeOption && (onApproveAndSign || onPrintContract) && (
				<div className="hidden lg:flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
					<div className="flex items-center gap-3 text-xs">
						<span className="text-[var(--ink-muted)]">Выбран вариант «{activeOption.shortLabelRu}»:</span>
						<DenteMoney
							kopecks={
								paymentMode === "discount"
									? activeOption.discount5PayKopecks
									: activeOption.totalKopecks
							}
							size="md"
							className="text-base font-bold text-[var(--ink)]"
						/>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						{onPrintContract && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								onClick={() => onPrintContract(activeOption.tierId)}
								leftIcon={<Printer className="w-4 h-4 shrink-0" />}
							>
								Печать
							</DenteButton>
						)}
						{onApproveAndSign && (
							<DenteButton
								type="button"
								variant={primaryActionAllowed ? "primary" : "secondary"}
								size="md"
								onClick={() => onApproveAndSign(activeOption.tierId)}
								data-testid="approve-tier-btn"
								leftIcon={<PenTool className="w-4 h-4 shrink-0" />}
							>
								Утвердить план
							</DenteButton>
						)}
					</div>
				</div>
			)}

			{/* Мобильный Sticky Bottom Bar (Thumb Zone) */}
			{!hideMobileThumbBar && activeOption && onApproveAndSign && (
				<div
					className="lg:hidden sticky bottom-0 z-30 -mx-1 px-3 py-2.5 rounded-t-2xl bg-[var(--paper)] border-t border-[var(--line)] shadow-lg flex items-center justify-between gap-3"
					data-testid="treatment-mobile-floating-thumb-bar"
				>
					<div className="min-w-0">
						<div className="text-xs text-[var(--ink-muted)] truncate">
							{activeOption.shortLabelRu}
						</div>
						<DenteMoney
							kopecks={
								paymentMode === "discount"
									? activeOption.discount5PayKopecks
									: activeOption.totalKopecks
							}
							size="md"
							className="text-base font-bold text-[var(--accent-text)]"
						/>
					</div>
					<DenteButton
						type="button"
						variant="primary"
						size="lg"
						onClick={() => onApproveAndSign(activeOption.tierId)}
						className="min-h-[48px] shrink-0"
						data-testid="mobile-primary-sign-btn"
						leftIcon={<PenTool className="w-4 h-4 shrink-0" />}
					>
						Утвердить план
					</DenteButton>
				</div>
			)}

			{data && data.unmatchedRecommendations.length > 0 && (
				<div
					className="rounded-xl border border-[var(--warn-fg)]/25 bg-[var(--warn-bg)] px-3.5 py-2.5 text-xs text-[var(--warn-fg)] space-y-1"
					data-testid="three-tier-unmatched-warning"
				>
					<div className="flex items-center gap-1.5 font-semibold">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span>Не найдено в активном прейскуранте клиники:</span>
					</div>
					<ul className="m-0 pl-5 space-y-0.5">
						{data.unmatchedRecommendations.map((u, idx) => (
							<li key={`${u.intentKey}-${u.toothNumber ?? idx}`}>
								{u.recommendationRu}
								{u.toothNumber !== null ? ` (зуб ${u.toothNumber})` : ""} — {u.reasonRu}
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
};
