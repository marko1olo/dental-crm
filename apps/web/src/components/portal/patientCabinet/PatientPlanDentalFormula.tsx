/**
 * DENTE CRM — Patient Plan Anatomical Dental Formula (H-49 Phase 3 SSOT)
 * (DOMAIN: PORTAL PATIENT CABINET - DENTAL FORMULA & HEALTH INDEX)
 * Replaces custom SVG nodes with canonical <WheelerToothArch mode="patient_portal" renderMode="raster3d" />.
 */

import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import { isValidFdiToothNumber, toCanonicalToothState, type OdontogramPerspective } from "@dental/shared";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing.js";
import { isDemoShowcaseMode } from "../../../lib/demoMode.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	fetchPortalOdontogramApi,
	resolvePortalToken,
	type PortalOdontogramSummaryResponse,
	type PortalOdontogramToothSummaryDto,
} from "../../../services/portalApi.js";
import { WheelerToothArch } from "../../odontogram/WheelerToothArch";
import type { ToothData } from "../../odontogram/ToothChart";
import { DenteBadge } from "../../ui/DenteBadge";
import { resolveToothAnatomicalVisual } from "../patientOdontogram/patientOdontogramTypes";
import { PatientHealthIndexCard } from "../patientOdontogram/PatientHealthIndexCard";
import { PatientStatusFilterBar } from "../patientOdontogram/PatientStatusFilterBar";
import type { PatientDiagnosticScan } from "./engine/patientCabinetConsentAndDocTypes.js";
import {
	ALL_ADULT_FDI_TEETH,
	HUMAN_TOOTH_NAMES,
	type PatientToothInfo,
	type PatientToothStatus,
	calculateDentalHealthIndex,
	fromCanonicalToothStateToPatientStatus,
} from "./patientDentalFormulaEngine.js";
import { PatientToothDetailBox } from "./PatientToothDetailBox.js";

export interface PatientPlanDentalFormulaProps {
	readonly teeth: readonly PatientToothInfo[];
	readonly onSelectTooth?: ((tooth: PatientToothInfo) => void) | undefined;
	readonly showHealthIndex?: boolean | undefined;
	readonly scans?: readonly PatientDiagnosticScan[] | undefined;
	readonly portalToken?: string | null | undefined;
	readonly onOpenClinicalScans?: (() => void) | undefined;
}

export const PatientPlanDentalFormula: React.FC<PatientPlanDentalFormulaProps> = memo(({
	teeth,
	onSelectTooth,
	showHealthIndex = true,
	scans,
	portalToken,
	onOpenClinicalScans,
}) => {
	const [selectedFdi, setSelectedFdi] = useState<string | null>(null);
	const [statusFilter, setStatusFilter] = useState<"all" | PatientToothStatus>("all");
	const [perspective, setPerspective] = useState<OdontogramPerspective>("patient");
	const [serverSummary, setServerSummary] = useState<PortalOdontogramSummaryResponse | null>(null);

	const effectiveToken = useMemo(() => resolvePortalToken(portalToken), [portalToken]);

	useEffect(() => {
		if (!effectiveToken || isDemoShowcaseMode()) {
			setServerSummary(null);
			return;
		}
		const controller = new AbortController();
		void fetchPortalOdontogramApi(effectiveToken, controller.signal)
			.then((res) => {
				if (!controller.signal.aborted) {
					setServerSummary(res);
				}
			})
			.catch((err: unknown) => {
				if (err instanceof DOMException && err.name === "AbortError") {
					return;
				}
				clientLogger.warn("[PatientPlanDentalFormula] Failed to hydrate /api/portal/odontogram:", err);
			});
		return () => controller.abort();
	}, [effectiveToken]);

	const serverToothMetaMap = useMemo(() => {
		const map = new Map<number, PortalOdontogramToothSummaryDto>();
		if (serverSummary?.teeth) {
			for (const t of serverSummary.teeth) {
				map.set(t.toothNumber, t);
			}
		}
		return map;
	}, [serverSummary]);

	const effectiveTeeth = useMemo<readonly PatientToothInfo[]>(() => {
		if (!serverSummary || serverSummary.teeth.length === 0) {
			return teeth;
		}
		const propMap = new Map(teeth.map((t) => [t.fdiCode, t]));
		const merged: PatientToothInfo[] = [];
		const seen = new Set<string>();

		for (const item of serverSummary.teeth) {
			const fdiCode = String(item.toothNumber);
			seen.add(fdiCode);
			const existing = propMap.get(fdiCode);
			const canonical = toCanonicalToothState(item.status);
			const mappedStatus = fromCanonicalToothStateToPatientStatus(canonical);
			const statusLabel = item.isExternalWork
				? `${item.statusLabelRu} (работа другого врача)`
				: item.statusLabelRu;
			merged.push({
				fdiCode,
				status: mappedStatus,
				canonicalState: canonical,
				humanNameRu: existing?.humanNameRu || HUMAN_TOOTH_NAMES[fdiCode] || `Зуб №${fdiCode}`,
				clinicalStateRu: statusLabel,
				...(existing?.procedureDescriptionRu ? { procedureDescriptionRu: existing.procedureDescriptionRu } : {}),
				...(existing?.plannedStageTitleRu ? { plannedStageTitleRu: existing.plannedStageTitleRu } : {}),
				warrantyActive: item.hasActiveWarranty && !item.isExternalWork,
			});
		}

		for (const fdi of ALL_ADULT_FDI_TEETH) {
			if (!seen.has(fdi)) {
				const existing = propMap.get(fdi);
				if (existing) merged.push(existing);
			}
		}

		return merged;
	}, [serverSummary, teeth]);

	const healthIndex = useMemo(() => calculateDentalHealthIndex(effectiveTeeth), [effectiveTeeth]);
	const toothMap = useMemo(() => new Map(effectiveTeeth.map((t) => [t.fdiCode, t])), [effectiveTeeth]);
	const selectedTooth = selectedFdi ? toothMap.get(selectedFdi) ?? null : null;

	const selectedToothNumbers = useMemo(() => {
		if (!selectedFdi) return [];
		const parsed = parseStrictFiniteNumber(selectedFdi);
		return parsed !== null && isValidFdiToothNumber(parsed) ? [parsed] : [];
	}, [selectedFdi]);

	const dimmedToothNumbers = useMemo(() => {
		if (statusFilter === "all") return [];
		const dimmed: number[] = [];
		for (const t of effectiveTeeth) {
			if (t.status !== statusFilter) {
				const num = parseStrictFiniteNumber(t.fdiCode);
				if (num !== null && isValidFdiToothNumber(num)) dimmed.push(num);
			}
		}
		return dimmed;
	}, [effectiveTeeth, statusFilter]);

	const archTeethData = useMemo<readonly ToothData[]>(() => {
		const validTeeth: ToothData[] = [];
		for (const t of effectiveTeeth) {
			const parsed = parseStrictFiniteNumber(t.fdiCode);
			if (parsed === null || !isValidFdiToothNumber(parsed)) continue;
			const visual = resolveToothAnatomicalVisual(t);
			const meta = serverToothMetaMap.get(parsed);
			validTeeth.push({
				toothNumber: parsed,
				state: visual.state,
				...(visual.material !== undefined ? { material: visual.material } : {}),
				...(meta?.isExternalWork ? { clinicalData: { isExternalWork: true } } : {}),
			});
		}
		return validTeeth;
	}, [effectiveTeeth, serverToothMetaMap]);

	const hasPediatricTeeth = useMemo(
		() => archTeethData.some((t) => t.toothNumber >= 51 && t.toothNumber <= 85),
		[archTeethData],
	);

	const fallbackTooth = useCallback(
		(fdi: string): PatientToothInfo => ({
			fdiCode: fdi,
			status: "healthy",
			canonicalState: "Healthy",
			humanNameRu: HUMAN_TOOTH_NAMES[fdi] || `Зуб №${fdi}`,
			clinicalStateRu: "Здоров",
		}),
		[],
	);

	const handleWheelerToothClick = useCallback(
		(_e: React.MouseEvent<HTMLElement> | number, toothNum?: number) => {
			const resolvedNum = typeof _e === "number" ? _e : toothNum;
			if (!resolvedNum) return;
			const fdi = String(resolvedNum);
			const info = toothMap.get(fdi) ?? fallbackTooth(fdi);
			setSelectedFdi((prev) => (prev === fdi ? null : fdi));
			onSelectTooth?.(info);
		},
		[toothMap, fallbackTooth, onSelectTooth],
	);

	const selectedToothNum = selectedTooth ? parseStrictFiniteNumber(selectedTooth.fdiCode) : null;
	const selectedMeta =
		selectedToothNum !== null && isValidFdiToothNumber(selectedToothNum)
			? serverToothMetaMap.get(selectedToothNum)
			: undefined;

	return (
		<div
			className="pc-dental-formula-container flex flex-col gap-2 w-full box-border"
			data-testid="patient-plan-dental-formula"
		>
			{showHealthIndex && <PatientHealthIndexCard healthIndex={healthIndex} />}
			<div
				className="pc-svg-arch-wrapper w-full rounded-xl border border-[var(--line,var(--pc-border))] bg-[var(--paper,var(--pc-bg))] p-2 sm:p-2.5 box-border"
				data-testid="pc-svg-arch-wrapper"
			>
				<div className="flex flex-wrap items-center justify-between gap-2 mb-1 px-1">
					<span className="hidden sm:inline text-xs font-medium text-[var(--ink-muted,var(--pc-text-muted))]">
						{perspective === "patient"
							? "Понятный ракурс (лицом к вам) — нажмите на зуб для истории"
							: "Клинический ракурс (со стороны врача) — нажмите на зуб для истории"}
					</span>
					{serverSummary ? (
						<DenteBadge tone={serverSummary.sanationSummary.isSanated ? "success" : "neutral"}>
							{serverSummary.sanationSummary.statusLabelRu}
						</DenteBadge>
					) : null}
				</div>

				<WheelerToothArch
					teethData={archTeethData}
					selectedTeeth={selectedToothNumbers}
					dimmedTeeth={dimmedToothNumbers}
					mode="patient_portal"
					renderMode="raster3d"
					perspective={perspective}
					onPerspectiveChange={setPerspective}
					dentitionMode={hasPediatricTeeth ? "mixed" : "adult"}
					showHistoryChronicleOnSelect={false}
					onToothClick={handleWheelerToothClick}
				/>
			</div>
			<PatientStatusFilterBar
				statusFilter={statusFilter}
				onStatusFilterChange={setStatusFilter}
				healthIndex={healthIndex}
			/>

			{selectedTooth && (
				<PatientToothDetailBox
					selectedTooth={selectedTooth}
					summaryMeta={selectedMeta}
					portalToken={effectiveToken}
					scans={scans}
					onOpenClinicalScans={onOpenClinicalScans}
					onClose={() => setSelectedFdi(null)}
				/>
			)}
		</div>
	);
});

PatientPlanDentalFormula.displayName = "PatientPlanDentalFormula";
export default PatientPlanDentalFormula;
