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

/** Расчет индекса гигиены Грина-Вермиллиона (OHI-S) — веб-сигнатура по массивам оценок (null при пустом входе) */
export function calculateOhiSScore(debrisScores: number[], calculusScores: number[]): {
	debrisScore: number | null;
	calculusScore: number | null;
	totalScore: number | null;
	ratingText: string;
	clinicalEvaluation: "good" | "satisfactory" | "unsatisfactory" | "poor" | "unmeasured";
} {
	const validDebris = debrisScores.filter((v) => typeof v === "number" && Number.isFinite(v));
	const validCalculus = calculusScores.filter((v) => typeof v === "number" && Number.isFinite(v));
	if (validDebris.length === 0 && validCalculus.length === 0) {
		return {
			debrisScore: null,
			calculusScore: null,
			totalScore: null,
			ratingText: "OHI-S: не измерено",
			clinicalEvaluation: "unmeasured",
		};
	}

	const avgDebris = validDebris.length > 0 ? validDebris.reduce((a, b) => a + b, 0) / validDebris.length : 0;
	const avgCalculus = validCalculus.length > 0 ? validCalculus.reduce((a, b) => a + b, 0) / validCalculus.length : 0;
	const total = Number((avgDebris + avgCalculus).toFixed(2));
	const roundedDebris = Number(avgDebris.toFixed(2));
	const roundedCalculus = Number(avgCalculus.toFixed(2));

	// Пороги синхронизированы с @dental/shared (hygieneOhis.ts): <=0.6 / <=1.2 / <=3.0 / >3.0
	if (total <= 0.6) return { debrisScore: roundedDebris, calculusScore: roundedCalculus, totalScore: total, ratingText: `OHI-S = ${total} (Хороший уровень гигиены)`, clinicalEvaluation: "good" };
	if (total <= 1.2) return { debrisScore: roundedDebris, calculusScore: roundedCalculus, totalScore: total, ratingText: `OHI-S = ${total} (Удовлетворительный уровень гигиены)`, clinicalEvaluation: "satisfactory" };
	if (total <= 3.0) return { debrisScore: roundedDebris, calculusScore: roundedCalculus, totalScore: total, ratingText: `OHI-S = ${total} (Неудовлетворительный уровень гигиены)`, clinicalEvaluation: "unsatisfactory" };
	return { debrisScore: roundedDebris, calculusScore: roundedCalculus, totalScore: total, ratingText: `OHI-S = ${total} (Плохой уровень гигиены)`, clinicalEvaluation: "poor" };
}
