/**
 * usePerioStudioState.ts — Канонический хук состояния кабинета пародонтологии DENTE CRM.
 * Инкапсулирует:
 * - 6-точечное зондирование, подвижность и фуркации
 * - Экспресс-скрининг PSR ВОЗ по 6 секстантам
 * - Клинические индексы (O'Leary, OHI-S, PMA, КПИ)
 * - Автосейв черновиков с дебаунсом 600мс в dente_perio_draft_v2_${patientId}
 * - Очистку черновиков (Zero-Leak Draft Invariant, Мандат 8zq / DEF-PERIO-05)
 * - Синхронизацию с Fastify бэкендом и Soft Negative Stock списаниями
 * Норматив размера: <= 500 строк (Мандат 8b).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FurcationGrade, MobilityGrade, PerioChartSummary, PerioSiteMeasurement, PerioToothRecord } from "@dental/shared";
import {
	calculateOlearyFromPerioTeeth, calculateOhiSScore, calculatePerioIndices, calculatePmaScore,
	convertPerioDentitionToSepa, convertSepaDentitionToPerio, deriveHygieneFromPerioTeeth,
	escapeHtml, generateComprehensivePerioProtocolText, generateFullMouthProbingSequence, generateUuidV7,
	isValidFdiToothNumber,
	PERIO_SITE_KEYS,
} from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { showToast } from "../GlobalToast";
import { clientLogger } from "../../services/logging/clientLogger";
import { useVisitStore } from "../../store/visitStore";
import { denteQueryClient } from "../../lib/queryClient";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import {
	safeLocalStorageGetItem, safeLocalStorageRemoveItem, safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import {
	applyExpressPerioPreset, applyLowerJawNormPreset, applyPsrSextantCode, applyUpperJawNormPreset,
	applyZeroBopPreset, applyZeroCalculusAndPlaquePreset, calculatePsrSextants, computePsrSummary,
	deductPeriodontalConsumablesSoftOverdraft, dispatchPresetSideEffects, normalizePerioDentition,
	PSR_SEXTANTS_CATALOG, type PerioTreatmentProtocol, type PsrCode, type PsrScreeningMap, type PsrSextantId, type SiteKey,
} from "./perioCatalogData";
import { usePerioKeyboardNavigation } from "./usePerioKeyboardNavigation";
import { emitClinicEvent } from "../../lib/clinicEventBus";
import {
	resolvePerioCacheStorageKey,
	resolvePerioDraftV1StorageKey,
	resolvePerioDraftV2StorageKey,
} from "./perioStorageKeys";
import { buildSwissPrintHtml, printHtmlViaDenteEngine } from "../print/DentePrintEngine";

export interface UsePerioStudioStateProps {
	readonly isOpen?: boolean | undefined;
	readonly onClose?: (() => void) | undefined;
	readonly isModal?: boolean | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly doctorId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly initialTeeth?: readonly (Partial<PerioToothRecord> & { toothNumber: number })[] | readonly PerioToothRecord[] | undefined;
	readonly initialTab?: "psr" | "chart" | undefined;
	readonly initialSelectedTooth?: number | null | undefined;
	readonly initialTier3Expanded?: boolean | undefined;
	readonly onChange?: ((teeth: PerioToothRecord[], summary: PerioChartSummary) => void) | undefined;
	readonly onSave?: ((teeth: PerioToothRecord[], summary: PerioChartSummary) => void) | undefined;
	readonly onInsertToProtocol?: ((protocolText: string) => void) | undefined;
	readonly readOnly?: boolean | undefined;
	readonly compactMode?: boolean | undefined;
}

export function convertPsrResultsToScreeningMap(
	results: Record<string, { code: 0 | 1 | 2 | 3 | 4; asterisk: boolean }>,
): PsrScreeningMap {
	const toEntry = (id: PsrSextantId): PsrScreeningMap[PsrSextantId] => {
		const res = results[id];
		return { code: res?.code ?? 0, asterisk: Boolean(res?.asterisk) };
	};
	return {
		S1: toEntry("S1"),
		S2: toEntry("S2"),
		S3: toEntry("S3"),
		S4: toEntry("S4"),
		S5: toEntry("S5"),
		S6: toEntry("S6"),
	};
}

const DEFAULT_SEXTANTS_MAP: PsrScreeningMap = {
	S1: { code: null, asterisk: false }, S2: { code: null, asterisk: false }, S3: { code: null, asterisk: false },
	S4: { code: null, asterisk: false }, S5: { code: null, asterisk: false }, S6: { code: null, asterisk: false },
};

function isPerioPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toPsrCodeOrNull(value: unknown): PsrCode | null {
	const num = typeof value === "number" ? value : Number(value);
	if (num === 0 || num === 1 || num === 2 || num === 3 || num === 4) {
		return num;
	}
	return null;
}

function toMobilityGrade(value: unknown): MobilityGrade | undefined {
	if (value === 0 || value === 1 || value === 2 || value === 3) return value;
	return undefined;
}

function toFurcationGrade(value: unknown): FurcationGrade | undefined {
	if (value === 0 || value === 1 || value === 2 || value === 3 || value === 4) return value;
	return undefined;
}

function parsePerioSiteDetail(raw: unknown): PerioSiteMeasurement | undefined {
	if (!isPerioPlainRecord(raw)) return undefined;
	const probingDepthMm = Reflect.get(raw, "probingDepthMm");
	const gingivalMarginMm = Reflect.get(raw, "gingivalMarginMm");
	const depth = typeof probingDepthMm === "number" && Number.isFinite(probingDepthMm) ? probingDepthMm : 2;
	const margin = typeof gingivalMarginMm === "number" && Number.isFinite(gingivalMarginMm) ? gingivalMarginMm : 0;
	const calVal = Reflect.get(raw, "calMm");
	return {
		probingDepthMm: depth,
		gingivalMarginMm: margin,
		bleedingOnProbing: Boolean(Reflect.get(raw, "bleedingOnProbing")),
		plaque: Boolean(Reflect.get(raw, "plaque")),
		calculus: Boolean(Reflect.get(raw, "calculus")),
		suppuration: Boolean(Reflect.get(raw, "suppuration")),
		calMm: typeof calVal === "number" && Number.isFinite(calVal) ? calVal : Math.max(0, depth + margin),
	};
}

function extractIncomingPerioTeeth(
	raw: unknown,
): Array<Partial<PerioToothRecord> & { toothNumber: number }> {
	if (!Array.isArray(raw)) return [];
	const result: Array<Partial<PerioToothRecord> & { toothNumber: number }> = [];
	for (const item of raw) {
		if (!isPerioPlainRecord(item)) continue;
		const toothNumber = Reflect.get(item, "toothNumber");
		if (typeof toothNumber !== "number" || !Number.isFinite(toothNumber)) continue;
		const entry: Partial<PerioToothRecord> & { toothNumber: number } = { toothNumber };
		const isMissing = Reflect.get(item, "isMissing");
		if (typeof isMissing === "boolean") entry.isMissing = isMissing;
		const isImplant = Reflect.get(item, "isImplant");
		if (typeof isImplant === "boolean") entry.isImplant = isImplant;
		const mobility = toMobilityGrade(Reflect.get(item, "mobility"));
		if (mobility !== undefined) entry.mobility = mobility;
		const furcation = toFurcationGrade(Reflect.get(item, "furcation"));
		if (furcation !== undefined) entry.furcation = furcation;
		for (const siteKey of PERIO_SITE_KEYS) {
			const parsedSite = parsePerioSiteDetail(Reflect.get(item, siteKey));
			if (parsedSite) entry[siteKey] = parsedSite;
		}
		result.push(entry);
	}
	return result;
}

function normalizePsrEntry(
	raw: unknown,
	fallbackEntry: { code: PsrCode; asterisk?: boolean | undefined },
): { code: PsrCode; asterisk: boolean } {
	if (!isPerioPlainRecord(raw)) {
		return { code: fallbackEntry.code, asterisk: Boolean(fallbackEntry.asterisk) };
	}
	const validCode = toPsrCodeOrNull(Reflect.get(raw, "code")) ?? fallbackEntry.code;
	return { code: validCode, asterisk: Boolean(Reflect.get(raw, "asterisk")) };
}

function parseStrictPsrScreeningMap(raw: unknown): PsrScreeningMap | null {
	if (!isPerioPlainRecord(raw)) return null;
	const parseOne = (id: PsrSextantId): PsrScreeningMap[PsrSextantId] | null => {
		const item = Reflect.get(raw, id);
		if (!isPerioPlainRecord(item)) return null;
		const validCode = toPsrCodeOrNull(Reflect.get(item, "code"));
		if (validCode === null) return null;
		return { code: validCode, asterisk: Boolean(Reflect.get(item, "asterisk")) };
	};
	const S1 = parseOne("S1");
	const S2 = parseOne("S2");
	const S3 = parseOne("S3");
	const S4 = parseOne("S4");
	const S5 = parseOne("S5");
	const S6 = parseOne("S6");
	if (!S1 || !S2 || !S3 || !S4 || !S5 || !S6) return null;
	return { S1, S2, S3, S4, S5, S6 };
}

function parsePsrScreeningMap(raw: unknown, fallback: PsrScreeningMap): PsrScreeningMap {
	if (!isPerioPlainRecord(raw)) return fallback;
	return {
		S1: normalizePsrEntry(Reflect.get(raw, "S1"), fallback.S1),
		S2: normalizePsrEntry(Reflect.get(raw, "S2"), fallback.S2),
		S3: normalizePsrEntry(Reflect.get(raw, "S3"), fallback.S3),
		S4: normalizePsrEntry(Reflect.get(raw, "S4"), fallback.S4),
		S5: normalizePsrEntry(Reflect.get(raw, "S5"), fallback.S5),
		S6: normalizePsrEntry(Reflect.get(raw, "S6"), fallback.S6),
	};
}

export function hydratePerioDraftForPatient(
	patientId: string | undefined,
	initialTeeth?: UsePerioStudioStateProps["initialTeeth"],
	organizationId?: string | null,
): {
	teeth: PerioToothRecord[];
	screeningMap: PsrScreeningMap;
	selectedProtocolId: string | null;
} {
	const fallback: {
		teeth: PerioToothRecord[];
		screeningMap: PsrScreeningMap;
		selectedProtocolId: string | null;
	} = {
		teeth: normalizePerioDentition(initialTeeth),
		screeningMap: { ...DEFAULT_SEXTANTS_MAP },
		selectedProtocolId: "prophy_airflow_ultrasound",
	};
	const cleanPatientId = patientId?.trim();
	if (!cleanPatientId) return fallback;

	try {
		const draftV2 = safeLocalStorageGetItem(resolvePerioDraftV2StorageKey(cleanPatientId, organizationId));
		const draftV1 = !draftV2 ? safeLocalStorageGetItem(resolvePerioDraftV1StorageKey(cleanPatientId, organizationId)) : null;
		const draft = draftV2 || draftV1;
		if (draft) {
			const parsed: unknown = JSON.parse(draft);
			if (isPerioPlainRecord(parsed)) {
				const rawTeeth = extractIncomingPerioTeeth(Reflect.get(parsed, "teeth"));
				const rawScreening = Reflect.get(parsed, "screeningMap");
				const rawProtocol = Reflect.get(parsed, "selectedProtocolId");
				return {
					teeth: rawTeeth.length > 0
						? normalizePerioDentition(rawTeeth)
						: fallback.teeth,
					screeningMap: parsePsrScreeningMap(rawScreening, fallback.screeningMap),
					selectedProtocolId: typeof rawProtocol === "string" && rawProtocol ? rawProtocol : fallback.selectedProtocolId,
				};
			}
		} else {
			const cached = safeLocalStorageGetItem(resolvePerioCacheStorageKey(cleanPatientId, organizationId));
			if (cached) {
				const parsed: unknown = JSON.parse(cached);
				if (isPerioPlainRecord(parsed)) {
					const rawTeeth = extractIncomingPerioTeeth(Reflect.get(parsed, "teeth"));
					const rawScreening = Reflect.get(parsed, "screeningMap");
					return {
						teeth: rawTeeth.length > 0
							? normalizePerioDentition(rawTeeth)
							: fallback.teeth,
						screeningMap: parsePsrScreeningMap(rawScreening, fallback.screeningMap),
						selectedProtocolId: fallback.selectedProtocolId,
					};
				}
			}
		}
	} catch (err) {
		clientLogger.warn("Failed to read from local draft/cache", err, { module: "usePerioStudioState" });
	}
	return fallback;
}

export function persistPerioDraftLocally(
	patientId: string | undefined,
	teeth: readonly PerioToothRecord[],
	screeningMap: PsrScreeningMap,
	selectedProtocolId: string | null,
	organizationId?: string | null,
): void {
	const cleanPatientId = patientId?.trim();
	if (!cleanPatientId) return;
	safeLocalStorageSetItem(
		resolvePerioDraftV2StorageKey(cleanPatientId, organizationId),
		JSON.stringify({ teeth, screeningMap, selectedProtocolId, updatedAt: new Date().toISOString() }),
	);
}

export function applyPerioSextantChange(
	teeth: PerioToothRecord[],
	screeningMap: PsrScreeningMap,
	id: PsrSextantId,
	code: PsrCode,
	asterisk?: boolean,
): {
	teeth: PerioToothRecord[];
	screeningMap: PsrScreeningMap;
	shouldExpandDetailed: boolean;
} {
	const targetAsterisk = asterisk ?? screeningMap[id]?.asterisk ?? false;
	return {
		screeningMap: { ...screeningMap, [id]: { code, asterisk: targetAsterisk } },
		teeth: applyPsrSextantCode(teeth, id, code, targetAsterisk),
		shouldExpandDetailed: code >= 3 || targetAsterisk,
	};
}

export function buildIntactPerioResetState(): {
	teeth: PerioToothRecord[];
	screeningMap: PsrScreeningMap;
	selectedProtocolId: null;
} {
	return {
		teeth: normalizePerioDentition(null),
		screeningMap: { ...DEFAULT_SEXTANTS_MAP },
		selectedProtocolId: null,
	};
}

export async function savePerioSnapshotRequest(params: {
	readonly patientId?: string | undefined;
	readonly organizationId?: string | undefined;
	readonly visitId?: string | undefined;
	readonly teeth: PerioToothRecord[];
	readonly screeningMap: PsrScreeningMap;
	readonly psrSummary: ReturnType<typeof computePsrSummary>;
	readonly summary: PerioChartSummary;
	readonly selectedProtocolId: string | null;
}): Promise<{ ok: true } | { ok: false; error: unknown }> {
	const { patientId, organizationId, visitId, teeth, screeningMap, psrSummary, summary, selectedProtocolId } = params;
	try {
		const cleanPatientId = patientId?.trim();
		if (cleanPatientId) {
			const sepaTeeth = convertPerioDentitionToSepa(teeth);
			const allSites = sepaTeeth.flatMap((t) =>
				(t.sites || []).map((s) => ({
					toothNumber: t.toothNumber,
					siteCode: s.siteCode,
					probingDepthMm: s.probingDepthMm,
					gingivalMarginMm: s.gingivalMarginMm,
					calMm: Math.max(0, (s.probingDepthMm ?? 0) + (s.gingivalMarginMm ?? 0)),
					bleedingOnProbing: Boolean(s.bleedingOnProbing),
					plaque: Boolean(s.plaque),
					calculus: Boolean(s.calculus),
					suppuration: Boolean(s.suppuration),
				})),
			);
			const res = await fetch(`/api/periodontogram/${encodeURIComponent(cleanPatientId)}`, {
				method: "POST",
				headers: getDenteAuthHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					teeth: sepaTeeth.map((t) => ({
						toothNumber: t.toothNumber,
						isPresent: t.isPresent,
						isImplant: t.isImplant,
						mobility: t.mobility,
						furcationBuccal: t.furcationBuccal,
						furcationLingual: t.furcationLingual,
					})),
					sites: allSites,
					notes: `PSR: ${psrSummary.psrFormula} (${psrSummary.suggestedDiagnosisRu})`,
					visitId: visitId || undefined,
					status: "closed",
					autoClose: true,
					indices: { psrData: screeningMap, psrSummary },
				}),
			});
			if (!res.ok) throw new Error(`Ошибка сервера ${res.status}`);
		}
		await deductPeriodontalConsumablesSoftOverdraft(summary.deepPocketsCount > 0 ? "vector" : "hygiene", visitId);
		return { ok: true };
	} catch (err) {
		persistPerioDraftLocally(patientId, teeth, screeningMap, selectedProtocolId, organizationId);
		return { ok: false, error: err };
	}
}

export function usePerioStudioState({
	isOpen = true,
	onClose,
	isModal = false,
	patientId,
	patientName = "",
	organizationId,
	doctorName = "",
	visitId,
	initialTeeth,
	initialSelectedTooth = null,
	initialTier3Expanded = false,
	onChange,
	onSave,
	onInsertToProtocol,
}: UsePerioStudioStateProps) {
	const resolvedInitialTooth =
		initialSelectedTooth !== null && isValidFdiToothNumber(initialSelectedTooth)
			? initialSelectedTooth
			: null;
	const [isDetailedExpanded, setIsDetailedExpanded] = useState<boolean>(initialTier3Expanded);
	const [selectedProtocolId, setSelectedProtocolId] = useState<string | null>("prophy_airflow_ultrasound");
	const [selectedToothNum, setSelectedToothNum] = useState<number | null>(resolvedInitialTooth);
	const [selectedSiteKey, setSelectedSiteKey] = useState<SiteKey>("distoBuccal");
	const [syncStatus, setSyncStatus] = useState<"idle" | "saving" | "saved">("idle");
	const [showIndicesPanel, setShowIndicesPanel] = useState<boolean>(false);

	const [teeth, setTeeth] = useState<PerioToothRecord[]>(() => normalizePerioDentition(initialTeeth));
	const effectiveClinicTimezone = useEffectiveClinicTimezone();
	const [screeningMap, setScreeningMap] = useState<PsrScreeningMap>(() => ({ ...DEFAULT_SEXTANTS_MAP }));
	const activePatientIdRef = useRef<string | undefined>(patientId?.trim());
	const hydratedPatientIdRef = useRef<string | null>(null);
	const pendingPsrSyncRef = useRef<boolean>(false);

	activePatientIdRef.current = patientId?.trim();

	useEffect(() => {
		if (!pendingPsrSyncRef.current) return;
		pendingPsrSyncRef.current = false;
		setScreeningMap(convertPsrResultsToScreeningMap(calculatePsrSextants(teeth)));
	}, [teeth]);

	const summary = useMemo(() => calculatePerioIndices(teeth), [teeth]);
	const psrSummary = useMemo(() => computePsrSummary(screeningMap), [screeningMap]);
	const olearySummary = useMemo(() => calculateOlearyFromPerioTeeth(teeth), [teeth]);
	const hygieneAssessments = useMemo(() => deriveHygieneFromPerioTeeth(teeth), [teeth]);
	const ohiResult = useMemo(() => calculateOhiSScore(hygieneAssessments), [hygieneAssessments]);
	const pmaResult = useMemo(() => calculatePmaScore(hygieneAssessments), [hygieneAssessments]);
	const probingSequence = useMemo(() => generateFullMouthProbingSequence(teeth), [teeth]);

	// Автоматический пересчет секстантов PSR при зондировании (без вложенных setState в updater)
	const setTeethWithPsrSync: React.Dispatch<React.SetStateAction<PerioToothRecord[]>> = useCallback((action) => {
		pendingPsrSyncRef.current = true;
		setTeeth(action);
	}, []);

	const {
		handleUpdateDepth, handleToggleBop, handleTogglePlaque, handleToggleSuppuration,
		handleUpdateGingivalMargin, handleUpdateMobility, handleUpdateFurcation, clearTimers,
	} = usePerioKeyboardNavigation({
		isOpen, selectedToothNum, selectedSiteKey, probingSequence, teeth,
		setTeeth: setTeethWithPsrSync, setSelectedToothNum, setSelectedSiteKey,
	});

	// Zero-Leak Draft Invariant (Мандат 8d / 8zq, 8bn / DEF-PERIO-05): полный сброс черновика к дефолту и очистка кэша
	const handleClose = useCallback(() => {
		clearTimers();
		const cleanPatientId = patientId?.trim();
		if (cleanPatientId) {
			safeLocalStorageRemoveItem(resolvePerioDraftV2StorageKey(cleanPatientId, organizationId));
			safeLocalStorageRemoveItem(resolvePerioDraftV1StorageKey(cleanPatientId, organizationId));
			safeLocalStorageRemoveItem(`dente_perio_draft_v2_${cleanPatientId}`);
			safeLocalStorageRemoveItem(`dente_perio_draft_${cleanPatientId}`);
		}
		setTeeth(normalizePerioDentition(initialTeeth));
		setScreeningMap({ ...DEFAULT_SEXTANTS_MAP });
		setSelectedProtocolId("prophy_airflow_ultrasound");
		setSelectedToothNum(resolvedInitialTooth);
		setSelectedSiteKey("distoBuccal");
		setSyncStatus("idle");
		setShowIndicesPanel(false);
		setIsDetailedExpanded(initialTier3Expanded);
		if (onClose) onClose();
	}, [clearTimers, patientId, organizationId, initialTeeth, resolvedInitialTooth, initialTier3Expanded, onClose]);

	useEffect(() => {
		if (!initialTeeth?.length) return;
		type InitialToothItem = Partial<PerioToothRecord> & { toothNumber: number };
		const initMap = new Map<number, InitialToothItem>();
		for (const it of initialTeeth) {
			initMap.set(it.toothNumber, it);
		}
		setTeeth((prev) =>
			prev.map((t) => {
				const it = initMap.get(t.toothNumber);
				return it ? { ...t, isMissing: it.isMissing ?? t.isMissing, isImplant: it.isImplant ?? t.isImplant } : t;
			}),
		);
	}, [initialTeeth]);

	// Escape dismissal for modal mode is managed by ResponsiveModalSurface (useOverlayEscapeStack)

	// Debounced Draft Autosave (Мандат 8e / DEF-PERIO-03) — сохранение с дебаунсом 600мс строго для гидратированного пациента
	useEffect(() => {
		const cleanPatientId = patientId?.trim();
		if (!cleanPatientId || hydratedPatientIdRef.current !== cleanPatientId) return;
		const timer = setTimeout(() => {
			if (activePatientIdRef.current !== cleanPatientId || hydratedPatientIdRef.current !== cleanPatientId) return;
			persistPerioDraftLocally(cleanPatientId, teeth, screeningMap, selectedProtocolId, organizationId);
		}, 600);
		return () => clearTimeout(timer);
	}, [patientId, organizationId, teeth, screeningMap, selectedProtocolId]);

	// Восстановление черновика из localStorage и синхронизация с Fastify бэкендом (со сбросом при смене пациента)
	useEffect(() => {
		const cleanPatientId = patientId?.trim();
		hydratedPatientIdRef.current = null;
		pendingPsrSyncRef.current = false;
		const hydrated = hydratePerioDraftForPatient(cleanPatientId, initialTeeth, organizationId);
		setTeeth(hydrated.teeth);
		setScreeningMap(hydrated.screeningMap);
		setSelectedProtocolId(hydrated.selectedProtocolId);
		setSyncStatus("idle");
		if (!cleanPatientId) return;
		const safePatientId = cleanPatientId;
		let isCancelled = false;
		hydratedPatientIdRef.current = safePatientId;

		async function fetchPerio() {
			try {
				const res = await fetch(`/api/periodontogram/${encodeURIComponent(safePatientId)}`, {
					headers: getDenteAuthHeaders(),
				});
				if (!res.ok) {
					clientLogger.warn("Server responded with error status", { status: res.status }, { module: "usePerioStudioState" });
					return;
				}
				const json: unknown = await res.json();
				if (isCancelled || !isPerioPlainRecord(json) || !Reflect.get(json, "success")) return;
				const data = unwrapApiEnvelope(json);
				if (!isPerioPlainRecord(data)) return;
				let nextNormalizedTeeth: PerioToothRecord[] | null = null;
				const rawTeeth = Reflect.get(data, "teeth");
				if (Array.isArray(rawTeeth) && rawTeeth.length > 0) {
					const converted = convertSepaDentitionToPerio(rawTeeth);
					if (converted?.length) {
						nextNormalizedTeeth = normalizePerioDentition(converted);
						setTeeth(nextNormalizedTeeth);
					}
				}
				const indices = Reflect.get(data, "indices");
				const rawPsr = isPerioPlainRecord(indices) ? Reflect.get(indices, "psrData") : undefined;
				const parsedPsr = parseStrictPsrScreeningMap(rawPsr);
				if (parsedPsr) {
					setScreeningMap(parsedPsr);
				} else if (nextNormalizedTeeth) {
					setScreeningMap(
						convertPsrResultsToScreeningMap(calculatePsrSextants(nextNormalizedTeeth)),
					);
				}
			} catch (err) {
				clientLogger.warn("Failed to load periodontogram", err, { module: "usePerioStudioState" });
				showToast("Сетевой сбой при загрузке пародонтограммы. Используются локальные данные.", "warning", 4000, {
					label: "Повторить",
					onAction: () => { void fetchPerio(); },
				});
			}
		}
		void fetchPerio();
		return () => { isCancelled = true; };
	}, [patientId, organizationId]);

	useEffect(() => {
		if (onChange) onChange(teeth, summary);
	}, [teeth, summary, onChange]);

	const updateSextant = useCallback((id: PsrSextantId, code: PsrCode, asterisk?: boolean) => {
		const targetAsterisk = asterisk ?? screeningMap[id]?.asterisk ?? false;
		setScreeningMap((prev) => ({ ...prev, [id]: { code, asterisk: targetAsterisk } }));
		setTeeth((prevTeeth) => applyPsrSextantCode(prevTeeth, id, code, targetAsterisk));
		if (code >= 3 || targetAsterisk) setIsDetailedExpanded(true);
	}, [screeningMap]);

	const toggleAsterisk = useCallback((id: PsrSextantId) => {
		const current = screeningMap[id] ?? { code: 0, asterisk: false };
		const nextAsterisk = !current.asterisk;
		setScreeningMap((prev) => ({ ...prev, [id]: { code: current.code, asterisk: nextAsterisk } }));
		setTeeth((prevTeeth) => applyPsrSextantCode(prevTeeth, id, current.code, nextAsterisk));
		if (nextAsterisk) setIsDetailedExpanded(true);
	}, [screeningMap]);

	const handleSetAllIntact = useCallback(() => {
		const intact = buildIntactPerioResetState();
		setTeeth(intact.teeth);
		setScreeningMap(intact.screeningMap);
		setSelectedProtocolId(intact.selectedProtocolId);
		showToast("✓ Все секстанты интактны (PSR 0 во всех 6 секстантах)", "success");
	}, []);

	const applyPresetAndSync = useCallback((fn: (teeth: PerioToothRecord[]) => PerioToothRecord[], message: string) => {
		pendingPsrSyncRef.current = true;
		setTeeth((p) => fn(p));
		showToast(message, "success");
	}, []);

	const handleApplyUpperJawNorm = useCallback(
		() => applyPresetAndSync(applyUpperJawNormPreset, "✓ ВЧ (18–28): норма 1–2 мм"),
		[applyPresetAndSync],
	);

	const handleApplyLowerJawNorm = useCallback(
		() => applyPresetAndSync(applyLowerJawNormPreset, "✓ НЧ (48–38): норма 1–2 мм"),
		[applyPresetAndSync],
	);

	const handleApplyZeroBop = useCallback(
		() => applyPresetAndSync(applyZeroBopPreset, "✓ Все десны без кровоточивости (BOP 0%)"),
		[applyPresetAndSync],
	);

	const handleApplyZeroCalculus = useCallback(
		() => applyPresetAndSync(applyZeroCalculusAndPlaquePreset, "✓ Налёт и камень сброшены (0%)"),
		[applyPresetAndSync],
	);

	const handleApplyPreset = useCallback((presetId: string) => {
		const res = applyExpressPerioPreset(teeth, presetId);
		setTeeth(res.updatedTeeth);
		setScreeningMap(convertPsrResultsToScreeningMap(calculatePsrSextants(res.updatedTeeth)));
		if (presetId.includes("severe") || presetId.includes("moderate")) setIsDetailedExpanded(true);
		dispatchPresetSideEffects(res, onInsertToProtocol);
	}, [teeth, onInsertToProtocol]);

	const handleSelectProtocol = useCallback((protocol: PerioTreatmentProtocol) => {
		setSelectedProtocolId(protocol.id);
		const res = applyExpressPerioPreset(
			teeth,
			protocol.id === "prophy_airflow_ultrasound" ? "pro_hygiene_express" : protocol.id,
		);
		setTeeth(res.updatedTeeth);
		setScreeningMap(convertPsrResultsToScreeningMap(calculatePsrSextants(res.updatedTeeth)));
		dispatchPresetSideEffects(
			{
				...res,
				service: {
					code: protocol.serviceCode,
					serviceCode: protocol.serviceCode,
					name: protocol.titleRu,
					priceKopecks: protocol.priceKopecks,
					category: "Пародонтология",
				},
			},
			onInsertToProtocol,
		);
	}, [teeth, onInsertToProtocol]);

	const dispatchPerioSoapSync = useCallback((currentTeeth: readonly PerioToothRecord[]) => {
		const text = generateComprehensivePerioProtocolText(currentTeeth, summary, {
			doctorName,
			customNotes: `PSR: ${psrSummary.psrFormula} (${psrSummary.suggestedDiagnosisRu})`,
		});
		if (onInsertToProtocol) onInsertToProtocol(text);
		try {
			useVisitStore.getState().setVisitNoteForm((prev) => {
				const existing = prev.objectiveStatus?.trim() || "";
				return { ...prev, objectiveStatus: existing ? `${existing}\n\n${text}` : text };
			});
		} catch (err) {
			clientLogger.warn("[usePerioStudioState] VisitStore SOAP sync skipped outside active visit", err, { module: "usePerioStudioState" });
		}
		if (typeof window !== "undefined") {
			emitClinicEvent("soap:apply-protocol", { statusLocalis: text, objectiveStatus: text, mode: "smart_append" });
		}
	}, [onInsertToProtocol, summary, doctorName, psrSummary]);

	const handleSave = useCallback(async () => {
		if (syncStatus === "saving") return;
		setSyncStatus("saving");

		const emitSnapshot = () => {
			if (typeof window !== "undefined") {
				emitClinicEvent("perio:snapshot-saved", { patientId, visitId, summary, psrSummary, teeth, screeningMap });
			}
		};

		const syncPerioState = () => {
			const cleanPatientId = patientId?.trim();
			if (cleanPatientId) {
				safeLocalStorageRemoveItem(resolvePerioDraftV2StorageKey(cleanPatientId, organizationId));
				safeLocalStorageRemoveItem(resolvePerioDraftV1StorageKey(cleanPatientId, organizationId));
				safeLocalStorageRemoveItem(`dente_perio_draft_v2_${cleanPatientId}`);
				safeLocalStorageRemoveItem(`dente_perio_draft_${cleanPatientId}`);
				safeLocalStorageSetItem(
					resolvePerioCacheStorageKey(cleanPatientId, organizationId),
					JSON.stringify({ teeth, screeningMap, savedAt: new Date().toISOString() }),
				);
			}
			setSyncStatus("saved");
			dispatchPerioSoapSync(teeth);
			emitSnapshot();
			void denteQueryClient.invalidateQueries({ queryKey: ["odontogram", patientId] });
			void denteQueryClient.invalidateQueries({ queryKey: ["odontogram"] });
			if (typeof window !== "undefined") {
				emitClinicEvent("odontogram:update", { patientId, teeth });
			}
		};

		const result = await savePerioSnapshotRequest({
			patientId,
			organizationId,
			visitId,
			teeth,
			screeningMap,
			psrSummary,
			summary,
			selectedProtocolId,
		});
		if (result.ok) {
			syncPerioState();
			if (onSave) onSave(teeth, summary);
			showToast("✓ Пародонтограмма сохранена в ЭМК", "success");
			if (isModal) handleClose();
		} else {
			clientLogger.error("Save failed", result.error, { module: "usePerioStudioState" });
			setSyncStatus("idle");
			showToast("Ошибка сохранения на сервере. Черновик сохранён локально, повторите отправку.", "error", 6000, {
				label: "Повторить",
				onAction: () => { void handleSave(); },
			});
		}
	}, [
		syncStatus, patientId, organizationId, teeth, psrSummary, screeningMap, selectedProtocolId, summary,
		dispatchPerioSoapSync, onSave, isModal, handleClose, visitId,
	]);

	const [healingRefreshToken, setHealingRefreshToken] = useState(0);

	const handlePrintProtocol = useCallback(() => {
		if (typeof window === "undefined") return;
		const safePatient = escapeHtml(patientName || "—");
		const safeDoctor = escapeHtml(doctorName || "—");
		const safePsrFormula = escapeHtml(psrSummary.psrFormula);
		const safeDiagnosis = escapeHtml(psrSummary.suggestedDiagnosisRu);
		const safeIcd = escapeHtml(psrSummary.icd10Code || "—");
		const safeDate = escapeHtml(formatInClinicTz(new Date(), effectiveClinicTimezone, "DD.MM.YYYY"));
		const bodyHtml = `
			<div style="font-family: system-ui, sans-serif; font-size: 12px; line-height: 1.5;">
				<h2 style="margin: 0 0 8px;">Пародонтологическая карта приёма</h2>
				<p style="margin: 0 0 8px;"><strong>Дата:</strong> ${safeDate}</p>
				<p style="margin: 0 0 12px;"><strong>Пациент:</strong> ${safePatient}</p>
				<p style="margin: 0 0 8px;"><strong>Индекс PSR:</strong> ${safePsrFormula} · <strong>Диагноз:</strong> ${safeDiagnosis} (${safeIcd})</p>
				<p style="margin: 0 0 8px;"><strong>Кровоточивость (BOP):</strong> ${escapeHtml(summary.fmbsPercent)}% · <strong>Налёт:</strong> ${escapeHtml(summary.fmpsPercent)}% · <strong>Карманы 5 мм и глубже:</strong> ${escapeHtml(summary.deepPocketsCount)}</p>
				<p style="margin: 0 0 12px;"><strong>Врач:</strong> ${safeDoctor}</p>
				<div style="margin-top: 24px; border-top: 1px solid #cbd5e1; padding-top: 8px; display: flex; justify-content: space-between; align-items: flex-end;">
					<span>Подпись врача</span>
					<span style="display: inline-block; width: 180px; border-bottom: 1px solid #334155;"></span>
				</div>
			</div>
		`;
		const html = buildSwissPrintHtml({
			title: "Пародонтологическая карта приёма",
			bodyHtml,
		});
		printHtmlViaDenteEngine(html, { title: "Пародонтологическая карта приёма" });
		showToast("Пародонтологический протокол подготовлен к печати", "info");
	}, [doctorName, effectiveClinicTimezone, patientName, psrSummary.icd10Code, psrSummary.psrFormula, psrSummary.suggestedDiagnosisRu, summary.deepPocketsCount, summary.fmbsPercent, summary.fmpsPercent]);

	const bumpHealingRefresh = useCallback(() => {
		setHealingRefreshToken((prev) => prev + 1);
	}, []);

	return {
		teeth, setTeeth, screeningMap, summary, psrSummary, olearySummary,
		hygieneAssessments, ohiResult, pmaResult, probingSequence,
		isDetailedExpanded, setIsDetailedExpanded,
		selectedProtocolId, setSelectedProtocolId,
		selectedToothNum, setSelectedToothNum,
		selectedSiteKey, setSelectedSiteKey,
		syncStatus, showIndicesPanel, setShowIndicesPanel,
		healingRefreshToken, bumpHealingRefresh,
		handleUpdateDepth, handleToggleBop, handleTogglePlaque, handleToggleSuppuration,
		handleUpdateGingivalMargin, handleUpdateMobility, handleUpdateFurcation, clearTimers,
		updateSextant, toggleAsterisk, handleSetAllIntact,
		handleApplyUpperJawNorm, handleApplyLowerJawNorm, handleApplyZeroBop, handleApplyZeroCalculus,
		handleApplyPreset, handleSelectProtocol,
		handleSave, handleClose, handlePrintProtocol,
	};
}
