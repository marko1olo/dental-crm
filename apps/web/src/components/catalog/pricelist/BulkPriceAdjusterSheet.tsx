/**
 * BulkPriceAdjusterSheet.tsx — Выдвижная шторка массовой индексации цен (DenteDrawer)
 * Целочисленная копеечная математика с предпросмотром До/После и вызовом POST /api/pricelist/bulk-adjust.
 */

import React, { useMemo, useState } from "react";
import { generateUuidV7, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { ArrowRight } from "lucide-react";
import { parseJsonResponse } from "../../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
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
}

export function parseBulkAdjustInput(raw: string): number {
	return parseStrictFiniteNumber(raw) ?? 0;
}

/**
 * Клиентский предпросмотр копеечного пересчёта (идентичен серверному BigInt расчёту).
 */
export function computeBulkAdjustedClientKopecks(
	currentPriceKopecks: number,
	percentChange: number,
	fixedRubDelta: number,
	roundMode: BulkPriceRoundMode,
): number {
	const safeBase = Number.isFinite(currentPriceKopecks)
		? Math.max(0, Math.round(currentPriceKopecks))
		: 0;
	let nextKop = safeBase;

	if (Number.isFinite(percentChange) && percentChange !== 0) {
		const absBps = BigInt(Math.round(Math.abs(percentChange) * 100));
		const baseBig = BigInt(nextKop);
		const deltaBig = (baseBig * absBps + 5_000n) / 10_000n;
		const adjusted = percentChange >= 0 ? baseBig + deltaBig : baseBig - deltaBig;
		nextKop = adjusted > 0n ? Number(adjusted) : 0;
	}

	if (Number.isFinite(fixedRubDelta) && fixedRubDelta !== 0) {
		nextKop = Math.max(0, nextKop + rublesToKopecks(fixedRubDelta));
	}

	const stepKopecks =
		roundMode === "round_10"
			? 1_000
			: roundMode === "round_50"
				? 5_000
				: roundMode === "round_100"
					? 10_000
					: 0;

	if (stepKopecks > 0) {
		nextKop = Math.max(0, Math.round(nextKop / stepKopecks) * stepKopecks);
	}

	return nextKop;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

const PERCENT_PRESETS = [-10, -5, 5, 10, 15] as const;

export const BulkPriceAdjusterSheet: React.FC<BulkPriceAdjusterSheetProps> = ({
	open,
	onClose,
	allItems,
	visibleCategoryItems,
	selectedIds,
	activeCategory,
	onApplied,
}) => {
	const hasSelection = selectedIds.length > 0;
	const hasCategoryFilter = Boolean(activeCategory && activeCategory !== "all");

	const [scope, setScope] = useState<BulkAdjustScope>(hasSelection ? "selected" : hasCategoryFilter ? "category" : "all");
	const [percentInput, setPercentInput] = useState<string>("10");
	const [fixedRubInput, setFixedRubInput] = useState<string>("0");
	const [roundMode, setRoundMode] = useState<BulkPriceRoundMode>("round_50");
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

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

	const parsedPercentStrict = percentInput.trim() === "" ? 0 : parseStrictFiniteNumber(percentInput);
	const parsedFixedRubStrict = fixedRubInput.trim() === "" ? 0 : parseStrictFiniteNumber(fixedRubInput);
	const percentInputError =
		percentInput.trim() !== "" && parsedPercentStrict === null
			? "Укажите процент цифрами, например 10 или -5"
			: undefined;
	const fixedRubInputError =
		fixedRubInput.trim() !== "" && parsedFixedRubStrict === null
			? "Укажите сумму цифрами, например 500 или -250,50"
			: undefined;
	const parsedPercent = parsedPercentStrict ?? 0;
	const parsedFixedRub = parsedFixedRubStrict ?? 0;

	const previewRows = useMemo(() => {
		return targetItems.slice(0, 8).map((item) => {
			const afterKopecks = computeBulkAdjustedClientKopecks(
				item.priceKopecks,
				parsedPercent,
				parsedFixedRub,
				roundMode,
			);
			return {
				...item,
				afterKopecks,
				deltaKopecks: afterKopecks - item.priceKopecks,
			};
		});
	}, [targetItems, parsedPercent, parsedFixedRub, roundMode]);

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

	const handleSubmit = async () => {
		if (percentInputError || fixedRubInputError) {
			setSubmitError(percentInputError ?? fixedRubInputError ?? "Проверьте введённые значения");
			return;
		}
		setSubmitError(null);
		setIsSubmitting(true);
		try {
			const bodyPayload: Record<string, unknown> = {
				percentChange: parsedPercent,
				fixedKopecksChange: rublesToKopecks(parsedFixedRub),
				roundMode,
				dryRun: false,
			};
			if (effectiveScope === "selected" && hasSelection) {
				bodyPayload.serviceIds = [...selectedIds];
			} else if (effectiveScope === "category" && activeCategory && activeCategory !== "all") {
				bodyPayload.category = activeCategory;
			}

			const res = await fetch("/api/pricelist/bulk-adjust", {
				method: "POST",
				headers: {
					...getDenteAuthHeaders({ "Content-Type": "application/json" }),
					"Idempotency-Key": generateUuidV7(),
				},
				body: JSON.stringify(bodyPayload),
			});

			const data = await parseJsonResponse<Record<string, unknown>>(
				res,
				isPlainRecord,
				"Не удалось выполнить индексацию цен",
			);

			const updatedMap = new Map<string, number>();
			const rawItems = Array.isArray(data.items) ? data.items : [];
			for (const entry of rawItems) {
				if (!isPlainRecord(entry)) continue;
				const id = typeof entry.id === "string" ? entry.id : null;
				const kopecks =
					typeof entry.priceKopecks === "number" && Number.isFinite(entry.priceKopecks)
						? Math.round(entry.priceKopecks)
						: typeof entry.basePriceRub === "number" && Number.isFinite(entry.basePriceRub)
							? rublesToKopecks(entry.basePriceRub)
							: null;
				if (id && kopecks !== null) {
					updatedMap.set(id, kopecks);
				}
			}

			if (updatedMap.size === 0) {
				for (const item of targetItems) {
					updatedMap.set(
						item.id,
						computeBulkAdjustedClientKopecks(item.priceKopecks, parsedPercent, parsedFixedRub, roundMode),
					);
				}
			}

			await onApplied(updatedMap);
			const updatedCount = typeof data.updatedCount === "number" ? data.updatedCount : targetItems.length;
			showToast(`Цены обновлены для ${updatedCount} позиций`, "success");
			onClose();
		} catch (err) {
			const message = err instanceof Error ? err.message : "Ошибка сохранения новых цен";
			clientLogger.warn("BulkPriceAdjusterSheet submit failed", { message });
			setSubmitError(message);
		} finally {
			setIsSubmitting(false);
		}
	};

	const resetDraftAndClose = () => {
		setSubmitError(null);
		onClose();
	};

	return (
		<DenteDrawer
			open={open}
			onClose={resetDraftAndClose}
			title="Массовая индексация цен"
			subtitle="Массовый пересчёт прайса и предпросмотр"
			side="right"
			widthPx={440}
			testId="bulk-price-adjuster-sheet"
			footer={
				<>
					<DenteButton variant="secondary" size="md" type="button" onClick={resetDraftAndClose}>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						loading={isSubmitting}
						onClick={() => void handleSubmit()}
						data-testid="bulk-adjust-apply-btn"
					>
						Применить к {targetItems.length} позициям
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
							const active = parsedPercent === preset;
							return (
								<DenteButton
									key={preset}
									variant={active ? "secondary" : "ghost"}
									size="sm"
									type="button"
									className={active ? "border-[var(--primary)] text-[var(--primary)]" : ""}
									onClick={() => setPercentInput(String(preset))}
								>
									{preset > 0 ? `+${preset}%` : `${preset}%`}
								</DenteButton>
							);
						})}
					</div>
					<div className="grid grid-cols-2 gap-3 pt-1">
						<DenteInput
							label="Процент изменения, %"
							type="text"
							inputMode="decimal"
							value={percentInput}
							error={percentInputError}
							onChange={(e) => {
								setPercentInput(e.target.value);
								if (submitError) setSubmitError(null);
							}}
							data-testid="bulk-adjust-percent-input"
						/>
						<DenteInput
							label="Фиксированный сдвиг, ₽"
							type="text"
							inputMode="decimal"
							value={fixedRubInput}
							error={fixedRubInputError}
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
							{ value: "round_10", label: "До 10 ₽" },
							{ value: "round_50", label: "До 50 ₽" },
							{ value: "round_100", label: "До 100 ₽" },
						]}
						value={roundMode}
						onChange={setRoundMode}
					/>
				</div>

				{submitError && (
					<div className="p-3 rounded-xl border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)]">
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
								Нет позиций для пересчёта
							</div>
						) : (
							previewRows.map((row) => (
								<div key={row.id} className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
									<div className="min-w-0 flex-1">
										<div className="font-medium text-[var(--ink)] truncate">{row.title}</div>
										<div className="text-[11px] text-[var(--ink-muted)]">
											{row.code || `${Math.round(kopecksToRubles(row.priceKopecks))} ₽`}
										</div>
									</div>
									<div className="flex items-center gap-1.5 shrink-0">
										<DenteMoney kopecks={row.priceKopecks} size="xs" emphasize="muted" />
										<ArrowRight className="w-3 h-3 text-[var(--ink-muted)]" />
										<DenteMoney
											kopecks={row.afterKopecks}
											size="sm"
											emphasize={row.deltaKopecks > 0 ? "positive" : row.deltaKopecks < 0 ? "debt" : "default"}
										/>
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
