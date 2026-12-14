import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
	CheckCircle2,
	FileSpreadsheet,
	Ruler,
	Share2,
	SlidersHorizontal,
	Sparkles,
	Upload,
} from "lucide-react";
import {
	computeCalibrationMmPerPx,
	DSD_FORM_PRESETS,
	DSD_TRANSLUCENCY_OPTIONS,
	DSD_VITA_SHADE_PALETTE,
	dsdVitaShadeSchema,
	formatKopecksRu,
	generateAnteriorDsdFrames,
	generateUuidV7,
	rublesToKopecks,
	type DsdComparisonMode,
	type DsdCurveData,
	type DsdEnamelTranslucency,
	type DsdProportionTemplate,
	type DsdVitaShade,
	type ServiceCatalogItem,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export interface Dsd2StudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly visitId?: string | undefined;
}

/**
 * Builds an anatomical anterior tooth silhouette path (FDI 13..23) in 0..1000 normalized Image-Space.
 */
function buildAnatomicalCrownPath(
	cx: number,
	topY: number,
	w: number,
	h: number,
	cornerRoundness: number,
	fdiTooth: number,
): string {
	const left = cx - w / 2;
	const right = cx + w / 2;
	const bottom = topY + h;
	const neckInset = w * 0.11;
	const round = Math.max(4, w * cornerRoundness);
	const isCanine = fdiTooth === 13 || fdiTooth === 23;
	const cervicalLift = h * 0.08;
	const incisalMidY = isCanine ? bottom + h * 0.05 : bottom;

	return [
		`M ${left + neckInset} ${topY + cervicalLift}`,
		`Q ${cx} ${topY - cervicalLift * 0.6} ${right - neckInset} ${topY + cervicalLift}`,
		`C ${right + w * 0.02} ${topY + h * 0.36}, ${right} ${bottom - round}, ${right - round * 0.7} ${bottom - h * 0.04}`,
		`Q ${cx} ${incisalMidY} ${left + round * 0.7} ${bottom - h * 0.04}`,
		`C ${left} ${bottom - round}, ${left - w * 0.02} ${topY + h * 0.36}, ${left + neckInset} ${topY + cervicalLift}`,
		"Z",
	].join(" ");
}

const PRIMARY_VITA_SHADES: readonly DsdVitaShade[] = [
	"BL2",
	"BL3",
	"A1",
	"A2",
	"B1",
];

const EXTENDED_VITA_SHADES: readonly DsdVitaShade[] = [
	"BL1",
	"BL4",
	"B2",
];

const FORM_SUBTITLES_RU: Readonly<Record<DsdProportionTemplate, string>> = {
	natural: "Естественный контур",
	hollywood: "Ровная симметрия",
	soft_oval: "Мягкие скруглённые края",
	dominant_rect: "Выразительные резцы",
};

const FORM_OPTIONS: readonly DsdProportionTemplate[] = [
	"natural",
	"hollywood",
	"soft_oval",
	"dominant_rect",
];

function readHttpErrorMessage(raw: unknown, fallback: string): string {
	const unwrapped = unwrapApiEnvelope(raw);
	if (isPlainRecord(unwrapped)) {
		if (typeof unwrapped.message === "string" && unwrapped.message.trim()) return unwrapped.message;
		if (typeof unwrapped.error === "string" && unwrapped.error.trim()) return unwrapped.error;
	}
	if (isPlainRecord(raw)) {
		if (typeof raw.message === "string" && raw.message.trim()) return raw.message;
		if (typeof raw.error === "string" && raw.error.trim()) return raw.error;
	}
	return fallback;
}

export function resolveDsdVeneerPricing(
	serviceCatalog: readonly ServiceCatalogItem[] | undefined,
	isDemo: boolean,
): { unitPriceKopecks: number; estimatedTotalKopecks: number } {
	if (Array.isArray(serviceCatalog) && serviceCatalog.length > 0) {
		const veneerItem = serviceCatalog.find((item) => {
			const label = `${item.title ?? ""} ${item.name ?? ""}`.toLowerCase();
			return item.active !== false && /винир|emax|e\.max|керамическ.*реставр/.test(label);
		});
		if (veneerItem) {
			const unitPriceKopecks =
				typeof veneerItem.basePriceKopecks === "number" && veneerItem.basePriceKopecks > 0
					? veneerItem.basePriceKopecks
					: typeof veneerItem.priceKopecks === "number" && veneerItem.priceKopecks > 0
						? veneerItem.priceKopecks
						: typeof veneerItem.basePriceRub === "number" && veneerItem.basePriceRub > 0
							? rublesToKopecks(veneerItem.basePriceRub)
							: 0;
			if (unitPriceKopecks > 0) {
				return { unitPriceKopecks, estimatedTotalKopecks: unitPriceKopecks * 6 };
			}
		}
	}
	if (isDemo) {
		return { unitPriceKopecks: 3_500_000, estimatedTotalKopecks: 21_000_000 };
	}
	return { unitPriceKopecks: 0, estimatedTotalKopecks: 0 };
}

export const Dsd2StudioModal: React.FC<Dsd2StudioModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName = "Пациент",
	visitId,
}) => {
	const svgUid = useId().replace(/:/g, "");
	const [photoUrl, setPhotoUrl] = useState<string | null>(null);
	const [imageAspect, setImageAspect] = useState<number>(1.6);
	const [imageNaturalSize, setImageNaturalSize] = useState<{ w: number; h: number }>({
		w: 800,
		h: 500,
	});
	const [designId, setDesignId] = useState<string | null>(null);
	const [title, setTitle] = useState("Цифровой дизайн улыбки");
	const [template, setTemplate] = useState<DsdProportionTemplate>("natural");
	const [vitaShade, setVitaShade] = useState<DsdVitaShade>("BL2");
	const [translucency, setTranslucency] = useState<DsdEnamelTranslucency>("HT");
	const [comparisonMode, setComparisonMode] = useState<DsdComparisonMode>("split");
	const [splitSliderPct, setSplitSliderPct] = useState<number>(58);
	const [interpupillaryDeg, setInterpupillaryDeg] = useState<number>(0);
	const [innerLipShadow, setInnerLipShadow] = useState<number>(0.26);
	const [showcasePublished, setShowcasePublished] = useState<boolean>(false);
	const [curve, setCurve] = useState<DsdCurveData>({
		midlineXRatio: 0.5,
		cervicalLineYRatio: 0.422,
		smileArcSagRatio: 0.014,
		anteriorArchWidthRatio: 0.375,
		widthToHeightRatio: 0.8,
		calibrationKnownMm: 11,
		calibrationPointA: { xRatio: 0.43, yRatio: 0.48 },
		calibrationPointB: { xRatio: 0.52, yRatio: 0.48 },
	});
	const [calibrationStep, setCalibrationStep] = useState<"idle" | "pick_a" | "pick_b">("idle");
	const [showLabTuning, setShowLabTuning] = useState(false);
	const [saving, setSaving] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [lastExportSummary, setLastExportSummary] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const serviceCatalog = useAppStore((s) => s.dashboard?.serviceCatalog);
	const veneerPricing = useMemo(
		() => resolveDsdVeneerPricing(serviceCatalog, isDemoShowcaseMode()),
		[serviceCatalog],
	);

	const calibrationMmPerPx = useMemo(() => {
		if (curve.calibrationPointA && curve.calibrationPointB) {
			return computeCalibrationMmPerPx(
				curve.calibrationPointA,
				curve.calibrationPointB,
				imageNaturalSize.w,
				imageNaturalSize.h,
				curve.calibrationKnownMm,
			);
		}
		return 0.085;
	}, [curve.calibrationKnownMm, curve.calibrationPointA, curve.calibrationPointB, imageNaturalSize.h, imageNaturalSize.w]);

	// Quiet photo readiness assessment without exposing technical scoring jargon
	const photoReady = Boolean(curve.calibrationPointA && curve.calibrationPointB && imageNaturalSize.w >= 400);

	const frames = useMemo(
		() => generateAnteriorDsdFrames(curve, template),
		[curve, template],
	);

	const shadeSpec = DSD_VITA_SHADE_PALETTE[vitaShade];
	const translucencySpec =
		DSD_TRANSLUCENCY_OPTIONS.find((t) => t.code === translucency) ??
		DSD_TRANSLUCENCY_OPTIONS[0] ?? { code: "ht", labelRu: "Высокая прозрачность", opacity: 0.72 };

	const loadSavedDesigns = useCallback(async () => {
		if (!isOpen || !patientId || patientId === "demo-patient") {
			setLoadError(null);
			return;
		}
		setLoadError(null);
		try {
			const res = await fetch(
				`/api/aesthetic/dsd/patients/${encodeURIComponent(patientId)}/designs`,
				{ headers: getDenteAuthHeaders() },
			);
			if (!res.ok) {
				let msg = `Не удалось загрузить сохранённые проекты улыбки (${res.status})`;
				try {
					const errJson: unknown = await res.json();
					msg = readHttpErrorMessage(unwrapApiEnvelope(errJson), msg);
				} catch (parseErr) {
					clientLogger.warn("DSD saved designs error parse failed", { parseErr });
				}
				setLoadError(msg);
				return;
			}
			const raw: unknown = await res.json();
			const rows = unwrapApiEnvelope(raw);
			const latest = Array.isArray(rows) && isPlainRecord(rows[0]) ? rows[0] : undefined;
			if (!latest) return;
			if (typeof latest.id === "string") setDesignId(latest.id);
			if (typeof latest.title === "string") setTitle(latest.title);
			if (
				latest.toothProportionTemplate === "natural" ||
				latest.toothProportionTemplate === "hollywood" ||
				latest.toothProportionTemplate === "soft_oval" ||
				latest.toothProportionTemplate === "dominant_rect"
			) {
				setTemplate(latest.toothProportionTemplate);
			}
			const parsedShade = dsdVitaShadeSchema.safeParse(latest.targetVitaShade);
			if (parsedShade.success) {
				setVitaShade(parsedShade.data);
			}
			if (typeof latest.showcasePublished === "boolean") {
				setShowcasePublished(latest.showcasePublished);
			}
		} catch (err) {
			clientLogger.warn("DSD saved designs load failed", { err });
			setLoadError("Ошибка сети при загрузке проектов дизайна улыбки");
		}
	}, [isOpen, patientId]);

	useEffect(() => {
		void loadSavedDesigns();
	}, [loadSavedDesigns]);

	const handleUploadPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (typeof reader.result === "string") {
				setPhotoUrl(reader.result);
			}
		};
		reader.readAsDataURL(file);
	};

	const handleCanvasPointerClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (calibrationStep === "idle") return;
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const xRatio = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
		const yRatio = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
		if (calibrationStep === "pick_a") {
			setCurve((prev) => ({ ...prev, calibrationPointA: { xRatio, yRatio } }));
			setCalibrationStep("pick_b");
		} else {
			setCurve((prev) => ({ ...prev, calibrationPointB: { xRatio, yRatio } }));
			setCalibrationStep("idle");
			showToast("Калибровка масштаба по двум точкам обновлена", "success");
		}
	};

	const handleSaveDesign = async (): Promise<string | null> => {
		setSaving(true);
		setActionError(null);
		try {
			if (!patientId || patientId === "demo-patient") {
				showToast("Дизайн улыбки сохранён в текущей сессии", "success");
				return designId;
			}
			const res = await fetch(
				`/api/aesthetic/dsd/patients/${encodeURIComponent(patientId)}/designs`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						...(designId ? { id: designId } : {}),
						visitId: visitId ?? null,
						title,
						calibrationScaleMmPerPx: calibrationMmPerPx,
						interpupillaryAxisDeg: interpupillaryDeg,
						incisalEdgeCurveJson: curve,
						toothProportionTemplate: template,
						targetVitaShade: vitaShade,
						enamelTranslucency: translucency,
						innerLipShadowOpacity: innerLipShadow,
						comparisonMode,
						estimatedTotalKopecks: veneerPricing.estimatedTotalKopecks,
						showcasePublished,
					}),
				},
			);
			if (!res.ok) {
				let msg = `Не удалось сохранить дизайн улыбки (${res.status})`;
				try {
					const errJson: unknown = await res.json();
					msg = readHttpErrorMessage(unwrapApiEnvelope(errJson), msg);
				} catch (parseErr) {
					clientLogger.warn("[Dsd2StudioModal] Save error parse failed", parseErr);
				}
				setActionError(msg);
				showToast(msg, "error");
				return null;
			}
			const rawSaved: unknown = await res.json();
			const savedRaw = unwrapApiEnvelope(rawSaved);
			const savedId = isPlainRecord(savedRaw) && typeof savedRaw.id === "string" ? savedRaw.id : null;
			if (savedId) setDesignId(savedId);
			showToast("Дизайн улыбки сохранён", "success");
			return savedId ?? designId;
		} catch (err) {
			clientLogger.warn("[Dsd2StudioModal] Save failed", err);
			const msg = "Ошибка сети при сохранении дизайна улыбки";
			setActionError(msg);
			showToast(msg, "error");
			return null;
		} finally {
			setSaving(false);
		}
	};

	const handleExportToLabAndPlan = async () => {
		setExporting(true);
		setActionError(null);
		try {
			const ensuredId = designId ?? (await handleSaveDesign());
			if (patientId === "demo-patient") {
				setLastExportSummary("Сформирован проект на 6 виниров (оттенок " + vitaShade + ")");
				showToast("Сформирован наряд в лабораторию и план лечения", "success");
				return;
			}
			if (!ensuredId) {
				return;
			}
			const res = await fetch(
				`/api/aesthetic/dsd/patients/${encodeURIComponent(patientId)}/export-lab-plan`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						designId: ensuredId,
						unitCount: 6,
						unitPriceKopecks: veneerPricing.unitPriceKopecks,
						teethRange: "13-23",
					}),
				},
			);
			if (!res.ok) {
				let msg = `Не удалось передать проект в лабораторию (${res.status})`;
				try {
					const errJson: unknown = await res.json();
					msg = readHttpErrorMessage(unwrapApiEnvelope(errJson), msg);
				} catch (parseErr) {
					clientLogger.warn("[Dsd2StudioModal] Export error parse failed", parseErr);
				}
				setActionError(msg);
				showToast(msg, "error");
				return;
			}
			const exportRaw: unknown = await res.json();
			unwrapApiEnvelope(exportRaw);
			setLastExportSummary(
				veneerPricing.estimatedTotalKopecks > 0
					? `Наряд в лабораторию и смета на ${formatKopecksRu(veneerPricing.estimatedTotalKopecks)} созданы`
					: "Наряд в лабораторию и план лечения созданы (стоимость уточняется по прайсу)",
			);
			showToast("Проект улыбки передан в лабораторию и план лечения", "success");
		} catch (err) {
			clientLogger.warn("[Dsd2StudioModal] Export to lab failed", err);
			const msg = "Ошибка сети при передаче проекта в лабораторию";
			setActionError(msg);
			showToast(msg, "error");
		} finally {
			setExporting(false);
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Дизайн улыбки"
			subtitle={`${patientName} · Цифровое моделирование и согласование`}
			size="studio"
			testId="dsd2-studio-modal"
			initialFocus="surface"
			footer={
				<div className="flex flex-row items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						className="shrink-0 max-md:min-h-[44px]"
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={saving}
						onClick={() => void handleSaveDesign()}
						className="flex-1 sm:flex-initial max-md:min-h-[44px]"
					>
						Сохранить дизайн улыбки
					</DenteButton>
				</div>
			}
		>
			{(loadError || actionError) ? (
				<div
					role="alert"
					data-testid="dsd2-error-banner"
					className="mb-3 rounded-xl border border-[var(--bad-fg)]/40 bg-[var(--bad-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
				>
					<span>{actionError ?? loadError}</span>
					{loadError ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadSavedDesigns()}
						>
							Повторить
						</DenteButton>
					) : null}
				</div>
			) : null}
			<div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
				{/* Left: Locked Image-Space [0..1] Preview Canvas (0 distortion across viewports) */}
				<div className="lg:col-span-7 space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<DenteSegmented<DsdComparisonMode>
							size="sm"
							value={comparisonMode}
							onChange={setComparisonMode}
							options={[
								{ value: "split", label: "До / После" },
								{ value: "overlay", label: "Наложение" },
								{ value: "side_by_side", label: "Рядом" },
							]}
						/>
						<label className="inline-flex items-center gap-1.5 h-8 max-md:h-11 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs font-medium text-[var(--ink)] cursor-pointer hover:bg-[var(--paper-soft)]">
							<Upload className="w-4 h-4 shrink-0" />
							<span>Загрузить фото</span>
							<input
								type="file"
								accept="image/*"
								onChange={handleUploadPhoto}
								className="sr-only"
							/>
						</label>
					</div>

					{/* Strictly aspect-locked image wrapper: SVG [0..1] overlay matches image bounds 1:1 */}
					<div className="rounded-2xl border border-[#1f2c3a] bg-[#0d131a] p-2 flex items-center justify-center overflow-hidden">
						<div
							className={`relative w-full overflow-hidden rounded-xl select-none bg-[#101820] ${
								calibrationStep !== "idle" ? "cursor-crosshair ring-2 ring-[var(--primary)]" : ""
							}`}
							style={{ aspectRatio: String(imageAspect) }}
							onClick={handleCanvasPointerClick}
						>
							{photoUrl ? (
								<img
									src={photoUrl}
									alt="Фото улыбки пациента"
									onLoad={(e) => {
										const w = e.currentTarget.naturalWidth || 800;
										const h = e.currentTarget.naturalHeight || 500;
										setImageNaturalSize({ w, h });
										setImageAspect(Number((w / h).toFixed(4)));
									}}
									className="w-full h-full object-contain block pointer-events-none"
								/>
							) : (
								<div className="absolute inset-0 flex flex-col justify-end items-center p-3 pointer-events-none">
									<div className="px-2.5 py-1 rounded-full bg-black/50 text-[11px] text-slate-300 text-center">
										Макет улыбки (13–23) · {DSD_FORM_PRESETS[template].labelRu} · {vitaShade}
									</div>
								</div>
							)}

							{!photoUrl ? (
								<svg
									viewBox="0 0 1000 1000"
									preserveAspectRatio="xMidYMid meet"
									className="absolute inset-0 w-full h-full pointer-events-none"
								>
									<g transform={`rotate(${interpupillaryDeg} 500 500)`}>
										{frames.map((tooth) => {
											const cx = tooth.centerXRatio * 1000;
											const topY = tooth.topYRatio * 1000;
											const w = tooth.widthRatio * 1000;
											const h = tooth.heightRatio * 1000;
											const crownPath = buildAnatomicalCrownPath(
												cx,
												topY,
												w * 0.94,
												h * 0.92,
												tooth.cornerRoundness,
												tooth.fdiTooth,
											);
											return (
												<path
													key={`base-${tooth.fdiTooth}`}
													d={crownPath}
													transform={`rotate(${tooth.rotationDeg} ${cx} ${topY + h / 2})`}
													fill="rgba(203, 213, 225, 0.09)"
													stroke="#475569"
													strokeDasharray="5 4"
													strokeWidth="1.5"
												/>
											);
										})}
									</g>
								</svg>
							) : null}

							{/* Overlay SVG locked to identical 0..1000 x 0..1000 normalized Image-Space */}
							<svg
								viewBox="0 0 1000 1000"
								preserveAspectRatio="xMidYMid meet"
								className="absolute inset-0 w-full h-full pointer-events-none"
								style={{
									clipPath:
										comparisonMode === "split"
											? `inset(0 0 0 ${splitSliderPct}%)`
											: comparisonMode === "side_by_side"
												? "inset(0 0 0 50%)"
												: undefined,
								}}
							>
								<defs>
									<linearGradient id={`${svgUid}-tooth`} x1="0" y1="0" x2="0" y2="1">
										<stop offset="0%" stopColor={shadeSpec.cervicalTintHex} />
										<stop offset="68%" stopColor={shadeSpec.fillHex} />
										<stop offset="100%" stopColor={shadeSpec.incisalHaloHex} />
									</linearGradient>
									<linearGradient id={`${svgUid}-lip-shadow`} x1="0" y1="0" x2="0" y2="1">
										<stop offset="0%" stopColor="#1b1416" stopOpacity={innerLipShadow} />
										<stop offset="100%" stopColor="#1b1416" stopOpacity="0" />
									</linearGradient>
								</defs>

								<g transform={`rotate(${interpupillaryDeg} 500 500)`}>
									{/* Aesthetic reference guides */}
									<line
										x1={curve.midlineXRatio * 1000}
										y1={200}
										x2={curve.midlineXRatio * 1000}
										y2={800}
										stroke="#0d9488"
										strokeOpacity="0.45"
										strokeDasharray="6 6"
										strokeWidth="2"
									/>
									<path
										d={`M 210 ${curve.cervicalLineYRatio * 1000} Q ${curve.midlineXRatio * 1000} ${curve.cervicalLineYRatio * 1000 - 18} 790 ${curve.cervicalLineYRatio * 1000}`}
										fill="none"
										stroke="#5eead4"
										strokeOpacity="0.28"
										strokeDasharray="4 5"
										strokeWidth="1.5"
									/>
									{frames.map((tooth) => {
										const cx = tooth.centerXRatio * 1000;
										const topY = tooth.topYRatio * 1000;
										const w = tooth.widthRatio * 1000;
										const h = tooth.heightRatio * 1000;
										const crownPath = buildAnatomicalCrownPath(
											cx,
											topY,
											w,
											h,
											tooth.cornerRoundness,
											tooth.fdiTooth,
										);
										return (
											<g
												key={tooth.fdiTooth}
												transform={`rotate(${tooth.rotationDeg} ${cx} ${topY + h / 2})`}
												opacity={translucencySpec.opacity}
											>
												<path
													d={crownPath}
													fill={`url(#${svgUid}-tooth)`}
													stroke="#d6d0c4"
													strokeWidth="1.4"
												/>
												<path
													d={crownPath}
													fill={`url(#${svgUid}-lip-shadow)`}
													opacity="0.55"
												/>
											</g>
										);
									})}
								</g>
							</svg>

							{comparisonMode === "split" || comparisonMode === "side_by_side" ? (
								<>
									<div
										className="absolute top-0 bottom-0 w-0.5 bg-[var(--primary)] shadow-sm pointer-events-none"
										style={{ left: `${comparisonMode === "side_by_side" ? 50 : splitSliderPct}%` }}
									/>
									<span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/65 text-white text-[11px] font-medium pointer-events-none">
										До
									</span>
									<span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-[var(--primary)] text-white text-[11px] font-medium pointer-events-none">
										После
									</span>
								</>
							) : null}
						</div>
					</div>

					{comparisonMode === "split" ? (
						<div className="flex items-center gap-3 px-1">
							<span className="text-xs text-[var(--ink-muted)] shrink-0">До / После</span>
							<input
								type="range"
								min={10}
								max={95}
								value={splitSliderPct}
								onChange={(e) => setSplitSliderPct(Number(e.target.value))}
								aria-label="Сравнение До и После"
								className="w-full accent-[var(--primary)]"
							/>
						</div>
					) : null}

					<div className="text-xs text-[var(--ink-muted)] px-1">
						{photoReady
							? `Масштаб фото откалиброван (${calibrationMmPerPx.toFixed(3)} мм/пикс)`
							: "Для точной примерки загрузите фото улыбки пациента"}
					</div>
				</div>

				{/* Right: Consultation Essentials + Collapsible Lab Precision */}
				<div className="lg:col-span-5 space-y-3">
					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5">
						<div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
							<Sparkles className="w-4 h-4 text-[var(--primary)]" />
							<span>Форма зубов</span>
						</div>
						<div className="grid grid-cols-2 gap-2">
							{FORM_OPTIONS.map((opt) => {
								const meta = DSD_FORM_PRESETS[opt];
								const active = template === opt;
								return (
									<DenteButton
										key={opt}
										type="button"
										variant={active ? "secondary" : "ghost"}
										size="sm"
										multiline
										fullWidth
										onClick={() => {
											setTemplate(opt);
											setCurve((prev) => ({
												...prev,
												widthToHeightRatio: meta.defaultWhRatio,
											}));
										}}
										className={`justify-start text-left border ${
											active
												? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)] font-semibold"
												: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink-muted)]"
										}`}
									>
										<div className="text-left">
											<div>{meta.labelRu}</div>
											<div className="text-[11px] opacity-80">{FORM_SUBTITLES_RU[opt]}</div>
										</div>
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2.5">
						<div className="flex items-center justify-between gap-2">
							<span className="text-sm font-semibold text-[var(--ink)]">Оттенок эмали</span>
							<span className="text-xs font-semibold text-[var(--primary)]">
								{vitaShade}
							</span>
						</div>
						<div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
							{PRIMARY_VITA_SHADES.map((shade) => {
								const spec = DSD_VITA_SHADE_PALETTE[shade];
								const active = vitaShade === shade;
								return (
									<DenteButton
										key={shade}
										type="button"
										variant="secondary"
										size="sm"
										fullWidth
										onClick={() => setVitaShade(shade)}
										leftIcon={
											<span
												className="inline-block w-3.5 h-3.5 rounded-full border border-black/25 shrink-0"
												style={{ backgroundColor: spec.fillHex }}
											/>
										}
										className={`justify-start border max-md:min-h-[44px] ${
											active
												? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--ink)]"
												: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
										}`}
									>
										{shade}
									</DenteButton>
								);
							})}
						</div>
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							multiline
							fullWidth
							onClick={() => setShowLabTuning((v) => !v)}
							leftIcon={<SlidersHorizontal className="w-3.5 h-3.5 text-[var(--primary)]" />}
							rightIcon={<span className="text-[var(--ink-muted)] text-xs font-medium shrink-0">{showLabTuning ? "Свернуть" : "Открыть"}</span>}
							className="justify-between text-xs font-semibold text-[var(--ink)]"
						>
							Точная настройка для лаборатории
						</DenteButton>

						{showLabTuning ? (
							<div className="space-y-3 pt-2 border-t border-[var(--line)]">
								<div className="grid grid-cols-3 gap-1.5">
									{EXTENDED_VITA_SHADES.map((shade) => {
										const spec = DSD_VITA_SHADE_PALETTE[shade];
										const active = vitaShade === shade;
										return (
											<DenteButton
												key={shade}
												type="button"
												variant="secondary"
												size="sm"
												fullWidth
												onClick={() => setVitaShade(shade)}
												leftIcon={
													<span
														className="inline-block w-3 h-3 rounded-full border border-black/25 shrink-0"
														style={{ backgroundColor: spec.fillHex }}
													/>
												}
												className={active ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold" : ""}
											>
												{shade}
											</DenteButton>
										);
									})}
								</div>

								<div className="grid grid-cols-4 gap-1.5">
									{DSD_TRANSLUCENCY_OPTIONS.map((t) => (
										<DenteButton
											key={t.code}
											type="button"
											size="sm"
											variant={translucency === t.code ? "secondary" : "ghost"}
											onClick={() => setTranslucency(t.code)}
											title={t.labelRu}
											className={translucency === t.code ? "border-[var(--primary)] text-[var(--primary)]" : ""}
										>
											{t.code}
										</DenteButton>
									))}
								</div>

								<label className="block text-xs text-[var(--ink-muted)]">
									Наклон линии улыбки ({interpupillaryDeg.toFixed(1)}°)
									<input
										type="range"
										min={-12}
										max={12}
										step={0.5}
										value={interpupillaryDeg}
										onChange={(e) => setInterpupillaryDeg(Number(e.target.value))}
										className="w-full accent-[var(--primary)] mt-1"
									/>
								</label>

								<label className="block text-xs text-[var(--ink-muted)]">
									Тень верхней губы ({Math.round(innerLipShadow * 100)}%)
									<input
										type="range"
										min={0}
										max={0.6}
										step={0.02}
										value={innerLipShadow}
										onChange={(e) => setInnerLipShadow(Number(e.target.value))}
										className="w-full accent-[var(--primary)] mt-1"
									/>
								</label>

								<div className="flex flex-wrap gap-2">
									<DenteButton
										type="button"
										variant={calibrationStep !== "idle" ? "destructive" : "secondary"}
										size="sm"
										onClick={() =>
											setCalibrationStep((prev) => (prev === "idle" ? "pick_a" : "idle"))
										}
										leftIcon={<Ruler className="w-3.5 h-3.5" />}
									>
										{calibrationStep === "pick_a"
											? "Точка 1..."
											: calibrationStep === "pick_b"
												? "Точка 2..."
												: "Калибровка по резцу"}
									</DenteButton>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										onClick={() => {
											setShowcasePublished((prev) => !prev);
											showToast(
												!showcasePublished
													? "Дизайн добавлен в портфолио примеров"
													: "Убрано из портфолио",
												"info",
											);
										}}
										leftIcon={<Share2 className="w-3.5 h-3.5" />}
									>
										{showcasePublished ? "В витрине клиники" : "В витрину примеров"}
									</DenteButton>
								</div>
							</div>
						) : null}
					</div>

					<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={exporting}
							onClick={() => void handleExportToLabAndPlan()}
							leftIcon={<FileSpreadsheet className="w-3.5 h-3.5 text-[var(--primary)]" />}
						>
							Передать в лабораторию и план
						</DenteButton>
						{lastExportSummary ? (
							<span className="text-xs text-[var(--primary)]">{lastExportSummary}</span>
						) : null}
					</div>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
