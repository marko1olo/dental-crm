import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BookOpen, RefreshCw } from "lucide-react";
import {
	fetchMkbCategoriesTreeApi,
	fetchToothDefectsTreeApi,
} from "../../../../services/emrApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { isPlainRecord } from "../../../../lib/apiResponseHandler";
import { DenteButton, DenteInput } from "../../../ui";

interface CatalogEntryItem {
	readonly code: string;
	readonly title: string;
}

function flattenMkbTree(raw: Record<string, unknown>): CatalogEntryItem[] {
	const items: CatalogEntryItem[] = [];
	const visit = (node: unknown) => {
		if (Array.isArray(node)) {
			for (const entry of node) visit(entry);
			return;
		}
		if (!isPlainRecord(node)) return;
		const code = typeof node.code === "string" ? node.code.trim() : "";
		const title =
			(typeof node.name === "string" && node.name.trim()) ||
			(typeof node.title === "string" && node.title.trim()) ||
			(typeof node.label === "string" && node.label.trim()) ||
			"";
		if (code && title) {
			items.push({ code, title });
		}
		for (const key of ["categories", "items", "children", "diagnoses", "tree"]) {
			if (key in node) visit(node[key]);
		}
	};
	visit(raw);
	return items.slice(0, 24);
}

function flattenDefectsTree(tree: Record<string, unknown>): CatalogEntryItem[] {
	const items: CatalogEntryItem[] = [];
	for (const [groupKey, groupVal] of Object.entries(tree)) {
		if (Array.isArray(groupVal)) {
			for (const entry of groupVal) {
				if (!isPlainRecord(entry)) continue;
				const code = typeof entry.code === "string" ? entry.code.trim() : groupKey;
				const title =
					(typeof entry.name === "string" && entry.name.trim()) ||
					(typeof entry.title === "string" && entry.title.trim()) ||
					"";
				if (title) items.push({ code, title });
			}
		} else if (isPlainRecord(groupVal)) {
			for (const nested of Object.values(groupVal)) {
				if (Array.isArray(nested)) {
					for (const entry of nested) {
						if (!isPlainRecord(entry)) continue;
						const code = typeof entry.code === "string" ? entry.code.trim() : groupKey;
						const title =
							(typeof entry.name === "string" && entry.name.trim()) ||
							(typeof entry.title === "string" && entry.title.trim()) ||
							"";
						if (title) items.push({ code, title });
					}
				}
			}
		}
	}
	return items.slice(0, 24);
}

export interface EmrCatalogPickerPanelProps {
	readonly onSelectMkb: (code: string, title: string) => void;
	readonly onSelectDefect: (title: string) => void;
}

export const EmrCatalogPickerPanel: React.FC<EmrCatalogPickerPanelProps> = React.memo(
	function EmrCatalogPickerPanel({ onSelectMkb, onSelectDefect }) {
		const [isOpen, setIsOpen] = useState(false);
		const [search, setSearch] = useState("");
		const [mkbItems, setMkbItems] = useState<CatalogEntryItem[]>([]);
		const [defectItems, setDefectItems] = useState<CatalogEntryItem[]>([]);
		const [isLoading, setIsLoading] = useState(false);
		const [loadError, setLoadError] = useState<string | null>(null);

		const loadCatalogs = useCallback(async (query: string, signal?: AbortSignal) => {
			setIsLoading(true);
			setLoadError(null);
			try {
				const [mkbRes, defectsRes] = await Promise.all([
					fetchMkbCategoriesTreeApi(
						{ dentalOnly: true, ...(query.trim() ? { search: query.trim() } : {}), limit: 40 },
						{ ...(signal ? { signal } : {}) },
					),
					fetchToothDefectsTreeApi({ ...(signal ? { signal } : {}) }),
				]);
				setMkbItems(flattenMkbTree(mkbRes));
				setDefectItems(flattenDefectsTree(defectsRes.tree));
			} catch (err: unknown) {
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[EmrCatalogPickerPanel] Ошибка загрузки справочников МКБ-10 и дефектов", err, {
					module: "EmrCatalogPickerPanel",
				});
				setLoadError(
					err instanceof Error
						? err.message
						: "Не удалось загрузить справочники диагнозов и дефектов.",
				);
			} finally {
				setIsLoading(false);
			}
		}, []);

		useEffect(() => {
			if (!isOpen) return;
			const controller = new AbortController();
			const timer = setTimeout(() => {
				void loadCatalogs(search, controller.signal);
			}, 200);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		}, [isOpen, search, loadCatalogs]);

		return (
			<div className="flex flex-col gap-2" data-testid="emr-catalog-picker-panel">
				<div className="flex items-center justify-between gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsOpen((prev) => !prev)}
						data-testid="btn-toggle-emr-catalog-picker"
						leftIcon={<BookOpen className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />}
					>
						<span>{isOpen ? "Скрыть справочник МКБ-10 и дефектов" : "Справочник МКБ-10 и дефектов"}</span>
					</DenteButton>
				</div>

				{isOpen && (
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2.5 text-xs">
						<div className="flex items-center gap-2">
							<DenteInput
								type="text"
								value={search}
								onChange={(e) => setSearch(e.target.value)}
								placeholder="Поиск по коду МКБ-10 или диагнозу (например, K02)"
								containerClassName="flex-1"
								data-testid="input-emr-catalog-search"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								disabled={isLoading}
								onClick={() => void loadCatalogs(search)}
								aria-label="Обновить справочники"
								leftIcon={<RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? "animate-spin" : ""}`} />}
							/>
						</div>

						{loadError && (
							<div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2">
								<span className="text-rose-700 dark:text-rose-300 flex items-center gap-1">
									<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
									<span>{loadError}</span>
								</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadCatalogs(search)}
								>
									Повторить
								</DenteButton>
							</div>
						)}

						{mkbItems.length > 0 && (
							<div className="flex flex-col gap-1">
								<span className="text-[11px] font-semibold text-[var(--muted)]">Диагнозы МКБ-10:</span>
								<div className="flex flex-wrap gap-1">
									{mkbItems.slice(0, 12).map((item) => (
										<DenteButton
											key={`mkb-${item.code}-${item.title}`}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => onSelectMkb(item.code, item.title)}
											className="h-7 px-2 text-[11px]"
										>
											{item.code} {item.title}
										</DenteButton>
									))}
								</div>
							</div>
						)}

						{defectItems.length > 0 && (
							<div className="flex flex-col gap-1">
								<span className="text-[11px] font-semibold text-[var(--muted)]">Дефекты зубов:</span>
								<div className="flex flex-wrap gap-1">
									{defectItems.slice(0, 12).map((item) => (
										<DenteButton
											key={`defect-${item.code}-${item.title}`}
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => onSelectDefect(item.title)}
											className="h-7 px-2 text-[11px] border border-[var(--line)]"
										>
											{item.title}
										</DenteButton>
									))}
								</div>
							</div>
						)}
					</div>
				)}
			</div>
		);
	},
);

EmrCatalogPickerPanel.displayName = "EmrCatalogPickerPanel";
