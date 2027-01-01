/**
 * @dental/web/components/orthodontics/OrthodonticsTabsContent.tsx
 *
 * DENTE Dental CRM — Контент вкладок ортодонтической студии (Мандаты 8b, 8e, 8x).
 * Брекеты, элайнеры, фотопротокол, ТРГ и клинический дневник SOAP.
 */

import React, { useEffect, useState, useMemo } from "react";
import { Check, ChevronDown, ChevronUp, Layers, Copy, BookOpen, Camera, Activity, Calculator, Scale, RotateCcw } from "lucide-react";
import {
	BOLTON_NORMS,
	isSlotMatching,
	calculateBoltonIndex,
	calculateTonnIndex,
	calculatePontIndex,
	calculateSnaginaIndex,
} from "@dental/shared";
import {
	APPLIANCES_CATALOG, ORTHO_ACTIVATION_PRESETS,
	ARCHWIRE_ALLOYS_SSOT, ARCHWIRE_SECTIONS_SSOT, ELASTICS_CATALOG,
	CHAIRSIDE_ACTIONS_CATALOG, ANGLE_CLASSES_CATALOG, ORTHO_PHOTO_SLOTS_SSOT,
	TRG_ANGLES_NORMS_SSOT, ORTHO_PATIENT_MEMO_SECTIONS, evaluateTrgAngleStatus,
	type ArchwireAlloy, type ArchwireSection, type OrthoActivationPreset, type OrthoProtocolState,
} from "./orthodonticsCatalogData";
import { AlignerCaseTracker } from "./AlignerCaseTracker";
import { BiteClassificationCard } from "./BiteClassificationCard";
import { CephalometricCanvas, type PointCoord } from "./CephalometricCanvas";
import { calculateCephalometrics } from "./cephalometricMath";
import { OrthodonticTimeline } from "./OrthodonticTimeline";
import { OrthoCourseLifecycleCard } from "./OrthoCourseLifecycleCard";
import { CephCollageStudioPanel } from "./CephCollageStudioPanel";
import { OrthoRemoteInboxView } from "./OrthoRemoteInboxView";
import { OrthoPhotoTimelapseStudio } from "./OrthoPhotoTimelapseStudio";
import type { CephalometricSavedStudy } from "./cephalometricPersistence";
import { DARKROOM_TOKEN_SCOPE } from "../imaging/darkroomTokens";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";

export type OrthoStudioTabId =
	| "brackets"
	| "aligners"
	| "remote_inbox"
	| "photo_trg"
	| "timelapse"
	| "biometrics"
	| "diary";

export interface OrthodonticsTabsContentProps {
	readonly activeTab: OrthoStudioTabId;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly protocol: OrthoProtocolState;
	readonly setProtocol: React.Dispatch<React.SetStateAction<OrthoProtocolState>>;
	readonly selectedElasticSize: string;
	readonly setSelectedElasticSize: (val: string) => void;
	readonly handleToggleAction: (actionId: string) => void;
	readonly handleSyncUpperToLower: () => void;
	readonly handleAdvanceAlignerStep: () => void;
	readonly handleTogglePhotoSlot: (slotId: string) => void;
	readonly handleApplyPreset?: ((preset: OrthoActivationPreset) => void) | undefined;
	readonly handleCopyText: (textToCopy: string, successMsg: string) => void;
	readonly soapSummary: string;
	readonly memoText: string;
	readonly onOpenPhotoModal: () => void;
	readonly onOpenCephModal: () => void;
	readonly totalSetupCostKopecks?: bigint | undefined;
	readonly cephStudy?: CephalometricSavedStudy | null | undefined;
	readonly onUpdateCephStudy?: ((study: CephalometricSavedStudy) => void) | undefined;
	readonly timelapseExportActionRef?: React.MutableRefObject<(() => void) | null> | undefined;
	readonly onTimelapseExportingChange?: ((loading: boolean) => void) | undefined;
	readonly inboxApproveActionRef?: React.MutableRefObject<(() => void) | null> | undefined;
	readonly onInboxApproveStateChange?:
		| ((state: { hasActiveItem: boolean; submitting: boolean }) => void)
		| undefined;
}

const DARKROOM_TEMPLATE_CEPH_LANDMARKS: Record<string, PointCoord> = {
	S: { x: 248, y: 150 },
	N: { x: 544, y: 136 },
	Or: { x: 518, y: 214 },
	Po: { x: 192, y: 204 },
	ANS: { x: 562, y: 274 },
	PNS: { x: 340, y: 278 },
	A: { x: 564, y: 294 },
	B: { x: 492, y: 394 },
	Pog: { x: 544, y: 430 },
	Gn: { x: 514, y: 454 },
	Me: { x: 448, y: 454 },
	Go: { x: 246, y: 398 },
	Ba: { x: 158, y: 234 },
	U1t: { x: 586, y: 342 },
	U1a: { x: 526, y: 316 },
	L1t: { x: 526, y: 364 },
	L1a: { x: 540, y: 408 },
	Prn: { x: 648, y: 272 },
	Pog_prime: { x: 594, y: 430 },
};

const DARKROOM_TRG_BACKDROP_URI =
	"data:image/svg+xml;utf8," +
	encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560">
			<defs>
				<radialGradient id="trg-glow" cx="52%" cy="48%" r="55%">
					<stop offset="0%" stop-color="#1b2a38"/>
					<stop offset="68%" stop-color="#0d151e"/>
					<stop offset="100%" stop-color="#060a0f"/>
				</radialGradient>
			</defs>
			<rect width="800" height="560" fill="url(#trg-glow)"/>
			<g opacity="0.22" stroke="#243342" stroke-width="1">
				<line x1="0" y1="140" x2="800" y2="140"/>
				<line x1="0" y1="280" x2="800" y2="280"/>
				<line x1="0" y1="420" x2="800" y2="420"/>
				<line x1="200" y1="0" x2="200" y2="560"/>
				<line x1="400" y1="0" x2="400" y2="560"/>
				<line x1="600" y1="0" x2="600" y2="560"/>
			</g>
			<!-- Soft tissue facial profile -->
			<path d="M 548 76 Q 544 118 552 146 L 598 208 L 646 280 Q 652 296 612 306 L 614 326 Q 622 342 594 354 L 602 374 Q 608 390 576 400 Q 574 428 574 452 Q 554 482 486 488 L 352 488" fill="none" stroke="#64748b" stroke-width="2" stroke-opacity="0.65"/>
			<!-- Cranial base & sella turcica -->
			<path d="M 110 156 Q 160 82 338 64 Q 498 64 550 132 Q 544 156 534 180 L 502 206 L 468 208" fill="none" stroke="#94a3b8" stroke-width="2.5" stroke-opacity="0.55"/>
			<path d="M 168 238 Q 208 194 232 158 Q 248 148 264 158 Q 320 168 544 142" fill="none" stroke="#cbd5e1" stroke-width="2.5" stroke-opacity="0.65"/>
			<!-- Orbital rim & zygomatic arch -->
			<ellipse cx="496" cy="204" rx="34" ry="20" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-opacity="0.45"/>
			<!-- Maxilla & upper incisor -->
			<path d="M 344 288 L 562 290 Q 556 300 552 310 Q 554 328 548 338 L 368 336" fill="rgba(148,163,184,0.08)" stroke="#cbd5e1" stroke-width="2" stroke-opacity="0.6"/>
			<path d="M 540 310 Q 558 334 568 358 Q 554 362 544 338 Z" fill="rgba(226,232,240,0.18)" stroke="#e2e8f0" stroke-width="1.6" stroke-opacity="0.72"/>
			<!-- Mandible ramus, body, symphysis & lower incisor -->
			<path d="M 218 230 L 246 404 Q 252 432 318 448 L 498 468 Q 540 464 534 436 Q 528 412 522 398 L 516 356 L 352 354 L 280 244 Z" fill="rgba(148,163,184,0.07)" stroke="#cbd5e1" stroke-width="2.2" stroke-opacity="0.6"/>
			<path d="M 522 410 Q 538 382 550 356 Q 538 354 524 380 Z" fill="rgba(226,232,240,0.18)" stroke="#e2e8f0" stroke-width="1.6" stroke-opacity="0.72"/>
			<!-- Cervical vertebrae reference -->
			<g fill="rgba(148,163,184,0.08)" stroke="#64748b" stroke-width="1.4" stroke-opacity="0.55">
				<rect x="210" y="328" width="44" height="38" rx="7"/>
				<rect x="206" y="374" width="46" height="38" rx="7"/>
				<rect x="202" y="420" width="48" height="38" rx="7"/>
			</g>
			<!-- Calibration ruler bar -->
			<g stroke="#5eead4" stroke-width="1.5" opacity="0.7">
				<line x1="744" y1="150" x2="744" y2="390"/>
				<line x1="734" y1="150" x2="754" y2="150"/>
				<line x1="738" y1="230" x2="750" y2="230"/>
				<line x1="738" y1="310" x2="750" y2="310"/>
				<line x1="734" y1="390" x2="754" y2="390"/>
			</g>
		</svg>`,
	);

function extractFiniteTrgFromLandmarks(
	measuredLandmarks: Readonly<Record<string, PointCoord>>,
	scaleMmPerPixel: number,
): Record<string, number> {
	const result = calculateCephalometrics(measuredLandmarks, scaleMmPerPixel);
	const newTrg: Record<string, number> = {};
	for (const m of result.measurements) {
		if (typeof m.value !== "number" || !Number.isFinite(m.value)) continue;
		if (m.id === "SNA") newTrg.sna = m.value;
		if (m.id === "SNB") newTrg.snb = m.value;
		if (m.id === "ANB") newTrg.anb = m.value;
		if (m.id === "1-NA-Angle") newTrg.u1_na = m.value;
		if (m.id === "1-NB-Angle") newTrg.l1_nb = m.value;
		if (m.id === "FMA") newTrg.fma = m.value;
	}
	return newTrg;
}

export function computeCephLandmarkDragUpdate(params: {
	readonly hasStoredPatientLandmarks: boolean;
	readonly storedPatientLandmarks: Readonly<Record<string, PointCoord>>;
	readonly draftPatientLandmarks: Readonly<Record<string, PointCoord>>;
	readonly landmarkId: string;
	readonly point: PointCoord;
	readonly scaleMmPerPixel: number;
}): {
	readonly nextMeasuredLandmarks: Record<string, PointCoord>;
	readonly trgPatch: Record<string, number>;
} {
	const base = params.hasStoredPatientLandmarks
		? params.storedPatientLandmarks
		: params.draftPatientLandmarks;
	const nextMeasuredLandmarks: Record<string, PointCoord> = {
		...base,
		[params.landmarkId]: params.point,
	};
	return {
		nextMeasuredLandmarks,
		trgPatch: extractFiniteTrgFromLandmarks(nextMeasuredLandmarks, params.scaleMmPerPixel),
	};
}

function getFiniteTrgValue(
	trgValues: Readonly<Record<string, number>> | null | undefined,
	key: string,
): number | null {
	if (!trgValues) return null;
	const value = trgValues[key];
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export const OrthodonticsTabsContent: React.FC<OrthodonticsTabsContentProps> = ({
	activeTab,
	patientId,
	patientName,
	doctorName,
	protocol,
	setProtocol,
	selectedElasticSize,
	setSelectedElasticSize,
	handleToggleAction,
	handleSyncUpperToLower,
	handleAdvanceAlignerStep,
	handleTogglePhotoSlot,
	handleApplyPreset,
	handleCopyText,
	soapSummary,
	memoText,
	onOpenPhotoModal,
	onOpenCephModal,
	totalSetupCostKopecks,
	cephStudy,
	onUpdateCephStudy,
	timelapseExportActionRef,
	onTimelapseExportingChange,
	inboxApproveActionRef,
	onInboxApproveStateChange,
}) => {
	const [showTracingPreview, setShowTracingPreview] = useState<boolean>(true);
	const [showPhotoSlots, setShowPhotoSlots] = useState<boolean>(false);
	const [mobileActiveJaw, setMobileActiveJaw] = useState<"upper" | "lower">("upper");
	const [showElasticsPicker, setShowElasticsPicker] = useState<boolean>(false);
	const [showActionsPicker, setShowActionsPicker] = useState<boolean>(false);
	const [showTrgNormDetails, setShowTrgNormDetails] = useState<boolean>(false);

	const [draftPatientLandmarks, setDraftPatientLandmarks] = useState<Record<string, PointCoord>>({});

	useEffect(() => {
		setDraftPatientLandmarks({});
	}, [patientId]);

	const storedPatientLandmarks: Record<string, PointCoord> = useMemo(() => {
		if (!cephStudy?.landmarks) return {};
		const res: Record<string, PointCoord> = {};
		for (const [k, v] of Object.entries(cephStudy.landmarks)) {
			if (
				v &&
				typeof v.x === "number" &&
				Number.isFinite(v.x) &&
				typeof v.y === "number" &&
				Number.isFinite(v.y)
			) {
				res[k] = { x: v.x, y: v.y };
			}
		}
		return res;
	}, [cephStudy?.landmarks]);

	const hasStoredPatientLandmarks = Object.keys(storedPatientLandmarks).length > 0;
	const isTemplateLandmarks = !hasStoredPatientLandmarks;
	const activeLandmarks: Record<string, PointCoord> = useMemo(() => {
		if (hasStoredPatientLandmarks) return storedPatientLandmarks;
		return { ...DARKROOM_TEMPLATE_CEPH_LANDMARKS, ...draftPatientLandmarks };
	}, [hasStoredPatientLandmarks, storedPatientLandmarks, draftPatientLandmarks]);

	const hasExplicitCephScale =
		typeof cephStudy?.scaleMmPerPixel === "number" &&
		Number.isFinite(cephStudy.scaleMmPerPixel) &&
		cephStudy.scaleMmPerPixel > 0;
	const activeCephScale =
		hasExplicitCephScale && cephStudy?.scaleMmPerPixel
			? cephStudy.scaleMmPerPixel
			: 0.125;

	const normalizedCollageLandmarks = useMemo(() => {
		if (isTemplateLandmarks) return undefined;
		const entries = Object.entries(storedPatientLandmarks);
		if (entries.length === 0) return undefined;
		const allUnitRatio = entries.every(
			([, pt]) => pt.x >= 0 && pt.x <= 1 && pt.y >= 0 && pt.y <= 1,
		);
		if (allUnitRatio) {
			return Object.fromEntries(
				entries.map(([key, pt]) => [key, { xRatio: pt.x, yRatio: pt.y }]),
			);
		}
		if (!cephStudy?.imageUrl) {
			const fitsTemplate = entries.every(
				([, pt]) => pt.x >= 0 && pt.x <= 800 && pt.y >= 0 && pt.y <= 560,
			);
			if (fitsTemplate) {
				return Object.fromEntries(
					entries.map(([key, pt]) => [key, { xRatio: pt.x / 800, yRatio: pt.y / 560 }]),
				);
			}
		}
		return undefined;
	}, [isTemplateLandmarks, storedPatientLandmarks, cephStudy?.imageUrl]);

	// Биометрические индексы (Болтон, Тонн, Пон, Снагина) — пустые поля до ввода врача (ROT-034 / 8bi)
	const [isDeciduous, setIsDeciduous] = useState<boolean>(false);
	const [sumUpper4, setSumUpper4] = useState<number>(0);
	const [sumLower4, setSumLower4] = useState<number>(0);
	const [sumUpper6, setSumUpper6] = useState<number>(0);
	const [sumLower6, setSumLower6] = useState<number>(0);
	const [upper12Sum, setUpper12Sum] = useState<number>(0);
	const [lower12Sum, setLower12Sum] = useState<number>(0);
	const [apicalBaseUpper, setApicalBaseUpper] = useState<number>(0);
	const [apicalBaseLower, setApicalBaseLower] = useState<number>(0);
	const [measuredPremolars, setMeasuredPremolars] = useState<number>(0);
	const [measuredMolars, setMeasuredMolars] = useState<number>(0);
	const [bioDrafts, setBioDrafts] = useState<Partial<Record<string, string>>>({});
	const [bioErrors, setBioErrors] = useState<Partial<Record<string, string>>>({});

	const handleBiometricInputChange = (
		fieldKey: string,
		raw: string,
		minMm: number,
		maxMm: number,
		setter: (nextVal: number) => void,
	) => {
		setBioDrafts((prev) => ({ ...prev, [fieldKey]: raw }));
		if (!raw.trim()) {
			setBioErrors((prev) => {
				if (!prev[fieldKey]) return prev;
				const next = { ...prev };
				delete next[fieldKey];
				return next;
			});
			setter(0);
			return;
		}
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || parsed < minMm || parsed > maxMm) {
			setBioErrors((prev) => ({
				...prev,
				[fieldKey]: `Укажите значение от ${minMm} до ${maxMm} мм.`,
			}));
			return;
		}
		setBioErrors((prev) => {
			if (!prev[fieldKey]) return prev;
			const next = { ...prev };
			delete next[fieldKey];
			return next;
		});
		setter(parsed);
	};

	const tonnResult = useMemo(() => calculateTonnIndex(sumUpper4, sumLower4, isDeciduous), [sumUpper4, sumLower4, isDeciduous]);
	const boltonResult = useMemo(() => calculateBoltonIndex(sumUpper6, sumLower6, upper12Sum, lower12Sum), [sumUpper6, sumLower6, upper12Sum, lower12Sum]);
	const pontResult = useMemo(() => calculatePontIndex(sumUpper4, measuredPremolars, measuredMolars), [sumUpper4, measuredPremolars, measuredMolars]);
	const snaginaUpperResult = useMemo(() => calculateSnaginaIndex(sumUpper4, apicalBaseUpper, "maxilla"), [sumUpper4, apicalBaseUpper]);
	const snaginaLowerResult = useMemo(() => calculateSnaginaIndex(sumLower4, apicalBaseLower, "mandible"), [sumLower4, apicalBaseLower]);

	const formattedBiometricsSoap = useMemo(() => {
		const tonnLine = tonnResult.discrepancyType === "insufficient_data"
			? "1. Индекс Тонна: недостаточно данных (введите SI ВЧ и SI НЧ)."
			: `1. Индекс Тонна: ${tonnResult.ratio} (норма ${tonnResult.normReference}). ${tonnResult.interpretation}`;
		const boltonAntLine = boltonResult.anteriorCalculated
			? `2. Индекс Болтона (переднее): ${boltonResult.anteriorRatioPercent}% (норма ${BOLTON_NORMS.anteriorRatioPercent}%). ${boltonResult.anteriorDiscrepancyInterpretation}`
			: "2. Индекс Болтона (переднее): недостаточно данных.";
		const boltonAllLine = boltonResult.overallCalculated
			? `   Индекс Болтона (полное): ${boltonResult.overallRatioPercent}% (норма ${BOLTON_NORMS.overallRatioPercent}%). ${boltonResult.overallDiscrepancyInterpretation}`
			: "   Индекс Болтона (полное): недостаточно данных.";
		const pontLine = pontResult.premolars.status === "insufficient_data" && pontResult.molars.status === "insufficient_data"
			? "3. Индекс Пона: недостаточно данных."
			: `3. Индекс Пона: премоляры ${pontResult.measuredPremolarWidthMm} мм (расч. ${pontResult.calculatedPremolarWidthMm} мм, ${pontResult.premolars.status === "normal" ? "норма" : pontResult.premolarDiscrepancyMm > 0 ? `расширение +${pontResult.premolarDiscrepancyMm}` : `сужение ${pontResult.premolarDiscrepancyMm}`} мм); моляры ${pontResult.measuredMolarWidthMm} мм (расч. ${pontResult.calculatedMolarWidthMm} мм, ${pontResult.molars.status === "normal" ? "норма" : pontResult.molarDiscrepancyMm > 0 ? `расширение +${pontResult.molarDiscrepancyMm}` : `сужение ${pontResult.molarDiscrepancyMm}`} мм).`;
		const snaginaUpLine = snaginaUpperResult.discrepancyType === "insufficient_data"
			? "4. Индекс Снагиной: ВЧ — недостаточно данных."
			: `4. Индекс Снагиной: ВЧ ${snaginaUpperResult.ratioPercent}% (норма 61.4%). ${snaginaUpperResult.interpretation}`;
		const snaginaLowLine = snaginaLowerResult.discrepancyType === "insufficient_data"
			? "   Индекс Снагиной: НЧ — недостаточно данных."
			: `   Индекс Снагиной: НЧ ${snaginaLowerResult.ratioPercent}% (норма 63.8%). ${snaginaLowerResult.interpretation}`;
		return [
			`[БИОМЕТРИЧЕСКИЕ ИНДЕКСЫ ЗУБНЫХ РЯДОВ И ЧЕЛЮСТЕЙ]`,
			tonnLine,
			boltonAntLine,
			boltonAllLine,
			pontLine,
			snaginaUpLine,
			snaginaLowLine,
		].join("\n");
	}, [tonnResult, boltonResult, pontResult, snaginaUpperResult, snaginaLowerResult]);

	const renderJawCard = (title: string, isUpper: boolean) => {
		const currentAlloy = isUpper ? protocol.upperAlloy : protocol.lowerAlloy;
		const currentSection = isUpper ? protocol.upperSection : protocol.lowerSection;
		const setAlloy = (a: ArchwireAlloy) => setProtocol((p) => (isUpper ? { ...p, upperAlloy: a } : { ...p, lowerAlloy: a }));
		const setSection = (s: ArchwireSection) => setProtocol((p) => (isUpper ? { ...p, upperSection: s } : { ...p, lowerSection: s }));

		const isVisibleOnMobile = (isUpper && mobileActiveJaw === "upper") || (!isUpper && mobileActiveJaw === "lower");

		return (
			<div className={isVisibleOnMobile ? "" : "hidden sm:block"}>
			<div className="ortho-card">
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<Layers className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
						<span className="text-sm font-semibold text-[var(--ink)]">{title}</span>
					</div>
					{isUpper && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleSyncUpperToLower}
						>
							Скопировать на НЧ
						</DenteButton>
					)}
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					<DenteSelect
						label="Сплав дуги"
						ariaLabel={`Сплав дуги (${isUpper ? "ВЧ" : "НЧ"})`}
						value={currentAlloy}
						options={ARCHWIRE_ALLOYS_SSOT.map((alloy) => ({
							value: alloy.key,
							label: alloy.label,
						}))}
						onChange={(val) => {
							const matched = ARCHWIRE_ALLOYS_SSOT.find((a) => a.key === val);
							if (matched) setAlloy(matched.key);
						}}
					/>
					<DenteSelect
						label="Сечение дуги"
						ariaLabel={`Сечение дуги (${isUpper ? "ВЧ" : "НЧ"})`}
						value={currentSection}
						options={ARCHWIRE_SECTIONS_SSOT.map((sec) => ({
							value: sec.section,
							label: sec.dimensionRu,
						}))}
						onChange={(val) => {
							const matched = ARCHWIRE_SECTIONS_SSOT.find((s) => s.section === val);
							if (matched) setSection(matched.section);
						}}
					/>
				</div>
			</div>
			</div>
		);
	};

	const selectedElastic = ELASTICS_CATALOG.find((e) => e.id === protocol.selectedElasticId);

	return (
		<div className="ortho-content-body pb-4">
			{activeTab === "brackets" && (
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
					<div className="sm:hidden text-xs text-[var(--ink-muted)] px-1">
						{[
							protocol.currentMonth > 0 ? `Месяц ${protocol.currentMonth} из ${protocol.totalMonths}` : "Первичный этап",
							`визит через ${protocol.nextVisitWeeks} нед.`,
						].join(" · ")}
					</div>
					<div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)]">
						<DenteSelect
							label="Ортодонтический аппарат"
							ariaLabel="Ортодонтический аппарат"
							value={protocol.applianceId}
							options={APPLIANCES_CATALOG.map((app) => ({
								value: app.id,
								label: app.name.replace("брекет-система (пропись ", "(").replace(", паз ", " "),
							}))}
							onChange={(val) => {
								const item = APPLIANCES_CATALOG.find((a) => a.id === val);
								if (item) setProtocol((p) => ({ ...p, applianceId: item.id, applianceCategory: item.category, applianceName: item.name }));
							}}
							className="w-full min-w-0"
						/>
						<DenteSelect
							label="Шаблон активации"
							ariaLabel="Шаблон активации"
							placeholder="Без шаблона"
							value=""
							options={ORTHO_ACTIVATION_PRESETS.map((preset) => ({
								value: preset.id,
								label: preset.title,
							}))}
							onChange={(val) => {
								const preset = ORTHO_ACTIVATION_PRESETS.find((p) => p.id === val);
								if (preset && handleApplyPreset) handleApplyPreset(preset);
							}}
							className="w-full min-w-0"
						/>
					</div>
					<div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] sm:hidden" role="radiogroup" aria-label="Выбор челюсти">
						<DenteButton
							type="button"
							variant={mobileActiveJaw === "upper" ? "secondary" : "ghost"}
							size="sm"
							role="radio"
							aria-checked={mobileActiveJaw === "upper"}
							onClick={() => setMobileActiveJaw("upper")}
							className={`min-h-[44px] h-auto rounded-lg text-xs ${mobileActiveJaw === "upper" ? "ortho-jaw-tab-active font-bold shadow-xs" : "text-[var(--ink-muted)] font-semibold"}`}
						>
							Верхняя (ВЧ)
						</DenteButton>
						<DenteButton
							type="button"
							variant={mobileActiveJaw === "lower" ? "secondary" : "ghost"}
							size="sm"
							role="radio"
							aria-checked={mobileActiveJaw === "lower"}
							onClick={() => setMobileActiveJaw("lower")}
							className={`min-h-[44px] h-auto rounded-lg text-xs ${mobileActiveJaw === "lower" ? "ortho-jaw-tab-active font-bold shadow-xs" : "text-[var(--ink-muted)] font-semibold"}`}
						>
							Нижняя (НЧ)
						</DenteButton>
					</div>
					{renderJawCard("Верхняя челюсть (ВЧ)", true)}
					{renderJawCard("Нижняя челюсть (НЧ)", false)}

					<div className="ortho-card">
						<div className="flex items-end justify-between gap-2 flex-wrap">
							<div className="min-w-0">
								<span className="text-sm font-semibold text-[var(--ink)] block">Межчелюстные эластики</span>
								<span className="text-xs text-[var(--ink-muted)]">
									{selectedElastic ? `${selectedElastic.classNameRu} · ${selectedElasticSize}` : "Схема тяг не выбрана"}
								</span>
							</div>
							<div className="flex items-end gap-2 shrink-0">
								<DenteSelect
									label="Размер"
									ariaLabel="Размер эластиков"
									value={selectedElasticSize}
									options={[
										{ value: "3/16 Medium", label: '3/16" (4.5 oz)' },
										{ value: "1/4 Medium", label: '1/4" (4.5 oz)' },
										{ value: "5/16 Medium", label: '5/16" (4.5 oz)' },
										{ value: "1/8 Heavy", label: '1/8" (6.0 oz)' },
									]}
									onChange={setSelectedElasticSize}
									className="w-[144px]"
								/>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => setShowElasticsPicker((prev) => !prev)}
									rightIcon={showElasticsPicker ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
									className="max-md:min-h-[44px] whitespace-nowrap"
								>
									{showElasticsPicker ? "Скрыть" : "Выбрать тяги"}
								</DenteButton>
							</div>
						</div>

						{showElasticsPicker ? (
							<div className="space-y-2 pt-2 border-t border-[var(--line)]">
								{protocol.selectedElasticId ? (
									<div className="flex items-center justify-end">
										<DenteButton type="button" variant="ghost" size="sm" onClick={() => setProtocol((p) => ({ ...p, selectedElasticId: null }))}>
											Снять тяги
										</DenteButton>
									</div>
								) : null}
								<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
									{ELASTICS_CATALOG.map((elastic) => {
										const isSelected = protocol.selectedElasticId === elastic.id;
										return (
											<DenteButton
												key={elastic.id}
												type="button"
												variant="secondary"
												size="md"
												multiline
												fullWidth
												onClick={() => setProtocol((p) => ({ ...p, selectedElasticId: isSelected ? null : elastic.id }))}
												className={`min-h-[44px] ortho-picker-btn px-2.5 py-1.5 rounded-lg border text-left flex flex-col items-stretch justify-start gap-0.5 ${isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)]" : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"}`}
											>
												<div className="text-xs font-semibold">{elastic.classNameRu} · {elastic.forceOz}</div>
												<div className="text-[11px] text-[var(--ink-muted)]">{elastic.hookSchemeRu}</div>
											</DenteButton>
										);
									})}
								</div>
							</div>
						) : null}
					</div>

					<div className="ortho-card">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0">
								<span className="text-sm font-semibold text-[var(--ink)] block">Процедуры на приёме</span>
								<span className="text-xs text-[var(--ink-muted)]">
									{protocol.selectedActionIds.length > 0 ? `Выбрано: ${protocol.selectedActionIds.length}` : "Дополнительных процедур нет"}
								</span>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowActionsPicker((prev) => !prev)}
								rightIcon={showActionsPicker ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
								className="max-md:min-h-[44px]"
							>
								{showActionsPicker ? "Скрыть" : "Добавить"}
							</DenteButton>
						</div>

						{showActionsPicker ? (
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-[var(--line)]">
								{CHAIRSIDE_ACTIONS_CATALOG.map((action) => {
									const isChecked = protocol.selectedActionIds.includes(action.id);
									return (
										<DenteButton
											key={action.id}
											type="button"
											variant="secondary"
											size="md"
											multiline
											fullWidth
											onClick={() => handleToggleAction(action.id)}
											className={`min-h-[44px] ortho-picker-btn ortho-picker-btn--start px-2.5 py-1.5 text-xs font-medium rounded-lg border text-left ${isChecked ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)] font-semibold" : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"}`}
										>
											<span className="flex items-center gap-2 w-full text-left">
												<span className={`w-3.5 h-3.5 shrink-0 rounded inline-flex items-center justify-center border ${isChecked ? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]" : "border-[var(--line)] bg-[var(--paper)]"}`}>
													{isChecked && <Check className="w-2.5 h-2.5" />}
												</span>
												<span className="leading-tight min-w-0 flex-1">{action.label}</span>
											</span>
										</DenteButton>
									);
								})}
							</div>
						) : null}
					</div>
				</div>
			)}

			{activeTab === "aligners" && (
				<div className="flex flex-col gap-4">
					<AlignerCaseTracker
						tracking={protocol.alignerTracking}
						onChange={(updater) => setProtocol((p) => ({ ...p, alignerTracking: updater(p.alignerTracking) }))}
						onAdvanceStep={handleAdvanceAlignerStep}
						onAddAligner={() => {
							setProtocol((p) => {
								const baseTotal =
									Number.isFinite(p.alignerTracking.totalSteps) && p.alignerTracking.totalSteps > 0
										? Math.trunc(p.alignerTracking.totalSteps)
										: 0;
								return {
									...p,
									alignerTracking: {
										...p.alignerTracking,
										totalSteps: baseTotal + 2,
									},
								};
							});
						}}
						totalSetupCostKopecks={totalSetupCostKopecks}
					/>
					<BiteClassificationCard
						angleClass={protocol.angleClass}
						onAngleClassChange={(ac) => setProtocol((p) => ({ ...p, angleClass: ac }))}
						verticalBite={protocol.verticalBite}
						onVerticalBiteChange={(vb) => setProtocol((p) => ({ ...p, verticalBite: vb }))}
						overjetMm={protocol.overjetMm}
						onOverjetMmChange={(val) => setProtocol((p) => {
							if (val === null) {
								const next = { ...p };
								delete next.overjetMm;
								return next;
							}
							return { ...p, overjetMm: val };
						})}
						overbitePercent={protocol.overbitePercent}
						onOverbitePercentChange={(val) => setProtocol((p) => {
							if (val === null) {
								const next = { ...p };
								delete next.overbitePercent;
								return next;
							}
							return { ...p, overbitePercent: val };
						})}
						anbDeg={getFiniteTrgValue(protocol.trgValues, "anb")}
						onAnbDegChange={(val) => setProtocol((p) => {
							if (val === null) {
								if (!p.trgValues) return p;
								const nextTrg = { ...p.trgValues };
								delete nextTrg.anb;
								return { ...p, trgValues: Object.keys(nextTrg).length > 0 ? nextTrg : null };
							}
							return { ...p, trgValues: { ...(p.trgValues ?? {}), anb: val } };
						})}
					/>
				</div>
			)}

			{activeTab === "photo_trg" && (
				<div className="flex flex-col gap-2">
					<div className="ortho-card ortho-card--compact">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0">
								<h4 className="text-xs sm:text-sm font-semibold text-[var(--ink)] leading-tight truncate">
									<span className="sm:hidden">ТРГ</span>
									<span className="hidden sm:inline">Цефалометрия (ТРГ)</span>
								</h4>
								<p className="text-[11px] sm:text-xs text-[var(--ink-muted)] leading-tight whitespace-nowrap">
									<span className="sm:hidden">
										Фото: {ORTHO_PHOTO_SLOTS_SSOT.filter((slot) => Boolean(protocol.photoStatuses[slot.id]) || Object.entries(protocol.photoStatuses).some(([key, val]) => Boolean(val) && isSlotMatching(key, slot.id))).length}/{ORTHO_PHOTO_SLOTS_SSOT.length}
									</span>
									<span className="hidden sm:inline">
										Фотопротокол: {ORTHO_PHOTO_SLOTS_SSOT.filter((slot) => Boolean(protocol.photoStatuses[slot.id]) || Object.entries(protocol.photoStatuses).some(([key, val]) => Boolean(val) && isSlotMatching(key, slot.id))).length} из {ORTHO_PHOTO_SLOTS_SSOT.length}
									</span>
								</p>
							</div>
							<div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setShowPhotoSlots((v) => !v)}
									rightIcon={showPhotoSlots ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
									className="max-sm:min-h-[44px] max-sm:px-2.5"
								>
									Проекции
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={onOpenPhotoModal}
									leftIcon={<Camera className="w-3.5 h-3.5" />}
									className="max-sm:min-h-[44px] max-sm:px-2.5"
								>
									Фотопротокол
								</DenteButton>
								<div className="hidden sm:block">
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => setShowTracingPreview((v) => !v)}
										leftIcon={<Activity className="w-3.5 h-3.5" />}
									>
										{showTracingPreview ? "Свернуть снимок" : "Открыть снимок ТРГ"}
									</DenteButton>
								</div>
							</div>
						</div>
						{showPhotoSlots ? (
							<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-2.5 mt-2 border-t border-[var(--line)]">
								{ORTHO_PHOTO_SLOTS_SSOT.map((slot) => {
									const isVerified =
										Boolean(protocol.photoStatuses[slot.id]) ||
										Object.entries(protocol.photoStatuses).some(
											([key, val]) => Boolean(val) && isSlotMatching(key, slot.id),
										);
									return (
										<DenteButton
											key={slot.id}
											variant="secondary"
											size="sm"
											multiline
											fullWidth
											onClick={() => handleTogglePhotoSlot(slot.id)}
											leftIcon={
												<span className={`w-3.5 h-3.5 rounded inline-flex items-center justify-center border shrink-0 ${isVerified ? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]" : "border-[var(--line)] bg-[var(--paper)]"}`}>
													{isVerified ? <Check className="w-2.5 h-2.5" /> : null}
												</span>
											}
											className={`justify-start text-left max-md:min-h-[44px] ${isVerified ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold" : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink-muted)]"}`}
										>
											{slot.titleRu}
										</DenteButton>
									);
								})}
							</div>
						) : null}
					</div>

					{showTracingPreview ? (
						<div
							data-testid="ceph-darkroom-stage"
							className="rounded-2xl border border-[rgba(150,180,172,0.28)] bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] p-2 sm:p-2.5 space-y-2"
						>
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-1.5">
										<div className="text-xs font-semibold text-[var(--palette-graphite-100)] truncate">
											{cephStudy?.imageUrl ? "Боковая ТРГ пациента" : "Шаблонная схема боковой ТРГ"}
										</div>
										{isTemplateLandmarks ? (
											<span
												data-testid="ceph-template-mode-badge"
												style={DARKROOM_TOKEN_SCOPE}
												className="inline-flex items-center rounded-md border border-[var(--warn-border)] bg-[var(--warn-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--warn-fg)] whitespace-nowrap"
											>
												Шаблонная разметка (укажите точки)
											</span>
										) : null}
										{!hasExplicitCephScale ? (
											<span
												data-testid="ceph-uncalibrated-warning"
												style={DARKROOM_TOKEN_SCOPE}
												className="inline-flex items-center rounded-md border border-[rgba(251,191,36,0.35)] bg-[var(--warn-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--warn-fg)]"
											>
												Без калибровки — точны только угловые измерения
											</span>
										) : null}
									</div>
									<div className="hidden sm:block text-[11px] text-[var(--palette-graphite-300)]">
										{isTemplateLandmarks
											? "Точки шаблона не считаются измерениями пациента — углы появятся только после разметки нужных ориентиров"
											: "Перетащите ориентиры на снимке для пересчёта углов"}
									</div>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onOpenCephModal}
									className="shrink-0 max-sm:min-h-[44px] max-sm:px-2.5 ortho-darkroom-btn"
								>
									Загрузить ТРГ
								</DenteButton>
							</div>
							<CephalometricCanvas
								darkroom
								imageUrl={cephStudy?.imageUrl ?? DARKROOM_TRG_BACKDROP_URI}
								landmarks={activeLandmarks}
								scaleMmPerPixel={activeCephScale}
								onLandmarkChange={(id, pt) => {
									const { nextMeasuredLandmarks, trgPatch } = computeCephLandmarkDragUpdate({
										hasStoredPatientLandmarks,
										storedPatientLandmarks,
										draftPatientLandmarks,
										landmarkId: id,
										point: pt,
										scaleMmPerPixel: activeCephScale,
									});
									if (isTemplateLandmarks) {
										setDraftPatientLandmarks(nextMeasuredLandmarks);
									}
									if (Object.keys(trgPatch).length > 0) {
										setProtocol((prev) => ({
											...prev,
											trgValues: {
												...(prev.trgValues || {}),
												...trgPatch,
											},
										}));
									}
									if (hasStoredPatientLandmarks && onUpdateCephStudy && cephStudy) {
										onUpdateCephStudy({
											...cephStudy,
											landmarks: nextMeasuredLandmarks,
										});
									}
								}}
								className="w-full sm:max-w-[440px] mx-auto rounded-xl border border-[rgba(150,180,172,0.28)]"
							/>
						</div>
					) : null}

					<div className="ortho-card space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-3 text-xs">
								{TRG_ANGLES_NORMS_SSOT.map((norm) => {
									const currentVal = getFiniteTrgValue(protocol.trgValues, norm.key);
									return (
										<span key={norm.key} className="inline-flex items-baseline gap-1">
											<span className="text-[var(--ink-muted)]">{norm.symbol}</span>
											<span className="font-semibold tabular-nums text-[var(--ink)]">
												{currentVal !== null ? `${currentVal}°` : "—"}
											</span>
										</span>
									);
								})}
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowTrgNormDetails((v) => !v)}
							>
								{showTrgNormDetails ? "Скрыть нормы" : "Справочник норм"}
							</DenteButton>
						</div>

						{showTrgNormDetails ? (
							<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-[var(--line)]">
								{TRG_ANGLES_NORMS_SSOT.map((norm) => {
									const currentVal = getFiniteTrgValue(protocol.trgValues, norm.key);
									const evaluation = currentVal !== null ? evaluateTrgAngleStatus(norm.key, currentVal) : null;
									return (
										<div key={norm.key} className="rounded-lg border border-[var(--line)] p-2.5 space-y-1">
											<div className="flex items-center justify-between gap-2">
												<span className="text-xs font-bold text-[var(--ink)]">{norm.symbol}</span>
												<span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
													evaluation === null
														? "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
														: evaluation.status === "normal"
															? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
															: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
												}`}>
													{evaluation ? evaluation.badgeLabelRu : "Не измерено"}
												</span>
											</div>
											<div className="text-xs font-semibold tabular-nums text-[var(--ink)]">
												{currentVal !== null ? `${currentVal}°` : "—"}
											</div>
											<div className="text-xs text-[var(--ink-muted)]">Норма: {norm.normDeg}° ± {norm.toleranceDeg}°</div>
											<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{norm.interpretationRu}</p>
										</div>
									);
								})}
							</div>
						) : null}
					</div>

					<CephCollageStudioPanel
						patientId={patientId ?? ""}
						patientName={patientName}
						doctorName={doctorName}
						snaDeg={getFiniteTrgValue(protocol.trgValues, "sna")}
						snbDeg={getFiniteTrgValue(protocol.trgValues, "snb")}
						anbDeg={getFiniteTrgValue(protocol.trgValues, "anb")}
						isTemplateLandmarks={isTemplateLandmarks}
						landmarks={normalizedCollageLandmarks}
					/>
				</div>
			)}

			{activeTab === "remote_inbox" && (
				<OrthoRemoteInboxView
					patientId={patientId}
					approveActionRef={inboxApproveActionRef}
					onApproveStateChange={onInboxApproveStateChange}
					hideInlineApproveButton
				/>
			)}

			{activeTab === "timelapse" && (
				<OrthoPhotoTimelapseStudio
					patientId={patientId ?? ""}
					exportActionRef={timelapseExportActionRef}
					onExportingChange={onTimelapseExportingChange}
					hideInlineExportButton
				/>
			)}

			{activeTab === "biometrics" && (
				<div className="flex flex-col gap-4" data-testid="biometrics-calculator-tab">
					{/* Заголовок и быстрые пресеты */}
					<div className="ortho-card">
						<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
							<div className="flex items-center gap-2.5">
								<div className="w-8 h-8 rounded-xl bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
									<Calculator className="w-4 h-4" />
								</div>
								<div>
									<h4 className="text-sm font-bold text-[var(--ink)]">Калькулятор биометрических индексов у кресла</h4>
									<p className="text-xs text-[var(--ink-muted)]">Расчёт индексов Болтона, Тонна, Пона и Снагиной по замерам моделей</p>
								</div>
							</div>
							<div className="flex items-center gap-2 flex-wrap">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setIsDeciduous((v) => !v)}
									className={`font-semibold ${
										isDeciduous
											? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)]"
											: ""
									}`}
								>
									{isDeciduous ? "Сменный прикус · Тонн 1.30" : "Постоянный прикус · Тонн 1.33"}
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => {
										setIsDeciduous(false);
										setSumUpper4(0);
										setSumLower4(0);
										setSumUpper6(0);
										setSumLower6(0);
										setUpper12Sum(0);
										setLower12Sum(0);
										setApicalBaseUpper(0);
										setApicalBaseLower(0);
										setMeasuredPremolars(0);
										setMeasuredMolars(0);
										setBioDrafts({});
										setBioErrors({});
									}}
									leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
									className="text-[var(--ink-muted)] hover:text-[var(--ink)] font-semibold"
								>
									Очистить замеры
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => handleCopyText(formattedBiometricsSoap, "Биометрический анализ скопирован")}
									leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
									className="font-semibold"
								>
									Скопировать в дневник
								</DenteButton>
							</div>
						</div>
					</div>

					{/* Интерактивный ввод параметров измерений */}
					<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
						{/* Верхняя челюсть */}
						<div className="ortho-card">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<Layers className="w-3.5 h-3.5 text-[var(--primary-text)]" />
								<span>Измерения верхней челюсти (ВЧ)</span>
							</span>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-sum-upper-4"
										label="Сумма 4 резцов ВЧ (SI ВЧ, мм)"
										hint="Норма: 28–35 мм"
										type="text"
										inputMode="decimal"
										value={bioDrafts.sumUpper4 ?? (sumUpper4 > 0 ? String(sumUpper4) : "")}
										error={bioErrors.sumUpper4}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("sumUpper4", e.target.value, 10, 60, setSumUpper4)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-sum-upper-6"
										label="Сумма 6 передних ВЧ (13–23, мм)"
										hint="Для переднего Болтона"
										type="text"
										inputMode="decimal"
										value={bioDrafts.sumUpper6 ?? (sumUpper6 > 0 ? String(sumUpper6) : "")}
										error={bioErrors.sumUpper6}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("sumUpper6", e.target.value, 20, 80, setSumUpper6)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-apical-upper"
										label="Ширина апикального базиса ВЧ (мм)"
										hint="Индекс Снагиной (норма 61.4%)"
										type="text"
										inputMode="decimal"
										value={bioDrafts.apicalBaseUpper ?? (apicalBaseUpper > 0 ? String(apicalBaseUpper) : "")}
										error={bioErrors.apicalBaseUpper}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("apicalBaseUpper", e.target.value, 20, 80, setApicalBaseUpper)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-upper-12"
										label="Сумма 12 зубов ВЧ (16–26, мм)"
										hint="Для общего Болтона"
										type="text"
										inputMode="decimal"
										value={bioDrafts.upper12Sum ?? (upper12Sum > 0 ? String(upper12Sum) : "")}
										error={bioErrors.upper12Sum}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("upper12Sum", e.target.value, 40, 130, setUpper12Sum)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
							</div>
						</div>

						{/* Нижняя челюсть и трансверзаль */}
						<div className="ortho-card">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<Layers className="w-3.5 h-3.5 text-[var(--primary-text)]" />
								<span>Измерения нижней челюсти (НЧ) и трансверзали</span>
							</span>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-sum-lower-4"
										label="Сумма 4 резцов НЧ (SI НЧ, мм)"
										hint="Индекс Тонна: ВЧ / НЧ"
										type="text"
										inputMode="decimal"
										value={bioDrafts.sumLower4 ?? (sumLower4 > 0 ? String(sumLower4) : "")}
										error={bioErrors.sumLower4}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("sumLower4", e.target.value, 10, 50, setSumLower4)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-sum-lower-6"
										label="Сумма 6 передних НЧ (43–33, мм)"
										hint={`Передний Болтон (норма ${BOLTON_NORMS.anteriorRatioPercent}%)`}
										type="text"
										inputMode="decimal"
										value={bioDrafts.sumLower6 ?? (sumLower6 > 0 ? String(sumLower6) : "")}
										error={bioErrors.sumLower6}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("sumLower6", e.target.value, 20, 70, setSumLower6)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-apical-lower"
										label="Ширина апикального базиса НЧ (мм)"
										hint="Индекс Снагиной (норма 63.8%)"
										type="text"
										inputMode="decimal"
										value={bioDrafts.apicalBaseLower ?? (apicalBaseLower > 0 ? String(apicalBaseLower) : "")}
										error={bioErrors.apicalBaseLower}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("apicalBaseLower", e.target.value, 20, 70, setApicalBaseLower)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
									<DenteInput
										id="bio-lower-12"
										label="Сумма 12 зубов НЧ (36–46, мм)"
										hint="Для общего Болтона"
										type="text"
										inputMode="decimal"
										value={bioDrafts.lower12Sum ?? (lower12Sum > 0 ? String(lower12Sum) : "")}
										error={bioErrors.lower12Sum}
										placeholder="мм"
										onChange={(e) => handleBiometricInputChange("lower12Sum", e.target.value, 40, 130, setLower12Sum)}
										className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
									/>
								</div>
								<div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
									<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
										<DenteInput
											id="bio-meas-premolars"
											label="Ширина ВЧ в премолярах (14–24, мм)"
											hint={sumUpper4 > 0 ? `Индекс Пона (расч. ${pontResult.calculatedPremolarWidthMm} мм)` : "Индекс Пона, верхняя челюсть"}
											type="text"
											inputMode="decimal"
											value={bioDrafts.measuredPremolars ?? (measuredPremolars > 0 ? String(measuredPremolars) : "")}
											error={bioErrors.measuredPremolars}
											placeholder="мм"
											onChange={(e) => handleBiometricInputChange("measuredPremolars", e.target.value, 20, 60, setMeasuredPremolars)}
											className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
										/>
									</div>
									<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col justify-between gap-1 h-full">
										<DenteInput
											id="bio-meas-molars"
											label="Ширина ВЧ в молярах (16–26, мм)"
											hint={sumUpper4 > 0 ? `Индекс Пона (расч. ${pontResult.calculatedMolarWidthMm} мм)` : "Индекс Пона, верхняя челюсть"}
											type="text"
											inputMode="decimal"
											value={bioDrafts.measuredMolars ?? (measuredMolars > 0 ? String(measuredMolars) : "")}
											error={bioErrors.measuredMolars}
											placeholder="мм"
											onChange={(e) => handleBiometricInputChange("measuredMolars", e.target.value, 30, 75, setMeasuredMolars)}
											className="min-h-[44px] md:h-8 text-xs font-mono font-bold"
										/>
									</div>
								</div>
							</div>
						</div>
					</div>

					{/* 4 Карточки результатов с клиническими заключениями */}
					<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
						{/* Индекс Болтона */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary-text)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Болтона</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									!boltonResult.anteriorCalculated && !boltonResult.overallCalculated
										? "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
										: (boltonResult.anteriorCalculated && Math.abs(boltonResult.anteriorRatioPercent - BOLTON_NORMS.anteriorRatioPercent) > BOLTON_NORMS.anteriorTolerancePercent) ||
											  (boltonResult.overallCalculated && Math.abs(boltonResult.overallRatioPercent - BOLTON_NORMS.overallRatioPercent) > BOLTON_NORMS.overallTolerancePercent)
											? "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
											: "bg-[var(--primary-soft)] text-[var(--primary-text)]"
								}`}>
									{!boltonResult.anteriorCalculated && !boltonResult.overallCalculated
										? "Введите замеры для расчёта"
										: (boltonResult.anteriorCalculated && Math.abs(boltonResult.anteriorRatioPercent - BOLTON_NORMS.anteriorRatioPercent) > BOLTON_NORMS.anteriorTolerancePercent) ||
											  (boltonResult.overallCalculated && Math.abs(boltonResult.overallRatioPercent - BOLTON_NORMS.overallRatioPercent) > BOLTON_NORMS.overallTolerancePercent)
											? "Диспропорция"
											: "Гармонично"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Переднее соотношение (13–23 / 33–43):</span>
									<div className="text-lg font-mono font-extrabold text-[var(--ink)]">
										{boltonResult.anteriorCalculated ? `${boltonResult.anteriorRatioPercent}%` : "—"}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: {BOLTON_NORMS.anteriorRatioPercent}% ± {BOLTON_NORMS.anteriorTolerancePercent}%</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Общее соотношение (16–26 / 36–46):</span>
									<div className="text-lg font-mono font-extrabold text-[var(--ink)]">
										{boltonResult.overallCalculated ? `${boltonResult.overallRatioPercent}%` : "—"}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: {BOLTON_NORMS.overallRatioPercent}% ± {BOLTON_NORMS.overallTolerancePercent}%</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">
								{boltonResult.anteriorCalculated ? boltonResult.anteriorDiscrepancyInterpretation : "Введите суммы 6 передних зубов ВЧ и НЧ."}
							</p>
							{boltonResult.overallCalculated ? (
								<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{boltonResult.overallDiscrepancyInterpretation}</p>
							) : null}
						</div>

						{/* Индекс Тонна */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary-text)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Тонна</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									tonnResult.discrepancyType === "insufficient_data"
										? "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
										: tonnResult.discrepancyType === "normal"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
											: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{tonnResult.discrepancyType === "insufficient_data"
										? "Введите замеры для расчёта"
										: tonnResult.discrepancyType === "normal"
											? "Норма"
											: tonnResult.discrepancyType === "upper_macrodontia"
												? "Макродентия ВЧ"
												: "Макродентия НЧ"}
								</span>
							</div>
							<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)] flex items-baseline justify-between text-xs">
								<div>
									<span className="text-[10px] text-[var(--ink-muted)]">Соотношение SI ВЧ / SI НЧ:</span>
									<div className="text-2xl font-mono font-extrabold text-[var(--ink)]">
										{tonnResult.discrepancyType === "insufficient_data" ? "—" : tonnResult.ratio}
									</div>
								</div>
								<div className="text-right">
									<span className={tonnResult.discrepancyType === "insufficient_data" ? "text-xs text-[var(--ink-muted)]" : "text-xs font-semibold text-[var(--ink)]"}>
										{tonnResult.discrepancyType === "insufficient_data"
											? `Эталон ${tonnResult.normReference} после ввода`
											: `Норма: ${tonnResult.normReference}`}
									</span>
									<p className="text-[10px] text-[var(--ink-muted)]">{isDeciduous ? "Сменный прикус" : "Постоянный прикус"}</p>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">
								{tonnResult.discrepancyType === "insufficient_data"
									? "Введите суммы 4 резцов ВЧ и НЧ."
									: tonnResult.interpretation}
							</p>
						</div>

						{/* Индекс Пона */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary-text)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Пона</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									pontResult.premolars.status === "insufficient_data" && pontResult.molars.status === "insufficient_data"
										? "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
										: pontResult.premolars.status === "normal" && pontResult.molars.status === "normal"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
											: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{pontResult.premolars.status === "insufficient_data" && pontResult.molars.status === "insufficient_data"
										? "Введите замеры для расчёта"
										: pontResult.premolars.status === "normal" && pontResult.molars.status === "normal"
											? "Ширина в норме"
											: "Отклонение"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Премоляры (SI × 100 / 80):</span>
									<div className="text-base font-mono font-bold text-[var(--ink)]">
										{pontResult.premolars.status === "insufficient_data"
											? "—"
											: (
												<>
													{pontResult.measuredPremolarWidthMm} мм <span className="text-xs text-[var(--ink-muted)] font-normal">/ {pontResult.calculatedPremolarWidthMm} мм</span>
												</>
											)}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{pontResult.premolars.status === "insufficient_data"
											? "Ожидание замеров"
											: pontResult.premolarDiscrepancyMm > 0
												? `Расширение +${pontResult.premolarDiscrepancyMm} мм`
												: pontResult.premolarDiscrepancyMm < 0
													? `Сужение ${pontResult.premolarDiscrepancyMm} мм`
													: "Норма"}
									</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Моляры (SI × 100 / 64):</span>
									<div className="text-base font-mono font-bold text-[var(--ink)]">
										{pontResult.molars.status === "insufficient_data"
											? "—"
											: (
												<>
													{pontResult.measuredMolarWidthMm} мм <span className="text-xs text-[var(--ink-muted)] font-normal">/ {pontResult.calculatedMolarWidthMm} мм</span>
												</>
											)}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{pontResult.molars.status === "insufficient_data"
											? "Ожидание замеров"
											: pontResult.molarDiscrepancyMm > 0
												? `Расширение +${pontResult.molarDiscrepancyMm} мм`
												: pontResult.molarDiscrepancyMm < 0
													? `Сужение ${pontResult.molarDiscrepancyMm} мм`
													: "Норма"}
									</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">
								{pontResult.premolars.status === "insufficient_data" && pontResult.molars.status === "insufficient_data"
									? "Введите сумму 4 резцов ВЧ и ширину ряда."
									: pontResult.interpretation}
							</p>
						</div>

						{/* Индекс Снагиной */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary-text)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Снагиной</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									snaginaUpperResult.discrepancyType === "insufficient_data" && snaginaLowerResult.discrepancyType === "insufficient_data"
										? "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
										: snaginaUpperResult.discrepancyType === "normal" && snaginaLowerResult.discrepancyType === "normal"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)]"
											: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{snaginaUpperResult.discrepancyType === "insufficient_data" && snaginaLowerResult.discrepancyType === "insufficient_data"
										? "Введите замеры для расчёта"
										: snaginaUpperResult.discrepancyType === "normal" && snaginaLowerResult.discrepancyType === "normal"
											? "Базис гармоничен"
											: "Диспропорция базиса"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Верхняя челюсть (ВЧ):</span>
									<div className="text-lg font-mono font-bold text-[var(--ink)]">
										{snaginaUpperResult.discrepancyType === "insufficient_data" ? "—" : `${snaginaUpperResult.ratioPercent}%`}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{snaginaUpperResult.discrepancyType === "insufficient_data"
											? "Норма: 61.4%"
											: `Норма: 61.4% · ${snaginaUpperResult.discrepancyType === "normal" ? "Норма" : snaginaUpperResult.discrepancyType === "narrowed_base" ? "Сужение" : "Расширение"}`}
									</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Нижняя челюсть (НЧ):</span>
									<div className="text-lg font-mono font-bold text-[var(--ink)]">
										{snaginaLowerResult.discrepancyType === "insufficient_data" ? "—" : `${snaginaLowerResult.ratioPercent}%`}
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{snaginaLowerResult.discrepancyType === "insufficient_data"
											? "Норма: 63.8%"
											: `Норма: 63.8% · ${snaginaLowerResult.discrepancyType === "normal" ? "Норма" : snaginaLowerResult.discrepancyType === "narrowed_base" ? "Сужение" : "Расширение"}`}
									</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">
								{snaginaUpperResult.discrepancyType === "insufficient_data" && snaginaLowerResult.discrepancyType === "insufficient_data"
									? "Введите суммы резцов и ширину апикальных базисов ВЧ и НЧ."
									: snaginaUpperResult.interpretation}
							</p>
							{snaginaLowerResult.discrepancyType !== "insufficient_data" ? (
								<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{snaginaLowerResult.interpretation}</p>
							) : null}
						</div>
					</div>
				</div>
			)}

			{activeTab === "diary" && (
				<div className="flex flex-col gap-4">
					<OrthodonticTimeline
						patientId={patientId}
						currentMonth={protocol.currentMonth}
						totalMonths={protocol.totalMonths}
						applianceCategory={protocol.applianceCategory}
						startDate={protocol.savedAt}
						onSelectMonth={(m) => setProtocol((p) => ({ ...p, currentMonth: m }))}
					/>
					<OrthoCourseLifecycleCard
						patientId={patientId}
						plannedMonths={protocol.totalMonths}
					/>
					<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
						<div className="ortho-card">
							<div className="flex items-center justify-between">
								<span className="text-sm font-semibold text-[var(--ink)]">Дневник приёма</span>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => handleCopyText(soapSummary, "Дневник скопирован в буфер")}
									leftIcon={<Copy className="w-3.5 h-3.5" />}
									className="text-[var(--primary-text)] font-semibold"
								>
									В медкарту
								</DenteButton>
							</div>
							<pre className="p-3 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] text-xs font-mono text-[var(--ink)] whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">{soapSummary}</pre>
						</div>

						<div className="ortho-card">
							<div className="flex items-center justify-between">
								<span className="text-sm font-semibold text-[var(--ink)]">Памятка пациенту</span>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => handleCopyText(memoText, "Памятка скопирована")}
									leftIcon={<BookOpen className="w-3.5 h-3.5" />}
									className="text-[var(--primary-text)] font-semibold"
								>
									Копировать памятку
								</DenteButton>
							</div>
							<pre className="p-3 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] text-xs font-mono text-[var(--ink)] whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">{memoText}</pre>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
