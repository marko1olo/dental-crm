import React from "react";
import { getToothStateLabelRu } from "../../odontogram/chart/types/toothStateLabels";

const upperTeeth = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const lowerTeeth = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

const COMPACT_FORMULA_CODE_MAP: Readonly<Record<string, string>> = {
	caries: "C",
	pulpitis: "P",
	periodontitis: "Pt",
	root: "R",
	filled: "П",
	done: "П",
	crown: "К",
	planned_crown: "К",
	temporary_crown: "К",
	implant: "И",
	planned_implant: "И",
	missing: "O",
	extracted: "O",
	healthy: "—",
	norm: "—",
	normal: "—",
	intact: "—",
};

function formatToothFormulaCellRu(rawState: string | undefined, fallback: string): string {
	const candidate = (rawState ?? "").trim() || fallback.trim();
	if (!candidate || candidate === "—") return "—";
	const lower = candidate.toLowerCase();
	const compact = COMPACT_FORMULA_CODE_MAP[lower];
	if (compact) return compact;
	if (/[А-Яа-яЁё]/.test(candidate)) return candidate;
	return getToothStateLabelRu(candidate);
}

function resolveToothFormulaTitleRu(rawState: string | undefined, fallback: string): string {
	const candidate = (rawState ?? "").trim() || fallback.trim();
	if (!candidate || candidate === "—") return "интактный";
	const lower = candidate.toLowerCase();
	if (lower === "norm" || lower === "normal" || lower === "intact") return "интактный";
	if (/[А-Яа-яЁё]/.test(candidate)) return candidate;
	return getToothStateLabelRu(candidate);
}

export function DentalFormulaRowTable({
	formulaMap,
	headerBg = "#eeeeee",
	defaultState = "—",
}: {
	formulaMap?: Record<number, { state?: string }> | undefined;
	headerBg?: string;
	defaultState?: string;
}): React.JSX.Element {
	return (
		<div className="print-paper-sheet" style={{ boxShadow: "none", margin: 0, padding: 0 }}>
		<table
			className="a4-table"
			style={{ fontSize: "7.5pt", textAlign: "center", margin: "2px 0 6px" }}
		>
			<tbody>
				<tr>
					<td colSpan={8} style={{ background: headerBg, fontWeight: "bold" }}>
						Верхняя челюсть справа
					</td>
					<td colSpan={8} style={{ background: headerBg, fontWeight: "bold" }}>
						Верхняя челюсть слева
					</td>
				</tr>
				<tr style={{ background: "#f7f7f7", fontWeight: "bold" }}>
					{upperTeeth.map((t) => (
						<td key={t} style={{ width: "22px" }}>
							{t}
						</td>
					))}
				</tr>
				<tr>
					{upperTeeth.map((t) => (
						<td
							key={t}
							style={{ width: "22px" }}
							title={resolveToothFormulaTitleRu(formulaMap?.[t]?.state, defaultState)}
						>
							{formatToothFormulaCellRu(formulaMap?.[t]?.state, defaultState)}
						</td>
					))}
				</tr>
				<tr>
					<td colSpan={16} style={{ height: "2px", padding: 0, background: "#000000" }} />
				</tr>
				<tr>
					{lowerTeeth.map((t) => (
						<td
							key={t}
							style={{ width: "22px" }}
							title={resolveToothFormulaTitleRu(formulaMap?.[t]?.state, defaultState)}
						>
							{formatToothFormulaCellRu(formulaMap?.[t]?.state, defaultState)}
						</td>
					))}
				</tr>
				<tr style={{ background: "#f7f7f7", fontWeight: "bold" }}>
					{lowerTeeth.map((t) => (
						<td key={t} style={{ width: "22px" }}>
							{t}
						</td>
					))}
				</tr>
				<tr>
					<td colSpan={8} style={{ background: headerBg, fontWeight: "bold" }}>
						Нижняя челюсть справа
					</td>
					<td colSpan={8} style={{ background: headerBg, fontWeight: "bold" }}>
						Нижняя челюсть слева
					</td>
				</tr>
			</tbody>
		</table>
		</div>
	);
}
