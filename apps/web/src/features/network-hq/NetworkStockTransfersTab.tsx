/**
 * NetworkStockTransfersTab.tsx — Двухфазные межфилиальные перемещения склада по партиям FEFO.
 *
 * Жизненный цикл: Черновик -> В пути (списание FEFO со склада отправителя) -> Принято или Расхождение
 * (с указанием фактического количества, причины расхождения и опцией клирингового начисления).
 * Строго 0px в solo_doctor или при <= 1 филиале.
 */

import React, { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, Eye, PackageCheck, Plus, RefreshCw, Truck } from "lucide-react";
import { formatClinicDate, formatClinicDateTime, formatShortEntityCode } from "@dental/shared";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteMoney,
	DenteSelect,
	DenteSkeleton,
	type DenteSelectOption,
} from "../../components/ui/index.js";
import type { InventoryItem } from "../../components/inventory/useInventoryLogic.js";
import type { NetworkStockTransfer } from "./networkHqSchemas.js";
import {
	useActiveBranchContext,
	useCreateStockTransferMutation,
	useDispatchStockTransferMutation,
	useNetworkStockTransferDetailQuery,
	useNetworkStockTransfersQuery,
	useReceiveStockTransferMutation,
} from "./useNetworkHqApi.js";

const TRANSFER_STATUS_META: Record<
	NetworkStockTransfer["status"],
	{ readonly label: string; readonly variant: "neutral" | "warning" | "success" | "danger" }
> = {
	draft: { label: "Черновик", variant: "neutral" },
	in_transit: { label: "В пути", variant: "warning" },
	received: { label: "Принято", variant: "success" },
	discrepancy: { label: "Расхождение", variant: "danger" },
	cancelled: { label: "Отменено", variant: "neutral" },
};

export interface NetworkStockTransfersTabProps {
	readonly inventoryItems: readonly InventoryItem[];
	readonly onRefreshStock?: (() => Promise<void> | void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
}

export const NetworkStockTransfersTab: React.FC<NetworkStockTransfersTabProps> = ({
	inventoryItems,
	onRefreshStock,
	clinicTimezone,
}) => {
	const { isSoloDoctor, isMultiBranch, branches, activeClinicId, effectiveTimezone } =
		useActiveBranchContext();
	const resolvedTimeZone = clinicTimezone?.trim() || effectiveTimezone;

	const visible = !isSoloDoctor && isMultiBranch;
	const [statusFilter, setStatusFilter] = useState<string>("all");
	const transfersQuery = useNetworkStockTransfersQuery({
		clinicId: activeClinicId,
		status: statusFilter,
		enabled: visible,
	});
	const createMutation = useCreateStockTransferMutation();
	const dispatchMutation = useDispatchStockTransferMutation();
	const receiveMutation = useReceiveStockTransferMutation();

	const [fromClinicId, setFromClinicId] = useState<string>(
		() => activeClinicId || branches[0]?.id || "",
	);
	const [toClinicId, setToClinicId] = useState<string>(
		() => branches[1]?.id || "",
	);
	const [selectedItemId, setSelectedItemId] = useState<string>("");
	const [qtyDispatched, setQtyDispatched] = useState<string>("1");
	const [notes, setNotes] = useState<string>("");
	const [formError, setFormError] = useState<string | null>(null);

	// Локальные значения фактической приёмки: transferId -> { [itemId]: { qty, reason } }
	const [receivingTransferId, setReceivingTransferId] = useState<string | null>(null);
	const [inspectedTransferId, setInspectedTransferId] = useState<string | null>(null);
	const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, string>>({});
	const [receiveReasonMap, setReceiveReasonMap] = useState<Record<string, string>>({});
	const [createClearingCharge, setCreateClearingCharge] = useState<boolean>(true);
	const detailQuery = useNetworkStockTransferDetailQuery(
		inspectedTransferId,
		visible && Boolean(inspectedTransferId),
	);

	const branchNameMap = useMemo(() => {
		const map = new Map<string, string>();
		for (const branch of branches) {
			map.set(branch.id, branch.name);
		}
		return map;
	}, [branches]);

	const itemNameMap = useMemo(() => {
		const map = new Map<string, string>();
		for (const item of inventoryItems) {
			map.set(item.id, item.name);
		}
		return map;
	}, [inventoryItems]);

	const branchOptions: DenteSelectOption[] = useMemo(
		() => branches.map((b) => ({ value: b.id, label: b.name })),
		[branches],
	);

	const inventoryOptions: DenteSelectOption[] = useMemo(
		() =>
			inventoryItems.map((it) => ({
				value: it.id,
				label: `${it.name} (${it.stockQuantity} ${it.unit ?? "шт."})`,
			})),
		[inventoryItems],
	);

	const statusOptions: DenteSelectOption[] = [
		{ value: "all", label: "Все статусы" },
		{ value: "draft", label: "Черновик" },
		{ value: "in_transit", label: "В пути" },
		{ value: "received", label: "Принято" },
		{ value: "discrepancy", label: "Расхождение" },
	];

	if (!visible) {
		return null;
	}

	const resolvedFrom = fromClinicId || branches[0]?.id || "";
	const resolvedTo =
		toClinicId || branches.find((b) => b.id !== resolvedFrom)?.id || "";
	const resolvedItem = selectedItemId || inventoryItems[0]?.id || "";

	const handleCreateTransfer = async (event: React.FormEvent) => {
		event.preventDefault();
		setFormError(null);
		if (!resolvedFrom || !resolvedTo || resolvedFrom === resolvedTo) {
			setFormError("Выберите разные филиалы отправителя и получателя");
			return;
		}
		if (!resolvedItem) {
			setFormError("Выберите позицию склада для перемещения");
			return;
		}
		const qtyNum = Number(qtyDispatched.replace(/\s+/g, "").replace(",", "."));
		if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
			setFormError("Укажите количество больше нуля");
			return;
		}
		try {
			await createMutation.mutateAsync({
				fromClinicId: resolvedFrom,
				toClinicId: resolvedTo,
				items: [{ inventoryItemId: resolvedItem, qtyDispatched: qtyNum }],
				...(notes.trim() ? { notes: notes.trim() } : {}),
			});
			setQtyDispatched("1");
			setNotes("");
		} catch (err: unknown) {
			setFormError(
				err instanceof Error ? err.message : "Ошибка создания перемещения",
			);
		}
	};

	const resetReceiveDraft = () => {
		setReceivingTransferId(null);
		setReceiveQtyMap({});
		setReceiveReasonMap({});
		setCreateClearingCharge(true);
		setFormError(null);
	};

	const openReceiveChecklist = (transfer: NetworkStockTransfer) => {
		const initialQty: Record<string, string> = {};
		for (const item of transfer.items) {
			initialQty[item.id] = String(item.qtyDispatched);
		}
		setReceiveQtyMap(initialQty);
		setReceiveReasonMap({});
		setCreateClearingCharge(true);
		setFormError(null);
		setReceivingTransferId(transfer.id);
	};

	const handleConfirmReceive = async (transfer: NetworkStockTransfer) => {
		setFormError(null);
		const payloadItems: Array<{
			readonly itemId: string;
			readonly qtyReceived: number;
			readonly discrepancyReason?: string | undefined;
		}> = [];
		for (const item of transfer.items) {
			const rawQty = receiveQtyMap[item.id] ?? item.qtyDispatched;
			const parsedQty = Number(String(rawQty).replace(/\s+/g, "").replace(",", "."));
			if (!Number.isFinite(parsedQty) || parsedQty < 0) {
				setFormError("Укажите корректное фактическое количество при приёмке (0 или больше)");
				return;
			}
			const reason = receiveReasonMap[item.id]?.trim();
			payloadItems.push({
				itemId: item.id,
				qtyReceived: parsedQty,
				...(reason ? { discrepancyReason: reason } : {}),
			});
		}

		await receiveMutation.mutateAsync({
			id: transfer.id,
			items: payloadItems,
			createClearingCharge,
		});
		resetReceiveDraft();
		if (onRefreshStock) {
			await onRefreshStock();
		}
	};

	const transfers = transfersQuery.data?.items ?? [];

	return (
		<div className="space-y-4" data-testid="network-stock-transfers-tab">
			{/* Форма создания накладной перемещения */}
			<DenteCard className="p-4 space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<Truck className="w-4 h-4 text-[var(--primary-text)]" />
						<div>
							<h3 className="text-sm font-semibold text-[var(--ink)]">
								Создать перемещение между филиалами
							</h3>
							<p className="text-xs text-[var(--ink-muted)]">
								При отгрузке автоматически подбираются ближайшие по сроку годности партии
							</p>
						</div>
					</div>
				</div>

				{formError && (
					<div className="p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
						{formError}
					</div>
				)}

				<form
					onSubmit={(e) => void handleCreateTransfer(e)}
					className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
				>
					<DenteSelect
						label="Со склада филиала"
						options={branchOptions}
						value={resolvedFrom}
						onChange={setFromClinicId}
					/>
					<DenteSelect
						label="В филиал"
						options={branchOptions}
						value={resolvedTo}
						onChange={setToClinicId}
					/>
					<DenteSelect
						label="Материал / позиция"
						options={inventoryOptions}
						value={resolvedItem}
						onChange={setSelectedItemId}
						placeholder="Выберите позицию"
					/>
					<DenteInput
						label="Количество"
						type="number"
						min="0.001"
						step="any"
						value={qtyDispatched}
						onChange={(e) => setQtyDispatched(e.target.value)}
					/>
					<DenteButton
						type="submit"
						variant="primary"
						size="md"
						loading={createMutation.isPending}
						leftIcon={<Plus className="w-4 h-4" />}
						data-testid="btn-create-stock-transfer"
					>
						Создать черновик
					</DenteButton>
				</form>
			</DenteCard>

			{/* Фильтр и список накладных */}
			<DenteCard className="p-4 space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h3 className="text-sm font-semibold text-[var(--ink)]">
						Перемещения по сети ({transfers.length})
					</h3>
					<div className="flex items-center gap-2">
						<div className="w-44">
							<DenteSelect
								ariaLabel="Фильтр по статусу"
								options={statusOptions}
								value={statusFilter}
								onChange={setStatusFilter}
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={transfersQuery.isFetching}
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={() => void transfersQuery.refetch()}
						>
							Обновить
						</DenteButton>
					</div>
				</div>

				{transfersQuery.isLoading ? (
					<DenteSkeleton variant="row" lines={4} />
				) : transfersQuery.isError ? (
					<div className="p-3 rounded-xl bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex items-center justify-between">
						<span>{transfersQuery.error?.message || "Ошибка загрузки перемещений"}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void transfersQuery.refetch()}
						>
							Повторить
						</DenteButton>
					</div>
				) : transfers.length === 0 ? (
					<DenteEmptyState
						title="Перемещений пока нет"
						description="Создайте черновик накладной, чтобы передать расходные материалы в другой филиал"
					/>
				) : (
					<div className="space-y-3">
						{transfers.map((transfer) => {
							const meta = TRANSFER_STATUS_META[transfer.status];
							const isReceivingThis = receivingTransferId === transfer.id;
							return (
								<div
									key={transfer.id}
									className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
									data-testid={`stock-transfer-card-${transfer.id}`}
								>
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex items-center gap-2 min-w-0">
											<span className="text-sm font-semibold text-[var(--ink)]">
												{branchNameMap.get(transfer.fromClinicId) ?? formatShortEntityCode(transfer.fromClinicId, 8)}
											</span>
											<ArrowRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0" />
											<span className="text-sm font-semibold text-[var(--ink)]">
												{branchNameMap.get(transfer.toClinicId) ?? formatShortEntityCode(transfer.toClinicId, 8)}
											</span>
											<DenteBadge tone={meta.variant}>{meta.label}</DenteBadge>
										</div>

										<div className="flex items-center gap-2">
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												leftIcon={<Eye className="w-3.5 h-3.5" />}
												onClick={() =>
													setInspectedTransferId((prev) =>
														prev === transfer.id ? null : transfer.id,
													)
												}
												data-testid={`btn-inspect-transfer-${transfer.id}`}
											>
												{inspectedTransferId === transfer.id ? "Скрыть детали" : "Детали накладной"}
											</DenteButton>
											{transfer.status === "draft" && (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={dispatchMutation.isPending}
													leftIcon={<Truck className="w-3.5 h-3.5" />}
													onClick={async () => {
														await dispatchMutation.mutateAsync({ id: transfer.id });
														if (onRefreshStock) await onRefreshStock();
													}}
													data-testid={`btn-dispatch-transfer-${transfer.id}`}
												>
													Отгрузить
												</DenteButton>
											)}
											{transfer.status === "in_transit" && !isReceivingThis && (
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													leftIcon={<PackageCheck className="w-3.5 h-3.5" />}
													onClick={() => openReceiveChecklist(transfer)}
													data-testid={`btn-open-receive-${transfer.id}`}
												>
													Принять на склад
												</DenteButton>
											)}
										</div>
									</div>

									<div className="divide-y divide-[var(--line)] border border-[var(--line)] rounded-lg overflow-hidden">
										{transfer.items.map((item) => {
											const itemTitle =
												itemNameMap.get(item.inventoryItemId) ??
												`Позиция ${formatShortEntityCode(item.inventoryItemId, 8)}`;
											return (
												<div
													key={item.id}
													className="p-2.5 bg-[var(--paper-soft)]/50 space-y-2"
												>
													<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
														<div>
															<span className="font-medium text-[var(--ink)]">
																{itemTitle}
															</span>
															{item.lotNumber && (
																<span className="ml-2 text-[var(--ink-muted)]">
																	Партия: {item.lotNumber}
																</span>
															)}
															{item.expiresAt && (
																<span className="ml-2 text-[var(--ink-muted)]">
																	Годен до: {formatClinicDate(item.expiresAt, { timeZone: resolvedTimeZone })}
																</span>
															)}
														</div>
														<div className="flex items-center gap-3">
															<span>Отправлено: {item.qtyDispatched}</span>
															{item.qtyReceived !== null && (
																<span>Принято: {item.qtyReceived}</span>
															)}
															<DenteMoney kopecks={item.unitCostKopecks} />
														</div>
													</div>

													{isReceivingThis && (
														<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
															<DenteInput
																label="Фактически принято"
																type="number"
																min="0"
																step="any"
																value={receiveQtyMap[item.id] ?? item.qtyDispatched}
																onChange={(e) =>
																	setReceiveQtyMap((prev) => ({
																		...prev,
																		[item.id]: e.target.value,
																	}))
																}
															/>
															<DenteInput
																label="Причина расхождения (если отличается)"
																placeholder="Недостача, бой или замена"
																value={receiveReasonMap[item.id] ?? ""}
																onChange={(e) =>
																	setReceiveReasonMap((prev) => ({
																		...prev,
																		[item.id]: e.target.value,
																	}))
																}
															/>
														</div>
													)}
												</div>
											);
										})}
									</div>

									{inspectedTransferId === transfer.id && (
										<div
											className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-2 text-xs"
											data-testid={`stock-transfer-detail-panel-${transfer.id}`}
										>
											{detailQuery.isLoading ? (
												<DenteSkeleton variant="row" lines={2} />
											) : detailQuery.isError ? (
												<div className="flex items-center justify-between gap-2 text-[var(--danger)]">
													<span>
														{detailQuery.error?.message ||
															"Не удалось загрузить детали перемещения"}
													</span>
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														onClick={() => void detailQuery.refetch()}
													>
														Повторить
													</DenteButton>
												</div>
											) : detailQuery.data ? (
												<div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[var(--ink-muted)]">
													<div>
														Статус:{" "}
														<strong className="text-[var(--ink)]">
															{TRANSFER_STATUS_META[detailQuery.data.status].label}
														</strong>
													</div>
													<div>
														Отгружено:{" "}
														<strong className="text-[var(--ink)]">
															{detailQuery.data.dispatchedAt
																? formatClinicDateTime(detailQuery.data.dispatchedAt, { timeZone: resolvedTimeZone })
																: "Ожидает отгрузки"}
														</strong>
													</div>
													<div>
														Принято:{" "}
														<strong className="text-[var(--ink)]">
															{detailQuery.data.receivedAt
																? formatClinicDateTime(detailQuery.data.receivedAt, { timeZone: resolvedTimeZone })
																: "Не принято"}
														</strong>
													</div>
													{detailQuery.data.notes ? (
														<div className="sm:col-span-3 text-[var(--ink)]">
															Комментарий: {detailQuery.data.notes}
														</div>
													) : null}
												</div>
											) : null}
										</div>
									)}

									{isReceivingThis && (
										<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
											<DenteCheckbox
												label="Начислить стоимость партии в межфилиальный клиринг"
												checked={createClearingCharge}
												onChange={(e) => setCreateClearingCharge(e.target.checked)}
												className="min-h-[36px]"
											/>

											<div className="flex items-center gap-2">
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={resetReceiveDraft}
												>
													Отмена
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													loading={receiveMutation.isPending}
													className="border-[var(--primary)] text-[var(--primary-text)]"
													leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
													onClick={() => void handleConfirmReceive(transfer)}
													data-testid={`btn-confirm-receive-${transfer.id}`}
												>
													Подтвердить приёмку
												</DenteButton>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>
				)}
			</DenteCard>
		</div>
	);
};
