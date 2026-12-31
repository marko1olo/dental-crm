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
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] shrink-0"
				title="Недостаточно остатков на складе — списание прошло в минус, работу врача можно продолжать. Примите накладную, чтобы закрыть минус."
				data-testid="alert-overdraft-badge"
			>
				<ShieldAlert
					size={15}
					className="text-current shrink-0"
				/>
				<span>
					Ожидается поставка (дефицит: {metrics.overdraftCount} поз.)
				</span>
			</div>
		)}
		{metrics.zeroStockCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] shrink-0"
				title="Остаток на нуле при заданном мин. запасе — списание пройдёт в минус, приём не блокируется. Примите накладную, чтобы пополнить запас."
				data-testid="alert-zero-stock-badge"
			>
				<AlertTriangle
					size={15}
					className="text-current shrink-0"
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
					className="text-current shrink-0"
				/>
				<span>Нулевой остаток без порога: {metrics.zeroStockNoThresholdCount} поз.</span>
			</div>
		)}
		{metrics.lowStockCount > 0 && (
			<div
				className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] shrink-0"
				title="Остаток на складе ниже критического порога. Рекомендуется сформировать заказ поставщику."
				data-testid="alert-low-stock-badge"
			>
				<AlertTriangle
					size={15}
					className="text-current shrink-0"
				/>
				<span>Заканчивается: {metrics.lowStockCount} поз.</span>
			</div>
		)}
		{(metrics.expiredCount > 0 || metrics.expiringSoonCount > 0) && (
			<div
				className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border shrink-0 ${
					metrics.expiredCount > 0
						? "bg-[var(--bad-bg)] border-[var(--bad-line)] text-[var(--bad-fg)]"
						: "bg-[var(--warn-bg)] border-[var(--warn-border)] text-[var(--warn-fg)]"
				}`}
				title="Контроль сроков годности"
				data-testid="alert-fefo-expiry-badge"
			>
				<Clock
					size={15}
					className="text-current shrink-0"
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
