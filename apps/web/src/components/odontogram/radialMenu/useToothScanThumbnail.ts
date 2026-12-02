import { useEffect, useState } from "react";
import { isDemoPatientId, isDemoShowcaseMode } from "../../../lib/demoMode";
import { useVisitStore } from "../../../store/visitStore";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { onClinicEvent } from "../../../lib/clinicEventBus";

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
			fetch(`/api/imaging/studies?patientId=${encodeURIComponent(selectedPatientId)}`)
				.then(async (res) => (res.ok ? res.json() : []))
				.then((json: unknown) => {
					if (!active) return;
					const rawList: unknown[] = Array.isArray(json)
						? json
						: (json && typeof json === "object" && "data" in json && Array.isArray((json as { data: unknown }).data))
							? (json as { data: unknown[] }).data
							: [];
					const matched = rawList.find((s: unknown) => {
						if (!s || typeof s !== "object") return false;
						const item = s as { toothCode?: string | null };
						return String(item.toothCode ?? "").trim() === toothStr;
					}) as { id: string; imageDataUri?: string; fileUrl?: string; title?: string; originalFilename?: string } | undefined;

					if (matched && matched.id) {
						setToothScanThumbnail({
							id: matched.id,
							url: matched.imageDataUri || matched.fileUrl || `/api/imaging/studies/${matched.id}/file`,
							title: matched.title || matched.originalFilename || `RVG Зуб #${toothNumber}`,
						});
					} else {
						setToothScanThumbnail(null);
					}
				})
				.catch(() => {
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
			} catch {
				// outside visit store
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
