import { getClinicDayBoundsUtc, getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import {
	calculateDmsRegistryTotals,
	calculateItemDmsSplit,
	formatDateKeyInTimeZone,
	formatShortEntityCode,
	generateDmsRegistryCsv,
	generateDmsRegistryXml,
	kopecksToRubles,
	parseStrictFiniteNumber,
	resolveValidIanaTimeZone,
	rublesToKopecks,
	todayDateKeyInTimeZone,
	type DmsRegistryClinicInfo,
	type DmsRegistryData,
	type DmsRegistryInsuranceCompanyInfo,
	type DmsRegistryRecord,
} from "@dental/shared";
import { and, asc, eq, gte, isNotNull, isNull, lte, ne, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { defineTenantQuery } from "../../core/routeFactories.js";
import {
	clinics,
	dmsGuaranteeLetters,
	insuranceContracts,
	organizations,
	patients,
	serviceCatalogItems,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { INSURER_DIRECTORY } from "./constants.js";
import { resolveDbKopecks } from "./guaranteeLetterModules/guaranteeLetterFormatters.js";
import { registryQuerySchema } from "./types.js";

function extractSpecialtiesLabel(specialties: unknown): string {
	if (!Array.isArray(specialties)) return "";
	return specialties
		.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
		.join(", ");
}

function buildSafeAttachmentHeader(filename: string): string {
	const asciiFallback = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\;\r\n]/g, "_");
	const encoded = encodeURIComponent(filename);
	return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const DMS_CONTRACTS_LIMIT = 500;
const DMS_LETTERS_LIMIT = 5000;
const DMS_TREATMENTS_LIMIT = 5000;

function firstStringEntry(value: unknown): string {
	if (!Array.isArray(value) || value.length === 0) return "";
	return typeof value[0] === "string" ? value[0] : "";
}

export async function registerInsuranceAnalyticsRoutes(app: FastifyInstance) {
	// ─── РЕЕСТР ОКАЗАННЫХ УСЛУГ ДМС (STATUTORY DMS CLAIMS REGISTRY) ───────────
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/insurance/registry",
		permission: "finance.read",
		authOptions: {
			allowClinicTokenWithoutStaff: false,
			requireStaffToken: true,
		},
		handler: async ({ tx, organizationId: orgId, request, reply }) => {
			const parsed = registryQuerySchema.safeParse(request.query);
			if (!parsed.success) {
				return reply.code(400).send({
					error: "ValidationError",
					message: "Некорректные параметры запроса реестра счетов ДМС.",
					details: parsed.error.issues,
				});
			}

			const { insurerKey, contractId, patientId, period, search, format } = parsed.data;

			const [foundOrg] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, orgId))
				.limit(1);

			const [foundClinic] = await tx
				.select()
				.from(clinics)
				.where(eq(clinics.organizationId, orgId))
				.limit(1);

			const resolvedClinicTimeZone = resolveValidIanaTimeZone(foundClinic?.timezone);

			// 1. Динамическое вычисление дат периода в часовом поясе клиники
			const now = new Date();
			const wall = getClinicWallClockParts(now, resolvedClinicTimeZone);
			let startDateStr = parsed.data.periodStart;
			let endDateStr = parsed.data.periodEnd;

			if (!startDateStr || !endDateStr) {
				const year = wall.year;
				const monthIndex = wall.month - 1;

				if (period === "prev_month") {
					const prevMonthDate = new Date(Date.UTC(year, monthIndex - 1, 1));
					const prevYear = prevMonthDate.getUTCFullYear();
					const prevMonth = prevMonthDate.getUTCMonth();
					const lastDay = new Date(Date.UTC(prevYear, prevMonth + 1, 0)).getUTCDate();
					startDateStr = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}-01`;
					endDateStr = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
				} else if (period === "quarter") {
					const quarterIndex = Math.floor(monthIndex / 3);
					const startMonth = quarterIndex * 3;
					const endMonth = startMonth + 2;
					const lastDay = new Date(Date.UTC(year, endMonth + 1, 0)).getUTCDate();
					startDateStr = `${year}-${String(startMonth + 1).padStart(2, "0")}-01`;
					endDateStr = `${year}-${String(endMonth + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
				} else {
					const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
					startDateStr = `${year}-${String(monthIndex + 1).padStart(2, "0")}-01`;
					endDateStr = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
				}
			}

			const periodStartTs = getClinicDayBoundsUtc(startDateStr, resolvedClinicTimeZone).startUtc;
			const periodEndTs = new Date(
				getClinicDayBoundsUtc(endDateStr, resolvedClinicTimeZone).endUtc.getTime() - 1,
			);
			const matchedInsurer = insurerKey && insurerKey !== "all" ? INSURER_DIRECTORY[insurerKey] : null;

			let resolvedContract: typeof insuranceContracts.$inferSelect | null = null;
			if (contractId) {
				const [found] = await tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.id, contractId),
							eq(insuranceContracts.organizationId, orgId),
						),
					)
					.limit(1);
				resolvedContract = found ?? null;
			} else if (insurerKey && insurerKey !== "all") {
				const insurerTargetName = matchedInsurer?.name?.toLowerCase().trim();
				const orgContracts = await tx
					.select()
					.from(insuranceContracts)
					.where(
						and(
							eq(insuranceContracts.organizationId, orgId),
							eq(insuranceContracts.isActive, true),
						),
					)
					.orderBy(asc(insuranceContracts.createdAt), asc(insuranceContracts.id))
					.limit(DMS_CONTRACTS_LIMIT);
				const found = orgContracts.find((c) => {
					const cName = c.companyName.toLowerCase().trim();
					if (
						insurerTargetName &&
						(cName === insurerTargetName ||
							cName.includes(insurerTargetName) ||
							insurerTargetName.includes(cName))
					) {
						return true;
					}
					return cName.includes(insurerKey.toLowerCase());
				});
				if (found) resolvedContract = found;
			}

			const lettersQueryConditions: SQL[] = [eq(dmsGuaranteeLetters.organizationId, orgId)];
			if (patientId) {
				lettersQueryConditions.push(eq(dmsGuaranteeLetters.patientId, patientId));
			}
			if (contractId) {
				lettersQueryConditions.push(eq(dmsGuaranteeLetters.contractId, contractId));
			}
			if (insurerKey && insurerKey !== "all") {
				lettersQueryConditions.push(eq(dmsGuaranteeLetters.insurerKey, insurerKey));
			}

			const rawLetters = await tx
				.select({
					letter: dmsGuaranteeLetters,
					patientAdminProfile: patients.administrativeProfile,
				})
				.from(dmsGuaranteeLetters)
				.leftJoin(
					patients,
					and(
						eq(patients.id, dmsGuaranteeLetters.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.where(and(...lettersQueryConditions))
				.orderBy(asc(dmsGuaranteeLetters.issueDate), asc(dmsGuaranteeLetters.id))
				.limit(DMS_LETTERS_LIMIT + 1);
			const lettersTruncated = rawLetters.length > DMS_LETTERS_LIMIT;
			const foundLetters = lettersTruncated ? rawLetters.slice(0, DMS_LETTERS_LIMIT) : rawLetters;

			const treatmentBaseConditions: SQL[] = [
				eq(treatmentItems.organizationId, orgId),
				ne(treatmentItems.status, "cancelled"),
			];
			if (patientId) {
				treatmentBaseConditions.push(eq(treatmentItems.patientId, patientId));
			}

			const treatmentSelectShape = {
				id: treatmentItems.id,
				patientId: treatmentItems.patientId,
				visitId: treatmentItems.visitId,
				serviceId: treatmentItems.serviceId,
				toothCode: treatmentItems.toothCode,
				title: treatmentItems.title,
				quantity: treatmentItems.quantity,
				priceKopecks: treatmentItems.priceKopecks,
				unitPriceKopecks: treatmentItems.unitPriceKopecks,
				discountKopecks: treatmentItems.discountKopecks,
				status: treatmentItems.status,
				plannedDoctorUserId: treatmentItems.plannedDoctorUserId,
				patientFullName: patients.fullName,
				patientBirthDate: patients.birthDate,
				patientAdminProfile: patients.administrativeProfile,
				catalogCode: serviceCatalogItems.code,
				catalogOrder804nCode: serviceCatalogItems.order804nCode,
				catalogCategory: serviceCatalogItems.category,
				catalogTitle: serviceCatalogItems.title,
				visitDiagnosis: visits.diagnosis,
				visitSignedAt: visits.signedAt,
				visitCreatedAt: visits.createdAt,
				visitStatus: visits.status,
				doctorFullName: users.fullName,
				doctorSpecialties: users.specialties,
			};

			// Split OR across visitId IS NULL / signedAt range / createdAt range into 3 mutually exclusive SARGable queries.
			// Run sequentially on the single PG transaction client (avoids node-postgres concurrent client.query deprecation).
			const withoutVisitRows = await tx
				.select(treatmentSelectShape)
				.from(treatmentItems)
				.innerJoin(
					patients,
					and(
						eq(patients.id, treatmentItems.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.leftJoin(
					serviceCatalogItems,
					and(
						eq(serviceCatalogItems.id, treatmentItems.serviceId),
						eq(serviceCatalogItems.organizationId, orgId),
					),
				)
				.leftJoin(
					visits,
					and(
						eq(visits.id, treatmentItems.visitId),
						eq(visits.organizationId, orgId),
					),
				)
				.leftJoin(
					users,
					and(
						eq(users.id, treatmentItems.plannedDoctorUserId),
						eq(users.organizationId, orgId),
					),
				)
				.where(and(...treatmentBaseConditions, isNull(treatmentItems.visitId)))
				.orderBy(asc(treatmentItems.id))
				.limit(DMS_TREATMENTS_LIMIT + 1);
			const signedVisitRows = await tx
				.select(treatmentSelectShape)
				.from(treatmentItems)
				.innerJoin(
					patients,
					and(
						eq(patients.id, treatmentItems.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.leftJoin(
					serviceCatalogItems,
					and(
						eq(serviceCatalogItems.id, treatmentItems.serviceId),
						eq(serviceCatalogItems.organizationId, orgId),
					),
				)
				.innerJoin(
					visits,
					and(
						eq(visits.id, treatmentItems.visitId),
						eq(visits.organizationId, orgId),
					),
				)
				.leftJoin(
					users,
					and(
						eq(users.id, treatmentItems.plannedDoctorUserId),
						eq(users.organizationId, orgId),
					),
				)
				.where(
					and(
						...treatmentBaseConditions,
						isNotNull(treatmentItems.visitId),
						isNotNull(visits.signedAt),
						gte(visits.signedAt, periodStartTs),
						lte(visits.signedAt, periodEndTs),
					),
				)
				.orderBy(asc(treatmentItems.id))
				.limit(DMS_TREATMENTS_LIMIT + 1);
			const unsignedVisitRows = await tx
				.select(treatmentSelectShape)
				.from(treatmentItems)
				.innerJoin(
					patients,
					and(
						eq(patients.id, treatmentItems.patientId),
						eq(patients.organizationId, orgId),
					),
				)
				.leftJoin(
					serviceCatalogItems,
					and(
						eq(serviceCatalogItems.id, treatmentItems.serviceId),
						eq(serviceCatalogItems.organizationId, orgId),
					),
				)
				.innerJoin(
					visits,
					and(
						eq(visits.id, treatmentItems.visitId),
						eq(visits.organizationId, orgId),
					),
				)
				.leftJoin(
					users,
					and(
						eq(users.id, treatmentItems.plannedDoctorUserId),
						eq(users.organizationId, orgId),
					),
				)
				.where(
					and(
						...treatmentBaseConditions,
						isNotNull(treatmentItems.visitId),
						isNull(visits.signedAt),
						isNotNull(visits.createdAt),
						gte(visits.createdAt, periodStartTs),
						lte(visits.createdAt, periodEndTs),
					),
				)
				.orderBy(asc(treatmentItems.id))
				.limit(DMS_TREATMENTS_LIMIT + 1);

			const rawTreatments = [...withoutVisitRows, ...signedVisitRows, ...unsignedVisitRows].sort(
				(a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
			);
			const treatmentsTruncated =
				withoutVisitRows.length > DMS_TREATMENTS_LIMIT ||
				signedVisitRows.length > DMS_TREATMENTS_LIMIT ||
				unsignedVisitRows.length > DMS_TREATMENTS_LIMIT ||
				rawTreatments.length > DMS_TREATMENTS_LIMIT;
			const foundTreatments = treatmentsTruncated
				? rawTreatments.slice(0, DMS_TREATMENTS_LIMIT)
				: rawTreatments;
			const truncated = lettersTruncated || treatmentsTruncated;

			const org = foundOrg ?? null;
			const clinicRow = foundClinic ?? null;
			const contract = resolvedContract;
			const lettersWithPatients = foundLetters;
			const treatments = foundTreatments;

		// 2. Реальные реквизиты клиники без синтетических заглушек
		const clinicPhone = clinicRow?.phone || org?.website || "";
		const clinicAddress = clinicRow?.address || org?.legalAddress || "";

		const clinicInfo: DmsRegistryClinicInfo = {
			nameRu: org?.name || clinicRow?.name || "",
			inn: org?.inn || "",
			kpp: org?.kpp || "",
			ogrn: org?.ogrn || "",
			addressRu: clinicAddress,
			phone: clinicPhone,
			email: org?.email || undefined,
			medicalLicenseNumber: org?.medicalLicenseNumber || "",
			chiefDoctorNameRu: org?.signatoryName || "",
			chiefAccountantNameRu: org?.signatoryName || "",
		};

		// 3. Данные страховой компании
		const insurerTitle =
			contract?.companyName ||
			matchedInsurer?.name ||
			(insurerKey && insurerKey !== "all" ? insurerKey : "Все страховые компании (Сводный отчет)");
		const insurerInn = matchedInsurer?.inn || "";

		const contractNumber = contract?.id
			? `ДМС-${wall.year}/${formatShortEntityCode(contract.id, 4)}`
			: insurerKey && insurerKey !== "all"
				? "Б/Н"
				: `ДМС-${wall.year}/СВОД`;
		const contractDate = contract?.createdAt
			? formatDateKeyInTimeZone(contract.createdAt, resolvedClinicTimeZone)
			: null;

		const insuranceCompanyInfo: DmsRegistryInsuranceCompanyInfo = {
			companyId: contract?.id || insurerKey || "all",
			nameRu: insurerTitle,
			inn: insurerInn,
			contractNumber,
			contractDate,
		};

		const letters = lettersWithPatients.map((r) => r.letter);
		const patientProfileByLetterId = new Map(
			lettersWithPatients.map((r) => [r.letter.id, r.patientAdminProfile]),
		);

		type GuaranteeLetterRow = typeof dmsGuaranteeLetters.$inferSelect;
		const eligibleActiveLettersByPatientId = new Map<string, GuaranteeLetterRow[]>();
		const fallbackActiveLetterByPatientId = new Map<string, GuaranteeLetterRow>();
		const firstLetterByPatientId = new Map<string, GuaranteeLetterRow>();
		const letterMetaById = new Map<
			string,
			{
				franchisePct: number;
				exclusionsSet: Set<string>;
				exclusionsLower: string[];
				exclusionCache: Map<string, boolean>;
			}
		>();

		for (const letter of letters) {
			if (!firstLetterByPatientId.has(letter.patientId)) {
				firstLetterByPatientId.set(letter.patientId, letter);
			}
			const isActive = letter.status === "active" || letter.status === "approved";
			if (isActive && !fallbackActiveLetterByPatientId.has(letter.patientId)) {
				fallbackActiveLetterByPatientId.set(letter.patientId, letter);
			}
			if (
				isActive &&
				(!contractId || letter.contractId === contractId) &&
				(!insurerKey || insurerKey === "all" || letter.insurerKey === insurerKey)
			) {
				const bucket = eligibleActiveLettersByPatientId.get(letter.patientId);
				if (bucket) {
					bucket.push(letter);
				} else {
					eligibleActiveLettersByPatientId.set(letter.patientId, [letter]);
				}
			}
			const exclusionsLower = (letter.programExclusions || [])
				.map((ex) => ex.trim().toLowerCase())
				.filter((ex) => ex.length > 0);
			letterMetaById.set(letter.id, {
				franchisePct: parseStrictFiniteNumber(letter.franchisePct) ?? 0,
				exclusionsSet: new Set(exclusionsLower),
				exclusionsLower,
				exclusionCache: new Map(),
			});
		}

		const pickBestLetterForTreatment = (
			patientUuid: string,
			visitDateIso: string,
		): GuaranteeLetterRow | undefined => {
			const eligible = eligibleActiveLettersByPatientId.get(patientUuid);
			if (eligible) {
				for (const l of eligible) {
					if ((!l.validFrom || l.validFrom <= visitDateIso) && (!l.validUntil || l.validUntil >= visitDateIso)) {
						return l;
					}
				}
			}
			return fallbackActiveLetterByPatientId.get(patientUuid) ?? firstLetterByPatientId.get(patientUuid);
		};
		const matchedInsurerNameLower = matchedInsurer?.name.toLowerCase() ?? null;
		const searchLower = search && search.trim() ? search.trim().toLowerCase() : null;

		const canonicalRecords: DmsRegistryRecord[] = [];
		const serviceRecords: Array<{
			id: string;
			visitId: string;
			visitDate: string;
			patientId: string;
			patientFullName: string;
			policyNumber: string;
			letterNumber?: string;
			insurerName: string;
			serviceCode804n: string;
			serviceName: string;
			diagnosisCodeMkb10: string;
			toothNumber?: number | string;
			quantity: number;
			unitPriceRub: number;
			unitPriceKopecks: number;
			totalPriceRub: number;
			totalPriceKopecks: number;
			dmsCoveredRub: number;
			dmsCoveredKopecks: number;
			patientPaidRub: number;
			patientPaidKopecks: number;
			doctorFullName: string;
			isExcluded: boolean;
			exclusionReason?: string;
		}> = [];

		const representedLetterIds = new Set<string>();

		for (const tr of treatments) {
			const visitDateIso = tr.visitSignedAt
				? formatDateKeyInTimeZone(tr.visitSignedAt, resolvedClinicTimeZone)
				: tr.visitCreatedAt
					? formatDateKeyInTimeZone(tr.visitCreatedAt, resolvedClinicTimeZone)
					: startDateStr;

			if (visitDateIso < startDateStr || visitDateIso > endDateStr) {
				continue;
			}
			if (tr.status === "cancelled" || tr.visitStatus === "voided") {
				continue;
			}

			const letter = pickBestLetterForTreatment(tr.patientId, visitDateIso);
			const adminProfile = tr.patientAdminProfile;
			const policyNumber = letter?.policyNumber || adminProfile?.insurancePolicyNumber || "";

			const hasDms = Boolean(letter || adminProfile?.insurancePolicyNumber || adminProfile?.insuranceContractId);
			if (!hasDms) continue;

			if (contractId && letter?.contractId !== contractId && adminProfile?.insuranceContractId !== contractId) {
				continue;
			}

			const serviceInsurerName = letter?.insurerName || insurerTitle;
			if (insurerKey && insurerKey !== "all") {
				if (letter && letter.insurerKey !== insurerKey) continue;
				if (!letter && matchedInsurerNameLower && !serviceInsurerName.toLowerCase().includes(matchedInsurerNameLower)) {
					continue;
				}
			}

			if (letter) {
				representedLetterIds.add(letter.id);
			}

			const parsedQty = parseStrictFiniteNumber(tr.quantity);
			const quantity = Math.max(1, Math.round(parsedQty !== null && parsedQty > 0 ? parsedQty : 1));
			const unitPriceKopRaw = resolveDbKopecks(tr.unitPriceKopecks, null);
			const fallbackPriceKop = resolveDbKopecks(tr.priceKopecks, null);
			const unitPriceKop = unitPriceKopRaw > 0 ? unitPriceKopRaw : fallbackPriceKop;
			const discountKop = resolveDbKopecks(tr.discountKopecks, null);
			const totalGrossKop = Math.max(0, unitPriceKop * quantity - discountKop);
			const unitPriceRub = kopecksToRubles(unitPriceKop);
			const totalPriceRub = kopecksToRubles(totalGrossKop);

			const code804n = tr.catalogOrder804nCode || tr.catalogCode || "";
			const serviceName = tr.title || tr.catalogTitle || "";
			const serviceNameLower = serviceName.toLowerCase();
			const toothCode = tr.toothCode ? Number(tr.toothCode.replace(/\D/g, "")) : undefined;

			const letterMeta = letter ? letterMetaById.get(letter.id) : undefined;
			const franchisePct = letterMeta?.franchisePct ?? 0;
			let isExcluded = false;
			if (letterMeta) {
				if (letterMeta.exclusionsSet.has(serviceNameLower)) {
					isExcluded = true;
				} else {
					const cachedExclusion = letterMeta.exclusionCache.get(serviceNameLower);
					if (cachedExclusion !== undefined) {
						isExcluded = cachedExclusion;
					} else {
						isExcluded = letterMeta.exclusionsLower.some((ex) =>
							serviceNameLower.includes(ex),
						);
						letterMeta.exclusionCache.set(serviceNameLower, isExcluded);
					}
				}
			}

			let patientPaidKop = 0;
			let insurerClaimKop = totalGrossKop;

			if (isExcluded) {
				patientPaidKop = totalGrossKop;
				insurerClaimKop = 0;
			} else {
				const split = calculateItemDmsSplit(totalGrossKop, franchisePct, true);
				patientPaidKop = split.patientKopecks;
				insurerClaimKop = split.insurerKopecks;
			}

			const patientPaidRub = kopecksToRubles(patientPaidKop);
			const dmsCoveredRub = kopecksToRubles(insurerClaimKop);
			const genderVal: "M" | "F" | "М" | "Ж" | "" =
				adminProfile?.gender === "female"
					? "Ж"
					: adminProfile?.gender === "male"
						? "М"
						: "";

			let icd10 = "";
			let icd10Desc = tr.visitDiagnosis || "";
			if (tr.visitDiagnosis) {
				const match = tr.visitDiagnosis.match(/[A-Z]\d{2}(\.\d{1,2})?/i);
				if (match) {
					icd10 = match[0].toUpperCase();
				}
			}

			if (searchLower) {
				const matchSearch =
					tr.patientFullName.toLowerCase().includes(searchLower) ||
					policyNumber.toLowerCase().includes(searchLower) ||
					serviceNameLower.includes(searchLower) ||
					code804n.toLowerCase().includes(searchLower);
				if (!matchSearch) continue;
			}

			const doctorName = tr.doctorFullName || "";
			const doctorSpecialty = extractSpecialtiesLabel(tr.doctorSpecialties);

			canonicalRecords.push({
				recordId: tr.id,
				serviceDate: visitDateIso,
				patientFullName: tr.patientFullName,
				patientBirthDate: tr.patientBirthDate || "",
				patientGender: genderVal,
				patientSnils: adminProfile?.snils || undefined,
				policyNumber,
				guaranteeLetterNumber: letter?.letterNumber || "",
				guaranteeLetterDate: letter?.issueDate || undefined,
				icd10Code: icd10,
				icd10DescriptionRu: icd10Desc,
				toothNumberFdi: toothCode && toothCode > 0 ? toothCode : undefined,
				serviceCode804n: code804n,
				serviceNameRu: serviceName,
				doctorFullName: doctorName,
				...(doctorSpecialty ? { doctorSpecialtyRu: doctorSpecialty } : {}),
				quantity,
				unitPriceKopecks: unitPriceKop,
				totalGrossKopecks: totalGrossKop,
				franchisePercent: Math.round(franchisePct),
				patientPaidKopecks: patientPaidKop,
				insurerClaimKopecks: insurerClaimKop,
			});

			serviceRecords.push({
				id: tr.id,
				visitId: tr.visitId || tr.id,
				visitDate: visitDateIso,
				patientId: tr.patientId,
				patientFullName: tr.patientFullName,
				policyNumber,
				...(letter?.letterNumber ? { letterNumber: letter.letterNumber } : {}),
				insurerName: serviceInsurerName,
				serviceCode804n: code804n,
				serviceName,
				diagnosisCodeMkb10: icd10,
				...(toothCode !== undefined ? { toothNumber: toothCode } : {}),
				quantity,
				unitPriceRub,
				unitPriceKopecks: unitPriceKop,
				totalPriceRub,
				totalPriceKopecks: totalGrossKop,
				dmsCoveredRub,
				dmsCoveredKopecks: insurerClaimKop,
				patientPaidRub,
				patientPaidKopecks: patientPaidKop,
				doctorFullName: doctorName,
				isExcluded,
				...(isExcluded ? { exclusionReason: "Услуга входит в исключения полиса ДМС" } : {}),
			});
		}

		// 6. Независимые гарантийные письма с использованным лимитом, не представленные через treatmentItems
		for (const letter of letters) {
			if (representedLetterIds.has(letter.id)) continue;
			const usedAmountKop = resolveDbKopecks(letter.usedAmountKopecks, null);
			if (usedAmountKop <= 0) continue;

			const letterDateIso = letter.issueDate || startDateStr;
			if (letterDateIso < startDateStr || letterDateIso > endDateStr) {
				if (letter.validUntil < startDateStr || letter.validFrom > endDateStr) {
					continue;
				}
			}

			const unitPriceKop = usedAmountKop;
			const totalGrossKop = unitPriceKop;
			const unitPriceRub = kopecksToRubles(unitPriceKop);
			const totalPriceRub = unitPriceRub;
			const franchisePct = parseStrictFiniteNumber(letter.franchisePct) ?? 0;
			const split = calculateItemDmsSplit(totalGrossKop, franchisePct, true);
			const patientPaidKop = split.patientKopecks;
			const insurerClaimKop = split.insurerKopecks;
			const patientPaidRub = kopecksToRubles(patientPaidKop);
			const dmsCoveredRub = kopecksToRubles(insurerClaimKop);

			const code804n = firstStringEntry(letter.approvedServiceCodes);
			const serviceName = letter.notes?.trim() || "Оказание стоматологической помощи по гарантийному письму";
			const toothCode = Number(firstStringEntry(letter.approvedTeethFdi).replace(/\D/g, "")) || undefined;
			const icd10 = firstStringEntry(letter.approvedDiagnosisCodes);

			if (searchLower) {
				const matchSearch =
					letter.patientFullName.toLowerCase().includes(searchLower) ||
					letter.policyNumber.toLowerCase().includes(searchLower) ||
					letter.letterNumber.toLowerCase().includes(searchLower) ||
					serviceName.toLowerCase().includes(searchLower);
				if (!matchSearch) continue;
			}

			const letterAdminProfile = patientProfileByLetterId.get(letter.id);
			const letterGender: "M" | "F" | "М" | "Ж" | "" =
				letterAdminProfile?.gender === "female"
					? "Ж"
					: letterAdminProfile?.gender === "male"
						? "М"
						: "";

			canonicalRecords.push({
				recordId: letter.id,
				serviceDate: letterDateIso,
				patientFullName: letter.patientFullName,
				patientBirthDate: letter.patientBirthDate || "",
				patientGender: letterGender,
				patientSnils: letterAdminProfile?.snils || undefined,
				policyNumber: letter.policyNumber,
				guaranteeLetterNumber: letter.letterNumber,
				guaranteeLetterDate: letter.issueDate,
				icd10Code: icd10,
				icd10DescriptionRu: letter.notes?.trim() || "",
				toothNumberFdi: toothCode,
				serviceCode804n: code804n,
				serviceNameRu: serviceName,
				doctorFullName: "",
				quantity: 1,
				unitPriceKopecks: unitPriceKop,
				totalGrossKopecks: totalGrossKop,
				franchisePercent: Math.round(franchisePct),
				patientPaidKopecks: patientPaidKop,
				insurerClaimKopecks: insurerClaimKop,
			});

			serviceRecords.push({
				id: letter.id,
				visitId: letter.id,
				visitDate: letterDateIso,
				patientId: letter.patientId,
				patientFullName: letter.patientFullName,
				policyNumber: letter.policyNumber,
				letterNumber: letter.letterNumber,
				insurerName: letter.insurerName,
				serviceCode804n: code804n,
				serviceName,
				diagnosisCodeMkb10: icd10,
				...(toothCode !== undefined ? { toothNumber: toothCode } : {}),
				quantity: 1,
				unitPriceRub,
				unitPriceKopecks: unitPriceKop,
				totalPriceRub,
				totalPriceKopecks: totalGrossKop,
				dmsCoveredRub,
				dmsCoveredKopecks: insurerClaimKop,
				patientPaidRub,
				patientPaidKopecks: patientPaidKop,
				doctorFullName: "",
				isExcluded: false,
			});
		}

		const totals = calculateDmsRegistryTotals(canonicalRecords);
		const registryNumber = `РЕЕСТР-${startDateStr.replace(/-/g, "")}-${(insurerKey || "ALL").toUpperCase().slice(0, 8)}`;
		const registryDate = todayDateKeyInTimeZone(resolvedClinicTimeZone, now);

		const registryData: DmsRegistryData = {
			registryNumber,
			registryDate,
			periodStart: startDateStr,
			periodEnd: endDateStr,
			clinic: clinicInfo,
			insuranceCompany: insuranceCompanyInfo,
			records: canonicalRecords,
		};

		if (format === "xml") {
			if (truncated) {
				reply.header("X-Dente-Truncated", "true");
			}
			return reply
				.code(200)
				.header("Content-Type", "application/xml; charset=utf-8")
				.header("Content-Disposition", buildSafeAttachmentHeader(`${registryNumber}.xml`))
				.send(generateDmsRegistryXml(registryData));
		}

		if (format === "csv") {
			if (truncated) {
				reply.header("X-Dente-Truncated", "true");
			}
			return reply
				.code(200)
				.header("Content-Type", "text/csv; charset=utf-8")
				.header("Content-Disposition", buildSafeAttachmentHeader(`${registryNumber}.csv`))
				.send(generateDmsRegistryCsv(registryData));
		}

		return reply.code(200).send({
			...registryData,
			serviceRecords,
			totals,
			truncated,
		});
		},
	});
}
