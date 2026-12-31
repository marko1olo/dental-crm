/**
 * ServiceBomEditorSection.tsx — Редактор техкарты расходных материалов для услуги прейскуранта.
 * Подключает fetchServiceBomApi и updateServiceBomApi (PUT /api/pricelist/:id/bom).
 */

import React, { useCallback, useEffect, useState } from "react";
import { formatKopecksToRub, parseStrictFiniteNumber } from "@dental/shared";
import { Package, Plus, Save, Trash2 } from "lucide-react";
import {
	fetchServiceBomApi,
	updateServiceBomApi,
	type ServiceBomDetails,
	type UpdateServiceBomItemInput,
} from "../../../services/pricelistApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput } from "../../ui";

const EXACT_INTEGER_KOPECKS_RE = /^-?\d+$/;

export type BomExactCostStatus = "exact" | "unsafe_exact_rub" | "missing" | "invalid";

export interface FormattedBomExactCost {
	readonly status: BomExactCostStatus;
	readonly text: string | null;
}

export function formatBomExactKopecksDisplay(
	rawKopecks: string | null | undefined,
	isSafeExactRub?: boolean | undefined,
): FormattedBomExactCost {
	if (rawKopecks === null || rawKopecks === undefined) {
		return { status: "missing", text: null };
	}
	const trimmed = rawKopecks.trim();
	if (!trimmed) {
		return { status: "missing", text: null };
	}
	if (!EXACT_INTEGER_KOPECKS_RE.test(trimmed)) {
		return { status: "invalid", text: null };
	}
	return {
		status: isSafeExactRub === false ? "unsafe_exact_rub" : "exact",
		text: formatKopecksToRub(BigInt(trimmed)),
	};
}

interface BomDraftRow {
	readonly key: string;
	readonly inventoryItemId: string;
	readonly label: string;
	readonly quantity: string;
	readonly unit: string;
	readonly costKopecks?: string | undefined;
	readonly isSafeExactRub?: boolean | undefined;
	readonly isNewDraft?: boolean | undefined;
}

export interface ServiceBomEditorSectionProps {
	readonly serviceId: string;
	readonly defaultExpanded?: boolean | undefined;
}

export const ServiceBomEditorSection: React.FC<ServiceBomEditorSectionProps> = ({
	serviceId,
	defaultExpanded = false,
}) => {
	const [isExpanded, setIsExpanded] = useState(defaultExpanded);
	const [rows, setRows] = useState<BomDraftRow[]>([]);
	const [totalCostKopecks, setTotalCostKopecks] = useState<string | null>(null);
	const [isTotalSafeExactRub, setIsTotalSafeExactRub] = useState<boolean | undefined>(undefined);
	const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
	const [isLoading, setIsLoading] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [newItemId, setNewItemId] = useState("");
	const [newQuantity, setNewQuantity] = useState("1");
	const [newUnit, setNewUnit] = useState("шт");

	const hydrateFromBom = useCallback((bom: ServiceBomDetails) => {
		if (bom.items.length > 0) {
			setRows(
				bom.items.map((item, idx) => ({
					key: item.id || `${item.inventoryItemId}-${idx}`,
					inventoryItemId: item.inventoryItemId,
					label: item.materialName || item.inventoryItemId,
					quantity: String(item.quantity),
					unit: item.unit || "шт",
					costKopecks: item.costKopecks,
					isSafeExactRub: item.isSafeExactRub,
					isNewDraft: false,
				})),
			);
		} else {
			setRows([]);
		}
		setTotalCostKopecks(
			bom.totalMaterialsCostKopecks !== undefined ? bom.totalMaterialsCostKopecks : null,
		);
		setIsTotalSafeExactRub(bom.isSafeExactRub);
		setHasUnsavedChanges(false);
	}, []);

	const loadBom = useCallback(
		async (signal?: AbortSignal) => {
			setIsLoading(true);
			setErrorText(null);
			try {
				const bom = await fetchServiceBomApi(serviceId, signal ? { signal } : undefined);
				if (signal?.aborted) return;
				hydrateFromBom(bom);
			} catch (err: unknown) {
				if (signal?.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[ServiceBomEditorSection] Failed to load BOM", err, {
					module: "ServiceBomEditorSection",
					serviceId,
				});
				setErrorText(
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить техкарту материалов. Повторите попытку.",
				);
			} finally {
				if (!signal?.aborted) {
					setIsLoading(false);
				}
			}
		},
		[hydrateFromBom, serviceId],
	);

	useEffect(() => {
		if (!isExpanded) return;
		const controller = new AbortController();
		void loadBom(controller.signal);
		return () => controller.abort();
	}, [isExpanded, loadBom]);

	const handleAddRow = () => {
		const trimmedItem = newItemId.trim();
		const parsedQty = parseStrictFiniteNumber(newQuantity);
		if (!trimmedItem) {
			setErrorText("Укажите код или наименование материала со склада.");
			return;
		}
		if (parsedQty === null || parsedQty <= 0) {
			setErrorText("Количество материала должно быть больше нуля.");
			return;
		}
		setErrorText(null);
		setRows((prev) => [
			...prev,
			{
				key: `${trimmedItem}-${Date.now()}`,
				inventoryItemId: trimmedItem,
				label: trimmedItem,
				quantity: String(parsedQty),
				unit: newUnit.trim() || "шт",
				isNewDraft: true,
			},
		]);
		setHasUnsavedChanges(true);
		setNewItemId("");
		setNewQuantity("1");
	};

	const handleRemoveRow = (key: string) => {
		setRows((prev) => prev.filter((row) => row.key !== key));
		setHasUnsavedChanges(true);
	};

	const handleSaveBom = async () => {
		if (isSaving) return;
		setErrorText(null);
		const items: UpdateServiceBomItemInput[] = [];
		for (const row of rows) {
			const inventoryItemId = row.inventoryItemId.trim();
			if (!inventoryItemId) continue;
			const qty = parseStrictFiniteNumber(row.quantity);
			if (qty === null || qty <= 0) {
				setErrorText(`Проверьте количество для позиции «${row.label}»: нужно число больше нуля.`);
				return;
			}
			items.push({
				inventoryItemId,
				quantity: qty,
				unit: row.unit.trim() || "шт",
			});
		}

		setIsSaving(true);
		try {
			const savedBom = await updateServiceBomApi(serviceId, { items });
			hydrateFromBom(savedBom);
			showToast("Техкарта материалов сохранена", "success");
		} catch (err: unknown) {
			clientLogger.warn("[ServiceBomEditorSection] Failed to save BOM", err, {
				module: "ServiceBomEditorSection",
				serviceId,
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить техкарту материалов. Повторите попытку.";
			setErrorText(msg);
			showToast(msg, "error");
		} finally {
			setIsSaving(false);
		}
	};

	const totalDisplay = formatBomExactKopecksDisplay(totalCostKopecks, isTotalSafeExactRub);
	const hasUnsafeRow = rows.some((row) => row.isSafeExactRub === false);
	const hasUnsafeExactSum = !hasUnsavedChanges && (isTotalSafeExactRub === false || hasUnsafeRow);
	const showTotalSummary =
		!isLoading && (rows.length > 0 || (totalCostKopecks !== null && totalCostKopecks !== "0"));

	return (
		<div
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5"
			data-testid="service-bom-editor-section"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]">
					<Package size={14} className="text-[var(--teal-text)] shrink-0" />
					<span>Техкарта расходных материалов</span>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					data-testid="btn-toggle-service-bom"
				>
					{isExpanded ? "Скрыть" : "Настроить"}
				</DenteButton>
			</div>

			{isExpanded && (
				<div className="space-y-2.5">
					{isLoading ? (
						<p className="m-0 text-xs text-[var(--muted)]">Загружаем состав техкарты</p>
					) : rows.length === 0 ? (
						<p className="m-0 text-xs text-[var(--muted)]">
							Расходники для этой услуги пока не указаны. Добавьте позиции ниже для автоматического списания со склада.
						</p>
					) : (
						<div className="space-y-1.5">
							{rows.map((row) => {
								const rowCost = formatBomExactKopecksDisplay(
									row.costKopecks,
									row.isSafeExactRub,
								);
								return (
									<div
										key={row.key}
										className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs"
									>
										<span className="font-medium text-[var(--ink)] truncate flex-1 min-w-[120px]">
											{row.label}
										</span>
										<span className="text-[var(--muted)] font-sans tabular-nums shrink-0">
											{row.quantity} {row.unit}
										</span>
										{rowCost.status === "exact" || rowCost.status === "unsafe_exact_rub" ? (
											<span
												className="dente-money font-sans tabular-nums text-right text-[var(--ink)] shrink-0"
												data-testid={`bom-row-cost-${row.inventoryItemId}`}
											>
												{rowCost.text}
											</span>
										) : rowCost.status === "invalid" ? (
											<span
												className="text-[var(--bad-fg)] shrink-0"
												data-testid={`bom-row-cost-invalid-${row.inventoryItemId}`}
											>
												Некорректная сумма
											</span>
										) : (
											<span
												className="text-[var(--muted)] shrink-0"
												data-testid={`bom-row-cost-missing-${row.inventoryItemId}`}
											>
												{row.isNewDraft ? "После сохранения" : "—"}
											</span>
										)}
										{rowCost.status === "unsafe_exact_rub" && (
											<span
												className="rounded-md border border-[var(--line)] bg-[var(--paper-soft)] px-1.5 py-0.5 text-[11px] text-[var(--warn-fg)] shrink-0"
												data-testid={`bom-row-exact-badge-${row.inventoryItemId}`}
												title="Сумма превышает обычный предел расчёта и выведена точно без округления"
											>
												Точная сумма
											</span>
										)}
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											aria-label="Удалить материал"
											leftIcon={<Trash2 size={13} className="text-current shrink-0" />}
											onClick={() => handleRemoveRow(row.key)}
										/>
									</div>
								);
							})}
						</div>
					)}

					{showTotalSummary && (
						<div
							className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 text-xs"
							data-testid="bom-total-summary"
						>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<span className="font-medium text-[var(--muted)]">
									Себестоимость материалов
								</span>
								{hasUnsavedChanges ? (
									<span
										className="text-[var(--muted)]"
										data-testid="bom-total-cost-pending"
									>
										Обновится после сохранения
									</span>
								) : totalDisplay.status === "exact" ||
								  totalDisplay.status === "unsafe_exact_rub" ? (
									<span
										className="dente-money font-sans tabular-nums text-right font-semibold text-[var(--ink)]"
										data-testid="bom-total-cost"
									>
										{totalDisplay.text}
									</span>
								) : totalDisplay.status === "invalid" ? (
									<span
										className="font-medium text-[var(--bad-fg)]"
										data-testid="bom-total-cost-invalid"
									>
										Не удалось прочитать сумму
									</span>
								) : (
									<span
										className="text-[var(--muted)]"
										data-testid="bom-total-cost-missing"
									>
										Не указана
									</span>
								)}
							</div>
							{hasUnsafeExactSum && (
								<p
									className="m-0 mt-1 text-[11px] text-[var(--warn-fg)]"
									data-testid="bom-exact-rub-warning"
								>
									Сумма превышает обычный предел расчёта в рублях — показана точно по данным склада.
								</p>
							)}
						</div>
					)}

					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label="Материал со склада"
							type="text"
							value={newItemId}
							onChange={(e) => setNewItemId(e.target.value)}
							placeholder="Код материала со склада"
							containerClassName="flex-1 min-w-[140px]"
							className="h-8 text-xs"
							data-testid="input-bom-item-id"
						/>
						<DenteInput
							label="Кол-во"
							type="text"
							inputMode="decimal"
							value={newQuantity}
							onChange={(e) => setNewQuantity(e.target.value)}
							containerClassName="w-20"
							className="h-8 text-xs"
							data-testid="input-bom-quantity"
						/>
						<DenteInput
							label="Ед."
							type="text"
							value={newUnit}
							onChange={(e) => setNewUnit(e.target.value)}
							containerClassName="w-20"
							className="h-8 text-xs"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleAddRow}
							data-testid="btn-add-bom-row"
							leftIcon={<Plus size={13} className="text-current shrink-0" />}
						>
							Добавить
						</DenteButton>
					</div>

					{errorText && (
						<div
							className="rounded-lg border border-[var(--bad-line)] bg-[var(--bad-bg)] px-2.5 py-1.5 text-xs text-[var(--bad-fg)]"
							role="alert"
						>
							{errorText}
						</div>
					)}

					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							disabled={isSaving}
							onClick={() => {
								void handleSaveBom();
							}}
							data-testid="btn-save-service-bom"
							leftIcon={<Save size={13} className="text-current shrink-0" />}
						>
							<span>{isSaving ? "Сохраняем" : "Сохранить техкарту"}</span>
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
};
