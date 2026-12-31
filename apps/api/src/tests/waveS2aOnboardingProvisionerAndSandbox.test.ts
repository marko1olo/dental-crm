import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { handleConfigureClinicSetup } from "../ai/dentalTools/databaseModules/configureClinicSetupTool.js";
import {
	appointments,
	cashBoxes,
	chairs,
	clinics,
	doctorShiftRosters,
	fiscalReceiptQueue,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	userInvitations,
	userOnboardingProgress,
	users,
	visitDiaries,
	visits,
} from "../db/schema.js";
import { registerAnalyticsRoutes } from "../routes/analytics/index.js";
import { registerFinancialPnlRoutes } from "../routes/financialPnl.js";
import { registerFiscalReceiptRoutes } from "../routes/fiscal/fiscalReceiptRoutes.js";
import { registerOnboardingRoutes } from "../routes/onboarding/index.js";
import { registerPayrollRoutes } from "../routes/payroll.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { endPool } from "../db/client.js";
import {
	closeAllTenantTestApps,
	createIdempotentTenantTestApp,
} from "./support/tenantTestApp.js";

const NS = "waveS2aOnboardingProvisionerAndSandbox";
const ORG_AI_ID = fixtureUuid(NS, 1);
const ORG_V2_ID = fixtureUuid(NS, 2);
const ORG_SANDBOX_ID = fixtureUuid(NS, 3);
const OWNER_V2_ID = fixtureUuid(NS, 10);
const OWNER_SB_ID = fixtureUuid(NS, 11);
const DOCTOR_SB_ID = fixtureUuid(NS, 12);
const LIVE_PATIENT_ID = fixtureUuid(NS, 20);
const LIVE_APPT_ID = fixtureUuid(NS, 21);
const LIVE_VISIT_ID = fixtureUuid(NS, 22);
const LIVE_PAYMENT_ID = fixtureUuid(NS, 23);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return typeof val === "object" && val !== null && !Array.isArray(val);
}

describe("Wave S2-A: AI Provisioner v2, Onboarding v2 & Training Sandbox Isolation (PG18)", () => {
	let app: FastifyInstance;
	let clinicTokenV2: string;
	let staffTokenV2: string;
	let clinicTokenSb: string;
	let staffTokenSb: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.KKT_MODEL = "emulator";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "wave-s2a-test-secret-32chars-minimum!!";

		await purgeFixtureOrganizations([ORG_AI_ID, ORG_V2_ID, ORG_SANDBOX_ID]);

		const resetOrgMutableTables = async (orgId: string) => {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.delete(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.organizationId, orgId));
				await tx.delete(payments).where(eq(payments.organizationId, orgId));
				await tx.delete(invoiceItems).where(eq(invoiceItems.organizationId, orgId));
				await tx.delete(patientInvoices).where(eq(patientInvoices.organizationId, orgId));
				await tx.delete(visitDiaries).where(eq(visitDiaries.organizationId, orgId));
				await tx.delete(treatmentItems).where(eq(treatmentItems.organizationId, orgId));
				await tx.delete(treatmentPlans).where(eq(treatmentPlans.organizationId, orgId));
				await tx.delete(visits).where(eq(visits.organizationId, orgId));
				await tx.delete(appointments).where(eq(appointments.organizationId, orgId));
				await tx.delete(userOnboardingProgress).where(eq(userOnboardingProgress.organizationId, orgId));
				await tx.delete(patients).where(eq(patients.organizationId, orgId));
				await tx.delete(doctorShiftRosters).where(eq(doctorShiftRosters.organizationId, orgId));
				await tx.delete(userInvitations).where(eq(userInvitations.organizationId, orgId));
				await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, orgId));
				await tx.delete(cashBoxes).where(eq(cashBoxes.organizationId, orgId));
				await tx.delete(chairs).where(eq(chairs.organizationId, orgId));
				await tx.delete(clinics).where(eq(clinics.organizationId, orgId));
			});
		};
		await resetOrgMutableTables(ORG_AI_ID);
		await resetOrgMutableTables(ORG_V2_ID);
		await resetOrgMutableTables(ORG_SANDBOX_ID);

		await withFixtureTenant(ORG_AI_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_AI_ID,
					name: "Исходная клиника ИИ",
					clinicMode: "solo_doctor",
					workspaceFeatureFlags: {
						onboardingCompleted: true,
						customClinicFlag: "preserve-me",
					},
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Исходная клиника ИИ",
						clinicMode: "solo_doctor",
						workspaceFeatureFlags: {
							onboardingCompleted: true,
							customClinicFlag: "preserve-me",
						},
					},
				});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 101),
				organizationId: ORG_AI_ID,
				name: "Исходная клиника ИИ",
				timezone: "Asia/Yekaterinburg",
			});
		});

		await withFixtureTenant(ORG_V2_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_V2_ID,
					name: "Клиника V2",
					clinicMode: "solo_doctor",
					workspaceFeatureFlags: {},
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Клиника V2",
						clinicMode: "solo_doctor",
						workspaceFeatureFlags: {},
					},
				});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 102),
				organizationId: ORG_V2_ID,
				name: "Клиника V2",
				timezone: "Asia/Novosibirsk",
			});
			await tx.insert(users).values({
				id: OWNER_V2_ID,
				organizationId: ORG_V2_ID,
				fullName: "Владелец V2",
				role: "owner",
				isActive: true,
			}).onConflictDoUpdate({
				target: users.id,
				set: { fullName: "Владелец V2", role: "owner", isActive: true },
			});
		});

		const now = new Date();
		const apptStart = new Date(now.getTime() - 2 * 60 * 60 * 1000);
		const apptEnd = new Date(now.getTime() - 60 * 60 * 1000);
		await withFixtureTenant(ORG_SANDBOX_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_SANDBOX_ID,
					name: "Клиника Песочницы",
					clinicMode: "small_clinic",
					workspaceFeatureFlags: { onboardingCompleted: true },
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Клиника Песочницы",
						clinicMode: "small_clinic",
						workspaceFeatureFlags: { onboardingCompleted: true },
					},
				});
			await tx.insert(clinics).values({
				id: fixtureUuid(NS, 103),
				organizationId: ORG_SANDBOX_ID,
				name: "Клиника Песочницы",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values([
				{
					id: OWNER_SB_ID,
					organizationId: ORG_SANDBOX_ID,
					fullName: "Директор Песочницы",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_SB_ID,
					organizationId: ORG_SANDBOX_ID,
					fullName: "Доктор Боевой",
					role: "doctor",
					isActive: true,
				},
			]).onConflictDoNothing();
			await tx.insert(patients).values({
				id: LIVE_PATIENT_ID,
				organizationId: ORG_SANDBOX_ID,
				fullName: "Живой Боевой Пациент",
				phone: "+79995551122",
				isTrainingSandbox: false,
			});
			await tx.insert(appointments).values({
				id: LIVE_APPT_ID,
				organizationId: ORG_SANDBOX_ID,
				patientId: LIVE_PATIENT_ID,
				doctorUserId: DOCTOR_SB_ID,
				status: "completed",
				startsAt: apptStart,
				endsAt: apptEnd,
				reason: "Лечение кариеса",
				isTrainingSandbox: false,
			});
			await tx.insert(visits).values({
				id: LIVE_VISIT_ID,
				organizationId: ORG_SANDBOX_ID,
				patientId: LIVE_PATIENT_ID,
				appointmentId: LIVE_APPT_ID,
				status: "signed",
				signedAt: now,
				isTrainingSandbox: false,
			});
			await tx.insert(treatmentItems).values({
				organizationId: ORG_SANDBOX_ID,
				patientId: LIVE_PATIENT_ID,
				visitId: LIVE_VISIT_ID,
				title: "Живое лечение кариеса",
				priceKopecks: 250_000n,
				unitPriceKopecks: 250_000n,
				plannedDoctorUserId: DOCTOR_SB_ID,
				status: "completed",
			});
			await tx.insert(payments).values({
				id: LIVE_PAYMENT_ID,
				organizationId: ORG_SANDBOX_ID,
				patientId: LIVE_PATIENT_ID,
				visitId: LIVE_VISIT_ID,
				amountKopecks: 250_000n,
				method: "card",
				status: "paid",
				paidAt: now,
			});
		});

		const secret = authTokenSecret();
		clinicTokenV2 = signToken({ organizationId: ORG_V2_ID }, secret, 3600);
		staffTokenV2 = (
			await issueStaffSession({
				organizationId: ORG_V2_ID,
				user: { id: OWNER_V2_ID, fullName: "Владелец V2", role: "owner" },
			})
		).staffToken;
		clinicTokenSb = signToken({ organizationId: ORG_SANDBOX_ID }, secret, 3600);
		staffTokenSb = (
			await issueStaffSession({
				organizationId: ORG_SANDBOX_ID,
				user: { id: OWNER_SB_ID, fullName: "Директор Песочницы", role: "owner" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerOnboardingRoutes(app);
		await registerFinancialPnlRoutes(app);
		await registerAnalyticsRoutes(app);
		await registerPayrollRoutes(app);
		await registerFiscalReceiptRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_V2_ID, ORG_V2_ID);
		invalidateStaffSessionCache(OWNER_SB_ID, ORG_SANDBOX_ID);
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_AI_ID, ORG_V2_ID, ORG_SANDBOX_ID]);
		await endPool();
	});

	it("1. configureClinicSetupTool supports dryRun, preserves onboardingCompleted flag, writes *Kopecks & 30-day shifts, and omits fake ATOL serials", async () => {
		const dryRes = await handleConfigureClinicSetup(
			{
				clinicName: "Превью Клиника",
				chairsCount: 2,
				doctors: [{ fullName: "Врач Тестовый", specialty: "therapist" }],
				selectedServiceCodes: ["B01.065.001"],
				dryRun: true,
			},
			{ organizationId: ORG_AI_ID, userRole: "owner" },
		);

		assert.strictEqual(dryRes.success, true);
		assert.ok("dryRun" in dryRes);
		assert.strictEqual(dryRes.dryRun, true);
		assert.strictEqual(dryRes.timezone, "Asia/Yekaterinburg");
		assert.strictEqual(dryRes.servicesActivated, 1);

		await withFixtureTenant(ORG_AI_ID, async (tx) => {
			const dbChairs = await tx.select().from(chairs).where(eq(chairs.organizationId, ORG_AI_ID));
			const dbServices = await tx
				.select()
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_AI_ID));
			assert.strictEqual(dbChairs.length, 0, "dryRun must not write chairs");
			assert.strictEqual(dbServices.length, 0, "dryRun must not write services");
		});

		const applyRes = await handleConfigureClinicSetup(
			{
				clinicName: "Боевая Клиника ИИ",
				chairsCount: 2,
				doctors: [
					{
						fullName: "Доктор Первый",
						specialty: "therapist",
						email: "doc1-s2a@example.test",
					},
				],
				schedule: { startHour: 9, endHour: 18, workDays: [1, 2, 3, 4, 5] },
				selectedServiceCodes: ["B01.065.001"],
				dryRun: false,
			},
			{ organizationId: ORG_AI_ID, userRole: "owner" },
		);

		assert.strictEqual(applyRes.success, true);
		assert.ok("dryRun" in applyRes);
		assert.strictEqual(applyRes.dryRun, false);
		assert.strictEqual(applyRes.timezone, "Asia/Yekaterinburg");
		assert.ok(applyRes.shiftsScheduled >= 20 && applyRes.shiftsScheduled <= 23);
		assert.strictEqual(applyRes.servicesActivated, 1);
		assert.strictEqual(applyRes.cashRegisterConfigured.serialNumber, null);

		const secondRes = await handleConfigureClinicSetup(
			{
				clinicName: "Боевая Клиника ИИ",
				chairsCount: 2,
				doctors: [{ fullName: "Доктор Первый", specialty: "therapist", email: "doc1-s2a@example.test" }],
				schedule: { startHour: 9, endHour: 18, workDays: [1, 2, 3, 4, 5] },
				selectedServiceCodes: ["B01.065.001"],
				dryRun: false,
			},
			{ organizationId: ORG_AI_ID, userRole: "owner" },
		);
		assert.ok("shiftsScheduled" in secondRes);
		assert.strictEqual(secondRes.shiftsScheduled, 0);
		assert.strictEqual(secondRes.servicesActivated, 0);

		await withFixtureTenant(ORG_AI_ID, async (tx) => {
			const [org] = await tx.select().from(organizations).where(eq(organizations.id, ORG_AI_ID));
			assert.ok(org && isPlainRecord(org.workspaceFeatureFlags));
			assert.strictEqual(org.workspaceFeatureFlags.onboardingCompleted, true);
			assert.strictEqual(org.workspaceFeatureFlags.customClinicFlag, "preserve-me");

			const dbChairs = await tx.select().from(chairs).where(eq(chairs.organizationId, ORG_AI_ID));
			const dbServices = await tx
				.select()
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_AI_ID));
			const dbDoctors = await tx.select().from(users).where(eq(users.organizationId, ORG_AI_ID));
			const dbInvites = await tx
				.select()
				.from(userInvitations)
				.where(eq(userInvitations.organizationId, ORG_AI_ID));
			const dbShifts = await tx
				.select()
				.from(doctorShiftRosters)
				.where(eq(doctorShiftRosters.organizationId, ORG_AI_ID));
			const dbBoxes = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_AI_ID));

			assert.strictEqual(dbChairs.length, 2);
			assert.strictEqual(dbServices.length, 1);
			assert.strictEqual(Number(dbServices[0]?.priceKopecks), 100_000);
			assert.strictEqual(Number(dbServices[0]?.basePriceKopecks), 100_000);
			assert.strictEqual(dbDoctors.length, 1);
			assert.ok(dbDoctors[0]?.pinCodeHash && dbDoctors[0].pinCodeHash.includes(":"));
			assert.strictEqual(dbInvites.length, 1);
			assert.ok(dbShifts.length >= 20);
			assert.strictEqual(dbBoxes.length, 1);
			assert.strictEqual(dbBoxes[0]?.kkmSerialNumber, null);
		});
	});

	it("2. POST /api/onboarding/v2/ai-preview & idempotent POST /api/onboarding/v2/complete save strictly selected services in *Kopecks", async () => {
		const previewRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: {
				"x-dente-clinic-token": clinicTokenV2,
				"x-dente-staff-token": staffTokenV2,
				"idempotency-key": randomUUID(),
			},
			payload: {
				chairsCount: 1,
				selectedServiceCodes: ["B01.065.001", "A16.07.002"],
			},
		});
		assert.strictEqual(previewRes.statusCode, 200, previewRes.body);
		const previewJson = previewRes.json() as {
			dryRun: boolean;
			timezone: string;
			servicesCount: number;
			services: Array<{ code: string; basePriceKopecks: number }>;
		};
		assert.strictEqual(previewJson.dryRun, true);
		assert.strictEqual(previewJson.timezone, "Asia/Novosibirsk");
		assert.strictEqual(previewJson.servicesCount, 2);
		assert.strictEqual(previewJson.services[0]?.basePriceKopecks, 100_000);

		const idemKey = randomUUID();
		const completePayload = {
			profile: { name: "Стоматология Выбранная" },
			mode: "solo_doctor",
			chairs: [{ name: "Кабинет Соло" }],
			selectedServices: [
				{
					code: "S2A-001",
					title: "Прицельный снимок",
					category: "consultation",
					specialty: "universal",
					basePriceKopecks: 45_000,
					durationMinutes: 15,
				},
				{
					code: "S2A-002",
					title: "Восстановление коронковой части",
					category: "therapy",
					specialty: "therapist",
					basePriceKopecks: 690_000,
					durationMinutes: 45,
				},
			],
		};

		const firstComplete = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				"x-dente-clinic-token": clinicTokenV2,
				"x-dente-staff-token": staffTokenV2,
				"idempotency-key": idemKey,
			},
			payload: completePayload,
		});
		assert.strictEqual(firstComplete.statusCode, 200, firstComplete.body);
		const firstBody = firstComplete.json() as {
			success: boolean;
			servicesCreatedCount: number;
			timezone: string;
			onboardingCompleted: boolean;
		};
		assert.strictEqual(firstBody.success, true);
		assert.strictEqual(firstBody.servicesCreatedCount, 2);
		assert.strictEqual(firstBody.timezone, "Asia/Novosibirsk");
		assert.strictEqual(firstBody.onboardingCompleted, true);

		const replayComplete = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/complete",
			headers: {
				"x-dente-clinic-token": clinicTokenV2,
				"x-dente-staff-token": staffTokenV2,
				"idempotency-key": idemKey,
			},
			payload: completePayload,
		});
		assert.strictEqual(replayComplete.statusCode, 200, replayComplete.body);

		await withFixtureTenant(ORG_V2_ID, async (tx) => {
			const servicesRows = await tx
				.select()
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, ORG_V2_ID));
			assert.strictEqual(servicesRows.length, 2, "Must save strictly the 2 selected services");
			assert.deepStrictEqual(
				servicesRows.map((s) => `${s.code}:${Number(s.priceKopecks)}`).sort(),
				["S2A-001:45000", "S2A-002:690000"],
			);
		});

		const checklistRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/v2/checklist",
			headers: {
				"x-dente-clinic-token": clinicTokenV2,
				"x-dente-staff-token": staffTokenV2,
			},
		});
		assert.strictEqual(checklistRes.statusCode, 200, checklistRes.body);
		const checklistBody = checklistRes.json() as {
			onboardingCompleted: boolean;
			clinicMode: string;
			items: Array<{ key: string; completed: boolean }>;
		};
		assert.strictEqual(checklistBody.onboardingCompleted, true);
		assert.strictEqual(checklistBody.clinicMode, "solo_doctor");
		assert.strictEqual(
			checklistBody.items.some((i) => i.key === "team_invites"),
			false,
			"solo_doctor checklist must omit team_invites",
		);
	});

	it("3. Training Sandbox records stay isolated from P&L, Analytics, Payroll & Fiscal KKT, and DELETE purges only sandbox rows", async () => {
		const sbCreateRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/training-sandbox",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
				"idempotency-key": randomUUID(),
			},
		});
		assert.strictEqual(sbCreateRes.statusCode, 200, sbCreateRes.body);
		const sbData = sbCreateRes.json() as {
			active: boolean;
			patientId: string;
			appointmentId: string;
			visitId: string;
			treatmentPlanId: string;
			invoiceId: string;
		};
		assert.strictEqual(sbData.active, true);
		assert.ok(sbData.patientId && sbData.visitId && sbData.invoiceId);

		await withFixtureTenant(ORG_SANDBOX_ID, async (tx) => {
			await tx.insert(treatmentItems).values({
				organizationId: ORG_SANDBOX_ID,
				patientId: sbData.patientId,
				visitId: sbData.visitId,
				title: "Учебная услуга песочницы",
				priceKopecks: 999_000n,
				unitPriceKopecks: 999_000n,
				plannedDoctorUserId: DOCTOR_SB_ID,
				status: "completed",
			});
			const [sbPayment] = await tx
				.insert(payments)
				.values({
					organizationId: ORG_SANDBOX_ID,
					patientId: sbData.patientId,
					visitId: sbData.visitId,
					invoiceId: sbData.invoiceId,
					amountKopecks: 999_000n,
					method: "card",
					status: "paid",
					paidAt: new Date(),
				})
				.returning({ id: payments.id });
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: ORG_SANDBOX_ID,
				visitId: sbData.visitId,
				paymentId: sbPayment?.id ?? null,
				receiptType: "income",
				status: "pending_print",
				payloadJson: { patientId: sbData.patientId, isTrainingSandbox: true, totalKopecks: 999_000 },
			});
		});

		const pnlRes = await app.inject({
			method: "GET",
			url: "/api/reports/pnl",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
			},
		});
		assert.strictEqual(pnlRes.statusCode, 200, pnlRes.body);
		const pnlJson = pnlRes.json() as {
			data?: { grossRevenueRub?: number; netRevenueKopecks?: number };
		};
		assert.strictEqual(pnlJson.data?.netRevenueKopecks, 250_000, `P&L leaked sandbox revenue: ${pnlRes.body}`);
		assert.strictEqual(pnlJson.data?.grossRevenueRub, 2500);

		const dashRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=month",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
			},
		});
		assert.strictEqual(dashRes.statusCode, 200, dashRes.body);
		const dashJson = dashRes.json() as {
			data?: { kpis?: { totalRevenueKopecks?: number; totalPatients?: number; totalAppointments?: number } };
		};
		assert.strictEqual(dashJson.data?.kpis?.totalRevenueKopecks, 250_000, dashRes.body);
		assert.strictEqual(dashJson.data?.kpis?.totalPatients, 1);
		assert.strictEqual(dashJson.data?.kpis?.totalAppointments, 1);

		const payrollRes = await app.inject({
			method: "GET",
			url: `/api/v1/payroll/calculations?doctorId=${DOCTOR_SB_ID}`,
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
			},
		});
		assert.strictEqual(payrollRes.statusCode, 200, payrollRes.body);
		const payrollJson = payrollRes.json() as {
			summary?: { servicesCount?: number; totalGrossKopecks?: number };
			orders?: Array<{ visitId?: string; paidKopecks?: number }>;
		};
		assert.strictEqual(payrollJson.orders?.length, 1);
		assert.strictEqual(payrollJson.orders?.[0]?.visitId, LIVE_VISIT_ID);
		assert.strictEqual(payrollJson.orders?.[0]?.paidKopecks, 250_000);
		assert.strictEqual(payrollJson.summary?.totalGrossKopecks, 250_000);

		const queueRes = await app.inject({
			method: "GET",
			url: "/api/fiscal/queue",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
			},
		});
		assert.strictEqual(queueRes.statusCode, 200, queueRes.body);
		const queueJson = queueRes.json() as { items: unknown[]; total: number };
		assert.strictEqual(queueJson.total, 0, "Fiscal queue must exclude sandbox items");

		const blockFiscalRes = await app.inject({
			method: "POST",
			url: "/api/fiscal/receipts",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
				"idempotency-key": randomUUID(),
			},
			payload: {
				patientId: sbData.patientId,
				visitId: sbData.visitId,
				operationType: "income",
				cashierFullName: "Директор Песочницы",
				items: [
					{
						name: "Тест",
						priceKopecks: 10000,
						quantity: 1,
						amountKopecks: 10000,
						subject: "service",
						method: "full_payment",
						vatRate: "vat_none",
						measure: "piece",
					},
				],
				cashKopecks: 10000,
				electronicCardKopecks: 0,
				sbpKopecks: 0,
				prepaidKopecks: 0,
				creditKopecks: 0,
				totalKopecks: 10000,
				taxationSystem: "usn_income",
				taxDeductionSummaryCode: "code_1_standard",
				isCorrection: false,
			},
		});
		assert.strictEqual(blockFiscalRes.statusCode, 403, blockFiscalRes.body);

		const patchProgRes = await app.inject({
			method: "PATCH",
			url: "/api/onboarding/v2/my-progress",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
				"idempotency-key": randomUUID(),
			},
			payload: {
				roleTrackId: "owner",
				status: "in_progress",
				completedStepsJson: ["step_profile", "step_sandbox"],
				checklistDismissedKeys: ["welcome_banner"],
			},
		});
		assert.strictEqual(patchProgRes.statusCode, 200, patchProgRes.body);

		const getProgRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/v2/my-progress",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
			},
		});
		assert.strictEqual(getProgRes.statusCode, 200, getProgRes.body);
		const progJson = getProgRes.json() as { completedStepsJson: string[]; checklistDismissedKeys: string[] };
		assert.deepStrictEqual(progJson.completedStepsJson, ["step_profile", "step_sandbox"]);
		assert.deepStrictEqual(progJson.checklistDismissedKeys, ["welcome_banner"]);

		const delRes = await app.inject({
			method: "DELETE",
			url: "/api/onboarding/v2/training-sandbox",
			headers: {
				"x-dente-clinic-token": clinicTokenSb,
				"x-dente-staff-token": staffTokenSb,
				"idempotency-key": randomUUID(),
			},
		});
		assert.strictEqual(delRes.statusCode, 200, delRes.body);
		const delJson = delRes.json() as { cleared: boolean; deletedPatientsCount: number };
		assert.strictEqual(delJson.cleared, true);
		assert.strictEqual(delJson.deletedPatientsCount, 1);

		await withFixtureTenant(ORG_SANDBOX_ID, async (tx) => {
			const remainingPatients = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_SANDBOX_ID));
			assert.strictEqual(remainingPatients.length, 1);
			assert.strictEqual(remainingPatients[0]?.id, LIVE_PATIENT_ID);

			const remainingInvoices = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_SANDBOX_ID), eq(patientInvoices.isTrainingSandbox, true)));
			assert.strictEqual(remainingInvoices.length, 0);

			const [prog] = await tx
				.select()
				.from(userOnboardingProgress)
				.where(eq(userOnboardingProgress.organizationId, ORG_SANDBOX_ID));
			assert.strictEqual(prog?.trainingSandboxPatientId, null);
		});
	});
});
