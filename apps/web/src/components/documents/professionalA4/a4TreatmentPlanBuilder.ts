import type { A4DocumentTreatmentPlanData, GeneratedDocument } from "@dental/shared";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import type {
	buildA4ClinicRequisites,
	buildA4PatientRequisites,
} from "./a4ClinicPatientDefaults";

type ClinicReq = ReturnType<typeof buildA4ClinicRequisites>;
type PatientReq = ReturnType<typeof buildA4PatientRequisites>;

export function buildA4TreatmentPlanData(
	cl: ClinicReq,
	pt: PatientReq,
	doctor: string,
	todayRu: string,
	customTreatmentPlanData?: Partial<A4DocumentTreatmentPlanData>,
	latestPlanDoc?:
		| (Partial<GeneratedDocument> & {
				summary?: string | null;
				notes?: string | null;
		  })
		| null
		| undefined,
): A4DocumentTreatmentPlanData {
	const livePlanSummary = latestPlanDoc?.summary || latestPlanDoc?.notes;
	const isDemo = isDemoShowcaseMode();
	const demoStages: A4DocumentTreatmentPlanData["stages"] = [
		{
			stageNumber: 1,
			stageName: "Этап I. Неотложная терапия и санация очагов инфекции",
			stageTiming: "1–3 дня",
			plannedServices: [
				{
					name: "Консультация стоматолога-терапевта, фотопротокол и рентген-диагностика",
					toothOrArea: "Полость рта",
					timing: "1-й визит",
					priceRub: 2500,
				},
				{
					name: "Лечение кариеса дентина зуба 16 со световой реставрацией",
					toothOrArea: "16",
					timing: "1-й визит",
					priceRub: 9000,
				},
			],
			stageTotalRub: 11500,
		},
		{
			stageNumber: 2,
			stageName:
				"Этап II. Профессиональная гигиена и пародонтологическая подготовка",
			stageTiming: "через 5–7 дней",
			plannedServices: [
				{
					name: "Снятие наддесневых и поддесневых зубных отложений ультразвуком и воздушно-абразивная обработка",
					toothOrArea: "11-48",
					timing: "2-й визит",
					priceRub: 6500,
				},
			],
			stageTotalRub: 6500,
		},
		{
			stageNumber: 3,
			stageName: "Этап III. Ортопедическая реабилитация",
			stageTiming: "2–3 недели",
			plannedServices: [
				{
					name: "Препарирование и установка цельнокерамической коронки из дисиликата лития",
					toothOrArea: "24",
					timing: "3-й и 4-й визит",
					priceRub: 28000,
				},
			],
			stageTotalRub: 28000,
		},
	];
	const stages =
		customTreatmentPlanData?.stages !== undefined
			? customTreatmentPlanData.stages
			: isDemo
				? demoStages
				: [];
	const computedWithoutDiscountRub =
		stages.length > 0
			? kopecksToRubles(
					stages.reduce(
						(acc, st) =>
							acc +
							rublesToKopecks(
								Number.isFinite(st.stageTotalRub) ? st.stageTotalRub : 0,
							),
						0,
					),
				)
			: 0;
	const hasCustomStages = customTreatmentPlanData?.stages !== undefined;
	const totalCostWithoutDiscountRub =
		typeof customTreatmentPlanData?.totalCostWithoutDiscountRub === "number" &&
		Number.isFinite(customTreatmentPlanData.totalCostWithoutDiscountRub)
			? customTreatmentPlanData.totalCostWithoutDiscountRub
			: hasCustomStages
				? computedWithoutDiscountRub
				: isDemo
					? 46000
					: 0;
	const discountRub =
		typeof customTreatmentPlanData?.discountRub === "number" &&
		Number.isFinite(customTreatmentPlanData.discountRub)
			? customTreatmentPlanData.discountRub
			: isDemo && !hasCustomStages
				? 2000
				: 0;
	const totalCostWithDiscountRub =
		typeof customTreatmentPlanData?.totalCostWithDiscountRub === "number" &&
		Number.isFinite(customTreatmentPlanData.totalCostWithDiscountRub)
			? customTreatmentPlanData.totalCostWithDiscountRub
			: totalCostWithoutDiscountRub > 0
				? kopecksToRubles(
						Math.max(
							0,
							rublesToKopecks(totalCostWithoutDiscountRub) -
								rublesToKopecks(discountRub),
						),
					)
				: 0;
	const diagnosisSummary =
		customTreatmentPlanData?.diagnosisSummary !== undefined
			? customTreatmentPlanData.diagnosisSummary
			: livePlanSummary ||
				(isDemo
					? "K02.1 Кариес дентина 16 зуба, K05.1 Хронический гингивит, дефект коронки 24 зуба"
					: "");
	const approvedVariantName =
		customTreatmentPlanData?.approvedVariantName !== undefined
			? customTreatmentPlanData.approvedVariantName
			: isDemo && !hasCustomStages
				? "Вариант «Оптимальный» (Биологическая санация + прессованная керамика)"
				: "";
	return {
		...customTreatmentPlanData,
		clinic: cl,
		patient: pt,
		planDate: customTreatmentPlanData?.planDate || todayRu,
		doctorFullName: customTreatmentPlanData?.doctorFullName ?? doctor,
		diagnosisSummary,
		stages,
		totalCostWithoutDiscountRub,
		discountRub,
		totalCostWithDiscountRub,
		approvedVariantName,
	};
}
