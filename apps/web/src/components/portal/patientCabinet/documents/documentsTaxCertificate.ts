import {
	DEFAULT_CLINIC_LEGAL_REQUISITES,
	generateFnsNdflPrintHtml,
	type FnsFiscalReceiptItem,
	type FnsTaxPayload,
} from "@dental/shared";
import { isDemoShowcaseMode } from "../../../../lib/demoMode.js";
import { clientLogger } from "../../../../services/logging/clientLogger.js";
import {
	downloadPortalTaxCertificatePdfApi,
	fetchPortalTaxCertificateHtmlApi,
} from "../../../../services/portalApi.js";
import type { PatientPersonalCabinetData } from "../patientCabinetEngine.js";
import { getPortalClinicYear } from "../engine/patientCabinetFormatters.js";
import { downloadHtmlFile } from "./documentsDownloadUtils.js";

export function generatePatientTaxCertificate1151156(
	data: PatientPersonalCabinetData,
	taxYear = getPortalClinicYear(data.clinicInfo?.timezone),
): string {
	const isDemo = isDemoShowcaseMode();
	const nameParts = data.fullName.trim().split(/\s+/).filter(Boolean);
	const family = nameParts[0] || "";
	const given = nameParts[1] || "";
	const patronymic = nameParts.slice(2).join(" ") || undefined;

	const paidInvoices = data.invoices.filter((inv) => {
		if (inv.status !== "paid") return false;
		if (taxYear) {
			if (!inv.paidAtIso) return false;
			const paidYear = parseInt(inv.paidAtIso.slice(0, 4), 10);
			return paidYear === taxYear;
		}
		return true;
	});

	const receipts: FnsFiscalReceiptItem[] = [];
	for (const inv of paidInvoices) {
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
				receiptDate: inv.paidAtIso ? inv.paidAtIso.slice(0, 10) : inv.issueDateIso,
				serviceName: `${item.titleRu}${item.toothFdi ? ` (зуб №${item.toothFdi})` : ""}`,
				deductionCode: isExpensive ? "2" : "1",
				amountRub: item.totalRub,
			});
		}
	}

	const clinicName =
		data.clinicInfo?.legalName ||
		data.clinicInfo?.nameRu ||
		(isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.clinicFullName : "");
	const clinicInn =
		data.clinicInfo?.inn || (isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.clinicInn : "");
	const clinicKpp =
		data.clinicInfo?.kpp || (isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.clinicKpp : "");
	const clinicOgrn =
		data.clinicInfo?.ogrn || (isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.clinicOgrn : "");
	const clinicLicense =
		data.clinicInfo?.licenseNumber ||
		(isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.medicalLicenseNumber : "");
	const clinicPhone =
		data.clinicInfo?.phone || (isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.clinicPhone : "");
	const clinicLicenseDate =
		data.clinicInfo?.licenseDate ||
		(isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.medicalLicenseDate : "");

	const payerInn = data.inn || "";
	const payerBirthDate = data.birthDate || data.birthDateIso || "";

	const passportSeriesNum = data.passportSeries && data.passportNumber
		? `${data.passportSeries} ${data.passportNumber}`
		: data.passport
			? String(data.passport)
			: undefined;

	const payload: FnsTaxPayload = {
		documentNumber: data.cardNumber || data.cardNumberRu || data.patientId?.slice(0, 8).toUpperCase() || "1",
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
				(isDemo ? DEFAULT_CLINIC_LEGAL_REQUISITES.chiefDoctorFullName : "") ||
				"",
		},
		payer: {
			fullName: { family, given, patronymic },
			inn: payerInn || undefined,
			birthDate: payerBirthDate,
			identityDocument: passportSeriesNum
				? { docTypeCode: "21", seriesAndNumber: passportSeriesNum, issueDate: data.passportIssuedDate || undefined }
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
