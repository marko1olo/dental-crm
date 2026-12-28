import { AlertTriangle, Clock, Info, ShieldAlert } from "lucide-react";
import type React from "react";
import type { WarehouseStockAlertMetrics } from "./warehouseStockAlertsEngine.js";

export interface WarehouseStockAlertBadgesProps {
	readonly metrics: WarehouseStockAlertMetrics;
}

export const WarehouseStockAlertBadges: React.FC<
	WarehouseStockAlertBadgesProps
> = ({ metrics }) => (
	<div className="flex items-center gap-2 flex-wrap min-w-0">
		{metrics.overdraftCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 shrink-0"
				title="Недостаточно остатков на складе — списание прошло в минус, работу врача можно продолжать. Примите накладную, чтобы закрыть минус."
				data-testid="alert-overdraft-badge"
			>
				<ShieldAlert
					size={15}
					className="text-amber-600 dark:text-amber-400 shrink-0"
				/>
				<span>
					Ожидается поставка (дефицит: {metrics.overdraftCount} поз.)
				</span>
			</div>
		)}
		{metrics.zeroStockCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/15 border border-amber-500/30 text-amber-900 dark:text-amber-200 shrink-0"
				title="Остаток на нуле при заданном мин. запасе — списание пройдёт в минус, приём не блокируется. Примите накладную, чтобы пополнить запас."
				data-testid="alert-zero-stock-badge"
			>
				<AlertTriangle
					size={15}
					className="text-amber-600 dark:text-amber-400 shrink-0"
				/>
				<span>Дефицит: {metrics.zeroStockCount} поз.</span>
			</div>
		)}
		{metrics.zeroStockNoThresholdCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--paper)] border border-[var(--line)] text-[var(--ink-muted)] shrink-0"
				title="Минимальный запас не задан — списание в минус разрешено."
				data-testid="alert-zero-no-threshold-badge"
			>
				<Info
					size={15}
					className="text-[var(--ink-muted)] shrink-0"
				/>
				<span>Нулевой остаток без порога: {metrics.zeroStockNoThresholdCount} поз.</span>
			</div>
		)}
		{metrics.lowStockCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-orange-500/15 border border-orange-500/30 text-orange-900 dark:text-orange-200 shrink-0"
				title="Остаток на складе ниже критического порога. Рекомендуется сформировать заказ поставщику."
				data-testid="alert-low-stock-badge"
			>
				<AlertTriangle
					size={15}
					className="text-orange-600 dark:text-orange-400 shrink-0"
				/>
				<span>Заканчивается: {metrics.lowStockCount} поз.</span>
			</div>
		)}
		{(metrics.expiredCount > 0 || metrics.expiringSoonCount > 0) && (
			<div
				className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border shrink-0 ${
					metrics.expiredCount > 0
						? "bg-rose-500/15 border-rose-500/30 text-rose-900 dark:text-rose-200"
						: "bg-amber-500/15 border-amber-500/30 text-amber-900 dark:text-amber-200"
				}`}
				title="Контроль сроков годности"
				data-testid="alert-fefo-expiry-badge"
			>
				<Clock
					size={15}
					className={
						metrics.expiredCount > 0
							? "text-rose-600 dark:text-rose-400 shrink-0"
							: "text-amber-600 dark:text-amber-400 shrink-0"
					}
				/>
				<span>
					{metrics.expiredCount > 0
						? `Просрочено: ${metrics.expiredCount} поз.`
						: `Истекает срок: ${metrics.expiringSoonCount} поз.`}
				</span>
			</div>
		)}
	</div>
);
