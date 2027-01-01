/**
 * apps/web/src/components/lab/trackingDrawerModules/LabOrderDetailsAndEventsPanel.tsx
 *
 * Full dental lab order items CRUD, milestone events log, and 3D scan download panel
 * mounted inside LabTrackingDrawer (leaves LabOrdersTable column widths untouched for VH-14).
 * Uses integer kopecks from @dental/shared and clean clinical Russian copy.
 */

import React, { useCallback, useEffect, useState } from "react";
import { Download, Edit3, History, PackagePlus, Plus, RefreshCw, Save, X } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney";
import { formatKopecksForInput } from "../../../utils/strictNumberParsing";
import {
	createLabOrderEventApi,
	createLabOrderItemApi,
	deleteLabOrderItemApi,
	fetchLabOrderEventsApi,
	fetchLabOrderItemsApi,
	fetchLabScanDownloadUrlApi,
	updateLabOrderItemApi,
	type LabOrderEvent,
	type LabOrderItem,
} from "../../../services/labOrdersApi";
import { showToast } from "../../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteInlineConfirm,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../ui/index.js";
import type { DentalLabOrderData } from "../labMath";

export interface LabOrderDetailsAndEventsPanelProps {
	readonly order: DentalLabOrderData;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const RESTORATION_OPTIONS = [
	{ value: "crown_monolithic", label: "Монолитная коронка" },
	{ value: "crown_layered", label: "Коронка с нанесением керамики" },
	{ value: "veneer", label: "Винир" },
	{ value: "inlay_onlay", label: "Вкладка / накладка" },
	{ value: "bridge_unit", label: "Единица моста" },
	{ value: "implant_crown", label: "Коронка на имплантате" },
] as const;

const MATERIAL_OPTIONS = [
	{ value: "zirconia_multilayer_gradient", label: "Цирконий мультислойный" },
	{ value: "emax_press", label: "Прессованная керамика (дисиликат лития)" },
	{ value: "pmma_temp", label: "PMMA временная" },
	{ value: "cocr_ceramic", label: "Металлокерамика CoCr" },
] as const;

const MILESTONE_OPTIONS = [
	{ value: "impression_scan", label: "Оттиск / скан принят" },
	{ value: "cad_modeling", label: "Цифровое моделирование" },
	{ value: "framework_fitting", label: "Примерка каркаса" },
	{ value: "ceramic_glazing", label: "Нанесение керамики и глазурь" },
	{ value: "otk_control", label: "Контроль качества" },
	{ value: "clinic_delivery", label: "Доставлено в клинику" },
] as const;

const RESTORATION_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
	RESTORATION_OPTIONS.map((o) => [o.value, o.label]),
);

const MATERIAL_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
	MATERIAL_OPTIONS.map((o) => [o.value, o.label]),
);

const MILESTONE_LABELS: Readonly<Record<string, string>> = {
	...Object.fromEntries(MILESTONE_OPTIONS.map((o) => [o.value, o.label])),
	submitted: "Передан в лабораторию",
	created: "Наряд создан",
	sent: "Отправлен в лабораторию",
	sent_to_lab: "Отправлен в лабораторию",
	in_progress: "В работе у техника",
	in_production: "В производстве",
	fitting: "Примерка у пациента",
	refitting: "Повторная примерка",
	ready: "Работа готова в лаборатории",
	ready_in_clinic: "Доставлено в клинику",
	ready_fixation: "Готово к фиксации",
	delivered: "Доставлено в клинику",
	received: "Принято в клинике",
	completed: "Зафиксировано и сдано",
	installed: "Зафиксировано у пациента",
	comment: "Комментарий",
	note: "Примечание",
	status_changed: "Смена статуса",
	warranty_issued: "Оформлен гарантийный паспорт",
	rework: "Отправлено на доработку",
	scan_uploaded: "Загружен 3D-скан",
	scan_attached: "Прикреплён 3D-скан",
	cancelled: "Наряд отменён",
};

function formatLabMilestoneLabel(code: string): string {
	const normalized = code.trim().toLowerCase();
	return MILESTONE_LABELS[normalized] ?? "Обновление по наряду";
}

function parsePositiveMajorToMinor(
	raw: string,
	currencyCode: Parameters<typeof parseNonNegativeMajorDraft>[1],
): number {
	const parsed = parseNonNegativeMajorDraft(raw, currencyCode);
	if (parsed.kind !== "valid" || parsed.minorUnits <= 0n) return 0;
	if (parsed.minorUnits > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
	return Number(parsed.minorUnits);
}

export function LabOrderDetailsAndEventsPanel({
	order,
}: LabOrderDetailsAndEventsPanelProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = clinicLocale.currencyCode;
	const effectiveLocale = clinicLocale.staffUiLocale;
	const currencyMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = { currencyCode: effectiveCurrency, locale: effectiveLocale };
	const orderId = order.id ?? "";
	const isServerOrder = UUID_REGEX.test(orderId);

	const [items, setItems] = useState<readonly LabOrderItem[]>([]);
	const [events, setEvents] = useState<readonly LabOrderEvent[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [isAddingItem, setIsAddingItem] = useState(false);
	const [newToothFdi, setNewToothFdi] = useState(() => order.toothFdi ?? "");
	const [newRestorationType, setNewRestorationType] = useState("crown_monolithic");
	const [newMaterial, setNewMaterial] = useState("zirconia_multilayer_gradient");
	const [newShade, setNewShade] = useState(() => order.colorVita ?? "");
	const [newPriceRub, setNewPriceRub] = useState("");
	const [isSavingItem, setIsSavingItem] = useState(false);

	const [editingItemId, setEditingItemId] = useState<string | null>(null);
	const [editShade, setEditShade] = useState("");
	const [editPriceRub, setEditPriceRub] = useState("");
	const [busyItemId, setBusyItemId] = useState<string | null>(null);

	const [eventMilestone, setEventMilestone] = useState("cad_modeling");
	const [eventNote, setEventNote] = useState("");
	const [isSavingEvent, setIsSavingEvent] = useState(false);

	const [scanKeyInput, setScanKeyInput] = useState(() => order.attachedImageUrl ?? "");
	const [isFetchingScanUrl, setIsFetchingScanUrl] = useState(false);
	const [scanError, setScanError] = useState<string | null>(null);

	useEffect(() => {
		setIsAddingItem(false);
		setNewToothFdi(order.toothFdi ?? "");
		setNewRestorationType("crown_monolithic");
		setNewMaterial("zirconia_multilayer_gradient");
		setNewShade(order.colorVita ?? "");
		setNewPriceRub("");
		setEditingItemId(null);
		setEditShade("");
		setEditPriceRub("");
		setEventMilestone("cad_modeling");
		setEventNote("");
		setScanKeyInput(order.attachedImageUrl ?? "");
		setScanError(null);
		setLoadError(null);
	}, [orderId, order.toothFdi, order.colorVita, order.attachedImageUrl]);

	const loadDetails = useCallback(async (signal?: AbortSignal) => {
		if (!isServerOrder || typeof fetch !== "function") return;
		setIsLoading(true);
		setLoadError(null);
		try {
			const [loadedItems, loadedEvents] = await Promise.all([
				fetchLabOrderItemsApi(orderId, signal ? { signal } : undefined),
				fetchLabOrderEventsApi(orderId, signal ? { signal } : undefined),
			]);
			if (signal?.aborted) return;
			setItems(loadedItems);
			setEvents(loadedEvents);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			setLoadError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить позиции и журнал наряда. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) setIsLoading(false);
		}
	}, [isServerOrder, orderId]);

	useEffect(() => {
		if (!isServerOrder) {
			setItems([]);
			setEvents([]);
			return;
		}
		const controller = new AbortController();
		void loadDetails(controller.signal);
		return () => controller.abort();
	}, [isServerOrder, loadDetails]);

	const handleCreateItem = async () => {
		if (!isServerOrder) return;
		const toothNum = Number.parseInt(newToothFdi.trim(), 10);
		if (!Number.isInteger(toothNum) || toothNum < 11 || toothNum > 85) {
			showToast("Укажите корректный номер зуба (11–85).", "error");
			return;
		}
		const priceKopecks = parsePositiveMajorToMinor(newPriceRub, effectiveCurrency);
		setIsSavingItem(true);
		try {
			const trimmedShade = newShade.trim();
			const created = await createLabOrderItemApi(orderId, {
				toothFdi: toothNum,
				restorationType: newRestorationType,
				material: newMaterial,
				shadeSystem: "VITA_CLASSICAL",
				...(trimmedShade ? { shadeFinal: trimmedShade } : {}),
				...(priceKopecks > 0 ? { priceKopecks } : {}),
			});
			setItems((prev) => [...prev, created]);
			setIsAddingItem(false);
			showToast(`Позиция зуба №${created.toothFdi} добавлена в наряд`, "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось добавить позицию в наряд", "error");
		} finally {
			setIsSavingItem(false);
		}
	};

	const handleSaveEditItem = async (itemId: string) => {
		if (!isServerOrder) return;
		const priceKopecks = parsePositiveMajorToMinor(editPriceRub, effectiveCurrency);
		setBusyItemId(itemId);
		try {
			const updated = await updateLabOrderItemApi(orderId, itemId, {
				...(editShade.trim() ? { shadeFinal: editShade.trim() } : {}),
				...(priceKopecks > 0 ? { priceKopecks } : {}),
			});
			setItems((prev) => prev.map((it) => (it.id === itemId ? updated : it)));
			setEditingItemId(null);
			showToast("Позиция наряда обновлена", "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось обновить позицию наряда", "error");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleDeleteItem = async (itemId: string) => {
		if (!isServerOrder) return;
		setBusyItemId(itemId);
		try {
			await deleteLabOrderItemApi(orderId, itemId);
			setItems((prev) => prev.filter((it) => it.id !== itemId));
			showToast("Позиция удалена из наряда", "info");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось удалить позицию наряда", "error");
		} finally {
			setBusyItemId(null);
		}
	};

	const handleCreateEvent = async () => {
		if (!isServerOrder) return;
		setIsSavingEvent(true);
		try {
			const trimmedActorName = order.doctorName?.trim();
			const created = await createLabOrderEventApi(orderId, {
				milestone: eventMilestone,
				actorType: "clinic_doctor",
				...(trimmedActorName ? { actorName: trimmedActorName } : {}),
				...(eventNote.trim() ? { notes: eventNote.trim() } : {}),
			});
			setEvents((prev) => [created, ...prev]);
			setEventNote("");
			showToast("Событие зафиксировано в журнале наряда", "success");
		} catch (err: unknown) {
			showToast(err instanceof Error ? err.message : "Не удалось добавить событие в журнал", "error");
		} finally {
			setIsSavingEvent(false);
		}
	};

	const handleDownloadScan = async () => {
		setScanError(null);
		const key = scanKeyInput.trim();
		if (!isServerOrder) {
			setScanError("Скачивание 3D-скана доступно после сохранения наряда.");
			return;
		}
		if (!key) {
			setScanError("Укажите путь или ключ прикреплённого 3D-скана.");
			return;
		}
		setIsFetchingScanUrl(true);
		try {
			const res = await fetchLabScanDownloadUrlApi(orderId, {
				storageKey: key,
				expiresInSeconds: 3600,
			});
			if (typeof window !== "undefined") {
				window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
			}
			showToast("Ссылка на скачивание 3D-скана открыта", "success");
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось получить ссылку на 3D-скан.";
			setScanError(msg);
			showToast(msg, "error");
		} finally {
			setIsFetchingScanUrl(false);
		}
	};

	return (
		<div className="space-y-4" data-testid="lab-order-details-and-events-panel">
			{loadError && (
				<DenteStatusBanner
					tone="warning"
					message={loadError}
					actionLabel="Повторить"
					onAction={() => void loadDetails()}
				/>
			)}

			{/* 1. Позиции конструкции наряда */}
			<section className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<PackagePlus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span className="font-bold text-[var(--ink)]">Единицы конструкции</span>
						<DenteBadge tone="neutral">{items.length}</DenteBadge>
					</div>
					<div className="flex items-center gap-1.5">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							loading={isLoading}
							onClick={() => void loadDetails()}
							data-testid="btn-refresh-lab-order-items"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							Обновить
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsAddingItem((prev) => !prev)}
							data-testid="btn-toggle-add-lab-item"
							leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
						>
							Добавить зуб
						</DenteButton>
					</div>
				</div>

				{isAddingItem && (
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2" data-testid="lab-add-item-form">
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
							<DenteInput
								type="number"
								value={newToothFdi}
								onChange={(e) => setNewToothFdi(e.target.value)}
								placeholder="Зуб (11–85)"
								aria-label="Номер зуба"
								data-testid="input-lab-item-tooth"
								className="font-mono text-xs"
							/>
							<DenteInput
								type="text"
								value={newShade}
								onChange={(e) => setNewShade(e.target.value)}
								placeholder="Цвет VITA (A2)"
								aria-label="Оттенок VITA"
								data-testid="input-lab-item-shade"
								className="text-xs"
							/>
							<DenteInput
								type="number"
								min="0"
								step={currencyMeta.step}
								inputMode={currencyMeta.inputMode}
								value={newPriceRub}
								onChange={(e) => setNewPriceRub(e.target.value)}
								placeholder={`Цена, ${currencyMeta.symbol}`}
								aria-label={`Стоимость позиции (${currencyMeta.symbol})`}
								data-testid="input-lab-item-price"
								className="font-mono tabular-nums text-xs"
							/>
							<DenteSelect
								ariaLabel="Тип конструкции"
								testId="select-lab-item-restoration"
								value={newRestorationType}
								onChange={setNewRestorationType}
								options={[...RESTORATION_OPTIONS]}
							/>
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex-1 min-w-[180px]">
								<DenteSelect
									ariaLabel="Материал конструкции"
									testId="select-lab-item-material"
									value={newMaterial}
									onChange={setNewMaterial}
									options={[...MATERIAL_OPTIONS]}
								/>
							</div>
							<div className="flex items-center gap-1.5">
								<DenteButton type="button" variant="ghost" size="sm" onClick={() => setIsAddingItem(false)}>
									Отмена
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									loading={isSavingItem}
									onClick={() => void handleCreateItem()}
									data-testid="btn-save-new-lab-item"
								>
									Сохранить позицию
								</DenteButton>
							</div>
						</div>
					</div>
				)}

				{items.length === 0 ? (
					<div className="text-[var(--ink-muted)] py-1">
						Отдельные единицы конструкции ещё не добавлены — нажмите «Добавить зуб», чтобы расписать мост или коронки по зубам.
					</div>
				) : (
					<div className="space-y-1.5">
						{items.map((item) => {
							const isEditing = editingItemId === item.id;
							const isBusy = busyItemId === item.id;
							const kop = BigInt(item.priceKopecks);
							return (
								<div
									key={item.id}
									className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2"
									data-testid={`lab-order-item-row-${item.id}`}
								>
									<div className="min-w-0 flex-1 space-y-0.5">
										<div className="flex flex-wrap items-center gap-1.5 font-semibold text-[var(--ink)]">
											<span className="px-1.5 py-0.5 rounded bg-[var(--teal-soft)] text-[var(--primary-text)] font-mono">
												№{item.toothFdi}
											</span>
											<span>{RESTORATION_LABELS[item.restorationType] || item.restorationType}</span>
											<span className="text-[var(--ink-muted)] font-normal">
												· {MATERIAL_LABELS[item.material] || item.material}
											</span>
										</div>
										{isEditing ? (
											<div className="flex flex-wrap items-center gap-2 pt-1">
												<DenteInput
													type="text"
													value={editShade}
													onChange={(e) => setEditShade(e.target.value)}
													placeholder="VITA"
													aria-label="Новый оттенок VITA"
													containerClassName="w-24"
													className="text-xs"
												/>
												<DenteInput
													type="number"
													min="0"
													step={currencyMeta.step}
													inputMode={currencyMeta.inputMode}
													value={editPriceRub}
													onChange={(e) => setEditPriceRub(e.target.value)}
													placeholder={`Цена, ${currencyMeta.symbol}`}
													aria-label="Новая цена позиции"
													containerClassName="w-28"
													className="font-mono text-xs"
												/>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={isBusy}
													onClick={() => void handleSaveEditItem(item.id)}
													leftIcon={<Save className="w-3.5 h-3.5 shrink-0" />}
												>
													Сохранить
												</DenteButton>
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => setEditingItemId(null)}
													aria-label="Отменить редактирование"
													leftIcon={<X className="w-3.5 h-3.5 shrink-0" />}
												/>
											</div>
										) : (
											<div className="text-[11px] text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
												<span>Оттенок: <strong className="text-[var(--ink)]">{item.shadeFinal}</strong></span>
												<span className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
													{formatMinorDisplayMoney(kop, moneyOpts)}
												</span>
											</div>
										)}
									</div>

									{!isEditing && (
										<div className="flex items-center gap-1 shrink-0">
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setEditingItemId(item.id);
													setEditShade(item.shadeFinal);
													setEditPriceRub(formatKopecksForInput(kop));
												}}
												aria-label="Изменить позицию"
												leftIcon={<Edit3 className="w-3.5 h-3.5 shrink-0" />}
											/>
											<DenteInlineConfirm
												triggerLabel="Удалить"
												confirmLabel="Удалить позицию"
												question={`Удалить позицию зуба №${item.toothFdi} из наряда?`}
												variant="destructive"
												loading={isBusy}
												onConfirm={() => void handleDeleteItem(item.id)}
											/>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</section>

			{/* 2. Скачивание 3D-скана */}
			<section className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2 text-xs">
				<div className="font-bold text-[var(--ink)] flex items-center gap-2">
					<Download className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<span>Файл 3D-скана для лаборатории</span>
				</div>
				{scanError && (
					<DenteStatusBanner
						tone="warning"
						message={scanError}
						actionLabel="Скрыть"
						onAction={() => setScanError(null)}
					/>
				)}
				<div className="space-y-2">
					<DenteInput
						type="text"
						value={scanKeyInput}
						onChange={(e) => setScanKeyInput(e.target.value)}
						placeholder="Путь к файлу 3D-скана (.stl / .ply)"
						aria-label="Ключ файла 3D-скана"
						data-testid="input-lab-scan-storage-key"
						className="text-xs font-mono"
					/>
					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isFetchingScanUrl}
							onClick={() => void handleDownloadScan()}
							data-testid="btn-download-lab-scan"
							className="max-md:min-h-[44px]"
							leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
						>
							Скачать 3D-скан
						</DenteButton>
					</div>
				</div>
			</section>

			{/* 3. Журнал событий лаборатории */}
			<section className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5 text-xs">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<History className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span className="font-bold text-[var(--ink)]">Журнал событий наряда</span>
						<DenteBadge tone="neutral">{events.length}</DenteBadge>
					</div>
				</div>

				<div className="space-y-2">
					<DenteSelect
						ariaLabel="Этап для журнала"
						testId="select-lab-event-milestone"
						value={eventMilestone}
						onChange={setEventMilestone}
						options={[...MILESTONE_OPTIONS]}
					/>
					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
						<DenteInput
							type="text"
							value={eventNote}
							onChange={(e) => setEventNote(e.target.value)}
							placeholder="Комментарий по этапу"
							aria-label="Комментарий к событию наряда"
							data-testid="input-lab-event-note"
							className="text-xs flex-1 min-w-0"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isSavingEvent}
							onClick={() => void handleCreateEvent()}
							data-testid="btn-create-lab-event"
							className="shrink-0 max-md:min-h-[44px]"
						>
							Добавить
						</DenteButton>
					</div>
				</div>

				{events.length === 0 ? (
					<div className="text-[var(--ink-muted)] py-1">
						Записей в журнале пока нет — добавьте отметку при передаче слепка или примерке.
					</div>
				) : (
					<div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
						{events.map((ev) => (
							<div
								key={ev.id}
								className="p-2 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] flex items-start justify-between gap-2"
								data-testid={`lab-order-event-row-${ev.id}`}
							>
								<div className="min-w-0">
									<div className="font-semibold text-[var(--ink)]">
										{formatLabMilestoneLabel(ev.milestone)}
										{ev.actorName ? (
											<span className="font-normal text-[var(--ink-muted)]"> · {ev.actorName}</span>
										) : null}
									</div>
									{ev.notes && (
										<div className="text-[11px] text-[var(--ink-muted)] break-words">{ev.notes}</div>
									)}
								</div>
								<span className="text-xs font-mono text-[var(--ink-muted)] shrink-0">
									{new Intl.DateTimeFormat(effectiveLocale, {
										day: "2-digit",
										month: "2-digit",
										hour: "2-digit",
										minute: "2-digit",
									}).format(new Date(ev.createdAt))}
								</span>
							</div>
						))}
					</div>
				)}
			</section>
		</div>
	);
}
