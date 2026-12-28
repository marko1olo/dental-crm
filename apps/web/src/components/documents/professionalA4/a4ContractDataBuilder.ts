import type { A4DocumentContractData, GeneratedDocument } from "@dental/shared";
import { kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { getCurrentClinicTaxYear } from "../ndflXml/fnsNdflXmlPresets";
import type {
	buildA4ClinicRequisites,
	buildA4PatientRequisites,
} from "./a4ClinicPatientDefaults";

type ClinicReq = ReturnType<typeof buildA4ClinicRequisites>;
type PatientReq = ReturnType<typeof buildA4PatientRequisites>;

export function buildA4ContractData(
	cl: ClinicReq,
	pt: PatientReq,
	doctor: string,
	todayRu: string,
	customContractData?: Partial<A4DocumentContractData>,
	latestContractDoc?:
		| (Partial<GeneratedDocument> & {
				documentNumber?: string | null;
				amountRub?: number | null;
				totalAmountRub?: number | null;
				summary?: string | null;
				notes?: string | null;
		  })
		| null
		| undefined,
): A4DocumentContractData {
	const liveDocNum =
		typeof latestContractDoc?.documentNumber === "string"
			? latestContractDoc.documentNumber
			: undefined;
	const rawAmount =
		latestContractDoc?.amountRub ?? latestContractDoc?.totalAmountRub;
	const liveAmount =
		typeof rawAmount === "number" && rawAmount > 0 ? rawAmount : undefined;
	const isDemo = isDemoShowcaseMode();
	const demoServices: NonNullable<A4DocumentContractData["services"]> = [
		{
			code804n: "B01.065.001",
			name: "Прием врача-стоматолога первичный",
			toothOrArea: "Полость рта",
			quantity: 1,
			unitPriceRub: 2500,
			totalRub: 2500,
		},
		{
			code804n: "A16.07.002",
			name: "Восстановление зуба пломбой (кариес дентина)",
			toothOrArea: "16",
			quantity: 1,
			unitPriceRub: 9500,
			totalRub: 9500,
		},
		{
			code804n: "A16.07.051",
			name: "Профессиональная гигиена полости рта и зубов",
			toothOrArea: "11-48",
			quantity: 1,
			unitPriceRub: 6500,
			totalRub: 6500,
		},
	];
	const services =
		customContractData?.services === undefined
			? isDemo
				? demoServices
				: []
			: (customContractData.services ?? []);
	const servicesSumRub =
		services.length > 0
			? kopecksToRubles(
					services.reduce(
						(acc, item) =>
							acc +
							rublesToKopecks(
								Number.isFinite(item.totalRub) ? item.totalRub : 0,
							),
						0,
					),
				)
			: 0;
	const hasCustomServices = customContractData?.services !== undefined;
	const estimatedTotalRub =
		typeof customContractData?.estimatedTotalRub === "number" &&
		Number.isFinite(customContractData.estimatedTotalRub)
			? customContractData.estimatedTotalRub
			: liveAmount !== undefined
				? liveAmount
				: services.length > 0
					? servicesSumRub
					: isDemo && !hasCustomServices
						? 18500
						: 0;
	const clinicalReason =
		customContractData?.clinicalReason !== undefined
			? customContractData.clinicalReason
			: latestContractDoc?.summary ||
				latestContractDoc?.notes ||
				(isDemo
					? "Первичная консультация, санация кариеса 16 и профгигиена"
					: "");
	return {
		...customContractData,
		clinic: cl,
		patient: pt,
		contractNumber:
			customContractData?.contractNumber ||
			liveDocNum ||
			`Д-${getCurrentClinicTaxYear()}/${(pt.cardNumber ?? "").replace(/\D/g, "") || "____"}`,
		contractDate: customContractData?.contractDate || todayRu,
		estimatedTotalRub,
		services,
		clinicalReason,
		doctorFullName: customContractData?.doctorFullName ?? doctor,
	};
}
