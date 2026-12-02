import React from "react";
import { RefreshCw, Zap } from "lucide-react";
import type { BactericidalEquipment } from "@dental/shared";
import { DenteBadge, DenteButton, DenteCard } from "../../ui/index.js";

export interface BactericidalEquipmentCardItem extends BactericidalEquipment {
	readonly lampWarningMessage?: string | null | undefined;
	readonly isLampCritical?: boolean | null | undefined;
}

export interface BactericidalFleetCardProps {
	readonly eq: BactericidalEquipmentCardItem;
	readonly onPreShift30Min: (id: string) => void;
	readonly onReplaceLamps: (id: string, brand: string) => void;
	readonly submitting: boolean;
}

export function BactericidalFleetCard({
	eq,
	onPreShift30Min,
	onReplaceLamps,
	submitting,
}: BactericidalFleetCardProps) {
	const fillClass = eq.lampStatus === "expired_replace_now"
		? "expired" : eq.lampStatus === "warning_replace_soon" ? "warning" : "normal";
	const statusTone = fillClass === "expired" ? "danger" : fillClass === "warning" ? "warning" : "success";
	const statusLabel = fillClass === "expired" ? "Ресурс исчерпан" : fillClass === "warning" ? "Скоро замена" : "Норма";

	return (
		<DenteCard
			padding="md"
			className={`flex flex-col gap-2 bg-[var(--paper-soft)] ${
				eq.lampStatus === "expired_replace_now" ? "border-red-500/50" : ""
			}`}
		>
			<div className="flex justify-between items-start gap-2">
				<div>
					<div className="font-semibold text-sm text-[var(--ink)]">{eq.deviceBrand}</div>
					<div className="text-xs text-[var(--ink-muted)]">{eq.roomName} (V = {eq.roomVolumeM3} м³)</div>
				</div>
				<DenteBadge tone={statusTone}>{statusLabel}</DenteBadge>
			</div>

			<div className="text-xs text-[var(--ink-muted)]">
				Зав. №: <strong className="text-[var(--ink)]">{eq.serialNumber}</strong> | Лампы: {eq.lampType} ({eq.lampCount} шт.)
			</div>

			<div>
				<div className="flex justify-between text-xs text-[var(--ink)]">
					<span>Наработка: <strong>{eq.totalOperatingHours} ч</strong></span>
					<span>Лимит: <strong>{eq.maxLampHours} ч</strong></span>
				</div>
				<div className="sanpin-progress-track">
					<div className={`sanpin-progress-fill ${fillClass}`} style={{ width: `${Math.min(100, (eq.totalOperatingHours / eq.maxLampHours) * 100)}%` }} />
				</div>
				<div className="flex justify-between text-[11px] mt-1 text-[var(--ink-muted)]">
					<span>Остаток ресурса: <strong>{eq.remainingLampHours} ч</strong> ({eq.remainingLampPercent}%)</span>
					{eq.lastLampReplacementDate && <span>Замена: {eq.lastLampReplacementDate}</span>}
				</div>
			</div>

			{eq.lampWarningMessage && (
				<div className={`text-xs font-semibold ${eq.isLampCritical ? "text-[var(--danger)]" : "text-amber-600 dark:text-amber-400"}`}>
					{eq.lampWarningMessage}
				</div>
			)}

			<div className="mt-auto pt-2 flex justify-end gap-2 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onPreShift30Min(eq.id)}
					loading={submitting}
					leftIcon={<Zap className="w-4 h-4 text-[var(--primary)]" />}
					className="text-[var(--primary)] border-[var(--primary)]/40"
					title="Включить этот аппарат на 30 мин перед сменой (предоперационная подготовка кабинета)"
					data-testid={`bactericidal-card-quick-30min-${eq.id}`}
				>
					30 мин перед сменой
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onReplaceLamps(eq.id, eq.deviceBrand)}
					leftIcon={<RefreshCw className="w-4 h-4" />}
				>
					Замена ламп (сброс)
				</DenteButton>
			</div>
		</DenteCard>
	);
}
