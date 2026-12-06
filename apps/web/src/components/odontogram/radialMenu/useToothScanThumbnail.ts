import { useEffect, useState } from "react";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent, onClinicEvent } from "../../../lib/clinicEventBus";
import { denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import { readOptionalStringProp } from "../../../utils/typeGuards";

export function useToothScanThumbnail(toothNumber: number, selectedPatientId?: string | null) {
	const [toothScanThumbnail, setToothScanThumbnail] = useState<{ id: string; url: string; title: string } | null>(null);

	useEffect(() => {
		let active = true;
		const toothStr = String(toothNumber);

		if (isDemoShowcaseMode() || isDemoPatientId(selectedPatientId)) {
			setToothScanThumbnail({
				id: `demo-scan-${toothNumber}`,
				url: `/demo/rvg/tooth_${toothNumber}.jpg`,
				title: `Снимок RVG (Зуб #${toothNumber})`,
			});
			return;
		}

		if (!selectedPatientId) {
			setToothScanThumbnail(null);
			return;
		}

		const fetchThumbnail = () => {
			fetch(`/api/imaging/studies?patientId=${encodeURIComponent(selectedPatientId)}`, {
				headers: denteClinicalReadHeaders(),
			})
				.then(async (res) => {
					if (!res.ok) {
						throw new Error(`HTTP ${res.status}`);
					}
					return (await res.json()) as unknown;
				})
				.then((json: unknown) => {
					if (!active) return;
					const unwrapped = unwrapApiEnvelope(json);
					const rawList: unknown[] = Array.isArray(unwrapped)
						? unwrapped
						: isPlainRecord(unwrapped) && Array.isArray(unwrapped.data)
							? unwrapped.data
							: [];
					const matched = rawList.find((s): s is Record<string, unknown> => {
						if (!isPlainRecord(s)) return false;
						const toothCode = readOptionalStringProp(s, "toothCode");
						return (toothCode ?? "").trim() === toothStr;
					});
					const matchedId = matched ? readOptionalStringProp(matched, "id") : undefined;

					if (matched && matchedId) {
						const imageDataUri = readOptionalStringProp(matched, "imageDataUri");
						const fileUrl = readOptionalStringProp(matched, "fileUrl");
						const title = readOptionalStringProp(matched, "title");
						const originalFilename = readOptionalStringProp(matched, "originalFilename");
						setToothScanThumbnail({
							id: matchedId,
							url: imageDataUri || fileUrl || `/api/imaging/studies/${matchedId}/file`,
							title: title || originalFilename || `RVG Зуб #${toothNumber}`,
						});
					} else {
						setToothScanThumbnail(null);
					}
				})
				.catch((err: unknown) => {
					clientLogger.warn("[useToothScanThumbnail] Failed to fetch RVG thumbnail", {
						toothNumber,
						patientId: selectedPatientId,
						error: err instanceof Error ? err.message : String(err),
					});
					if (active) setToothScanThumbnail(null);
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
			unsubClinicEv_0();
			unsubClinicEv_1();
			unsubClinicEv_2();
		};
	}, [toothNumber, selectedPatientId]);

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

	return { toothScanThumbnail, handleOpenRvg };
}
