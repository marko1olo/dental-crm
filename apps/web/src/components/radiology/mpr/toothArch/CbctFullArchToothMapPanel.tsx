/**
 * CbctFullArchToothMapPanel.tsx — Компактная Darkroom-панель карты зубов всей дуги КЛКТ.
 *
 * Строго по `dente-odontogram-ui` и `dente-editorial-copy`:
 * - Без дев-жаргона и шифров в видимом интерфейсе.
 * - Без блокировки кнопок (`disabled`), с отменой и повтором при ошибке.
 * - Мобильные тач-цели `>= 44×44 px` при `<= 768 px`, 0px горизонтального скролла.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, RotateCw, ScanSearch, Square } from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import type { DentalArchCurve } from "../../archSpline/cbctArchSplineTypes";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { DenteButton } from "../../../ui";
import {
	runFullArchToothMapCheck,
	type FullArchToothMapCheckResult,
	type FullArchToothMapCheckSuccess,
} from "../cbctTools3DActions";
import type { FullArchProgressEvent, FullArchToothEntry } from "./archToothSdfEnsemble";

export type FullArchPanelStatus = "idle" | "running" | "error" | "done";

export interface CbctFullArchToothMapPanelProps {
	readonly volume: CbctVoxelVolume | null;
	readonly archCurve?: DentalArchCurve | null | undefined;
	readonly jawType?: "mandible" | "maxilla" | undefined;
	readonly onJumpToTooth?: ((centroidMm: Point3D, fdi: number) => void) | undefined;
	/** SSR/smoke initial state overrides without mocking internals. */
	readonly initialStatus?: FullArchPanelStatus | undefined;
	readonly initialResult?: FullArchToothMapCheckSuccess | null | undefined;
	readonly initialErrorRu?: string | null | undefined;
	readonly initialProgress?: FullArchProgressEvent | null | undefined;
}

function formatMmRu(value: number): string {
	return `${value.toFixed(1).replace(".", ",")} мм`;
}

function formatDegRu(value: number): string {
	return `${Math.round(value)}°`;
}

function getStructureLabelRu(tooth: FullArchToothEntry): string | null {
	if (tooth.structureKind === "implant") return "Имплантат";
	if (tooth.structureKind === "pontic") return "Навесная коронка";
	if (tooth.overlapFlag) return "Контакт с соседом";
	if (tooth.conflictDuplicateFdi) return "Повтор номера";
	if (tooth.qualityFlags.includes("unusual_tilt")) return "Наклон";
	if (tooth.ways === 1 || tooth.lowFdiConfidence) return "Проверить";
	return null;
}

function getRootsLabelRu(tooth: FullArchToothEntry): string {
	if (tooth.structureKind === "implant") return "опора";
	if (tooth.structureKind === "pontic") return "без корня";
	const count = tooth.roots.detectedRootCount;
	return `${count} к.`;
}

function formatMissingSummaryRu(missingFdis: readonly number[]): string | null {
	if (missingFdis.length === 0) return null;
	if (missingFdis.length >= 16) return "На дуге не найдено зубов.";
	return `Не найдены на дуге: ${missingFdis.join(", ")}`;
}

export const CbctFullArchToothMapPanel: React.FC<CbctFullArchToothMapPanelProps> = ({
	volume,
	archCurve,
	jawType = "mandible",
	onJumpToTooth,
	initialStatus = "idle",
	initialResult = null,
	initialErrorRu = null,
	initialProgress = null,
}) => {
	const [status, setStatus] = useState<FullArchPanelStatus>(
		initialResult ? "done" : initialErrorRu ? "error" : initialStatus,
	);
	const [result, setResult] = useState<FullArchToothMapCheckSuccess | null>(initialResult);
	const [errorRu, setErrorRu] = useState<string | null>(initialErrorRu);
	const [progress, setProgress] = useState<FullArchProgressEvent | null>(initialProgress);

	const abortRef = useRef<AbortController | null>(null);
	const rafRef = useRef<number | null>(null);

	const stopActiveRun = useCallback(() => {
		if (rafRef.current !== null && typeof window !== "undefined") {
			window.cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
		if (abortRef.current) {
			abortRef.current.abort();
			abortRef.current = null;
		}
	}, []);

	useEffect(() => {
		return () => {
			stopActiveRun();
		};
	}, [stopActiveRun]);

	const handleCancel = useCallback(() => {
		stopActiveRun();
		setProgress(null);
		setStatus(result ? "done" : "error");
		if (!result) {
			setErrorRu("Расчёт остановлен. Можно запустить карту зубов снова в любой момент.");
		}
	}, [result, stopActiveRun]);

	const handleRun = useCallback(() => {
		stopActiveRun();
		setErrorRu(null);
		setStatus("running");
		setProgress({
			phase: "strip",
			current: 0,
			total: 1,
			labelRu: "Подготавливаю развёртку дуги",
		});

		const controller = new AbortController();
		abortRef.current = controller;

		const execute = () => {
			rafRef.current = null;
			if (controller.signal.aborted) return;
			try {
				const res: FullArchToothMapCheckResult = runFullArchToothMapCheck(volume, {
					archCurve: archCurve ?? null,
					arch: jawType === "maxilla" ? "upper" : "lower",
					signal: controller.signal,
					onProgress: (ev) => {
						if (!controller.signal.aborted) {
							setProgress(ev);
						}
					},
				});
				if (controller.signal.aborted) return;
				if (!res.ok) {
					setResult(null);
					setErrorRu(res.messageRu);
					setStatus("error");
					return;
				}
				setResult(res);
				setErrorRu(null);
				setStatus("done");
			} catch (err: unknown) {
				clientLogger.warn("[CbctFullArchToothMapPanel] Calculation failed", err);
				setResult(null);
				setErrorRu("Не удалось построить карту зубов. Проверьте загрузку снимка и нажмите «Повторить».");
				setStatus("error");
			} finally {
				if (abortRef.current === controller) {
					abortRef.current = null;
				}
				setProgress(null);
			}
		};

		if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
			rafRef.current = window.requestAnimationFrame(execute);
		} else {
			execute();
		}
	}, [archCurve, jawType, stopActiveRun, volume]);

	const implantCount = result ? result.teeth.filter((t) => t.structureKind === "implant").length : 0;
	const attentionCount = result ? result.teeth.filter((t) => t.hasAttentionFlag).length : 0;
	const missingSummary = result ? formatMissingSummaryRu(result.missingFdis) : null;
	const progressPct =
		progress && progress.total > 0
			? Math.max(8, Math.min(100, Math.round((progress.current / progress.total) * 100)))
			: 20;

	return (
		<div
			className="flex flex-col gap-2.5 text-xs text-[var(--ink)] overflow-x-clip"
			data-testid="cbct-full-arch-tooth-map-panel"
		>
			{status === "idle" && (
				<div className="flex flex-col gap-2" data-testid="cbct-full-arch-idle">
					<p className="text-[11px] leading-snug text-[var(--ink-muted)]">
						Выделит зубы вдоль дуги, покажет длину, ширину, наклон и отметит возможные имплантаты, навесные коронки и сомнительные контакты.
					</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleRun}
						className="w-full justify-center h-9 max-md:[&.dente-ui-btn]:min-h-[44px] gap-1.5"
						data-testid="cbct-full-arch-run-btn"
						leftIcon={<ScanSearch className="w-4 h-4 shrink-0" />}
					>
						<span>Построить карту зубов</span>
					</DenteButton>
				</div>
			)}

			{status === "running" && (
				<div
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-2.5 flex flex-col gap-2"
					role="status"
					data-testid="cbct-full-arch-running"
				>
					<div className="flex items-center justify-between gap-2 text-[11px]">
						<span className="font-medium text-[var(--ink)]">
							{progress?.labelRu ?? "Строю карту зубов"}
						</span>
						<span className="font-mono tabular-nums text-[var(--ink-muted)]">
							{progressPct}%
						</span>
					</div>
					<div className="h-1.5 w-full rounded-full bg-[var(--line)] overflow-hidden">
						<div
							className="h-full rounded-full bg-[var(--primary)] transition-all duration-150"
							style={{ width: `${progressPct}%` }}
						/>
					</div>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleCancel}
						className="w-full justify-center h-8 max-md:[&.dente-ui-btn]:min-h-[44px] gap-1.5"
						data-testid="cbct-full-arch-cancel-btn"
						leftIcon={<Square className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Остановить расчёт</span>
					</DenteButton>
				</div>
			)}

			{status === "error" && (
				<div
					className="rounded-lg border border-[var(--warn-fg)]/45 bg-[var(--warn-bg)] px-2.5 py-2.5 flex flex-col gap-2"
					role="alert"
					data-testid="cbct-full-arch-error"
				>
					<div className="flex items-start gap-1.5 text-[11px] leading-snug text-[var(--ink)]">
						<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--warn-fg)] mt-0.5" />
						<span>{errorRu ?? "Не удалось построить карту зубов. Попробуйте снова."}</span>
					</div>
					<div className="rounded-lg bg-[var(--paper)]">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleRun}
							className="w-full justify-center h-8 max-md:[&.dente-ui-btn]:min-h-[44px] gap-1.5"
							data-testid="cbct-full-arch-retry-btn"
							leftIcon={<RotateCw className="w-4 h-4 shrink-0" />}
						>
							<span>Повторить</span>
						</DenteButton>
					</div>
				</div>
			)}

			{status === "done" && result && (
				<div className="flex flex-col gap-2" data-testid="cbct-full-arch-result">
					<div className="flex items-center justify-between gap-2 text-[11px] text-[var(--ink-muted)]">
						<span>
							Найдено: <strong className="font-mono tabular-nums text-[var(--ink)]">{result.teeth.length}</strong>
							{implantCount > 0 ? ` · Имплантаты: ${implantCount}` : ""}
							{attentionCount > 0 ? ` · Проверить: ${attentionCount}` : ""}
						</span>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleRun}
							className="h-7 min-h-0 max-md:[&.dente-ui-btn]:min-h-[44px] px-2 text-[11px] gap-1 shrink-0"
							data-testid="cbct-full-arch-rerun-btn"
							leftIcon={<RotateCw className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Пересчитать</span>
						</DenteButton>
					</div>

					<div className="rounded-lg border border-[var(--line)] divide-y divide-[var(--line)] max-h-[260px] overflow-y-auto overflow-x-clip">
						{result.teeth.map((tooth) => {
							const badge = getStructureLabelRu(tooth);
							return (
								<div key={`${tooth.segmentId}-${tooth.fdi}`} className="flex flex-col bg-[var(--paper)]">
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => onJumpToTooth?.(tooth.centroidMm, tooth.fdi)}
										className="w-full h-auto min-h-0 px-2.5 py-2 max-md:[&.dente-ui-btn]:min-h-[44px] text-left justify-start items-stretch rounded-none font-normal flex flex-col gap-1"
										data-testid={`cbct-full-arch-tooth-${tooth.fdi}`}
									>
										<div className="flex items-center justify-between gap-2 w-full">
											<span className="font-semibold text-[var(--ink)] font-mono tabular-nums">
												{tooth.fdi > 0 ? `Зуб ${tooth.fdi}` : `Фрагмент ${tooth.segmentId + 1}`}
											</span>
											{badge && (
												<span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/40">
													{badge}
												</span>
											)}
										</div>
										<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ink-muted)] font-mono tabular-nums">
											<span>Д {formatMmRu(tooth.lengthMm)}</span>
											<span>Ш {formatMmRu(tooth.widthMm)}</span>
											<span>Наклон {formatDegRu(tooth.tiltFromVerticalDeg)}</span>
											<span>{getRootsLabelRu(tooth)}</span>
										</div>
										{tooth.warningsRu.length > 0 && (
											<div className="text-[11px] leading-snug text-[var(--ink-muted)] whitespace-normal">
												{tooth.warningsRu.slice(0, 2).join(" ")}
											</div>
										)}
									</DenteButton>
								</div>
							);
						})}
					</div>

					{missingSummary && (
						<p className="text-[11px] leading-snug text-[var(--ink-muted)]">
							{missingSummary}
						</p>
					)}
				</div>
			)}
		</div>
	);
};
