/**
 * VisionOverlayLayer.tsx — Слой визуальных областей внимания 2D-снимков (ОПТГ / RVG)
 * с подтверждением/отклонением (HITL) и маркировкой по ГОСТ Р 59921.
 * Не изменяет 3D/КЛКТ компоненты (вне стоп-зоны).
 */

import React, { useCallback, useMemo, useState } from "react";
import { Check, Eye, EyeOff, MapPin, Sparkles, X } from "lucide-react";
import type { RadiologyFeedbackCalibrationResponse } from "@dental/shared";
import { showToast } from "../GlobalToast";
import { submitRadiologyAiFeedback } from "../copilot/client/v2v5AiBrainApi";
import { DenteBadge, DenteButton, DenteSelect } from "../ui/index.js";
import { DARKROOM_TOKEN_SCOPE } from "./darkroomTokens.js";

export const VISION_GOST_DISCLAIMER_RU =
	"Вспомогательная визуальная навигация, не является диагнозом";

export interface VisionNormalizedBox {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export interface VisionAttentionZoneItem {
	readonly id?: string | undefined;
	readonly findingId?: string | null | undefined;
	readonly toothCode: string;
	readonly state: string;
	readonly label: string;
	readonly confidence?: number | undefined;
	readonly box: VisionNormalizedBox;
}

export interface VisionOverlayLayerProps {
	readonly studyId: string;
	readonly deviceModel?: string | null | undefined;
	readonly zones: readonly VisionAttentionZoneItem[];
	readonly mode?: "clinician" | "patient" | undefined;
	readonly visible?: boolean | undefined;
	readonly onFeedbackRecorded?: ((res: RadiologyFeedbackCalibrationResponse) => void) | undefined;
	readonly apiBaseUrl?: string | null | undefined;
}

const FDI_TEETH_OPTIONS: readonly string[] = [
	"18", "17", "16", "15", "14", "13", "12", "11",
	"21", "22", "23", "24", "25", "26", "27", "28",
	"48", "47", "46", "45", "44", "43", "42", "41",
	"31", "32", "33", "34", "35", "36", "37", "38",
	"55", "54", "53", "52", "51", "61", "62", "63", "64", "65",
	"85", "84", "83", "82", "81", "71", "72", "73", "74", "75",
];

function resolveZoneConfidence(zone: VisionAttentionZoneItem): number {
	if (typeof zone.confidence === "number" && Number.isFinite(zone.confidence)) {
		return Math.min(1, Math.max(0, zone.confidence));
	}
	return 0.72;
}

export function resolveVisionReassignTooth(rawTooth: string | null | undefined): string | null {
	const trimmed = (rawTooth ?? "").trim();
	return trimmed.length > 0 ? trimmed : null;
}

function resolveZoneKey(zone: VisionAttentionZoneItem, idx: number): string {
	return zone.id ?? `${zone.toothCode}-${zone.state}-${idx}`;
}

export const VisionOverlayLayer: React.FC<VisionOverlayLayerProps> = ({
	studyId,
	deviceModel,
	zones,
	mode = "clinician",
	visible = true,
	onFeedbackRecorded,
	apiBaseUrl,
}) => {
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [showBorderline, setShowBorderline] = useState<boolean>(false);
	const [dismissedKeys, setDismissedKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [confirmedKeys, setConfirmedKeys] = useState<ReadonlySet<string>>(() => new Set());
	const [reassignedTeeth, setReassignedTeeth] = useState<Readonly<Record<string, string>>>({});
	const [reassignTargetTooth, setReassignTargetTooth] = useState<string>("");
	const [isReassigning, setIsReassigning] = useState<boolean>(false);
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const [calibratedThreshold, setCalibratedThreshold] = useState<number>(0.35);

	const activeZones = useMemo(
		() =>
			zones
				.map((z, idx) => ({ zone: z, key: resolveZoneKey(z, idx), conf: resolveZoneConfidence(z) }))
				.filter((entry) => !dismissedKeys.has(entry.key)),
		[zones, dismissedKeys],
	);

	const visibleZones = useMemo(
		() =>
			activeZones.filter((entry) =>
				showBorderline ? true : entry.conf >= calibratedThreshold,
			),
		[activeZones, showBorderline, calibratedThreshold],
	);

	const borderlineCount = useMemo(
		() => activeZones.filter((entry) => entry.conf < calibratedThreshold).length,
		[activeZones, calibratedThreshold],
	);

	const selectedEntry = useMemo(
		() => visibleZones.find((entry) => entry.key === selectedKey) ?? null,
		[visibleZones, selectedKey],
	);

	const sendFeedback = useCallback(
		async (
			entry: { readonly zone: VisionAttentionZoneItem; readonly key: string; readonly conf: number },
			verdict: "confirmed" | "rejected_false_positive" | "reclassified",
			opts?: { readonly fdiTooth?: string; readonly clinicalNote?: string },
		) => {
			setIsSubmitting(true);
			const nextTooth =
				opts?.fdiTooth ?? reassignedTeeth[entry.key] ?? entry.zone.toothCode;
			try {
				const res = await submitRadiologyAiFeedback(
					{
						studyId,
						findingId: entry.zone.findingId ?? null,
						...(deviceModel ? { deviceModel } : {}),
						modality: "radiograph_2d",
						fdiTooth: nextTooth || null,
						originalClass: entry.zone.state || "attention_zone",
						originalConfidence: entry.conf,
						clinicianVerdict: verdict,
						...(verdict === "reclassified"
							? { correctedClass: entry.zone.state || "attention_zone", correctedBbox: entry.zone.box }
							: {}),
						...(opts?.clinicalNote ? { clinicalNote: opts.clinicalNote } : {}),
					},
					apiBaseUrl,
				);
				setCalibratedThreshold(Math.min(0.55, res.recommendedConfidenceThreshold));
				onFeedbackRecorded?.(res);

				if (verdict === "confirmed") {
					setConfirmedKeys((prev) => new Set([...prev, entry.key]));
					showToast(nextTooth ? `Область зуба ${nextTooth} подтверждена` : "Область внимания подтверждена", "success");
				} else if (verdict === "rejected_false_positive") {
					setDismissedKeys((prev) => new Set([...prev, entry.key]));
					setSelectedKey(null);
					showToast("Отмечено как артефакт засвета", "info");
				} else {
					setReassignedTeeth((prev) => ({ ...prev, [entry.key]: nextTooth }));
					setIsReassigning(false);
					showToast(`Область перенесена на зуб ${nextTooth}`, "success");
				}
			} catch (err: unknown) {
				const msg =
					err instanceof Error ? err.message : "Не удалось сохранить отметку по снимку";
				showToast(msg, "error");
			} finally {
				setIsSubmitting(false);
			}
		},
		[studyId, deviceModel, reassignedTeeth, apiBaseUrl, onFeedbackRecorded],
	);

	if (!visible || zones.length === 0) return null;

	return (
		<div
			className="absolute inset-0 z-10 pointer-events-none select-none"
			data-testid="vision-overlay-layer"
		>
			{/* Маркировка ГОСТ Р 59921 */}
			<div
				className="pointer-events-auto absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-between gap-2"
				data-testid="vision-gost-banner"
				data-radiology-darkroom="true"
				style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
			>
				<div className="px-2.5 py-1 rounded-lg bg-[var(--palette-graphite-950)]/90 text-[11px] text-[var(--palette-graphite-100)] flex items-center gap-1.5 shadow-sm">
					<Sparkles className="w-3.5 h-3.5 text-[var(--palette-teal-300)] shrink-0" aria-hidden="true" />
					<span>{VISION_GOST_DISCLAIMER_RU}</span>
				</div>

				{mode === "clinician" && borderlineCount > 0 && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setShowBorderline((prev) => !prev)}
						data-testid="vision-toggle-borderline-btn"
						leftIcon={showBorderline ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
					>
						{showBorderline
							? "Скрыть пограничные"
							: `Пограничные (${borderlineCount})`}
					</DenteButton>
				)}
			</div>

			{/* Контуры областей внимания */}
			{visibleZones.map((entry) => {
				const { zone, key, conf } = entry;
				const isSelected = selectedKey === key;
				const isConfirmed = confirmedKeys.has(key);
				const isDashed = conf < 0.55;
				const effectiveTooth = reassignedTeeth[key] ?? zone.toothCode;
				const borderColor = isConfirmed
					? "#10b981"
					: isDashed
						? "#f59e0b"
						: "#14b8a6";

				return (
					<div
						key={key}
						role="button"
						tabIndex={0}
						data-testid={`vision-zone-box-${effectiveTooth || key}`}
						onClick={() => {
							setSelectedKey(isSelected ? null : key);
							setReassignTargetTooth(effectiveTooth || "");
							setIsReassigning(false);
						}}
						onKeyDown={(e) => {
							if (e.key === "Enter" || e.key === " ") {
								e.preventDefault();
								setSelectedKey(isSelected ? null : key);
								setReassignTargetTooth(effectiveTooth || "");
								setIsReassigning(false);
							}
						}}
						aria-label={`Область внимания зуб ${effectiveTooth}: ${zone.label}`}
						style={{
							left: `${zone.box.x * 100}%`,
							top: `${zone.box.y * 100}%`,
							width: `${zone.box.width * 100}%`,
							height: `${zone.box.height * 100}%`,
							borderColor,
							borderStyle: isDashed ? "dashed" : "solid",
							borderWidth: isSelected ? "2px" : "1.5px",
						}}
						className="pointer-events-auto absolute rounded-md bg-transparent cursor-pointer transition-colors hover:bg-[rgba(45,212,191,0.12)] focus:outline-none focus:ring-2 focus:ring-[var(--palette-teal-500)]"
					>
						<span className="absolute -top-6 left-0 px-1.5 py-0.5 rounded bg-[var(--palette-graphite-950)]/92 text-[11px] font-medium text-[var(--palette-graphite-100)] whitespace-nowrap shadow-sm">
							{effectiveTooth ? `Зуб ${effectiveTooth}` : zone.label}
						</span>
					</div>
				);
			})}

			{/* Карточка обратной связи врача по выбранной области */}
			{selectedEntry && mode === "clinician" && (
				<div
					className="pointer-events-auto absolute top-11 right-2 w-[300px] max-w-[calc(100%-16px)] max-md:top-auto max-md:bottom-11 max-md:left-2 max-md:right-2 max-md:w-auto rounded-xl border border-[var(--line)] bg-[var(--palette-graphite-900)]/95 text-[var(--palette-graphite-100)] shadow-xl p-3 space-y-2.5 text-xs"
					data-testid="vision-zone-feedback-card"
					data-radiology-darkroom="true"
					style={{ ...DARKROOM_TOKEN_SCOPE, colorScheme: "dark" }}
				>
					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<div className="font-semibold text-[var(--palette-graphite-100)] flex items-center gap-1.5">
								<span>
									{reassignedTeeth[selectedEntry.key] ?? selectedEntry.zone.toothCode
										? `Область внимания · Зуб ${reassignedTeeth[selectedEntry.key] ?? selectedEntry.zone.toothCode}`
										: "Область внимания"}
								</span>
								{confirmedKeys.has(selectedEntry.key) && (
									<DenteBadge tone="success">Подтверждено</DenteBadge>
								)}
							</div>
							<div className="text-[11px] text-[var(--palette-graphite-300)] mt-0.5">
								{selectedEntry.zone.label}
								{selectedEntry.conf < 0.55 ? " · требует уточнения" : ""}
							</div>
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setSelectedKey(null)}
							aria-label="Закрыть карточку области"
							leftIcon={<X className="w-3.5 h-3.5" />}
						/>
					</div>

					{isReassigning ? (
						<div className="flex items-center gap-1.5">
							<DenteSelect
								ariaLabel="Выберите зуб"
								placeholder="Выберите зуб"
								value={reassignTargetTooth}
								onChange={setReassignTargetTooth}
								testId="vision-reassign-tooth-select"
								className="flex-1"
								options={FDI_TEETH_OPTIONS.map((code) => ({
									value: code,
									label: `Зуб ${code}`,
								}))}
							/>
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								loading={isSubmitting}
								onClick={() => {
									const targetTooth = resolveVisionReassignTooth(reassignTargetTooth);
									if (!targetTooth) {
										showToast("Укажите номер зуба для переноса области", "warning");
										return;
									}
									void sendFeedback(selectedEntry, "reclassified", {
										fdiTooth: targetTooth,
									});
								}}
								data-testid="vision-reassign-confirm-btn"
							>
								Сохранить
							</DenteButton>
						</div>
					) : (
						<div className="flex flex-wrap items-center gap-1.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isSubmitting}
								onClick={() => void sendFeedback(selectedEntry, "confirmed")}
								data-testid="vision-confirm-zone-btn"
								leftIcon={<Check className="w-3.5 h-3.5 shrink-0" />}
							>
								Подтвердить область
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isSubmitting}
								onClick={() =>
									void sendFeedback(selectedEntry, "rejected_false_positive", {
										clinicalNote: "Артефакт засвета",
									})
								}
								data-testid="vision-reject-glare-btn"
							>
								Артефакт засвета
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsReassigning(true)}
								data-testid="vision-reassign-tooth-btn"
								leftIcon={<MapPin className="w-3.5 h-3.5 shrink-0" />}
							>
								Перенести зуб
							</DenteButton>
						</div>
					)}
				</div>
			)}

			{selectedEntry && mode === "patient" && (
				<div
					className="pointer-events-auto absolute top-11 right-2 w-[260px] rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-lg p-3 text-xs space-y-1"
					data-testid="vision-patient-zone-card"
				>
					<div className="font-semibold text-[var(--ink)]">
						{reassignedTeeth[selectedEntry.key] ?? selectedEntry.zone.toothCode
							? `Зуб ${reassignedTeeth[selectedEntry.key] ?? selectedEntry.zone.toothCode}`
							: "Область внимания"}
					</div>
					<p className="m-0 text-[var(--ink-muted)]">
						Зона внимания — рекомендуется уточнение на осмотре у врача.
					</p>
				</div>
			)}
		</div>
	);
};
