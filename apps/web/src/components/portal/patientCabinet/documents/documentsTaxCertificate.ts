import {
	formatShortEntityCode,
	generateFnsNdflPrintHtml,
	type FnsFiscalReceiptItem,
	type FnsTaxPayload,
} from "@dental/shared";
import { DEMO_CLINIC_LEGAL_REQUISITES, isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import {
	downloadPortalTaxCertificatePdfApi,
	fetchPortalTaxCertificateHtmlApi,
} from "../../../../services/portalApi.js";
import type { PatientPersonalCabinetData } from "../patientCabinetEngine.js";
import {
	formatDateIsoInTimeZone,
	getClinicWallClockParts,
} from "@dental/shared/time/clinicTime";
import {
	getPortalClinicYear,
	resolvePortalClinicTimeZone,
} from "../engine/patientCabinetFormatters.js";
import { downloadHtmlFile } from "./documentsDownloadUtils.js";

function resolveTaxPaymentDateIso(
	paidAtIso: string,
	clinicTimeZone: string,
): { year: number; dateIso: string } | null {
	const trimmed = paidAtIso.trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
		const year = Number.parseInt(trimmed.slice(0, 4), 10);
		return Number.isFinite(year) ? { year, dateIso: trimmed } : null;
	}
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	const parts = getClinicWallClockParts(parsed, clinicTimeZone);
	return {
		year: parts.year,
		dateIso: formatDateIsoInTimeZone(parsed, clinicTimeZone),
	};
}

export function generatePatientTaxCertificate1151156(
	data: PatientPersonalCabinetData,
	taxYear = getPortalClinicYear(data.clinicInfo?.timezone),
): string {
	const isDemo = isDemoShowcaseMode();
	const clinicTimeZone = resolvePortalClinicTimeZone(data.clinicInfo?.timezone);
	const nameParts = data.fullName.trim().split(/\s+/).filter(Boolean);
	const family = nameParts[0] || "";
	const given = nameParts[1] || "";
	const patronymic = nameParts.slice(2).join(" ") || undefined;

	const paidInvoices = data.invoices.filter((inv) => {
		if (inv.status !== "paid") return false;
		if (taxYear) {
			if (!inv.paidAtIso) return false;
			const resolved = resolveTaxPaymentDateIso(inv.paidAtIso, clinicTimeZone);
			return resolved !== null && resolved.year === taxYear;
		}
		return true;
	});

	const receipts: FnsFiscalReceiptItem[] = [];
	for (const inv of paidInvoices) {
		const resolvedPaid = inv.paidAtIso
			? resolveTaxPaymentDateIso(inv.paidAtIso, clinicTimeZone)
			: null;
		const receiptDate = resolvedPaid ? resolvedPaid.dateIso : inv.issueDateIso;
		for (const [i, item] of inv.items.entries()) {
			const isExpensive =
				item.code.startsWith("A16.07.054") ||
				item.titleRu.toLowerCase().includes("имплант") ||
				item.titleRu.toLowerCase().includes("синус") ||
				item.titleRu.toLowerCase().includes("костн");

			receipts.push({
				id: `rec-${inv.id}-${i}`,
				receiptNumber: inv.fiscalReceiptNumber || `ФД-${inv.invoiceNumber}`,
				fiscalDocumentNumber: inv.fiscalReceiptNumber?.replace(/\D/g, "") || undefined,
				receiptDate,
				serviceName: `${item.titleRu}${item.toothFdi ? ` (зуб №${item.toothFdi})` : ""}`,
				deductionCode: isExpensive ? "2" : "1",
				amountRub: item.totalRub,
			});
		}
	}

	const clinicName =
		data.clinicInfo?.legalName ||
		data.clinicInfo?.nameRu ||
		(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicFullName : "");
	const clinicInn =
		data.clinicInfo?.inn || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicInn : "");
	const clinicKpp =
		data.clinicInfo?.kpp || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicKpp : "");
	const clinicOgrn =
		data.clinicInfo?.ogrn || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicOgrn : "");
	const clinicLicense =
		data.clinicInfo?.licenseNumber ||
		(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.medicalLicenseNumber : "");
	const clinicPhone =
		data.clinicInfo?.phone || (isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.clinicPhone : "");
	const clinicLicenseDate =
		data.clinicInfo?.licenseDate ||
		(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.medicalLicenseDate : "");

	const payerInn = data.inn || "";
	const payerBirthDate = data.birthDate || data.birthDateIso || "";

	const passportSeriesNum = data.passportSeries && data.passportNumber
		? `${data.passportSeries} ${data.passportNumber}`
		: data.passport
			? String(data.passport)
			: undefined;
	const resolvedPassportDocTypeCode = (() => {
		const explicit = data.passportDocTypeCode?.trim();
		if (explicit && /^(?:21|03|07|10|12|14|91)$/.test(explicit)) return explicit;
		if (!passportSeriesNum) return undefined;
		const lower = passportSeriesNum.trim().toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
		if (/(?:паспорт\s+иностран|иностранн\p{L}*\s+паспорт|зарубежн\p{L}*\s+паспорт|foreign\s+passport)/iu.test(lower)) return "10";
		if (/(?:вид\s+на\s+жительство|(?<![\p{L}\d])внж(?![\p{L}\d]))/iu.test(lower)) return "12";
		if (/(?:свидетельств\p{L}*\s+о\s+рождени)/iu.test(lower)) return "03";
		if (/(?:военн\p{L}*\s+билет)/iu.test(lower)) return "07";
		if (/(?:временн\p{L}*\s+удостоверени)/iu.test(lower)) return "14";
		// Accepts 10-digit RU passport without spaces per validateRussianPassport in packages/shared/src/finance/tax/validators.ts.
		if (/(?:паспорт\s+(?:гражданина\s+)?(?:рф|росси)|^паспорт\s+\d{2}\s*\d{2}\s*\d{6}(?:\D|$)|^\d{2}\s*\d{2}\s*\d{6}$)/iu.test(lower)) return "21";
		return undefined;
	})();

	const payload: FnsTaxPayload = {
		documentNumber: data.cardNumber || data.cardNumberRu || formatShortEntityCode(data.patientId, 8) || "1",
		documentDate: new Date(),
		taxYear,
		clinic: {
			name: clinicName,
			inn: clinicInn,
			kpp: clinicKpp,
			ogrn: clinicOgrn,
			license: clinicLicense ? { number: clinicLicense, date: clinicLicenseDate } : undefined,
			phone: clinicPhone,
			directorName:
				data.curatingDoctor ||
				(isDemo ? DEMO_CLINIC_LEGAL_REQUISITES.chiefDoctorFullName : "") ||
				"",
		},
		payer: {
			fullName: { family, given, patronymic },
			inn: payerInn || undefined,
			birthDate: payerBirthDate,
			identityDocument: passportSeriesNum
				? {
						...(resolvedPassportDocTypeCode ? { docTypeCode: resolvedPassportDocTypeCode } : {}),
						seriesAndNumber: passportSeriesNum,
						issueDate: data.passportIssuedDate || undefined,
					}
				: undefined,
		},
		patient: { patientKinshipCode: "1" },
		expenses: {},
		receipts,
	};

	return generateFnsNdflPrintHtml(payload);
}

export async function downloadPatientTaxCertificate1151156(
	data: PatientPersonalCabinetData,
	taxYear = getPortalClinicYear(data.clinicInfo?.timezone),
	tokenOverride?: string | null,
): Promise<void> {
	const sanitizedName = data.fullName.trim().replace(/\s+/g, "_");
	const filename = sanitizedName
		? `Spravka_FNS_KND_1151156_${sanitizedName}_${taxYear}.html`
		: `Spravka_FNS_KND_1151156_${taxYear}.html`;

	// Попытка скачивания официального PDF с канонического API бэкенда для ЛК Налогоплательщика
	try {
		const blob = await downloadPortalTaxCertificatePdfApi(taxYear, tokenOverride);
		if (blob) {
			const pdfFilename = sanitizedName
				? `Spravka_FNS_KND_1151156_${sanitizedName}_${taxYear}.pdf`
				: `Spravka_FNS_KND_1151156_${taxYear}.pdf`;
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = pdfFilename;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
			return;
		}
		const html = await fetchPortalTaxCertificateHtmlApi(taxYear, tokenOverride);
		if (html) {
			downloadHtmlFile(html, filename);
			return;
		}
	} catch (err) {
		clientLogger.warn("[documentsTaxCertificate] Server PDF/HTML unavailable, falling back to local certificate:", err);
	}

	const html = generatePatientTaxCertificate1151156(data, taxYear);
	downloadHtmlFile(html, filename);
}
