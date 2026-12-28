import type { HardwareTier } from "@dental/shared";
import { BatteryLow, Cpu, RotateCw, Sparkles, Zap } from "lucide-react";
import React from "react";
import type { HardwareAdaptiveSettings, HardwareProfile } from "../../../lib/hardwareCapabilities";
import { DenteButton } from "../../ui";

interface DoctorCbctHardwareBarProps {
	hwProfile: HardwareProfile;
	hwAdaptive: HardwareAdaptiveSettings;
	overrideTier: HardwareTier | null;
	isReevaluating: boolean;
	onReevaluate: () => void;
	onSelectTier: (tier: HardwareTier | null) => void;
}

const TIER_LABELS_RU: Readonly<Record<HardwareTier, string>> = {
	potato: "Минимальный",
	low: "Базовый",
	balanced: "Сбалансированный",
	ultra: "Максимальный",
};

const TIER_OPTIONS = [
	{ key: null, label: "Авто" },
	{ key: "potato" as const, label: "Минимальный" },
	{ key: "low" as const, label: "Базовый" },
	{ key: "balanced" as const, label: "Сбалансированный" },
	{ key: "ultra" as const, label: "Максимальный" },
];

export function DoctorCbctHardwareBar({
	hwProfile, hwAdaptive, overrideTier, isReevaluating, onReevaluate, onSelectTier,
}: DoctorCbctHardwareBarProps) {
	const tierBadgeColor = hwProfile.tier === "ultra" ? "bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-500/30"
		: hwProfile.tier === "balanced" ? "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30"
		: hwProfile.tier === "low" ? "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30"
		: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";

	return (
		<div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-3 text-xs" data-testid="cbct-hardware-auto-adaptation-bar">
			<div className="flex items-center gap-2.5">
				<div className="w-7 h-7 rounded-lg bg-teal-500/15 text-[var(--teal)] flex items-center justify-center shrink-0 border border-teal-500/30">
					<Cpu size={15} />
				</div>
				<div>
					<div className="flex items-center gap-1.5 flex-wrap">
						<span className="font-semibold text-[var(--ink)]">Качество объёма:</span>
						<span className={`px-2 py-0.5 rounded font-semibold text-xs border ${tierBadgeColor}`} data-testid="cbct-hardware-tier-badge">
							{TIER_LABELS_RU[hwProfile.tier]}
						</span>
						<details className="text-xs text-[var(--ink-muted)]">
							<summary className="cursor-pointer select-none hover:text-[var(--ink)]">
								Подробнее о видеокарте
							</summary>
							<div className="mt-1 p-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] space-y-1">
								<div>Профиль: {hwProfile.tier} ({hwProfile.score}/100)</div>
								<div>
									{hwProfile.isHybridGraphics
										? `Гибридная графика: ${hwProfile.discreteGpuRenderer || "дискретная"}`
										: hwProfile.gpuType === "discrete"
											? `Дискретная видеокарта: ${hwProfile.gpuRenderer || "не определена"}`
											: hwProfile.gpuRenderer || "Встроенная видеокарта"}
								</div>
							</div>
						</details>
						{hwProfile.isBatterySaving && (
							<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[10px] bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30" data-testid="cbct-battery-saving-badge">
								<BatteryLow size={12} className="shrink-0" />
								<span>Экономия заряда (30 FPS)</span>
							</span>
						)}
					</div>
					<div className="text-[11px] text-[var(--muted)] mt-0.5">
						Масштаб объёма 3D: <strong className="font-mono text-[var(--ink)]">{hwAdaptive.ctDownsampleFactor}×</strong> • Пакет срезов: <strong className="font-mono text-[var(--ink)]">{hwAdaptive.ctSliceBatchSize}</strong>
					</div>
				</div>
			</div>

			<div className="flex flex-wrap items-center gap-2 max-w-full min-w-0">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onReevaluate}
					disabled={isReevaluating}
					data-testid="button-reevaluate-hardware"
					leftIcon={<RotateCw size={12} className={isReevaluating ? "animate-spin" : ""} />}
				>
					<span>Переоценить</span>
				</DenteButton>
				<div className="flex flex-wrap max-w-full rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-1 text-[11px] gap-1">
					{TIER_OPTIONS.map((item) => {
						const isSelected = item.key === null ? overrideTier === null : overrideTier === item.key;
						return (
							<DenteButton
								key={item.label}
								type="button"
								size="sm"
								variant={isSelected ? "secondary" : "ghost"}
								onClick={() => onSelectTier(item.key)}
								className={isSelected ? "bg-[var(--paper)] shadow-xs text-[var(--ink)] font-semibold" : "text-[var(--ink-muted)]"}
								data-testid={`cbct-tier-btn-${item.key ?? "auto"}`}
							>
								{item.label}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
}
