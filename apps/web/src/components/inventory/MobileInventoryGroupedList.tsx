import React, { useCallback, useEffect, useState } from "react";
import { generateUuidV7 } from "@dental/shared";
import { AlertTriangle, RefreshCw } from "lucide-react";
import {
	extractCleanServerErrorMessage,
	readApiErrorPayload,
} from "../../lib/apiResponseHandler.js";
import { adjustInventoryStockRawApi } from "../../services/inventoryApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { showToast } from "../GlobalToast.js";
import { DenteButton, DenteVirtualList } from "../ui/index.js";
import { getInventoryClinicTodayYmd } from "./clinicDateHelpers.js";
import { getExpiryTrafficLight } from "./fefo/fefoTrafficLightCore.js";
import { MobileInventoryInboundDrawer } from "./MobileInventoryInboundDrawer.js";
import {
	type MobileInventoryCategoryType,
	type MobileInventoryGroupedListProps,
	matchesCategory,
	getItemCategoryType,
	MOBILE_INVENTORY_CATEGORIES,
	useMobileInventoryLogic,
	MobileInventoryHeaderBar,
	MobileInventoryCategoryChips,
	MobileInventoryItemCard,
	MobileInventoryEmptyState,
	MobileInventoryBottomBar,
} from "./mobileGroupedListModules/index.js";

export type { MobileInventoryCategoryType, MobileInventoryGroupedListProps };
export { matchesCategory, getItemCategoryType, MOBILE_INVENTORY_CATEGORIES };

export const MobileInventoryGroupedList: React.FC<MobileInventoryGroupedListProps> = (props) => {
	const { items, organizationId, searchQuery, onSearchChange, onClearSearch, selectedCategory, onSelectCategory, getHeaders } = props;
	const { onQuickDeduct, onReceiveItem, onSelectItem, onEditItem, onOpenInboundInvoice, onOpenShiftDeduction, onOpenStorno, onRefresh, loadError, onRetry } = props;
	const logic = useMobileInventoryLogic(items, organizationId, searchQuery, selectedCategory, onQuickDeduct, onReceiveItem, onRefresh, getHeaders);
	const isInitialLoadError = Boolean(loadError && items.length === 0);
	const [inboundError, setInboundError] = useState<string | null>(null);
	const [listHeightPx, setListHeightPx] = useState<number>(() =>
		typeof window !== "undefined"
			? Math.max(280, Math.min(720, Math.round(window.innerHeight - 280)))
			: 420,
	);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const updateHeight = () => {
			setListHeightPx(Math.max(280, Math.min(720, Math.round(window.innerHeight - 280))));
		};
		updateHeight();
		window.addEventListener("resize", updateHeight);
		return () => window.removeEventListener("resize", updateHeight);
	}, []);

	const submitInboundRequest = useCallback(async () => {
		if (!logic.drawerTargetItem) {
			showToast("Выберите материал для пополнения склада", "warning");
			return;
		}
		if (logic.drawerQuantity <= 0) {
			showToast("Укажите количество для добавления на склад", "warning");
			return;
		}
		setInboundError(null);
		logic.setIsSubmittingInbound(true);
		logic.triggerHaptic();
		try {
			if (onReceiveItem) {
				await onReceiveItem(logic.drawerTargetItem, logic.drawerQuantity, logic.drawerLotNumber, logic.drawerExpDate);
				showToast(`Добавлено на склад: ${logic.drawerQuantity} ед. «${logic.drawerTargetItem.name}»`, "success");
				logic.setIsInboundDrawerOpen(false);
			} else {
				const res = await adjustInventoryStockRawApi(
					organizationId,
					logic.drawerTargetItem.id,
					{
						adjustment: logic.drawerQuantity,
						allowOverdraft: false,
						lotNumber: logic.drawerLotNumber,
						expirationDate: logic.drawerExpDate,
						reason: "Добавление партии в мобильном интерфейсе",
					},
					{
						headers: getHeaders ? getHeaders({ "Content-Type": "application/json" }) : undefined,
						idempotencyKey: generateUuidV7(),
					},
				);
				if (res.ok) {
					showToast(`Добавлено на склад: +${logic.drawerQuantity} ед. «${logic.drawerTargetItem.name}»`, "success");
					logic.setIsInboundDrawerOpen(false);
					if (onRefresh) onRefresh();
				} else {
					const payload = await readApiErrorPayload(res);
					const msg = extractCleanServerErrorMessage(
						payload,
						"Не удалось добавить партию на склад. Введённые поля сохранены — нажмите «Повторить».",
					);
					setInboundError(msg);
					showToast(msg, "error");
				}
			}
		} catch (err) {
			clientLogger.warn("Сбой сети при добавлении партии на склад", err, {
				module: "MobileInventoryGroupedList",
				organizationId,
			});
			const msg =
				err instanceof Error && err.message.trim()
					? `Не удалось добавить партию: ${err.message}. Введённые поля сохранены.`
					: "Нет связи с сервером — партия не добавлена, введённые поля сохранены.";
			setInboundError(msg);
			showToast(msg, "error");
		} finally {
			logic.setIsSubmittingInbound(false);
		}
	}, [getHeaders, logic, onReceiveItem, onRefresh, organizationId]);

	const handleSubmitInbound = (e: React.FormEvent) => {
		e.preventDefault();
		void submitInboundRequest();
	};

	return (
		<div className="mobile-inventory-container" data-testid="mobile-inventory-container">
			<MobileInventoryHeaderBar
				totalCount={items.length} lowStockCount={logic.lowStockCount}
				searchQuery={searchQuery} onSearchChange={onSearchChange} onClearSearch={onClearSearch}
				onOpenMdlpScanning={props.onOpenMdlpScanning}
				hideTitleText={props.hideTitleText}
				isLoadError={isInitialLoadError}
			/>
			{!isInitialLoadError && (
				<MobileInventoryCategoryChips
					selectedCategory={selectedCategory} categoryCounts={logic.categoryCounts}
					onSelectCategory={onSelectCategory} triggerHaptic={logic.triggerHaptic}
				/>
			)}
			{(() => {
				const clinicTodayRef = new Date(`${getInventoryClinicTodayYmd()}T12:00:00Z`);
				const negativeCount = items.filter((it) => Number(it.stockQuantity) < 0).length;
				const expiredCount = items.filter((it) => {
					if (!it.expirationDate) return false;
					return getExpiryTrafficLight(it.expirationDate, clinicTodayRef).status === "expired";
				}).length;
				if (negativeCount === 0 && expiredCount === 0) return null;
				const alerts: string[] = [];
				if (negativeCount > 0) alerts.push(`В минус ${negativeCount}`);
				if (expiredCount > 0) alerts.push(`Просрочено ${expiredCount}`);
				return (
					<div
						data-testid="mobile-inventory-alert-strip"
						className="mx-3 mb-2 px-3 py-1.5 rounded-lg border border-[var(--warn-fg)]/30 bg-[var(--warn-bg)]/40 text-xs font-medium text-[var(--warn-fg)]"
					>
						{alerts.join(" · ")}
					</div>
				);
			})()}
			<MobileInventoryBottomBar
				onOpenInboundDrawer={() => logic.handleOpenInboundDrawer()}
				onOpenInboundInvoice={onOpenInboundInvoice}
				onOpenShiftDeduction={onOpenShiftDeduction}
				onOpenSupply={props.onOpenSupply}
				onOpenStorno={onOpenStorno}
				onOpenMdlpScanning={props.onOpenMdlpScanning}
				hasLoadError={isInitialLoadError}
			/>

			{isInitialLoadError ? (
				<div
					className="mx-3 my-4 p-4 rounded-2xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 text-[var(--ink)] flex flex-col items-center text-center gap-3"
					role="alert"
					data-testid="mobile-inventory-load-error"
				>
					<AlertTriangle className="w-6 h-6 text-[var(--danger)] shrink-0" aria-hidden="true" />
					<div className="space-y-1">
						<p className="m-0 text-sm font-semibold text-[var(--ink)]">
							Не удалось загрузить остатки склада
						</p>
						<p className="m-0 text-xs text-[var(--ink-muted)]">
							Проверьте связь с сервером и попробуйте снова.
						</p>
					</div>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						className="min-h-[44px]"
						onClick={() => {
							if (onRetry) onRetry();
							else if (onRefresh) onRefresh();
						}}
						data-testid="mobile-inventory-retry-btn"
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
					>
						Повторить
					</DenteButton>
				</div>
			) : logic.displayItems.length > 0 ? (
				<DenteVirtualList
					items={logic.displayItems}
					itemHeightPx={104}
					containerHeightPx={listHeightPx}
					overscan={3}
					getItemKey={(item) => item.id}
					className="mobile-inventory-grouped-inset shrink-0"
					dataTestId="mobile-inventory-grouped-card"
					renderItem={(item) => (
						<MobileInventoryItemCard
							item={item}
							isDeducting={Boolean(logic.deductingItemIds[item.id])}
							onClick={() => {
								logic.triggerHaptic();
								if (onSelectItem) onSelectItem(item);
								else if (onEditItem) onEditItem(item);
								else logic.handleOpenInboundDrawer(item);
							}}
							onQuickDeduct={logic.handleExecuteQuickDeduct}
						/>
					)}
				/>
			) : (
				<MobileInventoryEmptyState
					searchQuery={searchQuery}
					onClearSearch={onClearSearch}
					onOpenInbound={() => logic.handleOpenInboundDrawer()}
				/>
			)}

			<MobileInventoryInboundDrawer
				isOpen={logic.isInboundDrawerOpen}
				onClose={() => {
					setInboundError(null);
					logic.setIsInboundDrawerOpen(false);
				}}
				drawerTargetItem={logic.drawerTargetItem} items={items}
				drawerQuantity={logic.drawerQuantity} setDrawerQuantity={logic.setDrawerQuantity}
				drawerLotNumber={logic.drawerLotNumber} setDrawerLotNumber={logic.setDrawerLotNumber}
				drawerExpDate={logic.drawerExpDate} setDrawerExpDate={logic.setDrawerExpDate}
				onSelectTargetItem={(found) => { logic.setDrawerTargetItem(found); logic.setDrawerCustomName(found.name); }}
				onSubmitInbound={handleSubmitInbound} isSubmittingInbound={logic.isSubmittingInbound}
				inboundError={inboundError}
				onRetryInbound={() => void submitInboundRequest()}
				onOpenInboundInvoice={onOpenInboundInvoice} triggerHaptic={logic.triggerHaptic}
			/>
		</div>
	);
};

export default MobileInventoryGroupedList;
