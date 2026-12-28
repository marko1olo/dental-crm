/**
 * useCbctPlanningMarkupSync.ts — Загрузка и дебаунс-сохранение разметки планирования
 * имплантации на КЛКТ (зубная дуга, канал нерва, имплантаты) в PG18.
 */

import { useEffect, useRef } from "react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../utils/demoModeEngine";
import {
	loadCtPlanningMarkup,
	saveCtPlanningMarkup,
} from "../../dicom/ctPlanning/persistenceApi";
import { ctPlanningMarkupIsEmpty } from "../../dicom/ctPlanning/types";
import {
	buildCtPlanningMarkupFromStudioState,
	restoreDentalArchFromWorldPoints,
	restorePlannedImplantsFromStored,
} from "../cbctPlanningMarkupAdapter";
import type { RadiologyStudy } from "../types";
import type { useCbctStudioModalState } from "./useCbctStudioModalState";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAVE_DEBOUNCE_MS = 800;

export interface UseCbctPlanningMarkupSyncProps {
	readonly isOpen: boolean;
	readonly patientId?: string | undefined;
	readonly study?: RadiologyStudy | null | undefined;
	readonly studyIdOverride?: string | null | undefined;
	readonly studySeriesUidOverride?: string | null | undefined;
	readonly state: ReturnType<typeof useCbctStudioModalState>;
}

export function useCbctPlanningMarkupSync({
	isOpen,
	patientId,
	study,
	studyIdOverride,
	studySeriesUidOverride,
	state,
}: UseCbctPlanningMarkupSyncProps): void {
	const hydratedScopeRef = useRef<string | null>(null);
	const baselineJsonRef = useRef<string | null>(null);
	const skipNextBaselineCaptureRef = useRef<boolean>(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const studyUid =
		studySeriesUidOverride ??
		study?.metadata?.dicomSeriesUid ??
		studyIdOverride ??
		study?.id ??
		null;
	const canSync = Boolean(
		isOpen &&
			typeof window !== "undefined" &&
			patientId &&
			UUID_RE.test(patientId) &&
			studyUid &&
			studyUid.trim().length > 0 &&
			!isDemoShowcaseMode() &&
			!isDemoPatientId(patientId),
	);
	const syncScopeKey = canSync ? `${patientId}|${studyUid}` : null;

	const currentMarkup = buildCtPlanningMarkupFromStudioState({
		archCurve: state.archCurve,
		nervePoints: state.nervePoints,
		plannedImplants: state.plannedImplants,
		displayMeanHU: state.displayMeanHU,
		displayBoneClass: state.displayBoneClass,
		displayNerveClearanceMm: state.displayNerveClearanceMm,
	});
	const currentMarkupJson = JSON.stringify(currentMarkup);
	const currentMarkupJsonRef = useRef<string>(currentMarkupJson);
	currentMarkupJsonRef.current = currentMarkupJson;

	const jawTypeRef = useRef(state.jawType);
	jawTypeRef.current = state.jawType;
	const fallbackAnchorsRef = useRef(state.archCurve.anchors);
	fallbackAnchorsRef.current = state.archCurve.anchors;

	useEffect(() => {
		if (!syncScopeKey || !patientId || !studyUid) {
			hydratedScopeRef.current = null;
			baselineJsonRef.current = null;
			skipNextBaselineCaptureRef.current = false;
			if (timerRef.current !== null) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
			return;
		}
		if (hydratedScopeRef.current === syncScopeKey) return;

		const controller = new AbortController();
		let cancelled = false;

		void (async () => {
			try {
				const outcome = await loadCtPlanningMarkup(patientId, studyUid, controller.signal);
				if (cancelled || controller.signal.aborted) return;

				hydratedScopeRef.current = syncScopeKey;
				if (outcome.status === "refused") {
					baselineJsonRef.current = currentMarkupJsonRef.current;
					clientLogger.warn(
						"[useCbctPlanningMarkupSync] Не удалось загрузить разметку КЛКТ",
						{ patientId, studyUid, message: outcome.message },
						{ module: "Radiology" },
					);
					return;
				}
				if (!outcome.hadRow || ctPlanningMarkupIsEmpty(outcome.markup)) {
					baselineJsonRef.current = currentMarkupJsonRef.current;
					return;
				}

				skipNextBaselineCaptureRef.current = true;
				const restoredArch = restoreDentalArchFromWorldPoints(
					outcome.markup.splinePoints,
					jawTypeRef.current,
					fallbackAnchorsRef.current,
				);
				if (restoredArch) {
					state.setArchCurve(restoredArch);
				}
				if (outcome.markup.nervePoints.length > 0) {
					state.setNervePoints(outcome.markup.nervePoints);
				}
				const restoredImplants = restorePlannedImplantsFromStored(outcome.markup.implants);
				if (restoredImplants.length > 0) {
					state.replacePlannedImplants(restoredImplants);
				}
			} catch (err: unknown) {
				if (cancelled || controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
					return;
				}
				hydratedScopeRef.current = syncScopeKey;
				baselineJsonRef.current = currentMarkupJsonRef.current;
				clientLogger.warn(
					"[useCbctPlanningMarkupSync] Ошибка загрузки разметки КЛКТ",
					err,
					{ module: "Radiology" },
				);
			}
		})();

		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [syncScopeKey, patientId, studyUid, state.setArchCurve, state.setNervePoints, state.replacePlannedImplants]);

	useEffect(() => {
		if (!syncScopeKey || !patientId || !studyUid || hydratedScopeRef.current !== syncScopeKey) {
			return;
		}
		if (skipNextBaselineCaptureRef.current) {
			skipNextBaselineCaptureRef.current = false;
			baselineJsonRef.current = currentMarkupJson;
			return;
		}
		if (baselineJsonRef.current === null) {
			baselineJsonRef.current = currentMarkupJson;
			return;
		}
		if (currentMarkupJson === baselineJsonRef.current || ctPlanningMarkupIsEmpty(currentMarkup)) {
			return;
		}
		if (timerRef.current !== null) {
			clearTimeout(timerRef.current);
		}
		const markupToSave = currentMarkup;
		const jsonToSave = currentMarkupJson;
		timerRef.current = setTimeout(() => {
			void (async () => {
				const res = await saveCtPlanningMarkup(patientId, studyUid, markupToSave);
				if (res.status === "saved") {
					baselineJsonRef.current = jsonToSave;
					return;
				}
				clientLogger.warn(
					"[useCbctPlanningMarkupSync] Не удалось сохранить разметку КЛКТ",
					{ patientId, studyUid, message: res.message },
					{ module: "Radiology" },
				);
			})();
		}, SAVE_DEBOUNCE_MS);

		return () => {
			if (timerRef.current !== null) {
				clearTimeout(timerRef.current);
				timerRef.current = null;
			}
		};
	}, [syncScopeKey, patientId, studyUid, currentMarkupJson]);
}
