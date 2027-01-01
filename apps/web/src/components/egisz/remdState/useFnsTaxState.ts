/**
 * useFnsTaxState.ts — Sub-hook managing FNS Tax Deduction (КНД 1151156) payload.
 * Mandate 8b compliant (<= 120 lines).
 */

import { useMemo, useState } from "react";
import { parseRublesToKopecks } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import {
	type EgiszClinicInfo,
	type EgiszDoctorInfo,
	type FnsTaxCertificatePayload,
	type FnsTaxPaymentItem,
	type GostSignatureInfo,
	validateRussianInn,
	validateRussianOgrn,
	validateRussianSnils,
} from "../egiszRemdEngine";
import type { FnsTaxPreflightReport, EgiszPreflightCheckResult } from "../engine/engineTypes";

export function useFnsTaxState(
	initialFnsPayload: Partial<FnsTaxCertificatePayload> | undefined,
	clinic: EgiszClinicInfo,
	doctor: EgiszDoctorInfo,
	doctorSig?: GostSignatureInfo,
	moSig?: GostSignatureInfo,
	clinicTimezone?: string | null,
) {
	const candidateTz = clinicTimezone?.trim();
	const resolvedTz = candidateTz && isValidIanaTimeZone(candidateTz) ? candidateTz : DEFAULT_CLINIC_TIMEZONE;
	const currentClinicYear = Number.parseInt(getClinicTodayYmd(resolvedTz).slice(0, 4), 10);
	const [taxDocNumber, setTaxDocNumber] = useState<string>(initialFnsPayload?.documentNumber || "");
	const [taxYear, setTaxYear] = useState<number>(initialFnsPayload?.taxYear || currentClinicYear);
	const [taxpayerName, setTaxpayerName] = useState<string>(initialFnsPayload?.taxpayer?.fullName || "");
	const [taxpayerInn, setTaxpayerInn] = useState<string>(initialFnsPayload?.taxpayer?.inn || "");
	const [taxpayerSnils, setTaxpayerSnils] = useState<string>(initialFnsPayload?.taxpayer?.snils || "");
	const [taxpayerBirthDate] = useState<string>(initialFnsPayload?.taxpayer?.birthDate || "");
	const [taxpayerPassport] = useState<string>(initialFnsPayload?.taxpayer?.docSeriesNumber || "");
	const [taxpayerDocTypeCode, setTaxpayerDocTypeCode] = useState<string>(initialFnsPayload?.taxpayer?.docTypeCode?.trim() || "");
	const [taxPatientName, setTaxPatientName] = useState<string>(initialFnsPayload?.patient?.fullName || "");
	const [taxPatientSnils, setTaxPatientSnils] = useState<string>(initialFnsPayload?.patient?.snils || "");
	const [taxRelCode, setTaxRelCode] = useState<"1" | "2" | "3" | "4">(initialFnsPayload?.patient?.relationshipCode || "1");
	const [taxPayments, setTaxPayments] = useState<readonly FnsTaxPaymentItem[]>(initialFnsPayload?.payments || []);
	const [taxSignerName, setTaxSignerName] = useState<string>(initialFnsPayload?.signer?.fullName || "");
	const [taxSignerPos] = useState<string>(initialFnsPayload?.signer?.position || "");

	const resolvedClinicTaxOfficeCode =
		initialFnsPayload?.clinic?.taxOfficeCode?.trim() ||
		clinic.clinicTaxOfficeCode?.trim() ||
		undefined;
	const fnsPayload: FnsTaxCertificatePayload = useMemo(() => {
		const explicitOrInferredDocType = (() => {
			const explicit = taxpayerDocTypeCode.trim();
			if (explicit) return explicit;
			const rawDoc = taxpayerPassport.trim();
			if (!rawDoc) return undefined;
			const lower = rawDoc.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
			if (/(?:паспорт\s+иностран|иностранн\p{L}*\s+паспорт|зарубежн\p{L}*\s+паспорт|foreign\s+passport)/iu.test(lower)) return "10";
			if (/(?:вид\s+на\s+жительство|(?<![\p{L}\d])внж(?![\p{L}\d]))/iu.test(lower)) return "12";
			if (/(?:свидетельств\p{L}*\s+о\s+рождени)/iu.test(lower)) return "03";
			if (/(?:военн\p{L}*\s+билет)/iu.test(lower)) return "07";
			if (/(?:временн\p{L}*\s+удостоверени)/iu.test(lower)) return "14";
			// Accepts 10-digit RU passport without spaces per validateRussianPassport in packages/shared/src/finance/tax/validators.ts.
			if (/(?:паспорт\s+(?:гражданина\s+)?(?:рф|росси)|^паспорт\s+\d{2}\s*\d{2}\s*\d{6}(?:\D|$)|^\d{2}\s*\d{2}\s*\d{6}$)/iu.test(lower)) return "21";
			return undefined;
		})();
		return {
			documentNumber: taxDocNumber, documentDate: new Date().toISOString(), taxYear,
			clinic: {
				name: clinic.clinicName,
				inn: clinic.clinicInn,
				kpp: clinic.clinicKpp,
				ogrn: clinic.clinicOgrn,
				...(resolvedClinicTaxOfficeCode ? { taxOfficeCode: resolvedClinicTaxOfficeCode } : {}),
				phone: clinic.clinicPhone,
				email: clinic.clinicEmail,
			},
			taxpayer: {
				fullName: taxpayerName,
				inn: taxpayerInn,
				snils: taxpayerSnils,
				birthDate: taxpayerBirthDate,
				...(explicitOrInferredDocType ? { docTypeCode: explicitOrInferredDocType } : {}),
				docSeriesNumber: taxpayerPassport,
			},
			patient: {
				fullName: taxPatientName, snils: taxPatientSnils, relationshipCode: taxRelCode,
				relationshipName: taxRelCode === "1" ? "Сам налогоплательщик" : taxRelCode === "2" ? "Супруг (супруга)" : taxRelCode === "3" ? "Родитель" : "Ребенок / Подопечный",
			},
			payments: taxPayments, signer: { fullName: taxSignerName, position: taxSignerPos, snils: clinic.chiefDoctorSnils || doctor.doctorSnils },
			doctorSignature: doctorSig, moSignature: moSig,
		};
	}, [taxDocNumber, taxYear, clinic, resolvedClinicTaxOfficeCode, doctor, taxpayerName, taxpayerInn, taxpayerSnils, taxpayerBirthDate, taxpayerDocTypeCode, taxpayerPassport, taxPatientName, taxPatientSnils, taxRelCode, taxPayments, taxSignerName, taxSignerPos, doctorSig, moSig]);

	const fnsPreflightReport: FnsTaxPreflightReport = useMemo(() => {
		const checks: EgiszPreflightCheckResult[] = [];
		const innOk = validateRussianInn(fnsPayload.clinic.inn || "");
		checks.push({
			id: "fns_mo_inn", category: "clinic", title: "ИНН медицинской организации",
			status: innOk ? "passed" : "failed", details: innOk ? `ИНН проверен: ${fnsPayload.clinic.inn}` : `Некорректный ИНН: "${fnsPayload.clinic.inn}"`,
		});
		const ogrnOk = validateRussianOgrn(fnsPayload.clinic.ogrn || "");
		checks.push({
			id: "fns_mo_ogrn", category: "clinic", title: "ОГРН организации",
			status: ogrnOk ? "passed" : "failed", details: ogrnOk ? `ОГРН проверен: ${fnsPayload.clinic.ogrn}` : `Некорректный ОГРН: "${fnsPayload.clinic.ogrn}"`,
		});
		const tpInnOk = Boolean(fnsPayload.taxpayer.inn && validateRussianInn(fnsPayload.taxpayer.inn));
		const tpSnilsOk = Boolean(fnsPayload.taxpayer.snils && validateRussianSnils(fnsPayload.taxpayer.snils).isValid);
		checks.push({
			id: "fns_tp_ident", category: "taxpayer", title: "Идентификатор налогоплательщика (ИНН/СНИЛС)",
			status: tpInnOk || tpSnilsOk ? "passed" : "failed",
			details: tpInnOk ? `ИНН проверен: ${fnsPayload.taxpayer.inn}` : tpSnilsOk ? `СНИЛС проверен: ${fnsPayload.taxpayer.snils}` : "Требуется ИНН или СНИЛС налогоплательщика",
		});
		const failedCount = checks.filter((c) => c.status === "failed").length;
		const passedCount = checks.filter((c) => c.status === "passed").length;
		const totalChecks = checks.length;
		return {
			isValid: failedCount === 0,
			totalChecks,
			passedCount,
			failedCount,
			warningCount: 0,
			scorePercent: Math.round((passedCount / (totalChecks || 1)) * 100),
			checks,
		};
	}, [fnsPayload]);
	const handleAddTaxPayment = () => setTaxPayments((prev) => [...prev, { id: `PAY-${Date.now()}`, date: getClinicTodayYmd(resolvedTz), serviceCode: "1", serviceDescription: "", amountKopecks: 0 }]);
	const handleRemoveTaxPayment = (index: number) => setTaxPayments((prev) => prev.filter((_, i) => i !== index));
	const handleUpdateTaxPaymentAmount = (index: number, rublesStr: string) => {
		const kops = parseRublesToKopecks(rublesStr);
		setTaxPayments((prev) => prev.map((p, i) => (i === index ? { ...p, amountKopecks: kops } : p)));
	};

	return {
		taxDocNumber, setTaxDocNumber, taxYear, setTaxYear, taxpayerName, setTaxpayerName, taxpayerInn, setTaxpayerInn,
		taxpayerSnils, setTaxpayerSnils, taxpayerBirthDate, taxpayerDocTypeCode, setTaxpayerDocTypeCode, taxpayerPassport, taxPatientName, setTaxPatientName,
		taxPatientSnils, setTaxPatientSnils, taxRelCode, setTaxRelCode, taxPayments, setTaxPayments, taxSignerName,
		setTaxSignerName, taxSignerPos, fnsPayload, fnsPreflightReport, handleAddTaxPayment, handleRemoveTaxPayment,
		handleUpdateTaxPaymentAmount,
	};
}
