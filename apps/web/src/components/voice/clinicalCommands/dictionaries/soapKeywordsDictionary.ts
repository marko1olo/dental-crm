/**
 * soapKeywordsDictionary.ts — Клинический словарь маркеров SOAP-дневника приёма.
 */

import type { SoapAggregatedNote, SoapSectionType } from "../types";

export const SOAP_MARKERS: Record<SoapSectionType, string[]> = {
	subjective: [
		"жалобы:",
		"жалобы пациента:",
		"жалобы",
		"жалуется на",
		"со слов пациента:",
		"пациент отмечает:",
		"анамнез заболевания:",
		"анамнез:",
	],
	objective: [
		"объективно:",
		"при осмотре:",
		"данные осмотра:",
		"статус локалис:",
		"status localis:",
		"объективные данные:",
		"в полости рта:",
		"объективно",
		"при осмотре",
	],
	assessment: [
		"диагноз:",
		"предварительный диагноз:",
		"клинический диагноз:",
		"основное заболевание:",
		"диагноз",
	],
	plan: [
		"лечение:",
		"план лечения:",
		"проведено лечение:",
		"ход лечения:",
		"протокол лечения:",
		"протокол:",
		"манипуляции:",
		"лечение",
	],
	recommendations: [
		"рекомендации:",
		"назначения:",
		"рекомендовано:",
		"пациенту назначено:",
		"советы врача:",
		"рекомендации",
		"назначения",
	],
};

interface FoundSpan {
	section: SoapSectionType;
	index: number;
	markerLength: number;
}

const SOAP_MARKER_ENTRIES: ReadonlyArray<readonly [SoapSectionType, readonly string[]]> = [
	["subjective", SOAP_MARKERS.subjective],
	["objective", SOAP_MARKERS.objective],
	["assessment", SOAP_MARKERS.assessment],
	["plan", SOAP_MARKERS.plan],
	["recommendations", SOAP_MARKERS.recommendations],
];

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
const CLAUSE_BOUNDARY_RE = /[.!?\n;,]/;

function isValidMarkerBoundary(text: string, start: number, end: number, marker: string): boolean {
	const prev = start > 0 ? (text[start - 1] ?? "") : "";
	const next = end < text.length ? (text[end] ?? "") : "";
	if (WORD_CHAR_RE.test(prev)) {
		return false;
	}
	if (marker.endsWith(":")) {
		return true;
	}
	if (WORD_CHAR_RE.test(next)) {
		return false;
	}
	// Bare markers without ":" must start at beginning of text or after clause punctuation
	// to avoid splitting prose such as "проведено лечение зуба 36".
	let back = start - 1;
	while (back >= 0 && /\s/.test(text[back] ?? "")) {
		back -= 1;
	}
	return back < 0 || CLAUSE_BOUNDARY_RE.test(text[back] ?? "");
}

export function extractSoapSections(text: string): SoapAggregatedNote {
	const result: SoapAggregatedNote = {};
	if (!text) return result;

	const norm = text.trim();
	const allMarkersWithKeys: Array<{ section: SoapSectionType; marker: string }> = [];
	for (const [section, markers] of SOAP_MARKER_ENTRIES) {
		for (const marker of markers) {
			allMarkersWithKeys.push({ section, marker });
		}
	}
	allMarkersWithKeys.sort((a, b) => b.marker.length - a.marker.length);

	const foundSpans: FoundSpan[] = [];
	const lower = norm.toLowerCase().replace(/ё/g, "е");

	for (const { section, marker } of allMarkersWithKeys) {
		const normMarker = marker.replace(/ё/g, "е");
		let pos = lower.indexOf(normMarker);
		while (pos !== -1) {
			const end = pos + normMarker.length;
			const overlaps = foundSpans.some(
				(s) => pos >= s.index && pos < s.index + s.markerLength,
			);
			if (!overlaps && isValidMarkerBoundary(lower, pos, end, normMarker)) {
				foundSpans.push({ section, index: pos, markerLength: normMarker.length });
			}
			pos = lower.indexOf(normMarker, pos + 1);
		}
	}

	foundSpans.sort((a, b) => a.index - b.index);

	for (let i = 0; i < foundSpans.length; i++) {
		const current = foundSpans[i];
		if (!current) continue;
		const start = current.index + current.markerLength;
		const next = foundSpans[i + 1];
		const end = next ? next.index : norm.length;

		let content = norm
			.slice(start, end)
			.trim()
			.replace(/^[:\-–—\s]+/, "")
			.replace(/[.\s]+$/, "")
			.trim();

		if (content) {
			const existing = result[current.section];
			result[current.section] = existing ? `${existing}; ${content}` : content;
		}
	}

	return result;
}
