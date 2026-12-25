import type React from "react";
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import { CheckCheck, Clock, Trash2, X } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { DenteButton } from "../../ui";
import type { MdlpOfflinePackage } from "./types.js";

function formatMdlpCreatedAt(iso: string, clinicTimeZone: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return formatInClinicTz(d, resolveClinicTimeZone(clinicTimeZone), "DD.MM.YYYY HH:mm");
}

export interface MdlpOfflineDrawerProps {
	readonly show: boolean;
	readonly offlineQueue: readonly MdlpOfflinePackage[];
	readonly onToggle: () => void;
	readonly onSyncOfflineQueue: () => void;
	readonly onRemoveOfflinePackage?: ((pkg: MdlpOfflinePackage) => void) | undefined;
	readonly onClearOfflineQueue?: (() => void) | undefined;
}

export const MdlpOfflineDrawer: React.FC<MdlpOfflineDrawerProps> = ({
	show,
	offlineQueue,
	onToggle,
	onSyncOfflineQueue,
	onRemoveOfflinePackage,
	onClearOfflineQueue,
}) => {
	const clinicTimeZone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? DEFAULT_CLINIC_TIMEZONE,
	);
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
					{onClearOfflineQueue && offlineQueue.length > 0 && (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={onClearOfflineQueue}
							data-testid="clear-offline-queue-btn"
							leftIcon={<Trash2 className="w-3.5 h-3.5" />}
						>
							Очистить очередь
						</DenteButton>
					)}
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
								{formatMdlpCreatedAt(pkg.createdAt, clinicTimeZone)} · {pkg.docNum} · {pkg.reason}
							</div>
						</div>
						<div className="flex items-center gap-2">
							<div className="text-right">
								<div className="text-xs font-bold text-teal-400">{pkg.itemsCount} поз.</div>
								<div className="text-[10px] text-[var(--muted)]">
									{pkg.totalCostRub} ₽ · {pkg.status === "synced" ? "Отправлен" : "В очереди"}
								</div>
							</div>
							{onRemoveOfflinePackage && (
								<DenteButton
									variant="destructive-ghost"
									size="sm"
									onClick={() => onRemoveOfflinePackage(pkg)}
									data-testid={`remove-offline-pkg-${pkg.id}`}
									title="Убрать из очереди"
									aria-label="Убрать из очереди"
									leftIcon={<Trash2 className="w-3.5 h-3.5" />}
								/>
							)}
						</div>
					</div>
				))}
			</div>
		</div>
	);
};
