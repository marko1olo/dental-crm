/**
 * useImagingMeasurementsPersistence.ts — Хук сохранения и гидратации замеров линейки
 * Mandate 8b: строго <= 120 строк.
 */

import React, { useEffect, useRef, useState } from "react";
import { readDenteClinicToken, readDenteStaffToken } from "../../lib/safeLocalStorage.js";
import { clientLogger } from "../../services/logging/clientLogger.js";
import type { ImagingStudy, ImagingViewerState, ViewerRulerMeasurement } from "./types.js";
import {
	fetchStudyMeasurementsAndSession,
	saveStudyMeasurements,
} from "./persistence/imagingMeasurementsApi.js";

export interface UseImagingMeasurementsPersistenceOptions {
	selectedImagingStudy?: ImagingStudy | null | undefined;
	auth?: {
		denteClinicalReadHeaders?: () => Record<string, string>;
		denteClinicalMutationHeaders?: (headers?: Record<string, string>) => Record<string, string>;
		[key: string]: unknown;
	} | null | undefined;
	setImagingViewerState?: React.Dispatch<React.SetStateAction<ImagingViewerState>> | undefined;
}

export function useImagingMeasurementsPersistence({
	selectedImagingStudy,
	auth,
	setImagingViewerState,
}: UseImagingMeasurementsPersistenceOptions) {
	const [rulerMeasurements, setRulerMeasurements] = useState<ViewerRulerMeasurement[]>([]);
	const [isHydratingMeasurements, setIsHydratingMeasurements] = useState(false);
	const lastSavedMeasurementsHashRef = useRef<string>("");
	const authRef = useRef(auth);
	authRef.current = auth;
	const setImagingViewerStateRef = useRef(setImagingViewerState);
	setImagingViewerStateRef.current = setImagingViewerState;
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();

	useEffect(() => {
		const studyId = selectedImagingStudy?.id;
		if (!studyId) {
			setRulerMeasurements([]);
			lastSavedMeasurementsHashRef.current = "";
			return;
		}

		let isCancelled = false;
		const controller = new AbortController();
		setIsHydratingMeasurements(true);

		const hydrate = async () => {
			try {
				const currentAuth = authRef.current;
				const headers = currentAuth?.denteClinicalReadHeaders ? currentAuth.denteClinicalReadHeaders() : {};
				const { measurements, sessionState } = await fetchStudyMeasurementsAndSession(
					studyId,
					headers,
					controller.signal,
				);
				if (!isCancelled && !controller.signal.aborted) {
					setRulerMeasurements(measurements);
					lastSavedMeasurementsHashRef.current = JSON.stringify(measurements);
					const updateViewerState = setImagingViewerStateRef.current;
					if (sessionState && updateViewerState) {
						updateViewerState((prev) => ({
							...prev,
							brightness: Number(sessionState.brightness ?? prev?.brightness ?? 1),
							contrast: Number(sessionState.contrast ?? prev?.contrast ?? 1),
							inverted: Boolean(sessionState.inverted ?? prev?.inverted ?? false),
							rotationDeg: Number(sessionState.rotationDeg ?? prev?.rotationDeg ?? 0),
							flipHorizontal: Boolean(sessionState.flipHorizontal ?? prev?.flipHorizontal ?? false),
							zoom: Number(sessionState.zoom ?? prev?.zoom ?? 1),
							pan: {
								x: Number(sessionState.panX ?? prev?.pan?.x ?? 0),
								y: Number(sessionState.panY ?? prev?.pan?.y ?? 0),
							},
						}));
					}
				}
			} catch (err) {
				if (
					controller.signal.aborted ||
					(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn("Failed to hydrate imaging measurements / viewer session", err, {
					module: "useImagingMeasurementsPersistence",
				});
			} finally {
				if (!isCancelled && !controller.signal.aborted) setIsHydratingMeasurements(false);
			}
		};

		void hydrate();
		return () => {
			isCancelled = true;
			controller.abort();
		};
	}, [selectedImagingStudy?.id, staffToken, clinicToken]);

	useEffect(() => {
		const studyId = selectedImagingStudy?.id;
		const toothCode = selectedImagingStudy?.toothCode;
		if (!studyId || isHydratingMeasurements) return;

		const currentHash = JSON.stringify(rulerMeasurements);
		if (currentHash === lastSavedMeasurementsHashRef.current) return;

		const controller = new AbortController();
		const timeoutId = setTimeout(async () => {
			try {
				const currentAuth = authRef.current;
				const headers = currentAuth?.denteClinicalMutationHeaders
					? currentAuth.denteClinicalMutationHeaders({ "Content-Type": "application/json" })
					: { "Content-Type": "application/json" };
				const ok = await saveStudyMeasurements(
					studyId,
					toothCode,
					rulerMeasurements,
					headers,
					controller.signal,
				);
				if (ok && !controller.signal.aborted) lastSavedMeasurementsHashRef.current = currentHash;
			} catch (err) {
				if (
					controller.signal.aborted ||
					(typeof err === "object" && err !== null && "name" in err && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn("Failed to auto-save imaging measurements", err, {
					module: "useImagingMeasurementsPersistence",
				});
			}
		}, 600);

		return () => {
			clearTimeout(timeoutId);
			controller.abort();
		};
	}, [rulerMeasurements, selectedImagingStudy?.id, selectedImagingStudy?.toothCode, isHydratingMeasurements]);

	return { rulerMeasurements, setRulerMeasurements, isHydratingMeasurements };
}
