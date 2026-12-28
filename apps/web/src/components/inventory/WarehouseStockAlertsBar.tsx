import { CheckCircle2, Info } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { clientLogger } from "../../services/logging/clientLogger.js";
import { WarehouseStockAlertBadges } from "./WarehouseStockAlertBadges.js";
import { WarehouseStockAlertsActions } from "./WarehouseStockAlertsActions.js";
import {
	calculateWarehouseStockAlertMetrics,
	loadWarehouseAlertsSummary,
	type InventoryAlertsResponse,
	type WarehouseStockAlertsBarProps,
} from "./warehouseStockAlertsEngine.js";

export type { WarehouseStockAlertsBarProps } from "./warehouseStockAlertsEngine.js";

/**
 * Панель оперативных складских уведомлений (Мандаты 8e, 8n, 8z).
 * Декомпозирована строго <= 120 строк по Мандату 8b.
 */
export const WarehouseStockAlertsBar: React.FC<
	WarehouseStockAlertsBarProps
> = ({
	items,
	onOpenWaybills,
	onOpenBatchTracking,
	onOpenInventoryAudit,
	className = "",
	referenceDate,
}) => {
	const [serverAlerts, setServerAlerts] = useState<InventoryAlertsResponse | null>(null);
	const refreshServerAlerts = useCallback(async (signal?: AbortSignal) => {
		if (typeof window === "undefined" || typeof window.fetch !== "function") return;
		try {
			const data = await loadWarehouseAlertsSummary(signal);
			if (!signal?.aborted) setServerAlerts(data);
		} catch (err: unknown) {
			if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) return;
			clientLogger.warn("[WarehouseStockAlertsBar] Ошибка загрузки сводки склада", err, {
				module: "InventoryAlerts",
			});
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void refreshServerAlerts(controller.signal);
		return () => controller.abort();
	}, [items.length, refreshServerAlerts]);

	const metrics = useMemo(() => {
		const local = calculateWarehouseStockAlertMetrics(items, referenceDate);
		if (!serverAlerts) return local;
		const s = serverAlerts.summary;
		const lowStockCount = Math.max(local.lowStockCount, s.lowStockCount);
		const zeroStockCount = Math.max(local.zeroStockCount, s.outOfStockCount);
		const expiredCount = Math.max(local.expiredCount, s.expiredCount);
		const expiringSoonCount = Math.max(local.expiringSoonCount, s.expiringSoonCount);
		return {
			...local,
			lowStockCount,
			zeroStockCount,
			expiredCount,
			expiringSoonCount,
			hasAlerts:
				local.overdraftCount > 0 ||
				lowStockCount > 0 ||
				zeroStockCount > 0 ||
				expiredCount > 0 ||
				expiringSoonCount > 0,
		};
	}, [items, referenceDate, serverAlerts]);

	if (!metrics.hasAlerts) {
		if (metrics.zeroStockNoThresholdCount > 0) {
			return (
				<div
					className={`warehouse-stock-alerts-bar px-3 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink-muted)] flex items-center text-xs gap-2 ${className}`}
					data-testid="warehouse-alerts-bar-zero-neutral"
				>
					<div className="flex items-center gap-2 min-w-0">
						<Info
							size={16}
							className="text-[var(--ink-muted)] shrink-0"
						/>
						<span className="font-medium break-words">
							Нулевой остаток без порога: {metrics.zeroStockNoThresholdCount} поз. — списание в минус разрешено
						</span>
					</div>
				</div>
			);
		}
		return (
			<div
				className={`warehouse-stock-alerts-bar px-3 py-2 rounded-xl bg-teal-500/10 border border-teal-500/20 text-teal-900 dark:text-teal-200 flex items-center text-xs gap-2 ${className}`}
				data-testid="warehouse-alerts-bar-clean"
			>
				<div className="flex items-center gap-2 min-w-0">
					<CheckCircle2
						size={16}
						className="text-teal-600 dark:text-teal-400 shrink-0"
					/>
					<span className="font-semibold truncate">
						Запасы в норме: дефицита и просроченных партий нет
					</span>
				</div>
			</div>
		);
	}

	return (
		<section
			className={`warehouse-stock-alerts-bar p-2.5 rounded-xl border flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink)] ${className}`}
			data-testid="warehouse-stock-alerts-bar"
			aria-label="Оперативные складские предупреждения"
		>
			<WarehouseStockAlertBadges metrics={metrics} />
			{(onOpenWaybills || onOpenBatchTracking || onOpenInventoryAudit) ? (
				<WarehouseStockAlertsActions
					onOpenWaybills={onOpenWaybills}
					onOpenBatchTracking={onOpenBatchTracking}
					onOpenInventoryAudit={onOpenInventoryAudit}
				/>
			) : null}
		</section>
	);
};

export default WarehouseStockAlertsBar;
