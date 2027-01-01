/**
 * apps/web/src/components/documents/hooks/useDocumentsStudioModel.ts
 *
 * Инкапсулирует вычисление реквизитов, сумм, налоговых чеков и текста документов (SSOT).
 * Мандаты 8b (Sweet Spot декомпозиции), 8e (Автономия врача), 8be (Анти-Any, exactOptionalPropertyTypes).
 */

import { useMemo } from "react";
import type { Patient } from "@dental/shared";
import {
	calculateTaxDeductionSummary,
	formatShortEntityCode,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { getCurrentClinicTaxYear } from "../ndflXml/fnsNdflXmlPresets";
import { useAppSessionBridgeStore } from "../../../store/appSessionBridgeStore";
import { useAppStore } from "../../../store/appStore";
import { resolveTaxDeductionCategory, type TaxDeductionPaymentItem } from "../taxCertificateEngine";
import {
	DEFAULT_CLINIC_REQUISITES,
	DEMO_SAMPLE_PATIENT,
	DEMO_SAMPLE_SERVICES,
	EMPTY_PATIENT_REQUISITES,
	EMPTY_SERVICES,
	type ConsentSubKind,
	type DocumentLegalContext,
	type DocumentPackageKey,
	type DocumentServiceItem,
	type PatientRequisites,
	formatKopecksToRubles,
	generateCardExtractTemplate,
	generateEgiszRefusalTemplate,
	generateInformedConsentTemplate,
	generateIntakePackageTemplate,
	generateStandalonePdnConsentTemplate,
	generateTaxCertificateTemplate,
	sumKopecks,
} from "../../consents/consentCatalogData";
import { NO_PATIENT_SELECTED_PLACEHOLDER } from "../types";

export interface UseDocumentsStudioModelOptions {
	readonly patientContext?: {
		readonly id?: string | undefined;
		readonly fullName?: string | undefined;
		readonly birthDate?: string | undefined;
		readonly passport?: string | undefined;
		readonly address?: string | undefined;
		readonly phone?: string | undefined;
		readonly inn?: string | undefined;
	} | undefined;
	readonly directPatient?: Patient | Record<string, unknown> | null | undefined;
	readonly directPatientId?: string | undefined;
	readonly directPatientName?: string | undefined;
	readonly directPatientBirthDate?: string | undefined;
	readonly directPatientInn?: string | undefined;
	readonly directDoctorName?: string | undefined;
	readonly directDoctorFullName?: string | undefined;
	readonly directDoctorSpecialty?: string | undefined;
	readonly taxpayer?: {
		readonly inn?: string | undefined;
		readonly passport?: string | undefined;
	} | undefined;
	readonly directPayerPassport?: string | undefined;
	readonly payments?: readonly unknown[] | undefined;
	readonly services?: readonly DocumentServiceItem[] | undefined;
	readonly clinicProfileDraft?: {
		readonly legalName?: string | undefined;
		readonly clinicName?: string | undefined;
		readonly inn?: string | undefined;
		readonly kpp?: string | undefined;
		readonly ogrn?: string | undefined;
		readonly taxOfficeCode?: string | undefined;
		readonly medicalLicenseNumber?: string | undefined;
		readonly address?: string | undefined;
		readonly phone?: string | undefined;
	} | undefined;
	readonly directClinicName?: string | undefined;
	readonly directClinicInn?: string | undefined;
	readonly directClinicKpp?: string | undefined;
	readonly directClinicOgrn?: string | undefined;
	readonly directClinicTaxOfficeCode?: string | undefined;
	readonly directClinicAddress?: string | undefined;
	readonly directClinicLicenseNumber?: string | undefined;
	readonly diagnosisRu?: string | undefined;
	readonly anamnesisRu?: string | undefined;
	readonly epicrisisRu?: string | undefined;
	readonly activePackage: DocumentPackageKey;
	readonly activeConsentSubKind: ConsentSubKind;
	readonly taxYear: number;
	readonly allowPdnMessengerNotifications?: boolean | undefined;
	readonly allowClinicalPhotoBiometrics?: boolean | undefined;
	readonly backendTaxReceipts?: readonly TaxDeductionPaymentItem[] | undefined;
	readonly isDemo: boolean;
	readonly effectivePatientId?: string | undefined;
}

function asPlainObject(value: unknown): object {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? value
		: {};
}

function readStrField(obj: object, key: string): string | undefined {
	const val = Reflect.get(obj, key);
	return typeof val === "string" ? val : undefined;
}

function readPaymentAmountKopecks(p: object): number {
	const rawAmtKopecks = Reflect.get(p, "amountKopecks");
	if (typeof rawAmtKopecks === "number" && Number.isFinite(rawAmtKopecks)) {
		return rawAmtKopecks;
	}
	if (typeof rawAmtKopecks === "bigint") {
		return Number(rawAmtKopecks);
	}
	const rawRub = Reflect.get(p, "amountRub") ?? Reflect.get(p, "amount");
	if (typeof rawRub === "string" || typeof rawRub === "number") {
		return parseStrictRublesToKopecks(rawRub) ?? 0;
	}
	return 0;
}

export function useDocumentsStudioModel(options: UseDocumentsStudioModelOptions) {
	const {
		patientContext,
		directPatient,
		directPatientId,
		directPatientName,
		directPatientBirthDate,
		directPatientInn,
		directDoctorName,
		directDoctorFullName,
		directDoctorSpecialty,
		taxpayer,
		directPayerPassport,
		payments,
		services,
		clinicProfileDraft,
		directClinicName,
		directClinicInn,
		directClinicKpp,
		directClinicOgrn,
		directClinicTaxOfficeCode,
		directClinicAddress,
		directClinicLicenseNumber,
		diagnosisRu,
		anamnesisRu,
		epicrisisRu,
		activePackage,
		activeConsentSubKind,
		taxYear,
		allowPdnMessengerNotifications = false,
		allowClinicalPhotoBiometrics = false,
		backendTaxReceipts = [],
		isDemo,
		effectivePatientId,
	} = options;

	const storeClinicProfile = useAppStore((s) => s.clinicProfileDraft);
	const storeDoctorName = useAppStore((s) => s.activeDoctorName);
	const dashboardClinicSettings = useAppStore((s) => s.dashboard?.clinicSettings);
	const resolvedClinicTz = useEffectiveClinicTimezone();
	const bridgedStaffUser = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser,
	);
	const bridgedDoctorName = bridgedStaffUser?.fullName;
	const dashboardSettingsObj = asPlainObject(dashboardClinicSettings);
	const dashboardLicense =
		readStrField(dashboardSettingsObj, "medicalLicenseNumber") ||
		readStrField(dashboardSettingsObj, "licenseNumber");
	const dashboardStaffList = Reflect.get(dashboardSettingsObj, "staff");
	const firstDashboardStaff = Array.isArray(dashboardStaffList)
		? asPlainObject(dashboardStaffList[0])
		: undefined;
	const firstDashboardStaffName = firstDashboardStaff
		? readStrField(firstDashboardStaff, "fullName")
		: undefined;
	const formatBirthDateDmy = (raw: string): string => {
		const trimmed = raw.trim();
		const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
		return m ? `${m[3]}.${m[2]}.${m[1]}` : trimmed;
	};

	const patient: PatientRequisites = useMemo(() => {
		const readRepFields = (source: object) => {
			const adminProfile = asPlainObject(Reflect.get(source, "administrativeProfile"));
			const legalRepresentativeName =
				readStrField(source, "legalRepresentativeFullName") ||
				readStrField(source, "legalRepresentativeName") ||
				readStrField(adminProfile, "legalRepresentativeFullName");
			const legalRepresentativeRelation =
				readStrField(source, "legalRepresentativeRelationship") ||
				readStrField(source, "legalRepresentativeRelation") ||
				readStrField(adminProfile, "legalRepresentativeRelationship");
			const legalRepresentativeDocument =
				readStrField(source, "legalRepresentativeIdentityDocument") ||
				readStrField(source, "legalRepresentativeDocument") ||
				readStrField(adminProfile, "legalRepresentativeIdentityDocument");
			const legalRepresentativePhone =
				readStrField(source, "legalRepresentativePhone") ||
				readStrField(adminProfile, "legalRepresentativePhone");
			return {
				...(legalRepresentativeName ? { legalRepresentativeName } : {}),
				...(legalRepresentativeRelation ? { legalRepresentativeRelation } : {}),
				...(legalRepresentativeDocument ? { legalRepresentativeDocument } : {}),
				...(legalRepresentativePhone ? { legalRepresentativePhone } : {}),
			};
		};
		const directRepFields = readRepFields(asPlainObject(directPatient));
		if (patientContext) {
			const ctxPassport = taxpayer?.passport || (typeof patientContext.passport === "string" ? patientContext.passport : "") || "";
			return {
				fullName: patientContext.fullName || directPatientName || "",
				birthDate: formatBirthDateDmy(patientContext.birthDate || directPatientBirthDate || ""),
				passport: ctxPassport,
				address: patientContext.address || "",
				phone: patientContext.phone || "",
				...(patientContext.inn || directPatientInn || taxpayer?.inn ? { inn: taxpayer?.inn || patientContext.inn || directPatientInn } : {}),
				...directRepFields,
			};
		}
		if (directPatient) {
			const dp = asPlainObject(directPatient);
			const dpInn = readStrField(dp, "inn") || directPatientInn || taxpayer?.inn;
			const dpPassport = taxpayer?.passport || readStrField(dp, "passport") || "";
			const dpAddress = readStrField(dp, "address") || "";
			return {
				fullName: readStrField(dp, "fullName") || directPatientName || "",
				birthDate: formatBirthDateDmy(readStrField(dp, "birthDate") || directPatientBirthDate || ""),
				passport: dpPassport,
				address: dpAddress,
				phone: readStrField(dp, "phone") || "",
				...(dpInn ? { inn: dpInn } : {}),
				...directRepFields,
			};
		}
		if (directPatientName || directPatientBirthDate || directPatientInn || taxpayer?.passport) {
			return {
				fullName: directPatientName || "",
				birthDate: formatBirthDateDmy(directPatientBirthDate || ""),
				passport: taxpayer?.passport || "",
				address: "",
				phone: "",
				...(directPatientInn || taxpayer?.inn ? { inn: taxpayer?.inn || directPatientInn } : {}),
			};
		}
		return isDemo ? DEMO_SAMPLE_PATIENT : EMPTY_PATIENT_REQUISITES;
	}, [patientContext, directPatient, directPatientName, directPatientBirthDate, directPatientInn, taxpayer, isDemo]);

	const currentDate = useMemo(() => {
		return formatInClinicTz(new Date(), resolvedClinicTz, "DD.MM.YYYY");
	}, [resolvedClinicTz]);

	const effectiveDoctorName =
		directDoctorFullName ||
		directDoctorName ||
		bridgedDoctorName ||
		storeDoctorName ||
		firstDashboardStaffName ||
		(isDemo ? "Смирнова Елена Сергеевна" : "");

	const clinicRequisites = useMemo(() => {
		const fallbackName = isDemo ? DEFAULT_CLINIC_REQUISITES.name : "";
		const fallbackEmpty = isDemo ? undefined : "";
		const storeTaxOfficeCode = readStrField(asPlainObject(storeClinicProfile), "taxOfficeCode");
		const dashboardTaxOfficeCode = readStrField(dashboardSettingsObj, "taxOfficeCode");
		const resolvedTaxOfficeCode = (
			clinicProfileDraft?.taxOfficeCode ||
			directClinicTaxOfficeCode ||
			storeTaxOfficeCode ||
			dashboardTaxOfficeCode ||
			""
		).trim();
		return {
			name:
				clinicProfileDraft?.legalName ||
				clinicProfileDraft?.clinicName ||
				directClinicName ||
				storeClinicProfile.legalName ||
				storeClinicProfile.clinicName ||
				fallbackName,
			inn:
				clinicProfileDraft?.inn ||
				directClinicInn ||
				storeClinicProfile.inn ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.inn : (fallbackEmpty ?? "")),
			kpp:
				clinicProfileDraft?.kpp ||
				directClinicKpp ||
				storeClinicProfile.kpp ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.kpp : (fallbackEmpty ?? "")),
			ogrn:
				clinicProfileDraft?.ogrn ||
				directClinicOgrn ||
				storeClinicProfile.ogrn ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.ogrn : (fallbackEmpty ?? "")),
			taxOfficeCode: resolvedTaxOfficeCode,
			license:
				clinicProfileDraft?.medicalLicenseNumber ||
				directClinicLicenseNumber ||
				storeClinicProfile.medicalLicenseNumber ||
				dashboardLicense ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.license : (fallbackEmpty ?? "")),
			address:
				clinicProfileDraft?.address ||
				directClinicAddress ||
				storeClinicProfile.address ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.address : (fallbackEmpty ?? "")),
			phone:
				clinicProfileDraft?.phone ||
				storeClinicProfile.phone ||
				(isDemo ? DEFAULT_CLINIC_REQUISITES.phone : (fallbackEmpty ?? "")),
		};
	}, [
		clinicProfileDraft,
		storeClinicProfile,
		dashboardClinicSettings,
		dashboardLicense,
		directClinicName,
		directClinicInn,
		directClinicKpp,
		directClinicOgrn,
		directClinicTaxOfficeCode,
		directClinicLicenseNumber,
		directClinicAddress,
		isDemo,
	]);

	const paymentServices: readonly DocumentServiceItem[] = useMemo(() => {
		if (Array.isArray(payments) && payments.length > 0) {
			return payments.map(
				(
					pmt: unknown,
					idx: number,
				) => {
					const p = asPlainObject(pmt);
					const amtKopecks = readPaymentAmountKopecks(p);
					const code804n = readStrField(p, "code804n");
					const srvName = readStrField(p, "serviceName") ?? readStrField(p, "description");
					const rcptNo = readStrField(p, "receiptNumber");
					return {
						id: `payment-srv-${idx + 1}`,
						code: code804n || `PAY-${idx + 1}`,
						title:
							srvName ||
							`Оплата медицинских услуг (чек №${rcptNo || idx + 1})`,
						quantity: 1,
						priceKopecks: amtKopecks,
						amountKopecks: amtKopecks,
					};
				},
			);
		}
		return [];
	}, [payments]);

	const effectiveServices: readonly DocumentServiceItem[] = useMemo(() => {
		if (paymentServices.length > 0) return paymentServices;
		if (services && services.length > 0) return services;
		return isDemo ? DEMO_SAMPLE_SERVICES : EMPTY_SERVICES;
	}, [paymentServices, services, isDemo]);

	const totalAmountKopecks = useMemo(() => sumKopecks(effectiveServices), [effectiveServices]);

	const taxReceiptItems = useMemo<readonly TaxDeductionPaymentItem[]>(() => {
		if (backendTaxReceipts.length > 0) return backendTaxReceipts;
		if (Array.isArray(payments) && payments.length > 0) {
			return payments.map((pmt: unknown, idx: number) => {
				const p = asPlainObject(pmt);
				const amtKop = readPaymentAmountKopecks(p);
				const code804n = readStrField(p, "code804n");
				const serviceName = readStrField(p, "serviceName") ?? readStrField(p, "description") ?? "Оплата медицинских услуг";
				const rawTaxCode = readStrField(p, "taxCode") ?? resolveTaxDeductionCategory(code804n || "", serviceName);
				const receiptNumber = readStrField(p, "receiptNumber");
				const fiscalDocumentNumber = readStrField(p, "fiscalDocumentNumber");
				const fiscalSign = readStrField(p, "fiscalSign");
				const dateIso = readStrField(p, "dateIso") ?? readStrField(p, "paidAt") ?? new Date().toISOString();
				return {
					id: readStrField(p, "id") ?? `pmt-${idx + 1}`,
					dateIso,
					receiptNumber: receiptNumber || String(idx + 1),
					fiscalDocumentNumber: fiscalDocumentNumber || "0",
					fiscalSign: fiscalSign || "0",
					serviceName,
					...(code804n ? { code804n } : {}),
					amountRub: kopecksToRubles(amtKop),
					amountKopecks: amtKop,
					taxCode: rawTaxCode === "2" ? "2" : "1",
				};
			});
		}
		return [];
	}, [backendTaxReceipts, payments]);

	const { taxCode01Kopecks, taxCode02Kopecks, taxTotalAmountKopecks } = useMemo(() => {
		const summary = calculateTaxDeductionSummary(taxReceiptItems, resolvedClinicTz);
		const yearSummary = summary.yearsSummary.find((y) => y.taxYear === taxYear);
		if (yearSummary) {
			return {
				taxCode01Kopecks: yearSummary.code01Kopecks,
				taxCode02Kopecks: yearSummary.code02Kopecks,
				taxTotalAmountKopecks: yearSummary.totalKopecks,
			};
		}
		// Не подмешиваем платежи другого налогового года при отсутствии оплат за выбранный год
		return {
			taxCode01Kopecks: 0,
			taxCode02Kopecks: 0,
			taxTotalAmountKopecks: 0,
		};
	}, [taxReceiptItems, resolvedClinicTz, taxYear]);

	const clinicalTexts = useMemo(() => ({
		diagnosis: diagnosisRu !== undefined ? diagnosisRu : (isDemo ? "K02.1 Кариес дентина зуба 4.6. Интактный зубной ряд." : ""),
		anamnesis: anamnesisRu !== undefined ? anamnesisRu : (isDemo ? "Жалобы на кратковременные боли от температурных раздражителей. Аллергоанамнез чист." : ""),
		epicrisis: epicrisisRu !== undefined ? epicrisisRu : (isDemo ? "Кариозная полость санирована, анатомия восстановлена. Гарантия клиники: 12 месяцев." : ""),
	}), [diagnosisRu, anamnesisRu, epicrisisRu, isDemo]);

	const currentYear = getCurrentClinicTaxYear(resolvedClinicTz);
	const matchedStaff = Array.isArray(dashboardStaffList)
		? dashboardStaffList
				.map((s) => asPlainObject(s))
				.find((s) => {
					const fn = readStrField(s, "fullName")?.trim();
					return fn && effectiveDoctorName && fn.toLowerCase() === effectiveDoctorName.trim().toLowerCase();
				})
		: undefined;
	const bridgedSpecialty =
		bridgedStaffUser && "specialty" in bridgedStaffUser && typeof bridgedStaffUser.specialty === "string"
			? bridgedStaffUser.specialty.trim()
			: undefined;
	const matchedSpecialty = matchedStaff ? readStrField(matchedStaff, "specialty")?.trim() : undefined;
	const effectiveDoctorSpecialty =
		directDoctorSpecialty?.trim() || bridgedSpecialty || matchedSpecialty || "";
	const legalContext: DocumentLegalContext = useMemo(() => ({
		clinic: clinicRequisites,
		patient,
		doctor: { fullName: effectiveDoctorName, specialty: effectiveDoctorSpecialty },
		documentNumber: isDemo
			? `КЛ-${currentYear}/894`
			: (() => {
					const shortPatientCode = formatShortEntityCode(effectivePatientId, 6);
					return shortPatientCode ? `Д-${currentYear}/${shortPatientCode}` : `БЛ-${currentYear}/________`;
				})(),
		documentDate: currentDate,
		taxYear,
		clinicTimezone: resolvedClinicTz,
		services: effectiveServices,
		totalAmountKopecks,
		diagnosisRu: clinicalTexts.diagnosis,
		anamnesisRu: clinicalTexts.anamnesis,
		epicrisisRu: clinicalTexts.epicrisis,
		consentSubKind: activeConsentSubKind,
	}), [clinicRequisites, patient, effectiveDoctorName, effectiveDoctorSpecialty, isDemo, effectivePatientId, currentDate, taxYear, effectiveServices, totalAmountKopecks, clinicalTexts, activeConsentSubKind]);

	const hasNoConfirmedPayments = activePackage === "tax_certificate"
		? taxReceiptItems.length === 0 || taxTotalAmountKopecks <= 0
		: (Array.isArray(payments) && payments.length === 0) && (!effectiveServices || effectiveServices.length === 0);

	const renderedDocumentText = useMemo(() => {
		const blankNotice = "";

		switch (activePackage) {
			case "pdn_consent":
				return `${blankNotice}${generateStandalonePdnConsentTemplate(legalContext, {
					allowMessengerNotifications: allowPdnMessengerNotifications,
					allowClinicalPhotoBiometrics,
				})}`;
			case "egisz_refusal":
				return `${blankNotice}${generateEgiszRefusalTemplate(legalContext)}`;
			case "informed_consent":
				return `${blankNotice}${generateInformedConsentTemplate(legalContext, activeConsentSubKind)}`;
			case "tax_certificate": {
				const effectivePassport = taxpayer?.passport || directPayerPassport || patient.passport || "";
				if (taxReceiptItems.length === 0 || taxTotalAmountKopecks <= 0) {
					const passportLine = effectivePassport ? `\nДокумент, удостоверяющий личность (паспорт): ${effectivePassport}` : "";
					const patientLine = patient.fullName ? `Пациент: ${patient.fullName}, ${patient.birthDate || "дата рождения не указана"}${passportLine}\n\n` : "";
					const zeroReason = taxReceiptItems.length > 0
						? `Все оплаты за ${taxYear} год полностью возвращены (итого к вычету: 0 ₽).`
						: `Нет подтвержденных фискальных оплат за ${taxYear} год.`;
					return `Справка об оплате медицинских услуг для налогового органа (вычет 13% НДФЛ)\n\n${patientLine}${zeroReason}\n\nЗа выбранный налоговый период по данному пациенту отсутствуют облагаемые оплаченные суммы для налогового вычета.\nДля формирования официальной справки необходимы оплаченные чеки ККТ (за вычетом возвратов).\n\n[Доступна печать чистого бланка справки со штампом клиники для ручного заполнения]`;
				}
				const baseText = generateTaxCertificateTemplate({
					...legalContext,
					patient: {
						...patient,
						passport: effectivePassport || patient.passport,
					},
					totalAmountKopecks: taxTotalAmountKopecks,
				});
				const codeBreakdown = `\n[РАЗДЕЛЕНИЕ ПО КОДАМ УСЛУГ ДЛЯ ФНС]:\nКод 1 (стандартные медицинские услуги, лимит 150 000 ₽/год): ${formatKopecksToRubles(taxCode01Kopecks)}\nКод 2 (дорогостоящее лечение по ПП РФ № 458, без лимита): ${formatKopecksToRubles(taxCode02Kopecks)}\n`;
				return `${blankNotice}Справка об оплате медицинских услуг для налогового вычета (ФНС России)\n${baseText}${codeBreakdown}`;
			}
			case "card_extract":
				return `${blankNotice}${generateCardExtractTemplate(legalContext)}`;
			default:
				return `${blankNotice}${generateIntakePackageTemplate(legalContext)}`;
		}
	}, [isDemo, patient.fullName, patient.birthDate, patient.passport, hasNoConfirmedPayments, activePackage, legalContext, activeConsentSubKind, allowPdnMessengerNotifications, allowClinicalPhotoBiometrics, taxpayer?.passport, directPayerPassport, taxReceiptItems, taxYear, taxTotalAmountKopecks, taxCode01Kopecks, taxCode02Kopecks]);

	return {
		patient,
		currentDate,
		effectiveDoctorName,
		clinicRequisites,
		effectiveServices,
		totalAmountKopecks,
		taxReceiptItems,
		taxTotalAmountKopecks,
		taxCode01Kopecks,
		taxCode02Kopecks,
		legalContext,
		hasNoConfirmedPayments,
		renderedDocumentText,
	};
}
