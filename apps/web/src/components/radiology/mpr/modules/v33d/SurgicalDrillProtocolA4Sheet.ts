import {
	V3_3D_ADVISORY_DISCLAIMER_RU,
	type MultiImplantBiomechanicsReport,
	type MultiImplantFixtureInput,
} from "@dental/shared/radiology";
import { DentePrintEngine, type DentePrintResult } from "../../../../print/DentePrintEngine";

export interface SurgicalDrillSheetParams {
	readonly clinicTitle?: string | undefined;
	readonly studyTitle: string;
	readonly sleeveSystem: string;
	readonly boneClass?: "D1" | "D2" | "D3" | "D4" | undefined;
	readonly implants: readonly MultiImplantFixtureInput[];
	readonly biomechanics: MultiImplantBiomechanicsReport;
	readonly passportReferenceId?: string | undefined;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function resolveAdaptiveDrillSequence(
	boneClass: "D1" | "D2" | "D3" | "D4" | undefined,
	diameterMm: number,
): string {
	if (!boneClass) return "Последовательность фрез уточняется после измерения плотности по КЛКТ";
	const finalD = Math.max(2.0, diameterMm - (boneClass === "D4" ? 0.6 : boneClass === "D3" ? 0.4 : 0.2));
	const base = `Пилот Ø2.0 → Промежут. Ø${Math.max(2.4, diameterMm - 1.0).toFixed(1)} → Финиш Ø${finalD.toFixed(1)}`;
	if (boneClass === "D1") return `${base} → Кортикальный метчик`;
	if (boneClass === "D4") return `${base} (недосверливание для первичной стабильности)`;
	return base;
}

export function buildSurgicalDrillProtocolA4Html(
	params: SurgicalDrillSheetParams,
): string {
	const boneClass = params.boneClass;
	const boneClassLabel = boneClass ?? "Не измерялся";
	const generatedDate = new Date().toLocaleDateString("ru-RU");

	const rowsHtml = params.implants
		.map((imp, idx) => {
			const assessed = params.biomechanics.implants[idx];
			const drillLen = assessed?.recommendedDrillLengthMm ?? imp.lengthMm + imp.sleeveOffsetMm;
			const muaAngle = assessed?.recommendedMuaAngleDeg ?? 0;
			const collarText =
				assessed?.recommendedMuaCollarMm != null
					? `${assessed.recommendedMuaCollarMm.toFixed(1)} мм`
					: "Определить клинически";
			const drillSeq = resolveAdaptiveDrillSequence(boneClass, imp.diameterMm);

			return `
				<tr>
					<td><strong>${imp.toothFdi}</strong></td>
					<td>${escapeHtml(imp.brand)} Ø${imp.diameterMm.toFixed(1)} × ${imp.lengthMm.toFixed(1)} мм</td>
					<td>Втулка Ø${imp.sleeveOuterDiameterMm.toFixed(1)} мм (вынос ${imp.sleeveOffsetMm.toFixed(1)} мм)</td>
					<td><strong>${drillLen.toFixed(1)} мм</strong></td>
					<td>${escapeHtml(drillSeq)}</td>
					<td>${muaAngle === 0 ? "Прямой 0°" : `${muaAngle}°`} · уступ ${escapeHtml(collarText)}</td>
				</tr>`;
		})
		.join("");

	return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<title>Протокол сверления по хирургическому шаблону</title>
<style>
	@page { size: A4 portrait; margin: 14mm; }
	body { font-family: Arial, sans-serif; color: #0f172a; font-size: 11px; line-height: 1.4; }
	h1 { font-size: 17px; margin: 0 0 4px; color: #0f766e; }
	.meta { color: #475569; margin-bottom: 12px; display: flex; justify-content: space-between; border-bottom: 1px solid #cbd5e1; padding-bottom: 8px; }
	.summary { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
	.card { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px; background: #f8fafc; }
	.card .lbl { font-size: 9px; color: #64748b; }
	.card .val { font-size: 13px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
	table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
	th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
	th { background: #f1f5f9; font-weight: 600; }
	.disclaimer { margin-top: 16px; padding: 8px 10px; border-left: 3px solid #0d9488; background: #f0fdfa; font-size: 10px; color: #134e4a; }
</style>
</head>
<body>
	<h1>Навигационный протокол сверления (DENTE-GUIDE-v1)</h1>
	<div class="meta">
		<div>Исследование: <strong>${escapeHtml(params.studyTitle)}</strong> · Система втулок: <strong>${escapeHtml(params.sleeveSystem)}</strong></div>
		<div>Дата формирования: ${escapeHtml(generatedDate)}${params.passportReferenceId ? ` · Паспорт: ${escapeHtml(params.passportReferenceId)}` : ""}</div>
	</div>

	<div class="summary">
		<div class="card"><div class="lbl">Тип кости (адаптация)</div><div class="val">${escapeHtml(boneClassLabel)}</div></div>
		<div class="card"><div class="lbl">Передне-заднее плечо опоры</div><div class="val">${params.biomechanics.apSpreadMm.toFixed(1)} мм</div></div>
		<div class="card"><div class="lbl">Консоль (Л / П)</div><div class="val">${params.biomechanics.cantileverLeftMm.toFixed(1)} / ${params.biomechanics.cantileverRightMm.toFixed(1)} мм</div></div>
		<div class="card"><div class="lbl">Мин. зазор втулок</div><div class="val">${params.biomechanics.minSleeveClearanceMm.toFixed(2)} мм</div></div>
	</div>

	<table>
		<thead>
			<tr>
				<th>Зуб</th>
				<th>Имплантат</th>
				<th>Параметры втулки</th>
				<th>Длина сверла со стопом</th>
				<th>Последовательность фрез</th>
				<th>Мультиюнит и десневой уступ</th>
			</tr>
		</thead>
		<tbody>
			${rowsHtml}
		</tbody>
	</table>

	<div class="disclaimer">${escapeHtml(V3_3D_ADVISORY_DISCLAIMER_RU)}</div>
</body>
</html>`;
}

export async function printSurgicalDrillProtocolA4(
	params: SurgicalDrillSheetParams,
): Promise<DentePrintResult> {
	const html = buildSurgicalDrillProtocolA4Html(params);
	return DentePrintEngine.printHtml(html, {
		title: "Протокол сверления по хирургическому шаблону",
		printDelayMs: 120,
	});
}
