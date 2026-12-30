import { ArrowRight } from "lucide-react";
import React from "react";
import type {
	LandmarkMap,
	CephalometricAnalysisResult,
} from "../../orthodontics/cephalometricMath";
import { getRequiredLandmarksForMeasurement } from "../../orthodontics/cephalometricMath";
import {
	CephalometricPresetsBar,
	CephalometricMeasurementsCategories,
} from "../CephalometricReportTab";
import type { HeroCardId } from "./types";
import { DenteButton } from "../../ui";
import { CephQualityAndWhatIfPanel } from "./CephQualityAndWhatIfPanel";
import { BilateralCephTable } from "./BilateralCephTable";
import type { BilateralCephLandmarkMap } from "./bilateralCephTableMath";
import type { CephContourLandmarkAssessment } from "./cephContourAutoAlign";
import type { LandmarkKey } from "../../orthodontics/cephalometricMath";

export interface CephMeasurementTableProps {
	readonly analysis: CephalometricAnalysisResult;
	readonly landmarks: LandmarkMap;
	readonly rightLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly leftLandmarks?: BilateralCephLandmarkMap | undefined;
	readonly scaleMmPerPixel?: number | undefined;
	readonly patientAgeYears?: number | null | undefined;
	readonly contourAssessments?: Readonly<Partial<Record<LandmarkKey, CephContourLandmarkAssessment>>> | null | undefined;
	readonly contourDraftNoticeRu?: string | null | undefined;
	readonly onApplyPreset: (preset: LandmarkMap, label: string) => void;
	readonly onResetLandmarks: () => void;
	readonly onNavigateToReport: () => void;
}

function formatHeroNumberRu(value: number): string {
	const safe = Object.is(value, -0) ? 0 : value;
	return safe.toFixed(1).replace(/\.0$/, "").replace(".", ",");
}

function formatHeroUnitRu(unit: "deg" | "mm" | undefined): string {
	return unit === "mm" ? " мм" : "°";
}

export function CephMeasurementTable({
	analysis,
	landmarks,
	rightLandmarks,
	leftLandmarks,
	scaleMmPerPixel,
	patientAgeYears,
	contourAssessments,
	contourDraftNoticeRu,
	onApplyPreset,
	onResetLandmarks,
	onNavigateToReport,
}: CephMeasurementTableProps) {
	const renderHeroCard = (id: HeroCardId, label: string, norm: string) => {
		const measId = id === "1-NA" ? "1-NA-Angle" : id === "1-NB" ? "1-NB-Angle" : id;
		const meas = analysis.measurements.find((m) => m.id === measId);
		const distMeas = id === "1-NA" ? analysis.measurements.find((m) => m.id === "1-NA-Dist") : id === "1-NB" ? analysis.measurements.find((m) => m.id === "1-NB-Dist") : undefined;
		const validVal = typeof meas?.value === "number" && Number.isFinite(meas.value) ? meas.value : null;
		const validDist = typeof distMeas?.value === "number" && Number.isFinite(distMeas.value) ? distMeas.value : null;
		const missing = getRequiredLandmarksForMeasurement(measId).filter((k) => !landmarks[k]);
		const cardClassName = "p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between min-h-[76px]";
		const cardBody = (
			<>
				<div className="flex items-center justify-between gap-1">
					<span className="text-[11px] font-bold text-[var(--ink)] truncate">{label}</span>
					<span className="text-[9px] text-[var(--ink-muted)] font-mono">{norm}</span>
				</div>
				<div className="my-1 flex items-baseline gap-1 flex-wrap">
					{validVal !== null && meas ? (
						<span className={`text-base font-black font-mono tabular-nums leading-none ${meas.status === "normal" ? "text-[var(--success-ink)]" : meas.status === "deviation_high" ? "text-[var(--danger-ink)]" : "text-[var(--primary-text)]"}`}>
							{formatHeroNumberRu(validVal)}{formatHeroUnitRu(meas.unit)}
						</span>
					) : (
						<span className="text-sm font-semibold text-[var(--ink-muted)] leading-none">—</span>
					)}
					{validDist !== null && <span className="text-[11px] font-bold text-[var(--ink)] font-mono tabular-nums leading-none">({formatHeroNumberRu(validDist)} мм)</span>}
				</div>
				<div>
					{validVal !== null && meas ? (
						<span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${meas.status === "normal" ? "bg-[var(--success-soft)] text-[var(--success-ink)] border border-[var(--success-line)]" : meas.status === "deviation_high" ? "bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[var(--danger-line)]" : "bg-[var(--paper-soft)] text-[var(--primary-text)] border border-[var(--line)]"}`}>
							{id === "ANB" ? (meas.status === "normal" ? "Класс I" : meas.status === "deviation_high" ? "Класс II" : "Класс III") : id === "1-NA" || id === "1-NB" ? (meas.status === "normal" ? "Норма" : meas.status === "deviation_high" ? "Протрузия" : "Ретрузия") : (meas.status === "normal" ? "Норма" : meas.status === "deviation_high" ? "Увеличен" : "Уменьшен")}
						</span>
					) : (
						<span className="text-[9px] font-medium text-[var(--warning-ink)] truncate block">{missing.length > 0 ? `Ждёт: ${missing.join(", ")}` : "Нет точек"}</span>
					)}
				</div>
			</>
		);

		if (id === "SNA") return <div key={id} data-testid="core-hero-SNA" className={cardClassName}>{cardBody}</div>;
		if (id === "SNB") return <div key={id} data-testid="core-hero-SNB" className={cardClassName}>{cardBody}</div>;
		if (id === "ANB") return <div key={id} data-testid="core-hero-ANB" className={cardClassName}>{cardBody}</div>;
		if (id === "1-NA") return <div key={id} data-testid="core-hero-1-NA" className={cardClassName}>{cardBody}</div>;
		return <div key={id} data-testid="core-hero-1-NB" className={cardClassName}>{cardBody}</div>;
	};

	return (
		<div className="flex-1 min-h-0 flex flex-col bg-[var(--paper)] overflow-hidden">
			<div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
				<CephalometricPresetsBar variant="tab2" onApplyPreset={onApplyPreset} onResetLandmarks={onResetLandmarks} />

				<div className="mb-3 p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] shadow-xs">
					<div className="text-xs font-bold text-[var(--primary-text)]">Клиническое резюме анализа</div>
					<div className="text-sm font-bold text-[var(--ink)] mt-1 min-w-0 break-words">{analysis.diagnosis.skeletalClassRu}</div>
					<div className="text-xs mt-1 leading-relaxed min-w-0 break-words text-[var(--ink-muted)]">{analysis.diagnosis.summaryRu}</div>
				</div>

				{/* Core Cephalometric Angles Hero Showcase */}
				<div className="mb-3 space-y-2">
					<div className="text-xs font-bold text-[var(--ink)] flex items-center justify-between">
						<span>Ключевые углы Штайнера</span>
						<span className="text-[10px] font-medium text-[var(--primary-text)]">Ортодонтия</span>
					</div>
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
						{renderHeroCard("SNA", "SNA", "82° ± 2°")}
						{renderHeroCard("SNB", "SNB", "80° ± 2°")}
						{renderHeroCard("ANB", "ANB", "2° ± 2°")}
						{renderHeroCard("1-NA", "1-NA", "22° / 4 мм")}
						{renderHeroCard("1-NB", "1-NB", "25° / 4 мм")}
					</div>
				</div>

				<BilateralCephTable
					landmarks={landmarks}
					rightLandmarks={rightLandmarks}
					leftLandmarks={leftLandmarks}
					scaleMmPerPixel={scaleMmPerPixel}
					patientAgeYears={patientAgeYears}
				/>

				<CephQualityAndWhatIfPanel
					landmarks={landmarks}
					scaleMmPerPixel={scaleMmPerPixel}
					contourAssessments={contourAssessments}
					contourDraftNoticeRu={contourDraftNoticeRu}
				/>

				<CephalometricMeasurementsCategories analysis={analysis} landmarks={landmarks} />
			</div>

			<div className="px-3 sm:px-4 py-2.5 border-t border-[var(--line)] bg-[var(--paper)] shrink-0">
				<DenteButton
					type="button"
					variant="primary"
					onClick={onNavigateToReport}
					className="w-full h-10 py-2 font-bold text-xs sm:text-sm"
					rightIcon={<ArrowRight size={16} />}
				>
					<span>Сформировать протокол для карты</span>
				</DenteButton>
			</div>
		</div>
	);
}
