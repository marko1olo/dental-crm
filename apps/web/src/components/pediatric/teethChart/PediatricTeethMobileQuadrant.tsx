import React, { useMemo } from "react";
import { DenteButton } from "../../ui/DenteButton";
import type {
	PediatricToothItem,
	ToothClinicalFinding,
	ToothSurfaceCode,
} from "./pediatricTeethTypes";
import { RESORPTION_STAGE_DEFINITIONS, type ResorptionStagePercent } from "@dental/shared";

interface PediatricTeethMobileQuadrantProps {
	readonly activeTooth?: number | null | undefined;
	readonly onSelectTooth?: ((t: number) => void) | undefined;
	readonly toothFindings: Readonly<Record<number, ToothClinicalFinding>>;
	readonly resorptionStages?: Readonly<Record<number, ResorptionStagePercent>> | undefined;
	readonly toothSurfaces?: Readonly<Record<number, readonly ToothSurfaceCode[]>> | undefined;
	readonly q5Teeth: readonly PediatricToothItem[];
	readonly q6Teeth: readonly PediatricToothItem[];
	readonly q7Teeth: readonly PediatricToothItem[];
	readonly q8Teeth: readonly PediatricToothItem[];
	readonly isPermanent: boolean;
}

export const FINDING_LABELS_RU: Readonly<Record<ToothClinicalFinding, string>> = {
	Healthy: "Здоров",
	Caries: "Кариес",
	Filled: "Пломба",
	EndoTreated: "Эндо",
	Watch: "Фтор",
	Crown: "Коронка",
	Extracted: "Удален",
};

export const PediatricTeethMobileQuadrant: React.FC<PediatricTeethMobileQuadrantProps> = ({
	activeTooth,
	onSelectTooth,
	toothFindings,
	resorptionStages,
	toothSurfaces,
	q5Teeth,
	q6Teeth,
	q7Teeth,
	q8Teeth,
	isPermanent,
}) => {
	const [activeQuadrant, setActiveQuadrant] = React.useState<"q5" | "q6" | "q7" | "q8">(() => {
		if (!activeTooth) return "q5";
		const q = Math.floor(activeTooth / 10);
		return q === 1 || q === 5 ? "q5" : q === 2 || q === 6 ? "q6" : q === 3 || q === 7 ? "q7" : "q8";
	});

	const meta = useMemo(() => [
		{ key: "q5" as const, label: isPermanent ? "Верх-Право (18–11)" : "Верх-Право (55–51)", short: isPermanent ? "Верх 18–11" : "Верх 55–51", teeth: q5Teeth },
		{ key: "q6" as const, label: isPermanent ? "Верх-Лево (21–28)" : "Верх-Лево (61–65)", short: isPermanent ? "Верх 21–28" : "Верх 61–65", teeth: q6Teeth },
		{ key: "q7" as const, label: isPermanent ? "Низ-Лево (31–38)" : "Низ-Лево (71–75)", short: isPermanent ? "Низ 31–38" : "Низ 71–75", teeth: q7Teeth },
		{ key: "q8" as const, label: isPermanent ? "Низ-Право (48–41)" : "Низ-Право (85–81)", short: isPermanent ? "Низ 48–41" : "Низ 85–81", teeth: q8Teeth },
	], [isPermanent, q5Teeth, q6Teeth, q7Teeth, q8Teeth]);

	const defaultQuadrantMeta = {
		key: "q5" as const,
		label: isPermanent ? "Верх-Право (18–11)" : "Верх-Право (55–51)",
		short: isPermanent ? "Верх 18–11" : "Верх 55–51",
		teeth: q5Teeth,
	};
	const currentQuad = meta.find((m) => m.key === activeQuadrant) ?? meta[0] ?? defaultQuadrantMeta;

	return (
		<div className="sm:hidden mb-2 overflow-x-clip" data-testid="pediatric-mobile-quadrant-view">
			<div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--ink-muted)]">
				<span>Квадрант детского прикуса:</span>
				<span className="font-semibold text-[var(--ink)]">{currentQuad.label}</span>
			</div>
			<div className="grid grid-cols-2 gap-1.5 mb-2.5" data-testid="pediatric-quadrants-selector">
				{meta.map((q) => {
					const isQActive = activeQuadrant === q.key;
					return (
						<DenteButton
							key={q.key}
							variant="secondary"
							size="md"
							onClick={() => {
								setActiveQuadrant(q.key);
								const first = q.teeth[0]?.toothNumber;
								if (first && onSelectTooth) onSelectTooth(first);
							}}
							className={`px-2 text-[11px] justify-between select-none [&>span]:w-full [&>span]:flex [&>span]:items-center [&>span]:justify-between ${
								isQActive ? "bg-[var(--teal-soft)] text-[var(--primary-text)] border-[var(--teal-border)] font-semibold ring-1 ring-[var(--teal-ring)]" : ""
							}`}
							data-testid={`pediatric-quadrant-btn-${q.key}`}
						>
							<span className="font-semibold truncate">{q.short}</span>
							<span className="text-[10px] font-mono shrink-0 ml-1 opacity-90">{q.teeth.length} з.</span>
						</DenteButton>
					);
				})}
			</div>
			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2">
				<div
					className={`grid gap-1.5 justify-center ${currentQuad.teeth.length >= 6 ? "grid-cols-6" : "grid-cols-5"}`}
					data-testid="pediatric-mobile-teeth-grid"
				>
					{currentQuad.teeth.map((t) => {
						const isSelected = activeTooth === t.toothNumber;
						const finding = toothFindings[t.toothNumber] ?? "Healthy";
						const res = t.isPrimary && resorptionStages ? resorptionStages[t.toothNumber] : undefined;
						return (
							<DenteButton
								key={`mob-${t.toothNumber}`}
								variant="secondary"
								size="lg"
								onClick={() => onSelectTooth?.(t.toothNumber)}
								className={`relative !h-auto flex-col items-center justify-center select-none min-w-[44px] min-h-[56px] py-1.5 px-1 [&>span]:overflow-visible [&>span]:flex [&>span]:flex-col [&>span]:items-center ${
									isSelected
										? "border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--ink)] ring-2 ring-[var(--teal-ring)] font-semibold"
										: "hover:border-[var(--teal-border)]"
								}`}
								data-testid={`pediatric-tooth-btn-${t.toothNumber}`}
							>
								{!t.isPrimary && (
									<span className="absolute -top-1.5 left-1/2 -translate-x-1/2 rounded bg-[var(--teal-soft)] border border-[var(--teal-border)] px-1 text-[8px] font-medium text-[var(--primary-text)] tracking-normal">
										Пост.
									</span>
								)}
								<span className="font-mono font-semibold text-sm">{t.label}</span>
								{finding !== "Healthy" && (
									<span className="text-[8px] font-medium truncate">
										{FINDING_LABELS_RU[finding] ?? finding}
									</span>
								)}
								{t.isPrimary && typeof res === "number" && res > 0 && (
									<span className="text-[8px] font-mono text-[var(--danger)] font-medium" data-testid={`tooth-resorption-badge-${t.toothNumber}`}>{`R${res}%`}</span>
								)}
							</DenteButton>
						);
					})}
				</div>
			</div>
		</div>
	);
};
