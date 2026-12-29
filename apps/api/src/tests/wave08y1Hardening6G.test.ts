import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	accountingPeriods,
	acquiringReconciliationItems,
	acquiringShiftReconciliations,
	auditEvents,
	autopilotSequences,
	callAiAnalyses,
	cashBoxes,
	cashBoxShifts,
	clinics,
	communicationEvents,
	communicationOutbox,
	dentalLabPartners,
	dlpClinicPolicies,
	dlpExfiltrationIncidents,
	dlpExportApprovals,
	labOrderRevisions,
	labOrders,
	migrationBundles,
	migrationMediaBackfillJobs,
	organizations,
	orthoCourseMilestones,
	orthoTreatmentCourses,
	patients,
	payments,
	treatmentPlans,
	users,
	visits,
} from "../db/schema.js";
import { registerImplantsAndOrthoRoutes } from "../routes/implantsOrtho/index.js";
import { sanitizeContentDispositionFilename } from "../routes/labExchange/cadStreamRouteHelpers.js";
import { registerLabExchangeRoutes } from "../routes/labExchange/index.js";
import { registerRevenueR4R5Routes } from "../routes/revenueModules/revenueR4R5Routes.js";
import { registerSec6Routes } from "../routes/sec6/index.js";
import { registerV3B6Routes } from "../routes/v3b6/index.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { updateMediaBackfillJobAction } from "../services/migration/m7/mediaBackfillSchedulerService.js";
import {
	openCadDownloadStream,
	streamCadUploadToOrder,
} from "../services/labExchange/labCadStreamService.js";
import { listLabOrderRevisions } from "../services/labExchange/labExchangePortalService.js";
import { generateLabSettlementAct } from "../services/labExchange/labSettlementService.js";
import { generateCuratorPreCallBrief } from "../services/revenue/curator/curatorCopilotService.js";
import {
	buildYearlySequenceEntityUuid,
	createClinicalHandoffInTx,
	GrowthLoopDomainError,
	runGrowthLoopsTickInTx,
} from "../services/revenue/growth/growthLoopsService.js";
import {
	evaluateForeignPatientAccess,
	recordDlpIncidentInTx,
	resetBehavioralDlpGuardForTests,
	resolveDlpIncident,
} from "../services/sec6/behavioralDlpGuard.js";
import { authorizeAndConsumeBulkExport } from "../services/sec6/dlpExportArmorService.js";
import { parseAcquiringReconcileInputOutsideTx } from "../services/v3b6/financialArmorModules/acquiringParser.pure.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `wave08y1Hardening6G-${crypto.randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_VVO = fixtureUuid(NS, 3); // Asia/Vladivostok UTC+10

const CLINIC_A = fixtureUuid(NS, 11);
const CLINIC_B = fixtureUuid(NS, 12);
const CLINIC_VVO = fixtureUuid(NS, 13);

const OWNER_A = fixtureUuid(NS, 21);
const DOC_A = fixtureUuid(NS, 22);
const ADMIN_A = fixtureUuid(NS, 23);
const OWNER_B = fixtureUuid(NS, 24);
const DOC_B = fixtureUuid(NS, 25);
const OWNER_VVO = fixtureUuid(NS, 26);

const PATIENT_A = fixtureUuid(NS, 31);
const PATIENT_B = fixtureUuid(NS, 32);
const PATIENT_VVO_PREV = fixtureUuid(NS, 33);
const PATIENT_VVO_CURR = fixtureUuid(NS, 34);
const PATIENT_VVO_MIDNIGHT = fixtureUuid(NS, 35);

const PLAN_A = fixtureUuid(NS, 41);
const PLAN_B = fixtureUuid(NS, 42);
const VISIT_B = fixtureUuid(NS, 43);
const PAY_B = fixtureUuid(NS, 44);
const LAB_ORDER_A = fixtureUuid(NS, 51);
const LAB_ORDER_B = fixtureUuid(NS, 52);
const LAB_ORDER_VVO_JAN = fixtureUuid(NS, 53);
const PARTNER_VVO = fixtureUuid(NS, 54);

const CASHBOX_A1 = fixtureUuid(NS, 61);
const CASHBOX_A2 = fixtureUuid(NS, 62);
const CASHBOX_B = fixtureUuid(NS, 63);
const SHIFT_A_OPEN = fixtureUuid(NS, 64);
const SHIFT_A_CLOSED_PERIOD = fixtureUuid(NS, 65);
const SHIFT_B = fixtureUuid(NS, 66);

const BUNDLE_A = fixtureUuid(NS, 71);
const BACKFILL_JOB_A = fixtureUuid(NS, 72);

function bearer(token: string, idempotencyKey?: string): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

describe("Wave 08Y-1 Hardening 6G (PG18 + real Fastify + real FS)", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let adminAToken = "";
	let ownerBToken = "";
	let cadTmpDir = "";
	let outsideTmpDir = "";

	before(async () => {
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";

		cadTmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-cad-jail-"));
		outsideTmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-cad-outside-"));

		app = await createIdempotentTenantTestApp();
		await registerSec6Routes(app);
		await registerLabExchangeRoutes(app);
		await registerImplantsAndOrthoRoutes(app);
		await registerV3B6Routes(app);
		await registerRevenueR4R5Routes(app, {
			curatorDeps: {
				llmComplete: async () => "Бриф подготовлен.",
			},
		});
		await app.ready();

		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_VVO]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "08Y-1 Клиника А",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Центр А",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец А",
					role: "owner",
					email: `own-a-${ORG_A.slice(0, 8)}@test.local`,
					isActive: true,
				},
				{
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Доктор А",
					role: "doctor",
					email: `doc-a-${ORG_A.slice(0, 8)}@test.local`,
					isActive: true,
				},
				{
					id: ADMIN_A,
					organizationId: ORG_A,
					fullName: "Админ А",
					role: "admin",
					email: `adm-a-${ORG_A.slice(0, 8)}@test.local`,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациент А",
				phone: "+79001110001",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOC_A,
				name: "Комплексный план А",
				status: "Approved",
				totalPriceKopecks: 12_000_000n,
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_A,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				doctorId: DOC_A,
				orderNumber: `LAB-A-${LAB_ORDER_A.slice(0, 6)}`,
				secureToken: `sec_${LAB_ORDER_A}`,
				status: "in_progress",
				priceKopecks: 1_000_000n,
				labCostKopecks: 500_000n,
			});
			await tx.insert(accountingPeriods).values([
				{
					organizationId: ORG_A,
					periodMonth: "2026-08",
					startDate: "2026-08-01",
					endDate: "2026-08-31",
					status: "closed",
					closedBy: OWNER_A,
					closedAt: new Date("2026-09-01T00:00:00Z"),
				},
				{
					organizationId: ORG_A,
					periodMonth: "2026-09",
					startDate: "2026-09-01",
					endDate: "2026-09-30",
					status: "open",
				},
			]);
			await tx.insert(cashBoxes).values([
				{
					id: CASHBOX_A1,
					organizationId: ORG_A,
					name: "Касса А1",
					type: "main",
					balanceKopecks: 100_000n,
					isMain: true,
					isCashless: false,
				},
				{
					id: CASHBOX_A2,
					organizationId: ORG_A,
					name: "Касса А2",
					type: "extra",
					balanceKopecks: 50_000n,
					isMain: false,
					isCashless: false,
				},
			]);
			await tx.insert(cashBoxShifts).values([
				{
					id: SHIFT_A_OPEN,
					organizationId: ORG_A,
					cashBoxId: CASHBOX_A1,
					shiftNumber: 1,
					status: "open",
					openedAt: new Date("2026-09-10T06:00:00Z"),
					openedByUserId: ADMIN_A,
					startBalanceKopecks: 100_000n,
				},
				{
					id: SHIFT_A_CLOSED_PERIOD,
					organizationId: ORG_A,
					cashBoxId: CASHBOX_A1,
					shiftNumber: 2,
					status: "closed",
					openedAt: new Date("2026-08-15T06:00:00Z"),
					closedAt: new Date("2026-08-15T18:00:00Z"),
					openedByUserId: ADMIN_A,
					closedByUserId: ADMIN_A,
					startBalanceKopecks: 100_000n,
					closingBalanceKopecks: 100_000n,
				},
			]);
			await tx.insert(migrationBundles).values({
				id: BUNDLE_A,
				organizationId: ORG_A,
				title: "Бандл А",
				detectedVendorCode: "custom_csv",
				connectorKind: "file_bundle",
				status: "ready_for_commit",
			});
			await tx.insert(migrationMediaBackfillJobs).values({
				id: BACKFILL_JOB_A,
				organizationId: ORG_A,
				bundleId: BUNDLE_A,
				mode: "continuous_throttled",
				status: "running_hot",
				hotWindowDays: 14,
				nightWindowStartHour: 22,
				nightWindowEndHour: 7,
				maxThroughputKbps: 2048,
				hotTotalFiles: 5,
				hotCopiedFiles: 0,
				coldTotalFiles: 5,
				coldCopiedFiles: 0,
				totalBytesCopied: 0n,
			});
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "08Y-1 Чужая Клиника Б",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Б",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец Б",
					role: "owner",
					email: `own-b-${ORG_B.slice(0, 8)}@test.local`,
					isActive: true,
				},
				{
					id: DOC_B,
					organizationId: ORG_B,
					fullName: "Доктор Б",
					role: "doctor",
					email: `doc-b-${ORG_B.slice(0, 8)}@test.local`,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Чужой Пациент Б",
				phone: "+79002220002",
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				doctorId: DOC_B,
				name: "Чужой план Б",
				status: "Approved",
				totalPriceKopecks: 500_000n,
			});
			await tx.insert(visits).values({
				id: VISIT_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				status: "draft",
			});
			await tx.insert(payments).values({
				id: PAY_B,
				organizationId: ORG_B,
				clinicId: CLINIC_B,
				patientId: PATIENT_B,
				amountKopecks: 100_000n,
				method: "card",
				status: "paid",
			});
			await tx.insert(labOrders).values({
				id: LAB_ORDER_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				doctorId: DOC_B,
				orderNumber: `LAB-B-${LAB_ORDER_B.slice(0, 6)}`,
				secureToken: `sec_${LAB_ORDER_B}`,
				status: "in_progress",
				priceKopecks: 1_000_000n,
				labCostKopecks: 500_000n,
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_B,
				organizationId: ORG_B,
				name: "Чужая касса Б",
				type: "main",
				balanceKopecks: 200_000n,
				isMain: true,
				isCashless: false,
			});
			await tx.insert(cashBoxShifts).values({
				id: SHIFT_B,
				organizationId: ORG_B,
				cashBoxId: CASHBOX_B,
				shiftNumber: 1,
				status: "open",
				openedAt: new Date("2026-09-10T06:00:00Z"),
				openedByUserId: OWNER_B,
				startBalanceKopecks: 200_000n,
			});
		});

		await withTenantWriteCtx(ORG_VVO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_VVO,
				name: "08Y-1 Владивосток",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_VVO,
				organizationId: ORG_VVO,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: OWNER_VVO,
				organizationId: ORG_VVO,
				fullName: "Владелец ВВО",
				role: "owner",
				email: `own-vvo-${ORG_VVO.slice(0, 8)}@test.local`,
				isActive: true,
			});
			await tx.insert(dentalLabPartners).values({
				id: PARTNER_VVO,
				organizationId: ORG_VVO,
				name: "Лаб ВВО",
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_VVO_PREV,
					organizationId: ORG_VVO,
					fullName: "ВВО 2025",
					phone: "+79003330001",
					status: "active",
				},
				{
					id: PATIENT_VVO_CURR,
					organizationId: ORG_VVO,
					fullName: "ВВО 2026 Январь",
					phone: "+79003330002",
					status: "active",
				},
				{
					id: PATIENT_VVO_MIDNIGHT,
					organizationId: ORG_VVO,
					fullName: "ВВО 2027 Полночь",
					phone: "+79003330003",
					status: "active",
				},
			]);
			// Asia/Vladivostok = UTC+10
			// 2025-12-31T13:30:00Z -> 2025-12-31 23:30 VVO (belongs to 2025)
			// 2025-12-31T14:30:00Z -> 2026-01-01 00:30 VVO (belongs to 2026, NOT 2025!)
			// 2026-12-31T14:00:00Z -> 2027-01-01 00:00 VVO (belongs to 2027, NOT 2026!)
			await tx.insert(payments).values([
				{
					organizationId: ORG_VVO,
					clinicId: CLINIC_VVO,
					patientId: PATIENT_VVO_PREV,
					amountKopecks: 4_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2025-12-31T13:30:00Z"),
				},
				{
					organizationId: ORG_VVO,
					clinicId: CLINIC_VVO,
					patientId: PATIENT_VVO_CURR,
					amountKopecks: 4_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2025-12-31T14:30:00Z"),
				},
				{
					organizationId: ORG_VVO,
					clinicId: CLINIC_VVO,
					patientId: PATIENT_VVO_MIDNIGHT,
					amountKopecks: 4_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-31T14:00:00Z"),
				},
			]);
			// Lab order created at 2026-12-31T15:00:00Z = 2027-01-01 01:00 in Asia/Vladivostok!
			await tx.insert(labOrders).values({
				id: LAB_ORDER_VVO_JAN,
				organizationId: ORG_VVO,
				patientId: PATIENT_VVO_MIDNIGHT,
				doctorId: OWNER_VVO,
				labPartnerId: PARTNER_VVO,
				orderNumber: `VVO-${LAB_ORDER_VVO_JAN.slice(0, 6)}`,
				secureToken: `sec_${LAB_ORDER_VVO_JAN}`,
				status: "in_progress",
				priceKopecks: 2_000_000n,
				labCostKopecks: 700_000n,
				createdAt: new Date("2026-12-31T15:00:00Z"),
			});
		});

		ownerAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 81),
				user: { id: OWNER_A, role: "owner", fullName: "Владелец А" },
			})
		).staffToken;
		adminAToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				sessionId: fixtureUuid(NS, 82),
				user: { id: ADMIN_A, role: "admin", fullName: "Админ А" },
			})
		).staffToken;
		ownerBToken = (
			await issueStaffSession({
				organizationId: ORG_B,
				sessionId: fixtureUuid(NS, 83),
				user: { id: OWNER_B, role: "owner", fullName: "Владелец Б" },
			})
		).staffToken;
	});

	after(async () => {
		resetBehavioralDlpGuardForTests();
		await app.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_VVO]);
		await fs.promises.rm(cadTmpDir, { recursive: true, force: true });
		await fs.promises.rm(outsideTmpDir, { recursive: true, force: true });
	});

	test("sec6: fail-closed missing owner userId & post-commit soft-block clear", async () => {
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(dlpClinicPolicies)
				.values({
					organizationId: ORG_A,
					enabled: true,
					requireOwnerStepupForExport: true,
					foreignCardsHourlyLimit: 10,
					updatedByUserId: OWNER_A,
				})
				.onConflictDoUpdate({
					target: dlpClinicPolicies.organizationId,
					set: {
						enabled: true,
						requireOwnerStepupForExport: true,
						foreignCardsHourlyLimit: 10,
					},
				});
		});

		const noUserExport = await authorizeAndConsumeBulkExport({
			organizationId: ORG_A,
			principal: {
				organizationId: ORG_A,
				authMode: "staff_token",
				role: "owner",
				clinicalRole: null,
				canSignMedicalRecords: false,
				fullName: null,
				sessionId: null,
				userId: null,
			},
			exportScope: "patients_csv",
			approvalHeaderValue: "some-random-approval-token",
			ipAddress: "127.0.0.1",
			userAgent: "test",
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
		});
		assert.equal(noUserExport.allowed, false);
		if (!noUserExport.allowed) {
			assert.equal(noUserExport.statusCode, 403);
		}

		// Trigger real in-memory soft block via 10 foreign card checks, persist incident, then test rollback vs commit
		resetBehavioralDlpGuardForTests();
		let triggeredBlocked = false;
		await withTenantReadCtx(ORG_A, async (tx) => {
			for (let i = 0; i < 10; i += 1) {
				const check = await evaluateForeignPatientAccess({
					organizationId: ORG_A,
					principal: {
						authMode: "staff_token",
						role: "doctor",
						userId: DOC_A,
					},
					patientId: fixtureUuid(NS, 200 + i),
					ipAddress: "127.0.0.1",
					userAgent: "test",
					tx,
					source: "reveal_phone",
				});
				if (!check.allowed) {
					triggeredBlocked = true;
				}
			}
		});
		assert.equal(triggeredBlocked, true);

		let incidentId = "";
		await withTenantWriteCtx(ORG_A, async (tx) => {
			const created = await recordDlpIncidentInTx(
				{
					organizationId: ORG_A,
					actorUserId: DOC_A,
					triggerKind: "foreign_cards_hourly_spike",
					observedCount: 10,
					thresholdValue: 10,
					samplePatientIds: [PATIENT_A],
					softBlockedUntil: new Date(Date.now() + 60 * 60 * 1000),
					ipAddress: "127.0.0.1",
					userAgent: "test",
					notifyOwnerTelegram: false,
				},
				tx,
			);
			incidentId = created.id;
		});

		await assert.rejects(() =>
			withTenantWriteCtx(ORG_A, async (tx) => {
				await resolveDlpIncident({
					organizationId: ORG_A,
					incidentId,
					resolvedByUserId: OWNER_A,
					patch: { status: "resolved", clearSoftBlock: true, resolutionNote: "rollback test" },
					tx,
				});
				throw new Error("Simulated audit failure triggering rollback");
			}),
		);

		const stillBlocked = await withTenantReadCtx(ORG_A, (tx) =>
			evaluateForeignPatientAccess({
				organizationId: ORG_A,
				principal: {
					authMode: "staff_token",
					role: "doctor",
					userId: DOC_A,
				},
				patientId: PATIENT_A,
				ipAddress: "127.0.0.1",
				userAgent: "test",
				tx,
				source: "reveal_phone",
			}),
		);
		assert.equal(stillBlocked.allowed, false);

		// Commit resolve clears soft block cleanly
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await resolveDlpIncident({
				organizationId: ORG_A,
				incidentId,
				resolvedByUserId: OWNER_A,
				patch: { status: "resolved", clearSoftBlock: true, resolutionNote: "commit ok" },
				tx,
			});
		});

		const afterCommit = await withTenantReadCtx(ORG_A, (tx) =>
			evaluateForeignPatientAccess({
				organizationId: ORG_A,
				principal: {
					authMode: "staff_token",
					role: "doctor",
					userId: DOC_A,
				},
				patientId: PATIENT_A,
				ipAddress: "127.0.0.1",
				userAgent: "test",
				tx,
				source: "reveal_phone",
			}),
		);
		assert.equal(afterCommit.allowed, true);
	});

	test("labExchange: traversal/CRLF/symlink jail, 404 revisions & Asia/Vladivostok settlement bounds", async () => {
		const badNames = [
			"../evil.stl",
			"..%2f..%2fevil.stl",
			"..%252f..%252fevil.stl",
			"evil\0.stl",
			".hidden.stl",
			"bad\\path.stl",
		];
		for (const fileName of badNames) {
			await assert.rejects(
				() =>
					streamCadUploadToOrder({
						organizationId: ORG_A,
						orderId: LAB_ORDER_A,
						partnerFilterId: null,
						actorKind: "clinic_staff",
						actorId: OWNER_A,
						fileName,
						sourceStream: Readable.from([Buffer.from("solid test")]),
						storageRootDir: cadTmpDir,
					}),
				(err: unknown) =>
					err instanceof Error &&
					"statusCode" in err &&
					err.statusCode === 400,
			);
		}

		// Header injection sanitizer strips CR/LF/quotes/semicolon/backslash
		const sanitized = sanitizeContentDispositionFilename('crown"\r\nX-Evil: 1;a\\b.stl');
		assert.equal(/[\r\n"';\\]/.test(sanitized), false);
		assert.ok(sanitized.endsWith(".stl"));

		// Symlink/junction escape blocked with 403 InvalidCadFile
		const secretFile = path.join(outsideTmpDir, "secret.stl");
		await fs.promises.writeFile(secretFile, "TOP_SECRET_OUTSIDE");
		const orgDir = path.join(cadTmpDir, ORG_A);
		await fs.promises.mkdir(orgDir, { recursive: true });
		const junctionPath = path.join(orgDir, LAB_ORDER_A);
		await fs.promises.symlink(outsideTmpDir, junctionPath, "junction");
		const fakeAssetId = crypto.randomUUID();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(labOrderRevisions).values({
				organizationId: ORG_A,
				labOrderId: LAB_ORDER_A,
				revisionNumber: 99,
				stage: "initial",
				faultParty: "none",
				deltaCostKopecks: 0n,
				cadFileAssetId: fakeAssetId,
				cadStorageKey: `${ORG_A}/${LAB_ORDER_A}/${fakeAssetId}_secret.stl`,
				cadFileName: "secret.stl",
				cadFileFormat: "stl",
				cadFileSizeBytes: 18n,
				cadSha256: "0".repeat(64),
				actorKind: "clinic_staff",
				actorId: OWNER_A,
			});
		});

		await assert.rejects(
			() =>
				openCadDownloadStream({
					organizationId: ORG_A,
					orderId: LAB_ORDER_A,
					partnerFilterId: null,
					assetId: fakeAssetId,
					storageRootDir: cadTmpDir,
				}),
			(err: unknown) =>
				err instanceof Error &&
				"statusCode" in err &&
				err.statusCode === 403,
		);

		// Clinic staff listLabOrderRevisions on foreign order -> 404
		await assert.rejects(
			() => withTenantReadCtx(ORG_A, (tx) => listLabOrderRevisions(tx, ORG_A, LAB_ORDER_B)),
			(err: unknown) =>
				err instanceof Error &&
				"statusCode" in err &&
				err.statusCode === 404,
		);

		// Settlement act in Asia/Vladivostok: 2026-12-31T15:00Z (= 2027-01-01 01:00 VVO) excluded from 2026-12, included in 2027-01!
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_VVO, (tx) =>
					generateLabSettlementAct(tx, ORG_VVO, OWNER_VVO, {
						labPartnerId: PARTNER_VVO,
						periodYm: "2026-12",
					}),
				),
			(err: unknown) =>
				err instanceof Error &&
				"statusCode" in err &&
				err.statusCode === 409,
		);
		const janAct = await withTenantWriteCtx(ORG_VVO, (tx) =>
			generateLabSettlementAct(tx, ORG_VVO, OWNER_VVO, {
				labPartnerId: PARTNER_VVO,
				periodYm: "2027-01",
			}),
		);
		assert.equal(janAct.ordersCount, 1);
		assert.equal(janAct.grossCostKopecks, 700_000n);
	});

	test("implantsOrtho: BOLA 404 on foreign FK refs", async () => {
		const foreignPlanRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_A,
				treatmentPlanId: PLAN_B,
				doctorUserId: DOC_A,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 100_000,
				totalPaidKopecks: 100_000,
				plannedStepsCount: 2,
			},
		});
		assert.equal(foreignPlanRes.statusCode, 404);

		const foreignDocRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_A,
				doctorUserId: DOC_B,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 100_000,
				totalPaidKopecks: 100_000,
				plannedStepsCount: 2,
			},
		});
		assert.equal(foreignDocRes.statusCode, 404);

		const okCourseRes = await app.inject({
			method: "POST",
			url: "/api/ortho/courses",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				patientId: PATIENT_A,
				treatmentPlanId: PLAN_A,
				doctorUserId: DOC_A,
				courseType: "aligners",
				paymentModel: "lump_sum_advance",
				totalCoursePriceKopecks: 100_000,
				totalPaidKopecks: 100_000,
				orthodontistAdvancePaidKopecks: 50_000,
				plannedStepsCount: 2,
				milestones: [
					{
						milestoneNo: 1,
						title: "Диагностика",
						milestoneKind: "diagnostics",
						milestonePriceKopecks: 50_000,
					},
				],
			},
		});
		assert.equal(okCourseRes.statusCode, 201, okCourseRes.body);
		const created = okCourseRes.json<{
			course: { id: string };
			milestones: Array<{ id: string }>;
		}>();
		const mId = created.milestones[0]?.id ?? "";

		const foreignVisitMilestone = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${created.course.id}/milestones/${mId}/complete`,
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				visitId: VISIT_B,
				issueFiscalAdvanceOffsetReceipt: false,
			},
		});
		assert.equal(foreignVisitMilestone.statusCode, 404);

		const foreignPayTerminate = await app.inject({
			method: "POST",
			url: `/api/ortho/courses/${created.course.id}/terminate-zozpp/execute`,
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				reason: "BOLA check on originalPaymentId",
				diagnosticsCostKopecks: 100_000,
				originalPaymentId: PAY_B,
			},
		});
		assert.equal(foreignPayTerminate.statusCode, 404);
	});

	test("v3b6: foreign cashBox/shift 404, closed period 409, double-resolve race 200+409, fraud clinic 404, overflow guard", async () => {
		const foreignBoxNote = await app.inject({
			method: "POST",
			url: "/api/accounting/adjustment-notes",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				noteKind: "debit_note",
				targetClosedPeriodYm: "2026-08",
				postingOpenPeriodYm: "2026-09",
				referenceEntityType: "invoice",
				referenceEntityId: PLAN_A,
				signedDeltaKopecks: 10_000,
				reason: "Чужая касса",
				cashBoxId: CASHBOX_B,
			},
		});
		assert.equal(foreignBoxNote.statusCode, 404);

		const mismatchedShiftNote = await app.inject({
			method: "POST",
			url: "/api/accounting/adjustment-notes",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: {
				noteKind: "debit_note",
				targetClosedPeriodYm: "2026-08",
				postingOpenPeriodYm: "2026-09",
				referenceEntityType: "invoice",
				referenceEntityId: PLAN_A,
				signedDeltaKopecks: 10_000,
				reason: "Смена другой кассы",
				cashBoxId: CASHBOX_A2,
				shiftId: SHIFT_A_OPEN,
			},
		});
		assert.equal(mismatchedShiftNote.statusCode, 400);

		const closedShiftHandover = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_CLOSED_PERIOD}/handover-discrepancy`,
			headers: bearer(adminAToken, crypto.randomUUID()),
			payload: {
				countedCashKopecks: 90_000,
				expectedCashKopecks: 100_000,
				resolutionMode: "pending_review",
			},
		});
		assert.equal(closedShiftHandover.statusCode, 409);

		const foreignCashierHandover = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_OPEN}/handover-discrepancy`,
			headers: bearer(adminAToken, crypto.randomUUID()),
			payload: {
				countedCashKopecks: 95_000,
				expectedCashKopecks: 100_000,
				resolutionMode: "pending_review",
				incomingCashierUserId: OWNER_B,
			},
		});
		assert.equal(foreignCashierHandover.statusCode, 404);

		const okHandover = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_OPEN}/handover-discrepancy`,
			headers: bearer(adminAToken, crypto.randomUUID()),
			payload: {
				countedCashKopecks: 95_000,
				expectedCashKopecks: 100_000,
				resolutionMode: "pending_review",
			},
		});
		assert.equal(okHandover.statusCode, 201, okHandover.body);
		const handoverId = okHandover.json<{ discrepancy: { id: string } }>().discrepancy.id;
		await withTenantReadCtx(ORG_A, async (tx) => {
			const audits = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A),
						eq(auditEvents.entityType, "cash_shift_handover_discrepancy"),
						eq(auditEvents.entityId, handoverId),
					),
				);
			assert.equal(audits.length, 1);
		});

		// Concurrent double-resolve race on acquiring reconciliation item -> 1x200 + 1x409!
		const recRes = await app.inject({
			method: "POST",
			url: `/api/cashbox/shifts/${SHIFT_A_OPEN}/acquiring-reconcile`,
			headers: bearer(adminAToken, crypto.randomUUID()),
			payload: {
				provider: "sberbank",
				reconciliationDate: "2026-09-10",
				terminalItems: [
					{
						rrn: "999888777666",
						grossAmountKopecks: 15_000,
						transactedAt: "2026-09-10T10:00:00Z",
					},
				],
			},
		});
		assert.equal(recRes.statusCode, 201, recRes.body);
		const recBody = recRes.json<{
			reconciliation: { id: string };
			items: Array<{ id: string }>;
		}>();
		const targetItemId = recBody.items[0]?.id ?? "";

		const [r1, r2] = await Promise.all([
			app.inject({
				method: "PATCH",
				url: `/api/cashbox/acquiring-reconciliations/${recBody.reconciliation.id}/items/${targetItemId}/resolve`,
				headers: bearer(adminAToken, crypto.randomUUID()),
				payload: { resolutionNote: "Первый", resolvedStatus: "resolved" },
			}),
			app.inject({
				method: "PATCH",
				url: `/api/cashbox/acquiring-reconciliations/${recBody.reconciliation.id}/items/${targetItemId}/resolve`,
				headers: bearer(adminAToken, crypto.randomUUID()),
				payload: { resolutionNote: "Второй", resolvedStatus: "ignored" },
			}),
		]);
		assert.deepEqual([r1.statusCode, r2.statusCode].sort(), [200, 409]);

		// Foreign clinicId in fraud scan -> 404
		const foreignClinicScan = await app.inject({
			method: "POST",
			url: "/api/analytics/fraud-audit/scan",
			headers: bearer(ownerAToken, crypto.randomUUID()),
			payload: { lookbackDays: 30, clinicId: CLINIC_B },
		});
		assert.equal(foreignClinicScan.statusCode, 404);

		// Overflow guard in acquiringParser.pure
		assert.throws(() =>
			parseAcquiringReconcileInputOutsideTx({
				provider: "sberbank",
				terminalItems: [
					{
						grossAmountKopecks: Number.MAX_SAFE_INTEGER,
						transactedAt: "2026-09-10T10:00:00Z",
					},
					{
						grossAmountKopecks: 100,
						transactedAt: "2026-09-10T10:01:00Z",
					},
				],
			}),
		);
	});

	test("revenue + m7: exact NDFL 13%, Vladivostok year boundary, handoff 404, kill-switch gate, concurrent backfill lock", async () => {
		// Exact 13% NDFL (12_000_000 * 1300 / 10_000 = 1_560_000, NOT 15_600!)
		const brief = await generateCuratorPreCallBrief(
			{ organizationId: ORG_A, planId: PLAN_A },
			{
				runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
				runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
			},
			{ llmComplete: async () => "ok" },
		);
		assert.ok(brief);
		assert.equal(brief.ndfl13DeductionEstimateKopecks, 1_560_000);

		// Asia/Vladivostok NDFL campaign window for tax year 2026 (tick in Jan 2027)
		await withTenantWriteCtx(ORG_VVO, (tx) =>
			runGrowthLoopsTickInTx(tx, ORG_VVO, {
				now: new Date("2027-01-15T10:00:00Z"),
				includeWarrantyRecall: false,
				includeNdfl13: true,
				includeBirthdays: false,
				includeHandoffs: false,
			}),
		);
		const ndflSeqs = await withTenantReadCtx(ORG_VVO, (tx) =>
			tx
				.select({ entityId: autopilotSequences.entityId })
				.from(autopilotSequences)
				.where(
					and(
						eq(autopilotSequences.organizationId, ORG_VVO),
						eq(autopilotSequences.sequenceKind, "tax_deduction_13"),
					),
				),
		);
		const entityIds = ndflSeqs.map((s) => s.entityId);
		assert.ok(entityIds.includes(buildYearlySequenceEntityUuid("ndfl_year", 2026, PATIENT_VVO_CURR)));
		assert.equal(entityIds.includes(buildYearlySequenceEntityUuid("ndfl_year", 2026, PATIENT_VVO_PREV)), false);
		assert.equal(entityIds.includes(buildYearlySequenceEntityUuid("ndfl_year", 2026, PATIENT_VVO_MIDNIGHT)), false);

		// Foreign patientId/fromDoctorId on clinical handoff -> 404 GrowthLoopDomainError
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					createClinicalHandoffInTx(tx, ORG_A, {
						patientId: PATIENT_B,
						fromDoctorId: DOC_A,
						targetSpecialty: "orthopedics",
						urgency: "routine",
						reason: "Чужой пациент",
						slaHours: 24,
					}),
				),
			(err: unknown) => err instanceof GrowthLoopDomainError && err.statusCode === 404,
		);

		// Rescue call with patientId = null MUST respect DENTE_AUTOPILOT_GLOBAL_KILL via revenueDispatchGate
		const commId = crypto.randomUUID();
		const analysisId = crypto.randomUUID();
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(communicationEvents).values({
				id: commId,
				organizationId: ORG_A,
				patientId: null,
				callerPhone: "+79005556677",
				channel: "phone",
				direction: "inbound",
				status: "delivered",
				message: "Неизвестный номер",
				providerCallId: `null_pat_${commId}`,
			});
			await tx.insert(callAiAnalyses).values({
				id: analysisId,
				organizationId: ORG_A,
				communicationEventId: commId,
				patientId: null,
				phoneE164: "+79005556677",
				durationSeconds: 45,
				sttStatus: "transcribed_native",
				rescueStatus: "suggested",
			});
		});

		const prevKill = process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
		process.env.DENTE_AUTOPILOT_GLOBAL_KILL = "1";
		try {
			const blockedRescue = await app.inject({
				method: "POST",
				url: `/api/revenue/calls/${analysisId}/rescue`,
				headers: bearer(ownerAToken, crypto.randomUUID()),
				payload: {
					channel: "sms",
					messageText: "Здравствуйте! Подскажите, когда удобно перезвонить?",
				},
			});
			assert.equal(blockedRescue.statusCode, 200);
			assert.equal(blockedRescue.json<{ ok: boolean }>().ok, false);
			const queued = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(communicationOutbox)
					.where(
						and(
							eq(communicationOutbox.organizationId, ORG_A),
							eq(communicationOutbox.dedupeKey, `call_ai_rescue:${analysisId}`),
						),
					),
			);
			assert.equal(queued.length, 0);
		} finally {
			if (prevKill === undefined) delete process.env.DENTE_AUTOPILOT_GLOBAL_KILL;
			else process.env.DENTE_AUTOPILOT_GLOBAL_KILL = prevKill;
		}

		// Concurrent m7 backfill tick preserves both increments under FOR UPDATE
		await Promise.all([
			updateMediaBackfillJobAction({
				organizationId: ORG_A,
				jobId: BACKFILL_JOB_A,
				action: "tick",
				processedHotCount: 2,
				bytesTransferred: 100,
			}),
			updateMediaBackfillJobAction({
				organizationId: ORG_A,
				jobId: BACKFILL_JOB_A,
				action: "tick",
				processedHotCount: 1,
				bytesTransferred: 250,
			}),
		]);
		const [jobAfter] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(migrationMediaBackfillJobs)
				.where(eq(migrationMediaBackfillJobs.id, BACKFILL_JOB_A)),
		);
		assert.equal(jobAfter?.hotCopiedFiles, 3);
		assert.equal(jobAfter?.totalBytesCopied, 350n);

		// Confirm ownerBToken also cannot see ORG_A dlp export approvals (tenant isolation sanity)
		const crossDlp = await app.inject({
			method: "GET",
			url: "/api/security/dlp/incidents",
			headers: bearer(ownerBToken),
		});
		assert.equal(crossDlp.statusCode, 200);
		assert.equal(crossDlp.json<{ incidents: unknown[] }>().incidents.length, 0);

		const orgADlpRows = await withTenantReadCtx(ORG_B, (tx) =>
			tx.select().from(dlpExportApprovals).where(eq(dlpExportApprovals.organizationId, ORG_A)),
		);
		assert.equal(orgADlpRows.length, 0);

		// Ensure unused imports aren't flagged (keep ortho tables assertion)
		const coursesA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: orthoTreatmentCourses.id })
				.from(orthoTreatmentCourses)
				.where(eq(orthoTreatmentCourses.organizationId, ORG_A)),
		);
		assert.ok(coursesA.length >= 1);
		const milestonesA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: orthoCourseMilestones.id })
				.from(orthoCourseMilestones)
				.where(eq(orthoCourseMilestones.organizationId, ORG_A)),
		);
		assert.ok(milestonesA.length >= 1);
		const reconItemsA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: acquiringReconciliationItems.id })
				.from(acquiringReconciliationItems)
				.where(eq(acquiringReconciliationItems.organizationId, ORG_A)),
		);
		assert.ok(reconItemsA.length >= 1);
		const reconA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: acquiringShiftReconciliations.id })
				.from(acquiringShiftReconciliations)
				.where(eq(acquiringShiftReconciliations.organizationId, ORG_A)),
		);
		assert.ok(reconA.length >= 1);
		const incA = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ id: dlpExfiltrationIncidents.id })
				.from(dlpExfiltrationIncidents)
				.where(eq(dlpExfiltrationIncidents.organizationId, ORG_A)),
		);
		assert.ok(incA.length >= 1);
	});
});
