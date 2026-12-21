import {
	calculateAnnualRadiationDose,
	DEFAULT_EFFECTIVE_DOSES_MSV,
	type DentalRadiologyStudyType,
	formatDateKeyInTimeZone,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import { useEffect, useMemo, useState } from "react";
import { useAppStore } from "../../store/appStore.js";
import type { RadiationSafetyRecord } from "./radiationSafetyTypes.js";
import { readOptionalStringProp } from "../../utils/typeGuards.js";
import { fetchImagingStudiesApi } from "../../services/imagingApi.js";
import { clientLogger } from "../../services/logging/clientLogger.js";

export function useRadiationSafetyRegistry(
	initialRecords: RadiationSafetyRecord[] = [],
	patientId?: string | undefined,
) {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedTz = resolveValidIanaTimeZone(clinicTimezone, "Europe/Moscow");
	const todayYmd = todayDateKeyInTimeZone(resolvedTz);
	const currentYear = Number(todayYmd.slice(0, 4));
	const [records, setRecords] = useState<RadiationSafetyRecord[]>(() => initialRecords);
	const doseAssessment = useMemo(
		() => calculateAnnualRadiationDose(records, currentYear),
		[records, currentYear],
	);

	useEffect(() => {
		if (!patientId) return;
		let active = true;
		const controller = new AbortController();
		const load = async () => {
			try {
				const studies = await fetchImagingStudiesApi(
					{ patientId },
					{ signal: controller.signal },
				);
				if (!active) return;

				const loadedRecords: RadiationSafetyRecord[] = studies
					.filter((s) => s.kind !== "photo")
					.map((s) => {
						const kind = String(s.kind || "periapical");
						let studyType: DentalRadiologyStudyType = "intraoral_radiovisiography";
						let defaultDose = 0.003;
						if (kind === "cbct") {
							studyType = "cbct_jaw_8x8";
							defaultDose = 0.055;
						} else if (kind === "opg") {
							studyType = "optg_digital_panoramic";
							defaultDose = 0.018;
						} else if (kind === "ceph") {
							studyType = "trg_cephalometric_lateral";
							defaultDose = 0.010;
						}
						const rawDose = Reflect.get(s, "radiationDoseMsv");
						const doseMsv =
							typeof rawDose === "number" && Number.isFinite(rawDose) && rawDose > 0
								? rawDose
								: defaultDose;
						const region = readOptionalStringProp(s, "region");
						const rawToothCode = Reflect.get(s, "toothCode");
						const toothCodeStr =
							typeof rawToothCode === "string" || typeof rawToothCode === "number"
								? String(rawToothCode)
								: "";
						const sourceName = readOptionalStringProp(s, "sourceName");
						return {
							id: s.id || crypto.randomUUID(),
							studyDate:
								typeof s.capturedAt === "string"
									? formatDateKeyInTimeZone(s.capturedAt, resolvedTz) || todayYmd
									: todayYmd,
							studyType,
							anatomicalArea: region || (toothCodeStr ? `Зуб #${toothCodeStr}` : "Челюстно-лицевая область"),
							apparatusName: sourceName || "Цифровой аппарат DENTE",
							effectiveDoseMsv: doseMsv,
							effectiveDoseMicrosv: Number((doseMsv * 1000).toFixed(1)),
							doctorName: "Врач клиники",
						};
					});

				if (loadedRecords.length > 0 && active) {
					setRecords((prev) => {
						const existingIds = new Set(prev.map((r) => r.id));
						const fresh = loadedRecords.filter((r) => !existingIds.has(r.id));
						return [...fresh, ...prev];
					});
				}
			} catch (err) {
				if (err instanceof Error && err.name === "AbortError") return;
				clientLogger.warn("[RadiationSafetyRegistry] Не удалось загрузить дозиметрию пациента", err, {
					module: "RadiationSafetyRegistry",
				});
			}
		};
		void load();
		return () => {
			active = false;
			controller.abort();
		};
	}, [patientId, resolvedTz, todayYmd]);

	const handleAddStudy = (type: DentalRadiologyStudyType, area: string) => {
		const standardMsv = DEFAULT_EFFECTIVE_DOSES_MSV[type] ?? 0.003;
		setRecords((prev) => [
			{
				id: `dose-${Date.now()}`,
				studyDate: todayYmd,
				studyType: type,
				anatomicalArea: area,
				apparatusName: "Цифровой радиовизиограф",
				effectiveDoseMsv: standardMsv,
				effectiveDoseMicrosv: Number((standardMsv * 1000).toFixed(1)),
				doctorName: "Лечащий врач",
			},
			...prev,
		]);
	};

	return { currentYear, records, doseAssessment, handleAddStudy };
}
