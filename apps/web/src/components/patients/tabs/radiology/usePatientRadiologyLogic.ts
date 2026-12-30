import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ImagingStudy } from "@dental/shared";
import { showToast } from "../../../GlobalToast";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { fetchPatientImagingStudiesApi } from "../../../../services/patientsApi";
import { routeOpenCbctPopout } from "../../../../utils/runtimeRouter";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../../lib/demoMode";
import { is3DScanUrl } from "../../../lab/LabAttachScanModal";
import {
	DEFAULT_TACTILE_FILTERS,
	type RadiologyTactileFilterState,
} from "../../../radiology/RadiologyPatientSearchModal";
import { DEMO_PATIENT_STUDIES } from "./demoPatientStudies";
import { filterAndSortStudies } from "./radiologyStudyFilters";

interface UsePatientRadiologyLogicParams {
	patientId?: string | null | undefined;
	patientName?: string | null | undefined;
	clinicTimezone?: string | null | undefined;
	onOpenStudio?: ((study: ImagingStudy) => void) | undefined;
	onOpenViewer?: ((study: ImagingStudy) => void) | undefined;
	onOpenScan3d?: ((study: ImagingStudy) => void) | undefined;
}

export function usePatientRadiologyLogic({
	patientId, patientName, clinicTimezone, onOpenStudio, onOpenViewer, onOpenScan3d,
}: UsePatientRadiologyLogicParams) {
	const effectiveClinicTimezone = useEffectiveClinicTimezone(clinicTimezone);
	const [studies, setStudies] = useState<ImagingStudy[]>([]);
	const [isLoading, setIsLoading] = useState<boolean>(true);
	const [error, setError] = useState<string | null>(null);

	const [activeScan3dStudy, setActiveScan3dStudy] = useState<ImagingStudy | null>(null);
	const [active2dStudy, setActive2dStudy] = useState<ImagingStudy | null>(null);
	const [showHotFolder, setShowHotFolder] = useState<boolean>(false);
	const [showCtSelector, setShowCtSelector] = useState<boolean>(false);
	const [activeControlStudy, setActiveControlStudy] = useState<ImagingStudy | null>(null);
	const [showTactileSearch, setShowTactileSearch] = useState<boolean>(false);
	const [tactileFilters, setTactileFilters] = useState<RadiologyTactileFilterState>(DEFAULT_TACTILE_FILTERS);
	const [activeStudyId, setActiveStudyId] = useState<string | null>(null);

	const isDemo = isDemoShowcaseMode() || isDemoPatientId(patientId) || isDemoPatientId(patientName);

	const abortControllerRef = useRef<AbortController | null>(null);

	const loadPatientStudies = useCallback(async () => {
		abortControllerRef.current?.abort();
		if (!patientId) {
			setStudies(isDemo ? DEMO_PATIENT_STUDIES : []);
			setIsLoading(false);
			return;
		}
		const controller = new AbortController();
		abortControllerRef.current = controller;
		setIsLoading(true);
		setError(null);
		try {
			const parsedStudies = await fetchPatientImagingStudiesApi(patientId, {
				signal: controller.signal,
			});
			if (parsedStudies.length > 0) setStudies(parsedStudies);
			else if (isDemo) setStudies(DEMO_PATIENT_STUDIES);
			else setStudies([]);
		} catch (err) {
			if (err instanceof DOMException && err.name === "AbortError") {
				return;
			}
			if (isDemo) setStudies(DEMO_PATIENT_STUDIES);
			else if (err instanceof HttpResponseError) setError("Не удалось загрузить снимки с сервера. Проверьте соединение и нажмите «Повторить».");
			else setError("Нет связи с архивом снимков. Проверьте подключение к сети и нажмите «Повторить».");
		} finally {
			if (!controller.signal.aborted) {
				setIsLoading(false);
			}
		}
	}, [patientId, isDemo]);

	useEffect(() => {
		void loadPatientStudies();
		return () => {
			abortControllerRef.current?.abort();
		};
	}, [loadPatientStudies]);

	const handleOpen3d = useCallback((study: ImagingStudy) => {
		if (onOpenStudio) onOpenStudio(study);
		else {
			routeOpenCbctPopout({
				patientId: (patientId || study.patientId) ?? undefined,
				patientName: (patientName || study.patientFullName) ?? undefined,
				studyId: study.id,
				mode: "mpr",
			});
			showToast("3D КЛКТ исследование открыто в автономном окне для второго монитора", "info");
		}
	}, [onOpenStudio, patientId, patientName]);

	const handleOpenScan3d = useCallback((study: ImagingStudy) => {
		if (onOpenScan3d) onOpenScan3d(study);
		else setActiveScan3dStudy(study);
	}, [onOpenScan3d]);

	const handleOpen2d = useCallback((study: ImagingStudy) => {
		const is3D = Boolean(
			String(study.kind) === "scan_3d" ||
			study.modality === "STL" || study.modality === "PLY" || study.modality === "OBJ" ||
			(study.previewUrl && is3DScanUrl(study.previewUrl)) ||
			(study.viewerUrl && is3DScanUrl(study.viewerUrl)) ||
			/\.(stl|ply|obj)($|[?#])/i.test(study.title || "")
		);
		if (is3D) { handleOpenScan3d(study); return; }
		if (onOpenViewer) onOpenViewer(study);
		else setActive2dStudy(study);
	}, [onOpenViewer, handleOpenScan3d]);

	const handleStudyUpdated = useCallback((updated: ImagingStudy) => {
		setStudies((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
	}, []);

	const { sortedStudies, filteredStudies } = useMemo(
		() => filterAndSortStudies(studies, tactileFilters, { clinicTimezone: effectiveClinicTimezone }),
		[studies, tactileFilters, effectiveClinicTimezone],
	);

	return {
		clinicTimezone: effectiveClinicTimezone,
		studies, sortedStudies, filteredStudies, isLoading, error, loadPatientStudies,
		activeScan3dStudy, setActiveScan3dStudy, active2dStudy, setActive2dStudy,
		showHotFolder, setShowHotFolder, showCtSelector, setShowCtSelector,
		activeControlStudy, setActiveControlStudy, showTactileSearch, setShowTactileSearch,
		tactileFilters, setTactileFilters, activeStudyId, setActiveStudyId,
		handleOpen3d, handleOpenScan3d, handleOpen2d, handleStudyUpdated,
	};
}
