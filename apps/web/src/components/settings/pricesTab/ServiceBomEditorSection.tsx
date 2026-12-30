/**
 * ServiceBomEditorSection.tsx — Редактор техкарты расходных материалов для услуги прейскуранта.
 * Подключает fetchServiceBomApi и updateServiceBomApi (PUT /api/pricelist/:id/bom).
 */

import React, { useCallback, useEffect, useState } from "react";
import { Package, Plus, Save, Trash2 } from "lucide-react";
import {
	fetchServiceBomApi,
	updateServiceBomApi,
	type UpdateServiceBomItemInput,
} from "../../../services/pricelistApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput } from "../../ui";

interface BomDraftRow {
	readonly key: string;
	readonly inventoryItemId: string;
	readonly label: string;
	readonly quantity: string;
	readonly unit: string;
}

export interface ServiceBomEditorSectionProps {
	readonly serviceId: string;
}

export const ServiceBomEditorSection: React.FC<ServiceBomEditorSectionProps> = ({
	serviceId,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [rows, setRows] = useState<BomDraftRow[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [newItemId, setNewItemId] = useState("");
	const [newQuantity, setNewQuantity] = useState("1");
	const [newUnit, setNewUnit] = useState("шт");

	const loadBom = useCallback(
		async (signal?: AbortSignal) => {
			setIsLoading(true);
			setErrorText(null);
			try {
				const bom = await fetchServiceBomApi(serviceId, signal ? { signal } : undefined);
				if (signal?.aborted) return;
				if (bom && bom.items.length > 0) {
					setRows(
						bom.items.map((item, idx) => ({
							key: item.id || `${item.inventoryItemId}-${idx}`,
							inventoryItemId: item.inventoryItemId,
							label: item.materialName || item.inventoryItemId,
							quantity: String(item.quantity),
							unit: item.unit || "шт",
						})),
					);
				} else {
					setRows([]);
				}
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
		[serviceId],
	);

	useEffect(() => {
		if (!isExpanded) return;
		const controller = new AbortController();
		void loadBom(controller.signal);
		return () => controller.abort();
	}, [isExpanded, loadBom]);

	const handleAddRow = () => {
		const trimmedItem = newItemId.trim();
		const parsedQty = Number.parseFloat(newQuantity.replace(",", "."));
		if (!trimmedItem) {
			setErrorText("Укажите код или наименование материала со склада.");
			return;
		}
		if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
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
			},
		]);
		setNewItemId("");
		setNewQuantity("1");
	};

	const handleRemoveRow = (key: string) => {
		setRows((prev) => prev.filter((row) => row.key !== key));
	};

	const handleSaveBom = async () => {
		setIsSaving(true);
		setErrorText(null);
		try {
			const items: UpdateServiceBomItemInput[] = rows
				.map((row) => {
					const qty = Number.parseFloat(row.quantity.replace(",", "."));
					return {
						inventoryItemId: row.inventoryItemId.trim(),
						quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
						unit: row.unit.trim() || "шт",
					};
				})
				.filter((item) => item.inventoryItemId.length > 0);

			await updateServiceBomApi(serviceId, { items });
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
							{rows.map((row) => (
								<div
									key={row.key}
									className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs"
								>
									<span className="font-medium text-[var(--ink)] truncate flex-1 min-w-[120px]">
										{row.label}
									</span>
									<span className="text-[var(--muted)] font-mono shrink-0">
										{row.quantity} {row.unit}
									</span>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										aria-label="Удалить материал"
										leftIcon={<Trash2 size={13} />}
										onClick={() => handleRemoveRow(row.key)}
									/>
								</div>
							))}
						</div>
					)}

					<div className="flex flex-wrap items-end gap-2">
						<DenteInput
							label="Материал со склада"
							type="text"
							value={newItemId}
							onChange={(e) => setNewItemId(e.target.value)}
							placeholder="Код или ID материала"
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
							leftIcon={<Plus size={13} />}
						>
							Добавить
						</DenteButton>
					</div>

					{errorText && (
						<div
							className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300"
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
							leftIcon={<Save size={13} />}
						>
							<span>{isSaving ? "Сохраняем" : "Сохранить техкарту"}</span>
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
};
