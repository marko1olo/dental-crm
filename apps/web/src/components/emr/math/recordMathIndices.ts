/**
 * apps/web/src/components/emr/math/recordMathIndices.ts
 *
 * Shim (перенос D3 / S21-1): индексы печатной цепи ЭМК 043/у (КПУ/DMFT, CPITN)
 * переехали в packages/shared/src/emr/recordPrint/recordMathIndices.ts.
 *
 * calculateOhiSScore здесь ОСТАЁТСЯ локальным: это не часть печатной цепи, а
 * веб-хелпер с сигнатурой (debrisScores[], calculusScores[]), не совместимой с
 * доменной calculateOhiSScore(teethMap) из @dental/shared (perio/hygieneOhis) —
 * переэкспорт той под тем же именем ломал бы потребителей и менял поведение.
 */
export { calculateDmftIndex, calculateCpitnIndex } from "@dental/shared";

/** Расчет индекса гигиены Грина-Вермиллиона (OHI-S) — веб-сигнатура по массивам оценок */
export function calculateOhiSScore(debrisScores: number[], calculusScores: number[]): {
	debrisScore: number;
	calculusScore: number;
	totalScore: number;
	ratingText: string;
	clinicalEvaluation: "good" | "satisfactory" | "unsatisfactory" | "poor";
} {
	const avgDebris = debrisScores.length > 0 ? debrisScores.reduce((a, b) => a + b, 0) / debrisScores.length : 0;
	const avgCalculus = calculusScores.length > 0 ? calculusScores.reduce((a, b) => a + b, 0) / calculusScores.length : 0;
	const total = Number((avgDebris + avgCalculus).toFixed(2));

	if (total <= 0.6) return { debrisScore: Number(avgDebris.toFixed(2)), calculusScore: Number(avgCalculus.toFixed(2)), totalScore: total, ratingText: `OHI-S = ${total} (Хороший уровень гигиены)`, clinicalEvaluation: "good" };
	if (total <= 1.6) return { debrisScore: Number(avgDebris.toFixed(2)), calculusScore: Number(avgCalculus.toFixed(2)), totalScore: total, ratingText: `OHI-S = ${total} (Удовлетворительный уровень гигиены)`, clinicalEvaluation: "satisfactory" };
	if (total <= 2.5) return { debrisScore: Number(avgDebris.toFixed(2)), calculusScore: Number(avgCalculus.toFixed(2)), totalScore: total, ratingText: `OHI-S = ${total} (Неудовлетворительный уровень гигиены)`, clinicalEvaluation: "unsatisfactory" };
	return { debrisScore: Number(avgDebris.toFixed(2)), calculusScore: Number(avgCalculus.toFixed(2)), totalScore: total, ratingText: `OHI-S = ${total} (Плохой уровень гигиены)`, clinicalEvaluation: "poor" };
}
