/**
 * @dental/web/components/orthodontics/OrthodonticsTabsContent.tsx
 *
 * DENTE Dental CRM — Контент вкладок ортодонтической студии (Мандаты 8b, 8e, 8x).
 * Брекеты, элайнеры, фотопротокол, ТРГ и клинический дневник SOAP.
 */

import React, { useState, useMemo } from "react";
import { Check, ChevronDown, ChevronUp, Layers, Copy, BookOpen, Camera, Activity, Calculator, Scale, RotateCcw } from "lucide-react";
import {
	isSlotMatching,
	calculateBoltonIndex,
	calculateTonnIndex,
	calculatePontIndex,
	calculateSnaginaIndex,
} from "@dental/shared";
import {
	ARCHWIRE_ALLOYS_SSOT, ARCHWIRE_SECTIONS_SSOT, ELASTICS_CATALOG,
	CHAIRSIDE_ACTIONS_CATALOG, ANGLE_CLASSES_CATALOG, ORTHO_PHOTO_SLOTS_SSOT,
	TRG_ANGLES_NORMS_SSOT, ORTHO_PATIENT_MEMO_SECTIONS, evaluateTrgAngleStatus,
	type ArchwireAlloy, type ArchwireSection, type OrthoProtocolState,
} from "./orthodonticsCatalogData";
import { AlignerCaseTracker } from "./AlignerCaseTracker";
import { BiteClassificationCard } from "./BiteClassificationCard";
import { CephalometricCanvas, type PointCoord } from "./CephalometricCanvas";
import { calculateCephalometrics } from "./cephalometricMath";
import { OrthodonticTimeline } from "./OrthodonticTimeline";
import { CephCollageStudioPanel } from "./CephCollageStudioPanel";
import { OrthoRemoteInboxView } from "./OrthoRemoteInboxView";
import { OrthoPhotoTimelapseStudio } from "./OrthoPhotoTimelapseStudio";
import type { CephalometricSavedStudy } from "./cephalometricPersistence";
import { DenteButton } from "../ui/DenteButton";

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

const DARKROOM_DEFAULT_CEPH_LANDMARKS: Record<string, PointCoord> = {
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
			<g opacity="0.22" stroke="#334155" stroke-width="1">
				<line x1="0" y1="140" x2="800" y2="140"/>
				<line x1="0" y1="280" x2="800" y2="280"/>
				<line x1="0" y1="420" x2="800" y2="420"/>
				<line x1="200" y1="0" x2="200" y2="560"/>
				<line x1="400" y1="0" x2="400" y2="560"/>
				<line x1="600" y1="0" x2="600" y2="560"/>
			</g>
			<!-- Soft tissue facial profile -->
			<path d="M 548 76 Q 544 118 552 146 L 598 208 L 646 280 Q 652 296 612 306 L 614 326 Q 622 342 594 354 L 602 374 Q 608 390 576 400 Q 574 428 574 452 Q 554 482 486 488 L 352 488" fill="none" stroke="#475569" stroke-width="2" stroke-opacity="0.65"/>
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
			<g stroke="#0d9488" stroke-width="1.5" opacity="0.7">
				<line x1="744" y1="150" x2="744" y2="390"/>
				<line x1="734" y1="150" x2="754" y2="150"/>
				<line x1="738" y1="230" x2="750" y2="230"/>
				<line x1="738" y1="310" x2="750" y2="310"/>
				<line x1="734" y1="390" x2="754" y2="390"/>
			</g>
		</svg>`,
	);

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

	const activeLandmarks: Record<string, PointCoord> = useMemo(() => {
		if (!cephStudy?.landmarks) return DARKROOM_DEFAULT_CEPH_LANDMARKS;
		const res: Record<string, PointCoord> = {};
		for (const [k, v] of Object.entries(cephStudy.landmarks)) {
			if (v && typeof v.x === "number" && typeof v.y === "number") {
				res[k] = { x: v.x, y: v.y };
			}
		}
		return Object.keys(res).length > 0 ? res : DARKROOM_DEFAULT_CEPH_LANDMARKS;
	}, [cephStudy?.landmarks]);

	// Биометрические индексы (Болтон, Тонн, Пон, Снагина)
	const [isDeciduous, setIsDeciduous] = useState<boolean>(false);
	const [sumUpper4, setSumUpper4] = useState<number>(31.0);
	const [sumLower4, setSumLower4] = useState<number>(23.2);
	const [sumUpper6, setSumUpper6] = useState<number>(47.0);
	const [sumLower6, setSumLower6] = useState<number>(36.3);
	const [upper12Sum, setUpper12Sum] = useState<number>(85.0);
	const [lower12Sum, setLower12Sum] = useState<number>(77.6);
	const [apicalBaseUpper, setApicalBaseUpper] = useState<number>(50.5);
	const [apicalBaseLower, setApicalBaseLower] = useState<number>(36.4);
	const [measuredPremolars, setMeasuredPremolars] = useState<number>(38.8);
	const [measuredMolars, setMeasuredMolars] = useState<number>(48.4);

	const tonnResult = useMemo(() => calculateTonnIndex(sumUpper4, sumLower4, isDeciduous), [sumUpper4, sumLower4, isDeciduous]);
	const boltonResult = useMemo(() => calculateBoltonIndex(sumUpper6, sumLower6, upper12Sum, lower12Sum), [sumUpper6, sumLower6, upper12Sum, lower12Sum]);
	const pontResult = useMemo(() => calculatePontIndex(sumUpper4, measuredPremolars, measuredMolars), [sumUpper4, measuredPremolars, measuredMolars]);
	const snaginaUpperResult = useMemo(() => calculateSnaginaIndex(sumUpper4, apicalBaseUpper, "maxilla"), [sumUpper4, apicalBaseUpper]);
	const snaginaLowerResult = useMemo(() => calculateSnaginaIndex(sumLower4, apicalBaseLower, "mandible"), [sumLower4, apicalBaseLower]);

	const formattedBiometricsSoap = useMemo(() => {
		return [
			`[БИОМЕТРИЧЕСКИЕ ИНДЕКСЫ ЗУБНЫХ РЯДОВ И ЧЕЛЮСТЕЙ]`,
			`1. Индекс Тонна: ${tonnResult.ratio} (норма ${tonnResult.normReference}). ${tonnResult.interpretation}`,
			`2. Индекс Болтона (переднее): ${boltonResult.anteriorRatioPercent}% (норма 77.2%). ${boltonResult.anteriorDiscrepancyInterpretation}`,
			`   Индекс Болтона (полное): ${boltonResult.overallRatioPercent}% (норма 91.3%). ${boltonResult.overallDiscrepancyInterpretation}`,
			`3. Индекс Пона: премоляры ${pontResult.measuredPremolarWidthMm} мм (расч. ${pontResult.calculatedPremolarWidthMm} мм, ${pontResult.premolars.status === "normal" ? "норма" : pontResult.premolarDiscrepancyMm > 0 ? `расширение +${pontResult.premolarDiscrepancyMm}` : `сужение ${pontResult.premolarDiscrepancyMm}`} мм); моляры ${pontResult.measuredMolarWidthMm} мм (расч. ${pontResult.calculatedMolarWidthMm} мм, ${pontResult.molars.status === "normal" ? "норма" : pontResult.molarDiscrepancyMm > 0 ? `расширение +${pontResult.molarDiscrepancyMm}` : `сужение ${pontResult.molarDiscrepancyMm}`} мм).`,
			`4. Индекс Снагиной: ВЧ ${snaginaUpperResult.ratioPercent}% (норма 61.4%). ${snaginaUpperResult.interpretation}`,
			`   Индекс Снагиной: НЧ ${snaginaLowerResult.ratioPercent}% (норма 63.8%). ${snaginaLowerResult.interpretation}`,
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
						<Layers className="w-4 h-4 shrink-0 text-[var(--primary)]" />
						<span className="text-sm font-semibold text-[var(--ink)]">{title}</span>
					</div>
					{isUpper && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleSyncUpperToLower}
							className="px-2.5 rounded-lg text-[11px] font-semibold text-[var(--primary)] hover:border-[var(--primary)] min-h-[36px]"
						>
							Скопировать на НЧ
						</DenteButton>
					)}
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					<label className="flex flex-col gap-1">
						<span className="text-[11px] font-medium text-[var(--ink-muted)]">Сплав дуги</span>
						<select
							aria-label={`Сплав дуги (${isUpper ? "ВЧ" : "НЧ"})`}
							value={currentAlloy}
							onChange={(e) => {
								const matched = ARCHWIRE_ALLOYS_SSOT.find((a) => a.key === e.target.value);
								if (matched) setAlloy(matched.key);
							}}
							className="h-9 max-md:h-11 w-full pl-3 pr-8 text-xs font-semibold rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] cursor-pointer"
						>
							{ARCHWIRE_ALLOYS_SSOT.map((alloy) => (
								<option key={alloy.key} value={alloy.key}>{alloy.label}</option>
							))}
						</select>
					</label>
					<label className="flex flex-col gap-1">
						<span className="text-[11px] font-medium text-[var(--ink-muted)]">Сечение дуги</span>
						<select
							aria-label={`Сечение дуги (${isUpper ? "ВЧ" : "НЧ"})`}
							value={currentSection}
							onChange={(e) => {
								const matched = ARCHWIRE_SECTIONS_SSOT.find((s) => s.section === e.target.value);
								if (matched) setSection(matched.section);
							}}
							className="h-9 max-md:h-11 w-full pl-3 pr-8 text-xs font-semibold rounded-xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] cursor-pointer"
						>
							{ARCHWIRE_SECTIONS_SSOT.map((sec) => (
								<option key={sec.section} value={sec.section}>{sec.dimensionRu}</option>
							))}
						</select>
					</label>
				</div>
			</div>
			</div>
		);
	};

	const selectedElastic = ELASTICS_CATALOG.find((e) => e.id === protocol.selectedElasticId);

	return (
		<div className="ortho-content-body">
			{activeTab === "brackets" && (
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
					<div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] sm:hidden" role="tablist" aria-label="Выбор челюсти">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={mobileActiveJaw === "upper"}
							onClick={() => setMobileActiveJaw("upper")}
							className={`min-h-[44px] h-auto rounded-lg text-xs font-semibold ${mobileActiveJaw === "upper" ? "bg-[var(--paper)] text-[var(--ink)] shadow-xs" : "text-[var(--ink-muted)]"}`}
						>
							Верхняя (ВЧ)
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							role="tab"
							aria-selected={mobileActiveJaw === "lower"}
							onClick={() => setMobileActiveJaw("lower")}
							className={`min-h-[44px] h-auto rounded-lg text-xs font-semibold ${mobileActiveJaw === "lower" ? "bg-[var(--paper)] text-[var(--ink)] shadow-xs" : "text-[var(--ink-muted)]"}`}
						>
							Нижняя (НЧ)
						</DenteButton>
					</div>
					{renderJawCard("Верхняя челюсть (ВЧ)", true)}
					{renderJawCard("Нижняя челюсть (НЧ)", false)}

					<div className="ortho-card">
						<div className="flex items-center justify-between gap-2">
							<div className="min-w-0">
								<span className="text-sm font-semibold text-[var(--ink)] block">Межчелюстные эластики</span>
								<span className="text-xs text-[var(--ink-muted)]">
									{selectedElastic ? `${selectedElastic.classNameRu} · ${selectedElasticSize}` : "Не назначены"}
								</span>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setShowElasticsPicker((prev) => !prev)}
								rightIcon={showElasticsPicker ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
								className="max-md:min-h-[44px]"
							>
								{showElasticsPicker ? "Скрыть" : "Выбрать"}
							</DenteButton>
						</div>

						{showElasticsPicker ? (
							<div className="space-y-2 pt-2 border-t border-[var(--line)]">
								<div className="flex items-center justify-between gap-2 flex-wrap">
									<select
										aria-label="Размер эластиков"
										value={selectedElasticSize}
										onChange={(e) => setSelectedElasticSize(e.target.value)}
										className="h-8 max-md:h-10 px-2 text-xs font-semibold rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] cursor-pointer"
									>
										<option value="3/16 Medium">3/16" Medium (4.5 oz)</option>
										<option value="1/4 Medium">1/4" Medium (4.5 oz)</option>
										<option value="5/16 Medium">5/16" Medium (4.5 oz)</option>
										<option value="1/8 Heavy">1/8" Heavy (6.0 oz)</option>
									</select>
									{protocol.selectedElasticId ? (
										<DenteButton type="button" variant="ghost" size="sm" onClick={() => setProtocol((p) => ({ ...p, selectedElasticId: null }))}>
											Снять тяги
										</DenteButton>
									) : null}
								</div>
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
												className={`min-h-[44px] !h-auto px-2.5 py-1.5 rounded-lg border text-left flex flex-col items-stretch justify-start gap-0.5 ${isSelected ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)]" : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"}`}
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
								<span className="text-sm font-semibold text-[var(--ink)] block">Манипуляции приёма</span>
								<span className="text-xs text-[var(--ink-muted)]">
									{protocol.selectedActionIds.length > 0 ? `Выбрано: ${protocol.selectedActionIds.length}` : "Дополнительные процедуры не выбраны"}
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
											className={`min-h-[44px] !h-auto !justify-start px-2.5 py-1.5 text-xs font-medium rounded-lg border text-left ${isChecked ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)] font-semibold" : "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"}`}
										>
											<span className="flex items-center gap-2 w-full text-left">
												<span className={`w-3.5 h-3.5 shrink-0 rounded inline-flex items-center justify-center border ${isChecked ? "bg-[var(--primary)] border-[var(--primary)] text-white" : "border-[var(--line)] bg-[var(--paper)]"}`}>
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
							setProtocol((p) => ({
								...p,
								alignerTracking: {
									...p.alignerTracking,
									totalSteps: (p.alignerTracking.totalSteps || 24) + 2,
								},
							}));
						}}
						totalSetupCostKopecks={totalSetupCostKopecks}
					/>
					<BiteClassificationCard
						angleClass={protocol.angleClass}
						onAngleClassChange={(ac) => setProtocol((p) => ({ ...p, angleClass: ac }))}
						verticalBite={protocol.verticalBite}
						onVerticalBiteChange={(vb) => setProtocol((p) => ({ ...p, verticalBite: vb }))}
						overjetMm={protocol.overjetMm}
						onOverjetMmChange={(val) => setProtocol((p) => ({ ...p, overjetMm: val }))}
						overbitePercent={protocol.overbitePercent}
						onOverbitePercentChange={(val) => setProtocol((p) => ({ ...p, overbitePercent: val }))}
						anbDeg={protocol.trgValues?.anb ?? 2.0}
						onAnbDegChange={(val) => setProtocol((p) => ({
							...p,
							trgValues: { ...(p.trgValues ?? {}), anb: val },
						}))}
					/>
				</div>
			)}

			{activeTab === "photo_trg" && (
				<div className="flex flex-col gap-2">
					<div className="ortho-card !p-2 sm:!p-3">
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
												<span className={`w-3.5 h-3.5 rounded inline-flex items-center justify-center border shrink-0 ${isVerified ? "bg-[var(--primary)] border-[var(--primary)] text-white" : "border-[var(--line)] bg-[var(--paper)]"}`}>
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
							className="rounded-2xl border border-[#1e293b] bg-[#0b1218] text-slate-100 p-2 sm:p-2.5 space-y-2"
						>
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0">
									<div className="text-xs font-semibold text-slate-100 truncate">
										{cephStudy?.imageUrl ? "Боковая ТРГ пациента" : "Опорная схема боковой ТРГ"}
									</div>
									<div className="hidden sm:block text-[11px] text-slate-400">
										Перетащите ориентиры на снимке для пересчёта углов
									</div>
								</div>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={onOpenCephModal}
									className="shrink-0 max-sm:min-h-[44px] max-sm:px-2.5 !bg-[#16212c] !border-[#2a394a] !text-slate-100"
								>
									Загрузить ТРГ
								</DenteButton>
							</div>
							<CephalometricCanvas
								darkroom
								imageUrl={cephStudy?.imageUrl ?? DARKROOM_TRG_BACKDROP_URI}
								landmarks={activeLandmarks}
								scaleMmPerPixel={cephStudy?.scaleMmPerPixel || 0.125}
								onLandmarkChange={(id, pt) => {
									const updated = { ...activeLandmarks, [id]: pt };
									const scale = cephStudy?.scaleMmPerPixel || 0.15;
									const result = calculateCephalometrics(updated, scale);
									const newTrg: Record<string, number> = {};
									for (const m of result.measurements) {
										if (typeof m.value === "number") {
											if (m.id === "SNA") newTrg.sna = m.value;
											if (m.id === "SNB") newTrg.snb = m.value;
											if (m.id === "ANB") newTrg.anb = m.value;
											if (m.id === "1-NA-Angle") newTrg.u1_na = m.value;
											if (m.id === "1-NB-Angle") newTrg.l1_nb = m.value;
											if (m.id === "FMA") newTrg.fma = m.value;
										}
									}
									setProtocol((prev) => ({
										...prev,
										trgValues: {
											...(prev.trgValues || {}),
											...newTrg,
										},
									}));
									if (onUpdateCephStudy && cephStudy) {
										onUpdateCephStudy({
											...cephStudy,
											landmarks: updated,
										});
									}
								}}
								className="w-full sm:max-w-[440px] mx-auto rounded-xl border border-[#1f2c3a]"
							/>
						</div>
					) : null}

					<div className="ortho-card space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<div className="flex flex-wrap items-center gap-3 text-xs">
								{TRG_ANGLES_NORMS_SSOT.map((norm) => {
									const currentVal = protocol.trgValues?.[norm.key] ?? norm.normDeg;
									return (
										<span key={norm.key} className="inline-flex items-baseline gap-1">
											<span className="text-[var(--ink-muted)]">{norm.symbol}</span>
											<span className="font-semibold tabular-nums text-[var(--ink)]">{currentVal}°</span>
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
									const currentVal = protocol.trgValues?.[norm.key] ?? norm.normDeg;
									const evaluation = evaluateTrgAngleStatus(norm.key, currentVal);
									return (
										<div key={norm.key} className="rounded-lg border border-[var(--line)] p-2.5 space-y-1">
											<div className="flex items-center justify-between">
												<span className="text-xs font-bold text-[var(--ink)]">{norm.symbol}</span>
												<span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${evaluation.status === "normal" ? "bg-[var(--primary)]/10 text-[var(--primary)]" : "bg-[var(--warning-soft)] text-[var(--warning-ink)]"}`}>
													{evaluation.badgeLabelRu}
												</span>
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
						snaDeg={protocol.trgValues?.sna ?? 82}
						snbDeg={protocol.trgValues?.snb ?? 80}
						anbDeg={protocol.trgValues?.anb ?? 2}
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
								<div className="w-8 h-8 rounded-xl bg-[var(--primary)]/10 text-[var(--primary)] flex items-center justify-center shrink-0">
									<Calculator className="w-4 h-4" />
								</div>
								<div>
									<h4 className="text-sm font-bold text-[var(--ink)]">Калькулятор биометрических индексов у кресла</h4>
									<p className="text-xs text-[var(--ink-muted)]">Анализ пропорций зубов и апикальных базисов: Болтон, Тонн, Пон и Снагина</p>
								</div>
							</div>
							<div className="flex items-center gap-2 flex-wrap">
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setIsDeciduous((v) => !v)}
									className={`font-semibold ${
										isDeciduous
											? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
											: ""
									}`}
								>
									{isDeciduous ? "Сменный прикус (Тонн 1.30)" : "Постоянный прикус (Тонн 1.33)"}
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => {
										setIsDeciduous(false);
										setSumUpper4(31.0);
										setSumLower4(23.2);
										setSumUpper6(47.0);
										setSumLower6(36.3);
										setUpper12Sum(85.0);
										setLower12Sum(77.6);
										setApicalBaseUpper(50.5);
										setApicalBaseLower(36.4);
										setMeasuredPremolars(38.8);
										setMeasuredMolars(48.4);
									}}
									leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
									className="text-[var(--ink-muted)] hover:text-[var(--ink)] font-semibold"
								>
									Физиологическая норма
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => handleCopyText(formattedBiometricsSoap, "Биометрический анализ скопирован")}
									leftIcon={<Copy className="w-3.5 h-3.5 text-[var(--primary)]" />}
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
								<Layers className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Измерения верхней челюсти (ВЧ)</span>
							</span>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-sum-upper-4" className="text-[10px] text-[var(--ink-muted)] font-medium">Сумма 4 резцов ВЧ (SI ВЧ, мм)</label>
									<input
										id="bio-sum-upper-4"
										type="number"
										step="0.1"
										min="10"
										max="60"
										value={sumUpper4}
										onChange={(e) => setSumUpper4(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Норма: ~28–35 мм</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-sum-upper-6" className="text-[10px] text-[var(--ink-muted)] font-medium">Сумма 6 передних ВЧ (13–23, мм)</label>
									<input
										id="bio-sum-upper-6"
										type="number"
										step="0.1"
										min="20"
										max="80"
										value={sumUpper6}
										onChange={(e) => setSumUpper6(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Для переднего Болтона</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-apical-upper" className="text-[10px] text-[var(--ink-muted)] font-medium">Ширина апикального базиса ВЧ (мм)</label>
									<input
										id="bio-apical-upper"
										type="number"
										step="0.1"
										min="20"
										max="80"
										value={apicalBaseUpper}
										onChange={(e) => setApicalBaseUpper(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Индекс Снагиной (норма 61.4%)</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-upper-12" className="text-[10px] text-[var(--ink-muted)] font-medium">Сумма 12 зубов ВЧ (16–26, мм)</label>
									<input
										id="bio-upper-12"
										type="number"
										step="0.1"
										min="40"
										max="130"
										value={upper12Sum}
										onChange={(e) => setUpper12Sum(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Для общего Болтона</span>
								</div>
							</div>
						</div>

						{/* Нижняя челюсть и трансверзаль */}
						<div className="ortho-card">
							<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<Layers className="w-3.5 h-3.5 text-[var(--primary)]" />
								<span>Измерения нижней челюсти (НЧ) и трансверзали</span>
							</span>
							<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-sum-lower-4" className="text-[10px] text-[var(--ink-muted)] font-medium">Сумма 4 резцов НЧ (SI НЧ, мм)</label>
									<input
										id="bio-sum-lower-4"
										type="number"
										step="0.1"
										min="10"
										max="50"
										value={sumLower4}
										onChange={(e) => setSumLower4(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Индекс Тонна: ВЧ / НЧ</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-sum-lower-6" className="text-[10px] text-[var(--ink-muted)] font-medium">Сумма 6 передних НЧ (43–33, мм)</label>
									<input
										id="bio-sum-lower-6"
										type="number"
										step="0.1"
										min="20"
										max="70"
										value={sumLower6}
										onChange={(e) => setSumLower6(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Передний Болтон (норма 77.2%)</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-apical-lower" className="text-[10px] text-[var(--ink-muted)] font-medium">Ширина апикального базиса НЧ (мм)</label>
									<input
										id="bio-apical-lower"
										type="number"
										step="0.1"
										min="20"
										max="70"
										value={apicalBaseLower}
										onChange={(e) => setApicalBaseLower(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Индекс Снагиной (норма 63.8%)</span>
								</div>
								<div className="p-2 rounded-lg bg-[var(--paper-strong)] border border-[var(--line)] flex flex-col gap-1">
									<label htmlFor="bio-meas-premolars" className="text-[10px] text-[var(--ink-muted)] font-medium">Ширина зубного ряда в премолярах (мм)</label>
									<input
										id="bio-meas-premolars"
										type="number"
										step="0.1"
										min="20"
										max="60"
										value={measuredPremolars}
										onChange={(e) => setMeasuredPremolars(parseFloat(e.target.value) || 0)}
										className="h-8 px-2 text-xs font-mono font-bold bg-[var(--paper)] border border-[var(--line)] rounded text-[var(--ink)]"
									/>
									<span className="text-[9px] text-[var(--ink-muted)]">Индекс Пона (расч. {pontResult.calculatedPremolarWidthMm} мм)</span>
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
									<Scale className="w-4 h-4 text-[var(--primary)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Болтона (Bolton Index)</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									Math.abs(boltonResult.anteriorRatioPercent - 77.2) <= 1.6 ? "bg-[var(--primary)]/10 text-[var(--primary)]" : "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{Math.abs(boltonResult.anteriorRatioPercent - 77.2) <= 1.6 ? "Гармонично" : "Диспропорция"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Переднее (13-23 / 33-43):</span>
									<div className="text-lg font-mono font-extrabold text-[var(--ink)]">{boltonResult.anteriorRatioPercent}%</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: 77.2% ± 1.6%</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Общее (16-26 / 36-46):</span>
									<div className="text-lg font-mono font-extrabold text-[var(--ink)]">{boltonResult.overallRatioPercent}%</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: 91.3% ± 1.9%</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{boltonResult.anteriorDiscrepancyInterpretation}</p>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{boltonResult.overallDiscrepancyInterpretation}</p>
						</div>

						{/* Индекс Тонна */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Тонна (Tonn Index)</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									tonnResult.discrepancyType === "normal" ? "bg-[var(--primary)]/10 text-[var(--primary)]" : "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{tonnResult.discrepancyType === "normal" ? "Норма" : tonnResult.discrepancyType === "upper_macrodontia" ? "Макродентия ВЧ" : "Макродентия НЧ"}
								</span>
							</div>
							<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)] flex items-baseline justify-between text-xs">
								<div>
									<span className="text-[10px] text-[var(--ink-muted)]">Соотношение SI ВЧ / SI НЧ:</span>
									<div className="text-2xl font-mono font-extrabold text-[var(--ink)]">{tonnResult.ratio}</div>
								</div>
								<div className="text-right">
									<span className="text-xs font-semibold text-[var(--ink)]">Норма: {tonnResult.normReference}</span>
									<p className="text-[10px] text-[var(--ink-muted)]">{isDeciduous ? "Сменный прикус" : "Постоянный прикус"}</p>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{tonnResult.interpretation}</p>
						</div>

						{/* Индекс Пона */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Пона (Pont Index)</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									pontResult.premolars.status === "normal" && pontResult.molars.status === "normal"
										? "bg-[var(--primary)]/10 text-[var(--primary)]"
										: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{pontResult.premolars.status === "normal" && pontResult.molars.status === "normal" ? "Ширина в норме" : "Отклонение"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Премоляры (SI × 100 / 80):</span>
									<div className="text-base font-mono font-bold text-[var(--ink)]">
										{pontResult.measuredPremolarWidthMm} мм <span className="text-xs text-[var(--ink-muted)] font-normal">/ {pontResult.calculatedPremolarWidthMm} мм</span>
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{pontResult.premolarDiscrepancyMm > 0 ? `Расширение +${pontResult.premolarDiscrepancyMm} мм` : pontResult.premolarDiscrepancyMm < 0 ? `Сужение ${pontResult.premolarDiscrepancyMm} мм` : "Норма"}
									</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Моляры (SI × 100 / 64):</span>
									<div className="text-base font-mono font-bold text-[var(--ink)]">
										{pontResult.measuredMolarWidthMm} мм <span className="text-xs text-[var(--ink-muted)] font-normal">/ {pontResult.calculatedMolarWidthMm} мм</span>
									</div>
									<span className="text-[10px] text-[var(--ink-muted)]">
										{pontResult.molarDiscrepancyMm > 0 ? `Расширение +${pontResult.molarDiscrepancyMm} мм` : pontResult.molarDiscrepancyMm < 0 ? `Сужение ${pontResult.molarDiscrepancyMm} мм` : "Норма"}
									</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{pontResult.interpretation}</p>
						</div>

						{/* Индекс Снагиной */}
						<div className="ortho-card flex flex-col justify-between gap-2">
							<div className="flex items-center justify-between">
								<div className="flex items-center gap-1.5">
									<Scale className="w-4 h-4 text-[var(--primary)]" />
									<span className="text-xs font-bold text-[var(--ink)]">Индекс Снагиной (Snagina Index)</span>
								</div>
								<span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
									snaginaUpperResult.discrepancyType === "normal" && snaginaLowerResult.discrepancyType === "normal"
										? "bg-[var(--primary)]/10 text-[var(--primary)]"
										: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
								}`}>
									{snaginaUpperResult.discrepancyType === "normal" && snaginaLowerResult.discrepancyType === "normal" ? "Базис гармоничен" : "Диспропорция базиса"}
								</span>
							</div>
							<div className="grid grid-cols-2 gap-2 text-xs">
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Верхняя челюсть (ВЧ):</span>
									<div className="text-lg font-mono font-bold text-[var(--ink)]">{snaginaUpperResult.ratioPercent}%</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: 61.4% · {snaginaUpperResult.discrepancyType === "normal" ? "Норма" : snaginaUpperResult.discrepancyType === "narrowed_base" ? "Сужение" : "Расширение"}</span>
								</div>
								<div className="p-2 rounded bg-[var(--paper-strong)] border border-[var(--line)]">
									<span className="text-[10px] text-[var(--ink-muted)]">Нижняя челюсть (НЧ):</span>
									<div className="text-lg font-mono font-bold text-[var(--ink)]">{snaginaLowerResult.ratioPercent}%</div>
									<span className="text-[10px] text-[var(--ink-muted)]">Норма: 63.8% · {snaginaLowerResult.discrepancyType === "normal" ? "Норма" : snaginaLowerResult.discrepancyType === "narrowed_base" ? "Сужение" : "Расширение"}</span>
								</div>
							</div>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{snaginaUpperResult.interpretation}</p>
							<p className="text-[11px] text-[var(--ink-muted)] leading-tight">{snaginaLowerResult.interpretation}</p>
						</div>
					</div>
				</div>
			)}

			{activeTab === "diary" && (
				<div className="flex flex-col gap-4">
					<OrthodonticTimeline
						currentMonth={protocol.currentMonth}
						totalMonths={protocol.totalMonths}
						applianceCategory={protocol.applianceCategory}
						startDate={protocol.savedAt}
						onSelectMonth={(m) => setProtocol((p) => ({ ...p, currentMonth: m }))}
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
									className="text-[var(--primary)] font-semibold"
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
									className="text-[var(--primary)] font-semibold"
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
