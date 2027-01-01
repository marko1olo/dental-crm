/**
 * BulkPriceAdjusterSheet.tsx — Выдвижная шторка массовой индексации цен (DenteDrawer)
 * Целочисленная BigInt half-up математика с предпросмотром До/После и вызовом bulkAdjustPricelistApi.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
	basisPointsFromPercent,
	rublesToKopecks,
	type WorldCurrencyCode,
} from "@dental/shared";
import { ArrowRight } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
} from "../../../i18n/formatDisplayMoney";
import { countLabel } from "../../../lib/russianPlural";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	bulkAdjustPricelistApi,
	type BulkPriceAdjustRequest,
	type BulkPriceAdjustResponse,
} from "../../../services/pricelistApi";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteDrawer } from "../../ui/DenteDrawer";
import { DenteInput } from "../../ui/DenteInput";
import { DenteMoney } from "../../ui/DenteMoney";
import { DenteSegmented } from "../../ui/DenteSegmented";

export type BulkPriceRoundMode = "none" | "round_10" | "round_50" | "round_100";
export type BulkAdjustScope = "selected" | "category" | "all";

export interface BulkAdjustCandidateItem {
	readonly id: string;
	readonly code: string;
	readonly title: string;
	readonly category: string;
	readonly priceKopecks: number;
}

export interface BulkPriceAdjusterSheetProps {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly allItems: readonly BulkAdjustCandidateItem[];
	readonly visibleCategoryItems: readonly BulkAdjustCandidateItem[];
	readonly selectedIds: readonly string[];
	readonly activeCategory?: string | undefined;
	readonly onApplied: (updatedMap: ReadonlyMap<string, number>) => Promise<void> | void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const MAX_SAFE_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_ABS_PERCENT_CHANGE = 1_000;
const MIN_SERVER_PERCENT_CHANGE = -90;
const MAX_SERVER_PERCENT_CHANGE = 500;
const MAX_ABS_FIXED_KOPECKS = 100_000_000;
const PERCENT_PRESETS = [-10, -5, 5, 10, 15] as const;

export function parseBulkAdjustInput(raw: string): number {
	return parseStrictFiniteNumber(raw) ?? 0;
}

/**
 * Клиентский предпросмотр копеечного пересчёта (паритет с серверным BigInt half-up движком).
 */
export function computeBulkAdjustedClientKopecks(
	currentPriceKopecks: number,
	percentChange: number,
	fixedRubDelta: number,
	roundMode: BulkPriceRoundMode,
): number {
	if (!Number.isFinite(currentPriceKopecks)) {
		return 0;
	}
	const roundedBase = Math.round(currentPriceKopecks);
	if (!Number.isSafeInteger(roundedBase)) {
		throw new RangeError("Исходная цена в копейках превышает безопасный диапазон целых чисел.");
	}
	let adjusted = roundedBase > 0 ? BigInt(roundedBase) : 0n;

	if (Number.isFinite(percentChange)) {
		if (
			percentChange > MAX_ABS_PERCENT_CHANGE ||
			percentChange < -MAX_ABS_PERCENT_CHANGE
		) {
			throw new RangeError(
				`Процент изменения цены должен быть в диапазоне от -${MAX_ABS_PERCENT_CHANGE}% до ${MAX_ABS_PERCENT_CHANGE}%.`,
			);
		}
		if (percentChange <= -100) {
			adjusted = 0n;
		} else if (percentChange !== 0) {
			const absBps = BigInt(basisPointsFromPercent(Math.abs(percentChange)));
			const deltaBig = (adjusted * absBps + 5_000n) / 10_000n;
			adjusted =
				percentChange >= 0
					? adjusted + deltaBig
					: adjusted > deltaBig
						? adjusted - deltaBig
						: 0n;
		}
	}

	if (Number.isFinite(fixedRubDelta) && fixedRubDelta !== 0) {
		const fixedKopecks = rublesToKopecks(fixedRubDelta);
		if (!Number.isSafeInteger(fixedKopecks)) {
			throw new RangeError("Фиксированная корректировка превышает безопасный диапазон целых чисел.");
		}
		const next = adjusted + BigInt(fixedKopecks);
		adjusted = next > 0n ? next : 0n;
	}

	const stepBig =
		roundMode === "round_10"
			? 1_000n
			: roundMode === "round_50"
				? 5_000n
				: roundMode === "round_100"
					? 10_000n
					: 0n;

	if (stepBig > 0n && adjusted > 0n) {
		adjusted = ((adjusted + stepBig / 2n) / stepBig) * stepBig;
	}

	if (adjusted > MAX_SAFE_KOPECKS) {
		throw new RangeError("Рассчитанная цена в копейках превышает безопасный диапазон целых чисел.");
	}

	return Number(adjusted);
}

export interface BulkAdjustValidationResult {
	readonly percent: number | null;
	readonly fixedRub: number | null;
	readonly percentError?: string | undefined;
	readonly fixedRubError?: string | undefined;
}

export function validateBulkAdjustInputs(
	percentInput: string,
	fixedRubInput: string,
	currencyCode?: WorldCurrencyCode | undefined,
): BulkAdjustValidationResult {
	const trimmedPercent = percentInput.trim();
	const parsedPercentStrict =
		trimmedPercent === "" ? 0 : parseStrictFiniteNumber(percentInput);
	let percentError: string | undefined;
	if (trimmedPercent !== "" && parsedPercentStrict === null) {
		percentError = "Укажите процент цифрами, например 10 или -5";
	} else if (
		parsedPercentStrict !== null &&
		(parsedPercentStrict < MIN_SERVER_PERCENT_CHANGE ||
			parsedPercentStrict > MAX_SERVER_PERCENT_CHANGE)
	) {
		percentError = `Укажите процент от ${MIN_SERVER_PERCENT_CHANGE} до ${MAX_SERVER_PERCENT_CHANGE}`;
	}

	const trimmedFixed = fixedRubInput.trim();
	const parsedFixedStrict =
		trimmedFixed === "" ? 0 : parseStrictFiniteNumber(fixedRubInput);
	let fixedRubError: string | undefined;
	if (trimmedFixed !== "" && parsedFixedStrict === null) {
		fixedRubError = "Укажите сумму цифрами, например 500 или -250,50";
	} else if (parsedFixedStrict !== null) {
		const fixedKop = rublesToKopecks(parsedFixedStrict);
		if (!Number.isSafeInteger(fixedKop) || Math.abs(fixedKop) > MAX_ABS_FIXED_KOPECKS) {
			const minLabel = formatMajorDisplayMoney(-1_000_000, {
				currencyCode,
				trimWholeFraction: true,
			}).replace(/\u00a0/g, " ");
			const maxLabel = formatMajorDisplayMoney(1_000_000, {
				currencyCode,
				trimWholeFraction: true,
			}).replace(/\u00a0/g, " ");
			fixedRubError = `Укажите сумму от ${minLabel} до ${maxLabel}`;
		}
	}

	return {
		percent: percentError ? null : parsedPercentStrict,
		fixedRub: fixedRubError ? null : parsedFixedStrict,
		...(percentError ? { percentError } : {}),
		...(fixedRubError ? { fixedRubError } : {}),
	};
}

export interface BulkAdjustServerOutcome {
	readonly kind: "updated" | "empty" | "incomplete";
	readonly updatedCount: number;
	readonly updatedMap: Map<string, number>;
}

/**
 * Разбирает ответ сервера без локальной фабрикации цен при пустом или неполном ответе.
 */
export function resolveBulkAdjustResponseOutcome(
	data: BulkPriceAdjustResponse,
): BulkAdjustServerOutcome {
	const updatedMap = new Map<string, number>();
	for (const entry of data.items) {
		const rawPriceKop =
			typeof entry.priceKopecks === "number"
				? entry.priceKopecks
				: typeof entry.priceKopecks === "string" && entry.priceKopecks.trim() !== ""
					? Number(entry.priceKopecks)
					: undefined;
		const kopecks =
			rawPriceKop !== undefined && Number.isFinite(rawPriceKop)
				? Math.round(rawPriceKop)
				: entry.basePriceRub !== undefined && Number.isFinite(entry.basePriceRub)
					? rublesToKopecks(entry.basePriceRub)
					: null;
		if (entry.id && kopecks !== null && Number.isSafeInteger(kopecks)) {
			updatedMap.set(entry.id, kopecks);
		}
	}

	if (data.updatedCount === 0) {
		return { kind: "empty", updatedCount: 0, updatedMap: new Map() };
	}
	if (updatedMap.size === 0) {
		return { kind: "incomplete", updatedCount: data.updatedCount, updatedMap };
	}
	return { kind: "updated", updatedCount: data.updatedCount, updatedMap };
}

export const BulkPriceAdjusterSheet: React.FC<BulkPriceAdjusterSheetProps> = ({
	open,
	onClose,
	allItems,
	visibleCategoryItems,
	selectedIds,
	activeCategory,
	onApplied,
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
	const formatRoundLabel = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
			trimWholeFraction: true,
		});
	const hasSelection = selectedIds.length > 0;
	const hasCategoryFilter = Boolean(activeCategory && activeCategory !== "all");
	const initialScope: BulkAdjustScope = hasSelection
		? "selected"
		: hasCategoryFilter
			? "category"
			: "all";
	const initialScopeRef = useRef<BulkAdjustScope>(initialScope);
	initialScopeRef.current = initialScope;

	const [scope, setScope] = useState<BulkAdjustScope>(initialScope);
	const [percentInput, setPercentInput] = useState<string>("10");
	const [fixedRubInput, setFixedRubInput] = useState<string>("0");
	const [roundMode, setRoundMode] = useState<BulkPriceRoundMode>("round_50");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);
	const wasOpenRef = useRef(open);

	const resetDraft = () => {
		setScope(initialScopeRef.current);
		setPercentInput("10");
		setFixedRubInput("0");
		setRoundMode("round_50");
		setSubmitError(null);
	};

	useEffect(() => {
		if (open && !wasOpenRef.current) {
			resetDraft();
		}
		wasOpenRef.current = open;
	}, [open]);

	const effectiveScope: BulkAdjustScope =
		scope === "selected" && !hasSelection
			? hasCategoryFilter
				? "category"
				: "all"
			: scope === "category" && !hasCategoryFilter
				? "all"
				: scope;

	const targetItems = useMemo(() => {
		if (effectiveScope === "selected" && hasSelection) {
			const idSet = new Set(selectedIds);
			return allItems.filter((item) => idSet.has(item.id));
		}
		if (effectiveScope === "category" && hasCategoryFilter) {
			return visibleCategoryItems;
		}
		return allItems;
	}, [effectiveScope, hasSelection, selectedIds, allItems, hasCategoryFilter, visibleCategoryItems]);

	const validation = useMemo(
		() => validateBulkAdjustInputs(percentInput, fixedRubInput, effectiveCurrency),
		[percentInput, fixedRubInput, effectiveCurrency],
	);
	const hasInputError = Boolean(validation.percentError || validation.fixedRubError);

	const previewRows = useMemo(() => {
		return targetItems.slice(0, 8).map((item): BulkAdjustCandidateItem & {
			readonly afterKopecks: number | null;
			readonly deltaKopecks: number | null;
		} => {
			if (hasInputError || validation.percent === null || validation.fixedRub === null) {
				return {
					...item,
					afterKopecks: null,
					deltaKopecks: null,
				};
			}
			const afterKopecks = computeBulkAdjustedClientKopecks(
				item.priceKopecks,
				validation.percent,
				validation.fixedRub,
				roundMode,
			);
			return {
				...item,
				afterKopecks,
				deltaKopecks: afterKopecks - item.priceKopecks,
			};
		});
	}, [targetItems, hasInputError, validation.percent, validation.fixedRub, roundMode]);

	const scopeOptions = useMemo(() => {
		const opts: Array<{ value: BulkAdjustScope; label: string }> = [];
		if (hasSelection) {
			opts.push({ value: "selected", label: `Выбранные (${selectedIds.length})` });
		}
		if (hasCategoryFilter) {
			opts.push({ value: "category", label: `Категория (${visibleCategoryItems.length})` });
		}
		opts.push({ value: "all", label: `Весь прайс (${allItems.length})` });
		return opts;
	}, [hasSelection, selectedIds.length, hasCategoryFilter, visibleCategoryItems.length, allItems.length]);

	const resetDraftAndClose = () => {
		resetDraft();
		onClose();
	};

	const handleSubmit = async () => {
		if (hasInputError || validation.percent === null || validation.fixedRub === null) {
			setSubmitError(
				validation.percentError ?? validation.fixedRubError ?? "Проверьте введённые значения",
			);
			return;
		}
		if (targetItems.length === 0) {
			setSubmitError("Нет позиций для пересчёта — выберите услуги или измените фильтр.");
			return;
		}
		const fixedKopecksChange = rublesToKopecks(validation.fixedRub);
		if (validation.percent === 0 && fixedKopecksChange === 0 && roundMode === "none") {
			setSubmitError("Укажите процент, фиксированный сдвиг или правило округления.");
			return;
		}

		setSubmitError(null);
		setIsSubmitting(true);
		try {
			const payload: BulkPriceAdjustRequest = {
				percentChange: validation.percent,
				fixedKopecksChange,
				roundMode,
				dryRun: false,
				...(effectiveScope === "selected" && hasSelection
					? { serviceIds: [...selectedIds] }
					: effectiveScope === "category" && activeCategory && activeCategory !== "all"
						? { category: activeCategory }
						: {}),
			};

			const data = await bulkAdjustPricelistApi(payload);
			const outcome = resolveBulkAdjustResponseOutcome(data);

			if (outcome.kind === "empty") {
				const msg = "Ни одна позиция не обновилась — проверьте фильтр или список услуг.";
				setSubmitError(msg);
				showToast(msg, "warning");
				return;
			}
			if (outcome.kind === "incomplete") {
				clientLogger.warn("BulkPriceAdjusterSheet received updatedCount without item prices", {
					updatedCount: outcome.updatedCount,
				});
				const msg = "Не удалось применить индексацию: сервер не вернул обновлённые цены.";
				setSubmitError(msg);
				showToast(msg, "warning");
				return;
			}

			await onApplied(outcome.updatedMap);
			showToast(
				`Цены обновлены для ${countLabel(outcome.updatedCount, "позиции", "позиций", "позиций")}`,
				"success",
			);
			resetDraft();
			onClose();
		} catch (err) {
			const message = err instanceof Error ? err.message : "Ошибка сохранения новых цен";
			clientLogger.warn("BulkPriceAdjusterSheet submit failed", { message });
			setSubmitError(message);
		} finally {
			setIsSubmitting(false);
		}
	};

	const applyButtonLabel = `Применить к ${countLabel(targetItems.length, "позиции", "позициям", "позициям")}`;

	return (
		<DenteDrawer
			open={open}
			onClose={resetDraftAndClose}
			title="Массовая индексация цен"
			subtitle="Предпросмотр новых цен перед сохранением"
			side="right"
			widthPx={440}
			testId="bulk-price-adjuster-sheet"
					footer={
				<>
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						className="max-md:w-full"
						onClick={resetDraftAndClose}
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						className="max-md:w-full"
						loading={isSubmitting}
						onClick={() => void handleSubmit()}
						data-testid="bulk-adjust-apply-btn"
					>
						{applyButtonLabel}
					</DenteButton>
				</>
			}
		>
			<div className="space-y-5">
				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Область изменения</span>
					<DenteSegmented
						size="sm"
						fullWidth
						ariaLabel="Область индексации цен"
						options={scopeOptions}
						value={effectiveScope}
						onChange={setScope}
					/>
				</div>

				<div className="space-y-2">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Быстрая корректировка, %</span>
					<div className="flex flex-wrap gap-1.5">
						{PERCENT_PRESETS.map((preset) => {
							const active =
								!validation.percentError &&
								percentInput.trim() !== "" &&
								validation.percent === preset;
							return (
								<DenteButton
									key={preset}
									variant={active ? "secondary" : "ghost"}
									size="sm"
									type="button"
									className={active ? "border-[var(--primary)] text-[var(--primary-text)]" : ""}
									onClick={() => {
										setPercentInput(String(preset));
										if (submitError) setSubmitError(null);
									}}
								>
									{preset > 0 ? `+${preset}%` : `${preset}%`}
								</DenteButton>
							);
						})}
					</div>
					<div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 pt-1">
						<DenteInput
							label="Процент изменения, %"
							type="text"
							inputMode="decimal"
							value={percentInput}
							error={validation.percentError}
							onChange={(e) => {
								setPercentInput(e.target.value);
								if (submitError) setSubmitError(null);
							}}
							data-testid="bulk-adjust-percent-input"
						/>
						<DenteInput
							label={`Фиксированный сдвиг, ${inputMeta.symbol}`}
							type="text"
							inputMode={inputMeta.inputMode}
							placeholder={inputMeta.placeholder}
							value={fixedRubInput}
							error={validation.fixedRubError}
							onChange={(e) => {
								setFixedRubInput(e.target.value);
								if (submitError) setSubmitError(null);
							}}
							data-testid="bulk-adjust-fixed-rub-input"
						/>
					</div>
				</div>

				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">Округление итога</span>
					<DenteSegmented<BulkPriceRoundMode>
						size="sm"
						fullWidth
						ariaLabel="Правило округления цен"
						options={[
							{ value: "none", label: "Точно" },
							{ value: "round_10", label: `До ${formatRoundLabel(10)}` },
							{ value: "round_50", label: `До ${formatRoundLabel(50)}` },
							{ value: "round_100", label: `До ${formatRoundLabel(100)}` },
						]}
						value={roundMode}
						onChange={setRoundMode}
					/>
				</div>

				{submitError && (
					<div
						className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)]"
						role="alert"
						data-testid="bulk-adjust-submit-error"
					>
						{submitError}
					</div>
				)}

				<div className="space-y-2">
					<div className="flex items-center justify-between text-xs">
						<span className="font-medium text-[var(--ink)]">Предпросмотр До / После</span>
						<DenteBadge tone="neutral">
							Показано {previewRows.length} из {targetItems.length}
						</DenteBadge>
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] divide-y divide-[var(--line)] overflow-hidden">
						{previewRows.length === 0 ? (
							<div className="p-4 text-center text-xs text-[var(--ink-muted)]">
								Нет позиций для пересчёта — выберите услуги или измените фильтр
							</div>
						) : (
							previewRows.map((row) => (
								<div key={row.id} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
									<div className="min-w-0 flex-1">
										<div className="font-medium text-[var(--ink)] break-words leading-snug">{row.title}</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{row.code ||
												formatMinorDisplayMoney(row.priceKopecks, {
													currencyCode: effectiveCurrency,
													...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
													trimWholeFraction: true,
												})}
										</div>
									</div>
									<div className="flex items-center gap-1.5 shrink-0">
										<DenteMoney
											kopecks={row.priceKopecks}
											currencyCode={effectiveCurrency}
											locale={effectiveLocale}
											size="xs"
											emphasize="muted"
										/>
										<ArrowRight className="w-3 h-3 text-[var(--ink-muted)]" />
										{row.afterKopecks === null || row.deltaKopecks === null ? (
											<span
												className="font-mono text-sm font-semibold text-[var(--ink-muted)]"
												data-testid="bulk-adjust-preview-invalid"
											>
												—
											</span>
										) : (
											<DenteMoney
												kopecks={row.afterKopecks}
												currencyCode={effectiveCurrency}
												locale={effectiveLocale}
												size="sm"
												emphasize={
													row.deltaKopecks > 0
														? "positive"
														: row.deltaKopecks < 0
															? "debt"
															: "default"
												}
											/>
										)}
									</div>
								</div>
							))
						)}
					</div>
				</div>
			</div>
		</DenteDrawer>
	);
};
