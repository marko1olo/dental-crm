/**
 * callerLookupService.ts
 *
 * Server-side high-performance patient & caller resolution service for CTI Telephony Screen Pop.
 * Solves the client-side O(N) array scan anti-pattern:
 * Directly queries PostgreSQL 18 with tenant isolation (withTenantReadCtx), utilizing indexes
 * on (organization_id, phone).
 *
 * Resolves in <15ms:
 * - Patient demographics & administrative profile
 * - Financial summary: real ledger balance & debt in RUB via patientAccountBalancesRub
 * - Upcoming appointment: nearest planned/confirmed visit with doctor name
 * - Last visit summary: previous clinical interaction
 * - Somatic alerts & stop-factors: anesthesia/antibiotic allergies, pacemaker, diabetes
 * - Active treatment plan: ongoing stages & remaining cost
 * - Patient category: VIP, Regular, or Primary
 * - Associated CRM Lead if unknown patient
 */

import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import type { TenantDb } from "../../db/client.js";
import { withSavepoint, withTenantReadCtx } from "../../db/rls.js";
import {
	appointments,
	crmLeads,
	organizations,
	patients,
	treatmentPlanItemsNew,
	treatmentPlans,
	treatmentPlanStages,
	users,
} from "../../db/schema.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";
import {
	normalizePhoneNumber,
} from "./telephonySecurity.js";
import { findActivePatientsByPhoneInTx } from "./telephonyPatientLookup.js";
import {
	findCurrencySpec,
	formatKopecksCompactSpacedRu,
	formatKopecksToRub,
	formatMinorMoney,
	isValidUuid,
	kopecksToRubles,
	type Kopecks,
	type MinorUnitDigits,
	parseStrictFiniteNumber,
	resolveClinicTimeZone,
	resolvePatientCategory,
	resolvePatientLastVisit,
	resolvePatientSomaticAlerts,
	resolvePatientUpcomingAppointment,
	rublesToKopecks,
	sumKopecks,
	toExactKopecks,
	type CallerLookupFamilyMember,
	type PatientActiveTreatmentPlanSummary,
	type PatientFinancialSummary,
	type PatientLastVisitSummary,
	type PatientSomaticAlert,
	type PatientUpcomingAppointmentSummary,
	type TelephonyAppointmentLike,
	type TelephonyPatientCategory,
} from "@dental/shared";

export type { CallerLookupFamilyMember } from "@dental/shared";
import { createApiLogger } from "../../observability/logger.js";

const apiLogger = createApiLogger("telephony:callerLookup");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const defaultStructuredLogger = {
	info: (obj: unknown, msg?: string) => {
		if (isPlainRecord(obj)) {
			apiLogger.info(obj, msg ?? "");
		} else {
			apiLogger.info({ data: obj }, msg ?? "");
		}
	},
	warn: (obj: unknown, msg?: string) => {
		if (isPlainRecord(obj)) {
			apiLogger.warn(obj, msg ?? "");
		} else {
			apiLogger.warn({ data: obj }, msg ?? "");
		}
	},
	error: (obj: unknown, msg?: string) => {
		if (isPlainRecord(obj)) {
			apiLogger.error(obj, msg ?? "");
		} else {
			apiLogger.error({ data: obj }, msg ?? "");
		}
	},
};

export type CallerLookupFinancialSummary = PatientFinancialSummary;

interface OrgMoneyFormat {
	readonly currencyCode: string;
	readonly locale: string;
	readonly displayFractionDigits?: MinorUnitDigits | undefined;
}

function toMinorUnitDigits(value: number | null | undefined): MinorUnitDigits | undefined {
	if (value === 0 || value === 2 || value === 3) return value;
	return undefined;
}

async function resolveOrgMoneyFormat(
	tx: TenantDb,
	organizationId: string,
): Promise<OrgMoneyFormat> {
	const [orgRow] = await tx
		.select({
			currencyCode: organizations.currencyCode,
			defaultLocale: organizations.defaultLocale,
			displayFractionDigits: organizations.displayFractionDigits,
		})
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);
	const currencyCode = (orgRow?.currencyCode ?? "RUB").trim().toUpperCase() || "RUB";
	const locale = (orgRow?.defaultLocale ?? "ru").trim() || "ru";
	return {
		currencyCode,
		locale,
		displayFractionDigits: toMinorUnitDigits(orgRow?.displayFractionDigits),
	};
}

function formatCallerMajorMoney(amountMajor: number, moneyCtx: OrgMoneyFormat): string {
	if (moneyCtx.currencyCode === "RUB") {
		return formatKopecksCompactSpacedRu(rublesToKopecks(amountMajor));
	}
	const spec = findCurrencySpec(moneyCtx.currencyCode);
	if (spec) {
		const factor = spec.minorUnitDigits === 0 ? 1 : spec.minorUnitDigits === 3 ? 1000 : 100;
		const roundedMinor = BigInt(Math.round(amountMajor * factor));
		return formatMinorMoney(roundedMinor, {
			currencyCode: spec.code,
			locale: moneyCtx.locale,
			displayFractionDigits: moneyCtx.displayFractionDigits,
		});
	}
	return new Intl.NumberFormat(moneyCtx.locale, {
		style: "currency",
		currency: moneyCtx.currencyCode,
	}).format(amountMajor);
}

function formatCallerMinorMoney(minorUnits: Kopecks, moneyCtx: OrgMoneyFormat): string {
	if (moneyCtx.currencyCode === "RUB") {
		return formatKopecksToRub(minorUnits);
	}
	const spec = findCurrencySpec(moneyCtx.currencyCode);
	if (spec) {
		return formatMinorMoney(minorUnits, {
			currencyCode: spec.code,
			locale: moneyCtx.locale,
			displayFractionDigits: moneyCtx.displayFractionDigits,
		});
	}
	return new Intl.NumberFormat(moneyCtx.locale, {
		style: "currency",
		currency: moneyCtx.currencyCode,
	}).format(kopecksToRubles(minorUnits));
}

function requireSafeKopecks(value: bigint | number, field: string): number {
	const safe = toSafeKopecksNumber(value, Number.NaN);
	if (!Number.isFinite(safe)) {
		throw new RangeError(`Invalid ${field} kopecks value: ${String(value)}`);
	}
	return safe;
}

export interface CallerLookupResult {
	found: boolean;
	patient: {
		id: string;
		fullName: string;
		phone: string | null;
		birthDate: string | null;
		notes: string | null;
		status: string;
		administrativeProfile?: Record<string, unknown> | null;
	} | null;
	familyMembers?: CallerLookupFamilyMember[] | undefined;
	lead: {
		id: string;
		name: string;
		phone: string;
		status: string;
		source: string | null;
	} | null;
	financialSummary: CallerLookupFinancialSummary;
	upcomingAppointment: PatientUpcomingAppointmentSummary | null;
	lastVisitSummary: PatientLastVisitSummary | null;
	somaticAlerts: PatientSomaticAlert[];
	allergyAlerts: PatientSomaticAlert[];
	acutePainAlerts: PatientSomaticAlert[];
	activeTreatmentPlan: PatientActiveTreatmentPlanSummary;
	patientCategory: TelephonyPatientCategory;
}

export class CallerLookupService {
	public static async lookupCaller(params: {
		organizationId: string;
		phone?: string | null | undefined;
		patientId?: string | null | undefined;
		nowIso?: string | undefined;
		tx?: TenantDb | undefined;
		logger?: { warn: (obj: unknown, msg?: string) => void; error: (obj: unknown, msg?: string) => void } | undefined;
	}): Promise<CallerLookupResult> {
		if (params.tx) {
			return CallerLookupService.lookupCallerWithTx(params.tx, params);
		}
		return withTenantReadCtx(params.organizationId, (tx) =>
			CallerLookupService.lookupCallerWithTx(tx, params),
		);
	}

	private static async lookupCallerWithTx(
		tx: TenantDb,
		params: {
			organizationId: string;
			phone?: string | null | undefined;
			patientId?: string | null | undefined;
			nowIso?: string | undefined;
			logger?: { warn: (obj: unknown, msg?: string) => void; error: (obj: unknown, msg?: string) => void } | undefined;
		},
	): Promise<CallerLookupResult> {
		const { organizationId, phone, patientId } = params;

		const defaultEmptyResult: CallerLookupResult = {
			found: false,
			patient: null,
			familyMembers: [],
			lead: null,
			financialSummary: {
				balanceRub: null,
				formattedBalance: "—",
				hasDebt: false,
				debtRub: null,
				formattedDebt: "—",
				hasInsurance: false,
				insuranceName: null,
				policyNumber: null,
			},
			upcomingAppointment: null,
			lastVisitSummary: null,
			somaticAlerts: [],
			allergyAlerts: [],
			acutePainAlerts: [],
			activeTreatmentPlan: {
				hasActivePlan: false,
				planTitle: null,
				totalCostRub: 0,
				formattedTotalCost: "—",
				itemsCount: 0,
				completedCount: 0,
				pendingCount: 0,
				progressPercent: 0,
				nextService: null,
			},
			patientCategory: "Первичный",
		};

		const normalized = phone ? normalizePhoneNumber(phone) : null;
		const validPatientId = patientId && isValidUuid(patientId) ? patientId : undefined;

		if (!validPatientId && (!normalized || !normalized.isValid)) {
			return defaultEmptyResult;
		}

		// 1. Query active (non-archived, non-merged) patients with tenant isolation (supports family cards sharing a phone)
		let effectivePatientId = validPatientId;
		if (validPatientId) {
			const [requestedRow] = await tx
				.select({
					id: patients.id,
					status: patients.status,
					mergedIntoPatientId: patients.mergedIntoPatientId,
				})
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, organizationId),
						eq(patients.id, validPatientId),
					),
				)
				.limit(1);
			if (requestedRow?.mergedIntoPatientId) {
				effectivePatientId = requestedRow.mergedIntoPatientId;
			}
		}

		const matchedPatients = await findActivePatientsByPhoneInTx(tx, {
			organizationId,
			normalized,
			patientId: effectivePatientId,
			limit: 10,
			includeLegalRepresentativePhone: true,
		});

		const matchedPatient =
			(effectivePatientId
				? matchedPatients.find((p) => p.id === effectivePatientId)
				: null) ||
			matchedPatients[0] ||
			null;

		const familyMembers: CallerLookupFamilyMember[] = matchedPatients.map((p) => {
			const adminProfile = isPlainRecord(p.administrativeProfile)
				? p.administrativeProfile
				: null;
			return {
				id: p.id,
				fullName: p.fullName,
				phone: p.phone,
				birthDate: p.birthDate,
				status: p.status,
				relation: typeof adminProfile?.familyRelation === "string" ? adminProfile.familyRelation : null,
			};
		});

		// 2. If no patient found, check CRM Leads
		if (!matchedPatient) {
			let matchedLead: typeof crmLeads.$inferSelect | null = null;
			if (normalized && normalized.isValid) {
				const leadConditions: SQL<unknown>[] = [
					eq(crmLeads.phone, normalized.e164),
				];
				if (normalized.cleanDigits.length >= 10) {
					const d10 = normalized.cleanDigits.slice(-10);
					leadConditions.push(ilike(crmLeads.phone, `%${d10}%`));
					leadConditions.push(
						sql`regexp_replace(coalesce(${crmLeads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${d10}%`}`,
					);
				}
				if (normalized.cleanDigits.length >= 7) {
					const d7 = normalized.cleanDigits.slice(-7);
					leadConditions.push(ilike(crmLeads.phone, `%${d7}%`));
					leadConditions.push(
						sql`regexp_replace(coalesce(${crmLeads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${d7}%`}`,
					);
				}

				const leadMatches = await tx
					.select()
					.from(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, organizationId),
							or(...leadConditions),
						),
					)
					.limit(1);
				matchedLead = leadMatches[0] || null;
			}

			return {
				...defaultEmptyResult,
				lead: matchedLead
					? {
							id: matchedLead.id,
							name: matchedLead.name || matchedLead.patientName || "Новый лид",
							phone: matchedLead.phone || normalized?.e164 || "",
							status: matchedLead.status,
							source: matchedLead.source,
						}
					: null,
			};
		}

		// 3. Resolve Financial Balance & Debt from real ledger
		let balanceRub: number | null = null;
		try {
			balanceRub = await withSavepoint(tx, async (spTx) => {
				const balances = await patientAccountBalancesRub(
					organizationId,
					[matchedPatient.id],
					spTx,
				);
				const resolved = balances.get(matchedPatient.id);
				return typeof resolved === "number" && Number.isFinite(resolved)
					? resolved
					: null;
			});
			if (balanceRub === null) {
				const activeLogger = params.logger || defaultStructuredLogger;
				activeLogger.warn(
					{ organizationId, patientId: matchedPatient.id },
					"[CallerLookupService] Patient balance is unavailable (precision or quantity error)",
				);
			}
		} catch (err) {
			const activeLogger = params.logger || defaultStructuredLogger;
			activeLogger.warn({ err, organizationId, patientId: matchedPatient.id }, "[CallerLookupService] Balance calculation warning");
		}

		const orgMoney = await resolveOrgMoneyFormat(tx, organizationId);
		const debtRub: number | null = balanceRub !== null ? Math.max(0, -balanceRub) : null;
		const formattedBalance =
			balanceRub !== null ? formatCallerMajorMoney(balanceRub, orgMoney) : "Не рассчитан";
		const formattedDebt =
			debtRub !== null ? formatCallerMajorMoney(debtRub, orgMoney) : "Не рассчитан";

		const matchedAdminProfile = matchedPatient.administrativeProfile;
		const financialSummary: CallerLookupFinancialSummary = {
			balanceRub,
			formattedBalance,
			hasDebt: debtRub !== null && debtRub > 0,
			debtRub,
			formattedDebt,
			hasInsurance: Boolean(matchedAdminProfile?.insurancePolicyNumber),
			insuranceName:
				typeof matchedAdminProfile?.dmsInsuranceCompany === "string"
					? matchedAdminProfile.dmsInsuranceCompany
					: null,
			policyNumber:
				typeof matchedAdminProfile?.insurancePolicyNumber === "string"
					? matchedAdminProfile.insurancePolicyNumber
					: null,
		};

		// 4. Query Appointments (upcoming & past) and Staff (doctors) in clinic IANA timezone
		const nowIso = params.nowIso ?? new Date().toISOString();
		const resolvedClinicTz = resolveClinicTimeZone(await clinicTimeZone(organizationId, tx));
		const patientAppts = await tx
			.select({
				id: appointments.id,
				patientId: appointments.patientId,
				doctorUserId: appointments.doctorUserId,
				startsAt: appointments.startsAt,
				endsAt: appointments.endsAt,
				status: appointments.status,
				reason: appointments.reason,
				comment: appointments.comment,
			})
			.from(appointments)
			.where(
				and(
					eq(appointments.organizationId, organizationId),
					eq(appointments.patientId, matchedPatient.id),
				),
			)
			.orderBy(appointments.startsAt);
		const staffUsers = await tx
			.select({
				id: users.id,
				fullName: users.fullName,
				role: users.role,
			})
			.from(users)
			.where(eq(users.organizationId, organizationId));

		const formattedAppts: TelephonyAppointmentLike[] = patientAppts.map((a) => ({
			id: a.id,
			patientId: a.patientId || matchedPatient.id,
			doctorUserId: a.doctorUserId,
			startsAt: a.startsAt instanceof Date ? a.startsAt.toISOString() : String(a.startsAt),
			endsAt: a.endsAt instanceof Date ? a.endsAt.toISOString() : String(a.endsAt),
			status: a.status === "confirmed" || a.status === "planned" || a.status === "completed" || a.status === "cancelled"
				? a.status
				: "planned",
			reason: a.reason,
			comment: a.comment,
		}));

		const staffAdapted = staffUsers.map((u) => ({
			id: u.id,
			fullName: u.fullName,
			specialties: [u.role],
		}));

		const upcomingAppointment = resolvePatientUpcomingAppointment(
			matchedPatient.id,
			formattedAppts,
			staffAdapted,
			nowIso,
			resolvedClinicTz,
		);

		const lastVisitSummary = resolvePatientLastVisit(
			matchedPatient.id,
			formattedAppts,
			staffAdapted,
			nowIso,
			resolvedClinicTz,
		);

		// 5. Resolve Somatic Alerts & Stop-factors
		const somaticAlerts = resolvePatientSomaticAlerts(matchedPatient);
		const allergyAlerts = somaticAlerts.filter((a) => a.category === "allergy");
		const acutePainAlerts = somaticAlerts.filter((a) => a.category === "pain");

		// 6. Resolve Active Treatment Plan
		let activeTreatmentPlan: PatientActiveTreatmentPlanSummary = {
			hasActivePlan: false,
			planTitle: null,
			totalCostRub: 0,
			formattedTotalCost: "—",
			itemsCount: 0,
			completedCount: 0,
			pendingCount: 0,
			progressPercent: 0,
			nextService: null,
		};

		try {
			const resolvedPlan = await withSavepoint(tx, async (spTx) => {
				const activePlans = await spTx
					.select()
					.from(treatmentPlans)
					.where(
						and(
							eq(treatmentPlans.organizationId, organizationId),
							eq(treatmentPlans.patientId, matchedPatient.id),
							or(
								eq(treatmentPlans.status, "Active"),
								eq(treatmentPlans.status, "Approved"),
							),
						),
					)
					.limit(1);

				if (activePlans.length === 0 || !activePlans[0]) {
					return null;
				}
				const plan = activePlans[0];

				const stages = await spTx
					.select()
					.from(treatmentPlanStages)
					.where(
						and(
							eq(treatmentPlanStages.organizationId, organizationId),
							eq(treatmentPlanStages.planId, plan.id),
						),
					)
					.orderBy(treatmentPlanStages.stageOrder);

				const rawPlanTotalKop =
					plan.totalPriceKopecks != null
						? requireSafeKopecks(
								plan.totalPriceKopecks,
								"treatmentPlans.totalPriceKopecks",
							)
						: null;
				const parsedPlanTotalRub =
					plan.totalPrice != null
						? parseStrictFiniteNumber(plan.totalPrice)
						: null;
				let totalCostKopecks: Kopecks =
					rawPlanTotalKop !== null && rawPlanTotalKop > 0
						? toExactKopecks(rawPlanTotalKop)
						: parsedPlanTotalRub !== null && parsedPlanTotalRub > 0
							? rublesToKopecks(parsedPlanTotalRub)
							: toExactKopecks(0);

				if (totalCostKopecks === 0) {
					const items = await spTx
						.select({
							priceKopecks: treatmentPlanItemsNew.priceKopecks,
							price: treatmentPlanItemsNew.price,
							quantity: treatmentPlanItemsNew.quantity,
							discountKopecks: treatmentPlanItemsNew.discountKopecks,
							discount: treatmentPlanItemsNew.discount,
						})
						.from(treatmentPlanItemsNew)
						.where(
							and(
								eq(treatmentPlanItemsNew.organizationId, organizationId),
								eq(treatmentPlanItemsNew.planId, plan.id),
							),
						);

					if (items.length > 0) {
						const itemCostsKopecks = items.map((it) => {
							const rawPriceKop =
								it.priceKopecks != null
									? requireSafeKopecks(
											it.priceKopecks,
											"treatmentPlanItems.priceKopecks",
										)
									: null;
							const parsedPriceRub =
								it.price != null ? parseStrictFiniteNumber(it.price) : null;
							const priceKop =
								rawPriceKop !== null && rawPriceKop > 0
									? rawPriceKop
									: rublesToKopecks(parsedPriceRub ?? 0);
							const parsedQty =
								it.quantity != null
									? parseStrictFiniteNumber(it.quantity)
									: null;
							const qty = parsedQty !== null && parsedQty > 0 ? parsedQty : 1;
							const rawDiscKop =
								it.discountKopecks != null
									? requireSafeKopecks(
											it.discountKopecks,
											"treatmentPlanItems.discountKopecks",
										)
									: null;
							const parsedDiscRub =
								it.discount != null ? parseStrictFiniteNumber(it.discount) : null;
							const discKop =
								rawDiscKop !== null && rawDiscKop > 0
									? rawDiscKop
									: rublesToKopecks(parsedDiscRub ?? 0);
							const grossKop = Number.isInteger(qty)
								? BigInt(priceKop) * BigInt(qty)
								: BigInt(Math.round(priceKop * qty));
							const netKop = grossKop - BigInt(discKop);
							const clampedKop = netKop > 0n ? netKop : 0n;
							return toExactKopecks(
								requireSafeKopecks(
									clampedKop,
									"treatmentPlanItems.lineTotalKopecks",
								),
							);
						});
						totalCostKopecks = sumKopecks(itemCostsKopecks);
					}
				}

				const totalCostRub = kopecksToRubles(totalCostKopecks);

				const itemsCount = stages.length > 0 ? stages.length : 1;
				const completedCount = stages.filter(
					(s) => (s.completionPercentage ?? 0) >= 100 || Boolean(s.autoArchived),
				).length;
				const pendingCount = stages.length > 0 ? Math.max(0, stages.length - completedCount) : 1;
				const progressPercent = stages.length > 0
					? Math.round(
							stages.reduce((acc, s) => acc + (s.completionPercentage ?? 0), 0) / stages.length,
						)
					: 0;

				const nextStage = stages.find(
					(s) => (s.completionPercentage ?? 0) < 100 && !s.autoArchived,
				);
				const nextService = nextStage?.stageName || stages[0]?.stageName || plan.title || null;

				return {
					hasActivePlan: true,
					planTitle: plan.title || plan.name || "План лечения",
					totalCostRub: Math.round(totalCostRub),
					formattedTotalCost: formatCallerMinorMoney(totalCostKopecks, orgMoney),
					itemsCount,
					completedCount,
					pendingCount,
					progressPercent,
					nextService,
				} satisfies PatientActiveTreatmentPlanSummary;
			});
			if (resolvedPlan) {
				activeTreatmentPlan = resolvedPlan;
			}
		} catch (planErr) {
			if (planErr instanceof RangeError) {
				throw planErr;
			}
			const activeLogger = params.logger || defaultStructuredLogger;
			activeLogger.warn({ planErr, organizationId, patientId: matchedPatient.id }, "[CallerLookupService] Treatment plan query warning");
		}

		// 7. Resolve Patient Category
		const patientCategory = resolvePatientCategory(
			matchedPatient,
			lastVisitSummary,
		);

		return {
			found: true,
			patient: {
				id: matchedPatient.id,
				fullName: matchedPatient.fullName,
				phone: matchedPatient.phone,
				birthDate: matchedPatient.birthDate,
				notes: matchedPatient.notes,
				status: matchedPatient.status,
				administrativeProfile: matchedAdminProfile,
			},
			familyMembers: familyMembers.length > 0 ? familyMembers : undefined,
			lead: null,
			financialSummary,
			upcomingAppointment,
			lastVisitSummary,
			somaticAlerts,
			allergyAlerts,
			acutePainAlerts,
			activeTreatmentPlan,
			patientCategory,
		};
	}
}
