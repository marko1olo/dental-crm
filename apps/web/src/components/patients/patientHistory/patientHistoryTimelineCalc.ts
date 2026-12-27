import {
	kopecksToRubles,
	parseStrictRublesToKopecks,
	sumKopecks,
	toExactKopecks,
	type Kopecks,
} from "@dental/shared";
import {
	type ClinicalSpecialty,
	type ClinicalVisitItem,
	type HistoryTimelineGroup,
	type PatientHistoryFinancialSummaryData,
} from "./types";

function readVisitAmountKopecks(visit: ClinicalVisitItem): Kopecks {
	const rawKop = Reflect.get(visit, "amountKopecks");
	if (typeof rawKop === "bigint") {
		return toExactKopecks(rawKop);
	}
	if (typeof rawKop === "number" && Number.isSafeInteger(rawKop)) {
		return toExactKopecks(rawKop);
	}
	if (typeof rawKop === "string" && /^-?\d+$/.test(rawKop.trim())) {
		const parsed = Number(rawKop.trim());
		if (Number.isSafeInteger(parsed)) {
			return toExactKopecks(parsed);
		}
	}
	return parseStrictRublesToKopecks(visit.amountRub) ?? toExactKopecks(0);
}

export function filterVisits(
	visits: ClinicalVisitItem[],
	selectedSpecialty: ClinicalSpecialty,
	searchQuery: string,
): ClinicalVisitItem[] {
	const query = searchQuery.trim().toLowerCase();
	return visits.filter((item) => {
		if (selectedSpecialty !== "all" && item.specialty !== selectedSpecialty) {
			return false;
		}

		if (query) {
			const toothMatches = item.toothNumber
				? String(item.toothNumber).toLowerCase().includes(query)
				: false;
			const diagnosisCodeMatches = item.diagnosisCode.toLowerCase().includes(query);
			const diagnosisTitleMatches = item.diagnosisTitle.toLowerCase().includes(query);
			const doctorMatches = item.doctorName.toLowerCase().includes(query);
			const protocolMatches = (item.treatmentProtocol || "").toLowerCase().includes(query);
			const complaintsMatches = (item.complaints || "").toLowerCase().includes(query);

			if (
				!toothMatches &&
				!diagnosisCodeMatches &&
				!diagnosisTitleMatches &&
				!doctorMatches &&
				!protocolMatches &&
				!complaintsMatches
			) {
				return false;
			}
		}

		return true;
	});
}

export function groupVisitsByMonth(visits: ClinicalVisitItem[]): HistoryTimelineGroup[] {
	const groups: HistoryTimelineGroup[] = [];
	const groupMap = new Map<string, { group: HistoryTimelineGroup; totalKopecks: Kopecks[] }>();

	for (const visit of visits) {
		const key = `${visit.year}-${String(visit.monthNumber).padStart(2, "0")}`;
		let entry = groupMap.get(key);
		if (!entry) {
			const group: HistoryTimelineGroup = {
				monthKey: key,
				monthNameRu: visit.monthNameRu,
				year: visit.year,
				monthNumber: visit.monthNumber,
				totalAmountRub: 0,
				items: [],
			};
			entry = { group, totalKopecks: [] };
			groupMap.set(key, entry);
			groups.push(group);
		}
		entry.group.items.push(visit);
		entry.totalKopecks.push(readVisitAmountKopecks(visit));
	}

	for (const entry of groupMap.values()) {
		entry.group.totalAmountRub = kopecksToRubles(sumKopecks(entry.totalKopecks));
	}

	groups.sort((a, b) => {
		if (a.year !== b.year) return b.year - a.year;
		return b.monthNumber - a.monthNumber;
	});

	return groups;
}

export function calculateHistoryFinancialSummary(visits: ClinicalVisitItem[]): PatientHistoryFinancialSummaryData {
	const billedKopecks: Kopecks[] = [];
	const paidKopecks: Kopecks[] = [];
	const pendingKopecks: Kopecks[] = [];
	let warrantiesCount = 0;

	for (const v of visits) {
		const amountKop = readVisitAmountKopecks(v);
		billedKopecks.push(amountKop);
		if (v.isPaid) {
			paidKopecks.push(amountKop);
		} else {
			pendingKopecks.push(amountKop);
		}
		if (v.warrantyStatus === "active") {
			warrantiesCount++;
		}
	}

	return {
		totalBilledRub: kopecksToRubles(sumKopecks(billedKopecks)),
		totalPaidRub: kopecksToRubles(sumKopecks(paidKopecks)),
		totalPendingRub: kopecksToRubles(sumKopecks(pendingKopecks)),
		visitsCount: visits.length,
		warrantiesCount,
	};
}
