/**
 * apps/web/src/components/inventory/ServiceConsumableNormsDrawer.tsx
 *
 * Панель прямых норм расхода по коду услуги (treatment_consumables) и ручного
 * тестового/рутинного списания по техкарте.
 * Работает поверх канонических роутов:
 *   - GET    /api/treatment-consumables
 *   - POST   /api/treatment-consumables
 *   - DELETE /api/treatment-consumables/:id
 *   - POST   /api/treatment-consumables/apply-deduction
 * Не затрагивает stop-zone MaterialBomsSettingsPanel / bomModules/*.
 */

import { generateUuidV7 } from "@dental/shared";
import { AlertTriangle, PackageMinus, Plus, RefreshCw, Trash2 } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { emitClinicEvent } from "../../lib/clinicEventBus.js";
import { denteQueryClient } from "../../lib/queryClient.js";
import { useAppStore } from "../../store/appStore.js";
import {
	applyTreatmentConsumablesDeductionApi,
	createTreatmentConsumableLinkApi,
	deleteTreatmentConsumableLinkApi,
	fetchTreatmentConsumableLinksApi,
	type TreatmentConsumableLinkRow,
} from "../../services/inventoryApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing.js";
import { showToast } from "../GlobalToast.js";
import { DenteButton, DenteEmptyState, DenteInput, DenteSelect } from "../ui/index.js";
import type { InventoryItem } from "./useInventoryLogic.js";

export interface ServiceCatalogOptionInput {
	readonly id?: string | undefined;
	readonly code?: string | undefined;
	readonly title?: string | undefined;
	readonly name?: string | undefined;
}

export interface ServiceConsumableNormsDrawerProps {
	readonly inventoryItems: readonly InventoryItem[];
	readonly serviceCatalogItems?: readonly ServiceCatalogOptionInput[] | undefined;
	readonly onRulesUpdated?: (() => void) | undefined;
	readonly getHeaders?: ((headers?: Record<string, string>) => Record<string, string>) | undefined;
}

export function buildServiceCatalogSelectOptions(
	catalogItems: readonly ServiceCatalogOptionInput[],
	links: readonly TreatmentConsumableLinkRow[],
): Array<{ value: string; label: string; description?: string }> {
	const byCode = new Map<string, { value: string; label: string; description?: string }>();
	for (const svc of catalogItems) {
		const code = (svc.code ?? "").trim();
		if (!code || byCode.has(code)) continue;
		const title = (svc.title ?? svc.name ?? "").trim();
		byCode.set(code, {
			value: code,
			label: title ? `${title} (${code})` : code,
			description: code,
		});
	}
	for (const link of links) {
		const code = link.catalogItemCode.trim();
		if (!code || byCode.has(code)) continue;
		byCode.set(code, { value: code, label: code, description: code });
	}
	return Array.from(byCode.values());
}

export const ServiceConsumableNormsDrawer: React.FC<ServiceConsumableNormsDrawerProps> = ({
	inventoryItems,
	serviceCatalogItems: serviceCatalogItemsProp,
	onRulesUpdated,
	getHeaders,
}) => {
	const storeServiceCatalog = useAppStore((s) => s.dashboard?.serviceCatalog);
	const effectiveCatalog = serviceCatalogItemsProp ?? storeServiceCatalog ?? [];
	const [links, setLinks] = useState<readonly TreatmentConsumableLinkRow[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [serviceCode, setServiceCode] = useState("");
	const [selectedItemId, setSelectedItemId] = useState("");
	const [qtyInput, setQtyInput] = useState("1");
	const [noteInput, setNoteInput] = useState("");
	const [isSaving, setIsSaving] = useState(false);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [deductCode, setDeductCode] = useState("");
	const [deductCountInput, setDeductCountInput] = useState("1");
	const [isDeducting, setIsDeducting] = useState(false);

	const serviceOptions = useMemo(
		() => buildServiceCatalogSelectOptions(effectiveCatalog, links),
		[effectiveCatalog, links],
	);

	const loadLinks = useCallback(
		async (signal?: AbortSignal) => {
			if (typeof window === "undefined" || typeof window.fetch !== "function") {
				return;
			}
			setIsLoading(true);
			setLoadError(null);
			try {
				const rows = await fetchTreatmentConsumableLinksApi({
					...(getHeaders ? { headers: getHeaders() } : {}),
					...(signal ? { signal } : {}),
				});
				if (signal?.aborted) return;
				setLinks(rows);
			} catch (err: unknown) {
				if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
					return;
				}
				const msg =
					err instanceof Error && err.message.trim()
						? err.message
						: "Не удалось загрузить нормы расхода по кодам услуг.";
				clientLogger.warn("[ServiceConsumableNormsDrawer] Ошибка загрузки норм", err, {
					module: "Inventory",
				});
				setLoadError(msg);
			} finally {
				if (!signal?.aborted) {
					setIsLoading(false);
				}
			}
		},
		[getHeaders],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadLinks(controller.signal);
		return () => controller.abort();
	}, [loadLinks]);

	const handleAddLink = async (e: React.FormEvent) => {
		e.preventDefault();
		const code = serviceCode.trim();
		const itemId = selectedItemId || inventoryItems[0]?.id || "";
		const qty = parseStrictFiniteNumber(qtyInput);
		if (!code) {
			showToast("Укажите код услуги из прейскуранта.", "warning");
			return;
		}
		if (!itemId) {
			showToast("Выберите материал со склада.", "warning");
			return;
		}
		if (qty === null || qty <= 0) {
			showToast("Количество должно быть больше нуля.", "warning");
			return;
		}
		setIsSaving(true);
		try {
			await createTreatmentConsumableLinkApi(
				{
					catalogItemCode: code,
					inventoryItemId: itemId,
					quantity: qty,
					...(noteInput.trim() ? { note: noteInput.trim() } : {}),
				},
				getHeaders ? { headers: getHeaders() } : undefined,
			);
			setServiceCode("");
			setNoteInput("");
			setQtyInput("1");
			showToast(`Норма расхода для кода ${code} сохранена.`, "success");
			await loadLinks();
			onRulesUpdated?.();
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сохранить норму расхода.",
				"error",
			);
		} finally {
			setIsSaving(false);
		}
	};

	const handleDeleteLink = async (id: string) => {
		setDeletingId(id);
		try {
			await deleteTreatmentConsumableLinkApi(
				id,
				getHeaders ? { headers: getHeaders() } : undefined,
			);
			showToast("Норма расхода удалена.", "success");
			await loadLinks();
			onRulesUpdated?.();
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось удалить норму расхода.",
				"error",
			);
		} finally {
			setDeletingId(null);
		}
	};

	const handleApplyDeduction = async () => {
		const targetCode = deductCode.trim() || links[0]?.catalogItemCode || "";
		if (!targetCode) {
			showToast("Выберите услугу из прейскуранта для списания по норме.", "warning");
			return;
		}
		const parsedCount = parseStrictFiniteNumber(deductCountInput);
		if (parsedCount === null || !Number.isInteger(parsedCount) || parsedCount < 1) {
			showToast("Укажите целое количество процедур не меньше 1.", "warning");
			return;
		}
		setIsDeducting(true);
		try {
			const res = await applyTreatmentConsumablesDeductionApi(
				{
					treatment_reference_id: generateUuidV7(),
					items: [{ catalogItemCode: targetCode, count: parsedCount }],
					notes: `Списание по техкарте услуги ${targetCode} (×${parsedCount})`,
				},
				getHeaders ? { headers: getHeaders() } : undefined,
			);
			showToast(
				res.isOverdraft
					? `Списано по коду ${targetCode} (×${parsedCount}) в минус — приём не блокируется.`
					: `Материалы по коду ${targetCode} (×${parsedCount}) списаны (${res.deductions.length} поз.).`,
				res.isOverdraft ? "warning" : "success",
			);
			emitClinicEvent("inventory:reload", { source: "treatment-consumables-apply" });
			void denteQueryClient.invalidateQueries({ queryKey: ["inventory"] });
			await loadLinks();
			onRulesUpdated?.();
		} catch (err: unknown) {
			showToast(
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось списать материалы по техкарте.",
				"error",
			);
		} finally {
			setIsDeducting(false);
		}
	};

	const itemOptions = inventoryItems.map((it) => ({
		value: it.id,
		label: it.name,
	}));

	const activeItemId = selectedItemId || inventoryItems[0]?.id || "";
	const activeItemName = inventoryItems.find((it) => it.id === activeItemId)?.name ?? "";

	return (
		<div className="p-4 max-md:pb-24 flex flex-col gap-3" data-testid="service-consumable-norms-panel">
			<form
				onSubmit={(e) => { void handleAddLink(e); }}
				className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-wrap lg:flex-nowrap items-end gap-2"
				data-testid="service-consumable-norm-form"
			>
				{serviceOptions.length > 0 ? (
					<DenteSelect
						label="Услуга из прейскуранта"
						ariaLabel="Услуга из прейскуранта"
						value={serviceCode}
						onChange={setServiceCode}
						options={serviceOptions}
						placeholder="Выберите услугу"
						searchable
						searchPlaceholder="Поиск по названию или коду"
						testId="select-consumable-norm-service"
						className="w-64 max-md:w-full shrink-0"
					/>
				) : (
					<DenteInput
						label="Код услуги"
						value={serviceCode}
						onChange={(e) => setServiceCode(e.target.value)}
						placeholder="Код из прайса"
						containerClassName="w-40 shrink-0"
					/>
				)}
				<div className="flex-1 min-w-[220px] max-md:w-full">
					<DenteSelect
						label="Материал со склада"
						ariaLabel="Материал со склада"
						value={activeItemId}
						onChange={setSelectedItemId}
						options={itemOptions.length > 0 ? itemOptions : [{ value: "", label: "Нет позиций на складе" }]}
						testId="select-consumable-norm-item"
						className="min-w-0 w-full"
					/>
					{activeItemName ? (
						<p
							className="m-0 mt-1 text-xs leading-snug text-[var(--ink-muted)] break-words"
							data-testid="selected-consumable-norm-full-name"
						>
							{activeItemName}
						</p>
					) : null}
				</div>
				<DenteInput
					label="Норма"
					type="number"
					min="0.01"
					step="any"
					value={qtyInput}
					onChange={(e) => setQtyInput(e.target.value)}
					containerClassName="w-24 shrink-0"
				/>
				<DenteInput
					label="Примечание"
					value={noteInput}
					onChange={(e) => setNoteInput(e.target.value)}
					placeholder="На 1 процедуру"
					containerClassName="w-36 shrink-0"
				/>
				<DenteButton
					type="submit"
					variant="secondary"
					size="md"
					loading={isSaving}
					className="shrink-0"
					leftIcon={<Plus className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
					data-testid="btn-save-consumable-norm"
				>
					Добавить норму
				</DenteButton>
			</form>

			<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-wrap items-end justify-between gap-2">
				<div className="flex items-end gap-2 flex-wrap">
					{serviceOptions.length > 0 ? (
						<DenteSelect
							label="Списать по услуге"
							ariaLabel="Списать по услуге"
							value={deductCode || links[0]?.catalogItemCode || ""}
							onChange={setDeductCode}
							options={serviceOptions}
							placeholder="Выберите услугу"
							searchable
							searchPlaceholder="Поиск по названию или коду"
							testId="select-consumable-deduct-service"
							className="w-64 max-md:w-full"
						/>
					) : (
						<DenteInput
							label="Списать по коду услуги"
							value={deductCode}
							onChange={(e) => setDeductCode(e.target.value)}
							placeholder={links[0]?.catalogItemCode || "Код из прайса"}
							containerClassName="w-48"
						/>
					)}
					<DenteInput
						label="Количество процедур"
						type="number"
						min="1"
						step="1"
						value={deductCountInput}
						onChange={(e) => setDeductCountInput(e.target.value)}
						containerClassName="w-28 shrink-0"
						data-testid="input-consumable-deduct-count"
					/>
					<DenteButton
						variant="secondary"
						size="md"
						loading={isDeducting}
						leftIcon={<PackageMinus className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
						onClick={() => { void handleApplyDeduction(); }}
						data-testid="btn-apply-consumable-deduction"
					>
						Списать по норме
					</DenteButton>
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					leftIcon={<RefreshCw className={isLoading ? "w-4 h-4 animate-spin shrink-0" : "w-4 h-4 shrink-0"} strokeWidth={1.75} />}
					onClick={() => { void loadLinks(); }}
					data-testid="btn-refresh-consumable-norms"
				>
					Обновить
				</DenteButton>
			</div>

			{loadError ? (
				<div
					className="p-3 rounded-xl border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 flex items-center justify-between gap-2 text-xs"
					role="alert"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0" strokeWidth={1.75} />
						<span>{loadError}</span>
					</div>
					<DenteButton variant="secondary" size="sm" onClick={() => { void loadLinks(); }}>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{links.length === 0 ? (
				<DenteEmptyState
					title="Прямых норм по кодам услуг пока нет"
					description="Добавьте связь между кодом услуги и материалом склада — она синхронизируется с технологической картой."
				/>
			) : (
				<div className="flex flex-col gap-1.5">
					{links.map((link) => (
						<div
							key={link.id}
							className="px-3 py-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-2 text-xs"
							data-testid={`consumable-norm-row-${link.id}`}
						>
							<div className="min-w-0 flex-1">
								<div className="font-semibold text-[var(--ink)] break-words">
									{link.catalogItemCode} → {link.itemName || link.inventoryItemId}
								</div>
								<div className="text-[var(--ink-muted)] mt-0.5">
									Норма: {link.quantity} {link.unit || "шт."}
									{link.note ? ` · ${link.note}` : ""}
								</div>
							</div>
							<DenteButton
								variant="ghost"
								size="sm"
								loading={deletingId === link.id}
								leftIcon={<Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
								onClick={() => { void handleDeleteLink(link.id); }}
								aria-label={`Удалить норму ${link.catalogItemCode}`}
								data-testid={`btn-delete-consumable-norm-${link.id}`}
							>
								Удалить
							</DenteButton>
						</div>
					))}
				</div>
			)}
		</div>
	);
};

export default ServiceConsumableNormsDrawer;
