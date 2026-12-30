import type { FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	payments,
	treatmentItems,
	users,
	visits,
} from "../../../db/schema.js";
import { registerReportRoutes } from "../../../routes/reports.js";
import { resetAuthSecretCacheForTests } from "../../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../../security/identity.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { currentMonthPeriod } from "../../../services/reports/managerReports.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../../support/tenantTestApp.js";

const FIXTURE_SECRET = "manager-reports-suite-rls-secret-".padEnd(48, "m");

export function getTenantConfig(suffix = "0401") {
	const ns = `managerReportsSuite:${suffix}`;
	return {
		orgId: fixtureUuid(ns, 1),
		clinicId: fixtureUuid(ns, 2),
		doctorId: fixtureUuid(ns, 3),
		chairId: fixtureUuid(ns, 4),
		patientOld: fixtureUuid(ns, 5),
		patientNew: fixtureUuid(ns, 6),
		visitId: fixtureUuid(ns, 7),
		appointmentId: fixtureUuid(ns, 8),
	};
}

const defaultCfg = getTenantConfig("0401");
export const ORG_ID = defaultCfg.orgId;
export const CLINIC_ID = defaultCfg.clinicId;
export const DOCTOR_ID = defaultCfg.doctorId;
export const CHAIR_ID = defaultCfg.chairId;
export const PATIENT_OLD = defaultCfg.patientOld;
export const PATIENT_NEW = defaultCfg.patientNew;
export const VISIT_ID = defaultCfg.visitId;
export const APPOINTMENT_ID = defaultCfg.appointmentId;
export let ORG_HEADERS: Record<string, string> = {};

function restoreEnv(saved: Record<string, string | undefined>): void {
	for (const [key, value] of Object.entries(saved)) {
		if (value === undefined) {
			Reflect.deleteProperty(process.env, key);
		} else {
			process.env[key] = value;
		}
	}
}

export function isMissingDatabase(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /ECONNREFUSED|ENOTFOUND|password authentication|does not exist|getaddrinfo|Connection terminated/i.test(
		message,
	);
}

export function getReportDates() {
	const period = currentMonthPeriod();
	const inPeriod = new Date(period.from.getTime() + 12 * 60 * 60 * 1000);
	const longAgo = new Date(period.from.getTime() - 300 * 24 * 60 * 60 * 1000);
	return { period, inPeriod, longAgo };
}

export async function removeFixtureRows(cfg = defaultCfg): Promise<void> {
	await purgeFixtureOrganizations([cfg.orgId]);
}

export async function seedFixtureRows(
	inPeriod: Date,
	longAgo: Date,
	cfg = defaultCfg,
	options?: { skipUnlinkedRefund?: boolean },
): Promise<void> {
	await withFixtureTenant(cfg.orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({ id: cfg.orgId, name: `Клиника отчётов ${cfg.orgId.slice(-4)}` })
			.onConflictDoNothing();
		await tx
			.insert(clinics)
			.values({
				id: cfg.clinicId,
				organizationId: cfg.orgId,
				name: "Главная",
				timezone: "Europe/Moscow",
			})
			.onConflictDoNothing();
		await tx
			.insert(chairs)
			.values({
				id: cfg.chairId,
				organizationId: cfg.orgId,
				clinicId: cfg.clinicId,
				name: "Кресло 1",
			})
			.onConflictDoNothing();
		await tx
			.insert(users)
			.values({
				id: cfg.doctorId,
				organizationId: cfg.orgId,
				fullName: "Петров Пётр Петрович",
				role: "owner",
				isActive: true,
			})
			.onConflictDoNothing();
		await tx
			.insert(patients)
			.values([
				{ id: cfg.patientOld, organizationId: cfg.orgId, fullName: "Старый Пациент Иванович" },
				{ id: cfg.patientNew, organizationId: cfg.orgId, fullName: "Новый Пациент Петрович" },
			])
			.onConflictDoNothing();

		await tx
			.insert(appointments)
			.values([
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientOld,
					doctorUserId: cfg.doctorId,
					chairId: cfg.chairId,
					status: "completed",
					startsAt: longAgo,
					endsAt: new Date(longAgo.getTime() + 60 * 60_000),
				},
				{
					id: cfg.appointmentId,
					organizationId: cfg.orgId,
					patientId: cfg.patientOld,
					doctorUserId: cfg.doctorId,
					chairId: cfg.chairId,
					status: "completed",
					startsAt: inPeriod,
					endsAt: new Date(inPeriod.getTime() + 90 * 60_000),
				},
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientNew,
					doctorUserId: cfg.doctorId,
					chairId: cfg.chairId,
					status: "completed",
					startsAt: new Date(inPeriod.getTime() + 3 * 60 * 60_000),
					endsAt: new Date(inPeriod.getTime() + 4 * 60 * 60_000),
				},
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientNew,
					doctorUserId: cfg.doctorId,
					chairId: cfg.chairId,
					status: "cancelled",
					startsAt: new Date(inPeriod.getTime() + 6 * 60 * 60_000),
					endsAt: new Date(inPeriod.getTime() + 7 * 60 * 60_000),
				},
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientNew,
					doctorUserId: cfg.doctorId,
					chairId: cfg.chairId,
					status: "no_show",
					startsAt: new Date(inPeriod.getTime() + 8 * 60 * 60_000),
					endsAt: new Date(inPeriod.getTime() + 9 * 60 * 60_000),
				},
			])
			.onConflictDoNothing();

		await tx
			.insert(visits)
			.values({
				id: cfg.visitId,
				organizationId: cfg.orgId,
				patientId: cfg.patientOld,
				appointmentId: cfg.appointmentId,
				status: "signed",
				createdAt: inPeriod,
			})
			.onConflictDoNothing();

		const paymentRows: Array<{
			organizationId: string;
			patientId: string;
			visitId?: string | undefined;
			amountKopecks: bigint;
			status: "planned" | "paid" | "refunded" | "voided";
			paidAt: Date;
		}> = [
			{
				organizationId: cfg.orgId,
				patientId: cfg.patientOld,
				visitId: cfg.visitId,
				amountKopecks: 1_000_000n,
				status: "paid",
				paidAt: inPeriod,
			},
			{
				organizationId: cfg.orgId,
				patientId: cfg.patientOld,
				visitId: cfg.visitId,
				amountKopecks: 5_000_000n,
				status: "planned",
				paidAt: inPeriod,
			},
		];

		if (!options?.skipUnlinkedRefund) {
			paymentRows.push({
				organizationId: cfg.orgId,
				patientId: cfg.patientNew,
				visitId: undefined,
				amountKopecks: 700_000n,
				status: "refunded",
				paidAt: inPeriod,
			});
		}

		await tx.insert(payments).values(paymentRows).onConflictDoNothing();

		await tx
			.insert(treatmentItems)
			.values([
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientOld,
					visitId: cfg.visitId,
					title: "Лечение кариеса",
					quantity: "2",
					priceKopecks: 800_000n,
					unitPriceKopecks: 800_000n,
					discountKopecks: 200_000n,
					status: "completed",
				},
				{
					organizationId: cfg.orgId,
					patientId: cfg.patientOld,
					visitId: cfg.visitId,
					title: "Гигиена",
					quantity: "1",
					priceKopecks: 1_600_000n,
					unitPriceKopecks: 1_600_000n,
					discountKopecks: 0n,
					status: "completed",
				},
			])
			.onConflictDoNothing();
	});
}

export interface OtherOrgReportsSession {
	otherOrgId: string;
	otherOwnerId: string;
	otherHeaders: Record<string, string>;
	cleanup: () => Promise<void>;
}

export async function createOtherOrgReportsSession(
	suffix: string,
): Promise<OtherOrgReportsSession> {
	const ns = `managerReportsSuiteOther:${suffix}`;
	const otherOrgId = fixtureUuid(ns, 1);
	const otherOwnerId = fixtureUuid(ns, 2);

	await purgeFixtureOrganizations([otherOrgId]);
	await withFixtureTenant(otherOrgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({ id: otherOrgId, name: `Чужая клиника отчётов ${suffix}` })
			.onConflictDoNothing();
		await tx
			.insert(users)
			.values({
				id: otherOwnerId,
				organizationId: otherOrgId,
				fullName: "Чужой Руководитель",
				role: "owner",
				isActive: true,
			})
			.onConflictDoNothing();
	});

	const clinicToken = signToken({ organizationId: otherOrgId }, FIXTURE_SECRET, 3600);
	const issued = await issueStaffSession({
		organizationId: otherOrgId,
		user: {
			id: otherOwnerId,
			fullName: "Чужой Руководитель",
			role: "owner",
		},
	});

	return {
		otherOrgId,
		otherOwnerId,
		otherHeaders: {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		},
		cleanup: async () => {
			invalidateStaffSessionCache(otherOwnerId, otherOrgId);
			await purgeFixtureOrganizations([otherOrgId]);
		},
	};
}

export interface ManagerReportsTestContext {
	app: FastifyInstance;
	databaseAvailable: boolean;
	savedEnv: Record<string, string | undefined>;
	orgId: string;
	clinicId: string;
	doctorId: string;
	chairId: string;
	patientOld: string;
	patientNew: string;
	visitId: string;
	appointmentId: string;
	headers: Record<string, string>;
}

export async function setupReportsContext(
	suffix = "0401",
	options?: { skipUnlinkedRefund?: boolean },
): Promise<ManagerReportsTestContext> {
	const cfg = getTenantConfig(suffix);
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
	};
	process.env.NODE_ENV = "test";
	process.env.AUTH_TOKEN_SECRET = FIXTURE_SECRET;
	process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
	process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
	process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
	Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
	resetAuthSecretCacheForTests();

	const app = createTenantTestApp();
	await registerReportRoutes(app);

	const { inPeriod, longAgo } = getReportDates();
	let databaseAvailable = true;
	let headers: Record<string, string> = {};

	try {
		await removeFixtureRows(cfg);
		await seedFixtureRows(inPeriod, longAgo, cfg, options);

		const clinicToken = signToken({ organizationId: cfg.orgId }, FIXTURE_SECRET, 3600);
		const issued = await issueStaffSession({
			organizationId: cfg.orgId,
			user: {
				id: cfg.doctorId,
				fullName: "Петров Пётр Петрович",
				role: "owner",
			},
		});
		headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		};
		ORG_HEADERS = headers;
	} catch (error) {
		if (!isMissingDatabase(error)) throw error;
		databaseAvailable = false;
	}

	return {
		app,
		databaseAvailable,
		savedEnv,
		orgId: cfg.orgId,
		clinicId: cfg.clinicId,
		doctorId: cfg.doctorId,
		chairId: cfg.chairId,
		patientOld: cfg.patientOld,
		patientNew: cfg.patientNew,
		visitId: cfg.visitId,
		appointmentId: cfg.appointmentId,
		headers,
	};
}

export async function teardownReportsContext(ctx: ManagerReportsTestContext): Promise<void> {
	invalidateStaffSessionCache(ctx.doctorId, ctx.orgId);
	await ctx.app.close();
	if (ctx.databaseAvailable) {
		await purgeFixtureOrganizations([ctx.orgId]);
	}
	restoreEnv(ctx.savedEnv);
	resetAuthSecretCacheForTests();
}
