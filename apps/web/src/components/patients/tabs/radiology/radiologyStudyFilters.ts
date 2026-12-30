import type { ImagingStudy } from "@dental/shared";
import { getEffectiveClinicTimezoneFromStore } from "../../../../lib/effectiveClinicTimezone";
import {
	matchesDatePreset,
	matchesTactileModality,
	type RadiologyTactileFilterState,
} from "../../../radiology/RadiologyPatientSearchModal";

export interface FilterAndSortStudiesOptions {
	readonly clinicTimezone?: string | null | undefined;
	readonly referenceDate?: Date | undefined;
}

export function filterAndSortStudies(
	studies: ImagingStudy[],
	tactileFilters: RadiologyTactileFilterState,
	options?: FilterAndSortStudiesOptions | undefined,
): { sortedStudies: ImagingStudy[]; filteredStudies: ImagingStudy[] } {
	const effectiveTz = getEffectiveClinicTimezoneFromStore({
		explicitTimezone: options?.clinicTimezone,
	});
	const sortedStudies = [...studies].sort(
		(a, b) => new Date(b.capturedAt || b.studyDate || 0).getTime() - new Date(a.capturedAt || a.studyDate || 0).getTime(),
	);

	const filteredStudies = sortedStudies.filter((study) => {
		if (!matchesTactileModality(study.kind || study.modality, tactileFilters.mode)) return false;
		if (
			!matchesDatePreset(
				study.capturedAt || study.studyDate,
				tactileFilters.datePreset,
				tactileFilters.customDateFrom,
				tactileFilters.customDateTo,
				options?.referenceDate,
				effectiveTz,
			)
		) {
			return false;
		}
		if (tactileFilters.query) {
			const q = tactileFilters.query.toLowerCase().trim();
			if (!(study.title || "").toLowerCase().includes(q) && !(study.toothCode || "").includes(q) && !(study.seriesDescription || "").toLowerCase().includes(q)) return false;
		}
		return true;
	});

	return { sortedStudies, filteredStudies };
}
