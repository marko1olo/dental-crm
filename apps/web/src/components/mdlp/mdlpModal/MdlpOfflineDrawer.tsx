import type React from "react";
import { CheckCheck, Clock, X } from "lucide-react";
import { DenteButton } from "../../ui";
import type { MdlpOfflinePackage } from "./types.js";

export interface MdlpOfflineDrawerProps {
	readonly show: boolean;
	readonly offlineQueue: readonly MdlpOfflinePackage[];
	readonly onToggle: () => void;
	readonly onSyncOfflineQueue: () => void;
}

export const MdlpOfflineDrawer: React.FC<MdlpOfflineDrawerProps> = ({
	show,
	offlineQueue,
	onToggle,
	onSyncOfflineQueue,
}) => {
	if (!show) return null;

	return (
		<div className="mdlp-offline-drawer" data-testid="mdlp-offline-drawer">
			<div className="mdlp-offline-drawer-header">
				<span className="mdlp-offline-drawer-title">
					<Clock className="w-4 h-4 text-cyan-400" />
					<span>Пакеты в фоновом офлайн-буфере ({offlineQueue.length})</span>
				</span>
				<div className="flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onSyncOfflineQueue}
						data-testid="sync-offline-queue-btn"
						leftIcon={<CheckCheck className="w-3.5 h-3.5 text-emerald-400" />}
					>
						Отправить в систему маркировки
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onToggle}
						aria-label="Закрыть список офлайн-буфера"
						leftIcon={<X className="w-4 h-4" />}
					/>
				</div>
			</div>
			<div className="mdlp-offline-list">
				{offlineQueue.map((pkg) => (
					<div key={pkg.id} className="mdlp-offline-pkg-row">
						<div>
							<div className="font-mono font-bold text-xs text-[var(--ink)]">{pkg.id}</div>
							<div className="text-[10px] text-[var(--muted)]">
								{pkg.createdAt} · {pkg.docNum} · {pkg.reason}
							</div>
						</div>
						<div className="text-right">
							<div className="text-xs font-bold text-teal-400">{pkg.itemsCount} поз.</div>
							<div className="text-[10px] text-[var(--muted)]">
								{pkg.totalCostRub} ₽ · {pkg.status === "synced" ? "Отправлен" : "В очереди"}
							</div>
						</div>
					</div>
				))}
			</div>
		</div>
	);
};
