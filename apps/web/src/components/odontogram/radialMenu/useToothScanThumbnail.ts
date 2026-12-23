import { useEffect, useState } from "react";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { clientLogger } from "../../../services/logging/clientLogger";
import { fetchPatientOpgStudiesApi } from "../../../services/odontogramApiClient";
import { buildImagingStudyFileUrl } from "../../../services/imagingApi";
import { readOptionalStringProp } from "../../../utils/typeGuards";

export function useToothScanThumbnail(toothNumber: number, selectedPatientId?: string | null) {
	const [toothScanThumbnail, setToothScanThumbnail] = useState<{ id: string; url: string; title: string } | null>(null);
	const [scanLoadError, setScanLoadError] = useState<string | null>(null);
	const [reloadTick, setReloadTick] = useState(0);

	useEffect(() => {
		let active = true;
		const toothStr = String(toothNumber);

		if (isDemoShowcaseMode() || isDemoPatientId(selectedPatientId)) {
			setScanLoadError(null);
			setToothScanThumbnail({
				id: `demo-scan-${toothNumber}`,
				url: `/demo/rvg/tooth_${toothNumber}.jpg`,
				title: `Снимок RVG (Зуб #${toothNumber})`,
			});
			return;
		}

		if (!selectedPatientId) {
			setScanLoadError(null);
			setToothScanThumbnail(null);
			return;
		}

		let abortController = new AbortController();

		const fetchThumbnail = () => {
			abortController.abort();
			abortController = new AbortController();
			setScanLoadError(null);
			void fetchPatientOpgStudiesApi(selectedPatientId, { signal: abortController.signal })
				.then((studies) => {
					if (!active) return;
					const matched = studies.find((s) => {
						const toothCode = readOptionalStringProp(s, "toothCode");
						return (toothCode ?? "").trim() === toothStr;
					});

					if (matched?.id) {
						const imageDataUri = readOptionalStringProp(matched, "imageDataUri");
						const fileUrl = readOptionalStringProp(matched, "fileUrl");
						const title = readOptionalStringProp(matched, "title");
						const originalFilename = readOptionalStringProp(matched, "originalFilename");
						setToothScanThumbnail({
							id: matched.id,
							url: imageDataUri || fileUrl || buildImagingStudyFileUrl(matched.id),
							title: title || originalFilename || `RVG Зуб #${toothNumber}`,
						});
					} else {
						setToothScanThumbnail(null);
					}
				})
				.catch((err: unknown) => {
					if (err instanceof DOMException && err.name === "AbortError") {
						return;
					}
					clientLogger.warn("[useToothScanThumbnail] Failed to fetch RVG thumbnail", {
						toothNumber,
						patientId: selectedPatientId,
						error: err instanceof Error ? err.message : String(err),
					});
					if (active) {
						setToothScanThumbnail(null);
						setScanLoadError("Снимок не загрузился — нажмите для повтора");
					}
				});
		};

		fetchThumbnail();

		const handleUpdate = () => {
			fetchThumbnail();
		};
		const unsubClinicEv_0 = onClinicEvent("radiology:xray-updated", () => { handleUpdate(); });
		const unsubClinicEv_1 = onClinicEvent("radiology:rvg-scan-saved", () => { handleUpdate(); });
		const unsubClinicEv_2 = onClinicEvent("odontogram:scan-bound", () => { handleUpdate(); });

		return () => {
			active = false;
			abortController.abort();
			unsubClinicEv_0();
			unsubClinicEv_1();
			unsubClinicEv_2();
		};
	}, [toothNumber, selectedPatientId, reloadTick]);

	const retryLoadScan = () => {
		setReloadTick((t) => t + 1);
	};

	const handleOpenRvg = (onClose: () => void) => {
		if (typeof window !== "undefined") {
			try {
				useVisitStore.getState().setActiveToothNumber(toothNumber);
			} catch (err: unknown) {
				clientLogger.warn("[useToothScanThumbnail] Failed to set active tooth in visit store", {
					toothNumber,
					error: err instanceof Error ? err.message : String(err),
				});
			}
			const detail = {
				toothFdiCode: String(toothNumber),
				toothNumber,
				tooth: String(toothNumber),
				patientId: selectedPatientId,
				scanId: toothScanThumbnail?.id,
			};
			emitClinicEvent("radiology:open-rvg", detail);
		}
		onClose();
	};

	return { toothScanThumbnail, scanLoadError, retryLoadScan, handleOpenRvg };
}
