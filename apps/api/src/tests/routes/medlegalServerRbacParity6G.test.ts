import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
	clinics,
	generatedDocuments,
	organizations,
	patients,
	patientReclamations,
	users,
	visitDiaries,
	visits,
	warrantyCertificates,
} from "../../db/schema.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { registerDiaryRevisionRoutes } from "../../routes/diary/revisionRoutes.js";
import { register as registerNdflRoutes } from "../../routes/documents/ndflCalculator.js";
import { register as registerTaxXmlRoutes } from "../../routes/documents/taxXml.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { registerMedLegalRoutes } from "../../routes/medlegal/index.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "medlegalServerRbacParity6G";
const ORG_SMALL = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_OTHER = fixtureUuid(NS, 3);
const CLINIC_SMALL = fixtureUuid(NS, 4);
const CLINIC_SOLO = fixtureUuid(NS, 5);
const PATIENT_SMALL = fixtureUuid(NS, 10);
const PATIENT_SOLO = fixtureUuid(NS, 11);
const PATIENT_OTHER = fixtureUuid(NS, 12);
const VISIT_SMALL = fixtureUuid(NS, 20);
const VISIT_SOLO = fixtureUuid(NS, 21);
const DIARY_SMALL = fixtureUuid(NS, 22);
const CERT_SMALL = fixtureUuid(NS, 23);
const CERT_SOLO = fixtureUuid(NS, 24);
const REC_SMALL = fixtureUuid(NS, 25);
const REC_OTHER = fixtureUuid(NS, 26);
const OTHER_OWNER = fixtureUuid(NS, 27);
const ADMIN_BARE_ID = fixtureUuid(NS, 28);
const ADMIN_MEDICAL_ID = fixtureUuid(NS, 29);
const DOCTOR_TWO_ID = fixtureUuid(NS, 30);
const DOC_SMALL_VISIT = fixtureUuid(NS, 31);
const DOC_OTHER = fixtureUuid(NS, 32);
const DUMMY_UUID = fixtureUuid(NS, 99);

const TEST_ROLES = [
	"owner",
	"head_doctor",
	"manager",
	"accountant",
	"senior_admin",
	"administrator",
	"registrar",
	"system_admin",
	"doctor",
	"curator",
	"assistant",
	"senior_nurse",
	"lab_technician",
	"call_center_operator",
	"marketer",
] as const;

type TestRole = (typeof TEST_ROLES)[number];

function roleUserId(orgOffset: number, roleIdx: number): string {
	return fixtureUuid(NS, orgOffset + roleIdx);
}

describe("MedLegal Server RBAC Parity 1:1 (12+ roles + solo_doctor + BOLA, PG18 6Г)", () => {
	let app: FastifyInstance;
	let clinicTokenSmall = "";
	let clinicTokenSolo = "";
	let clinicTokenOther = "";
	const smallHeaders = new Map<TestRole, Record<string, string>>();
	let adminBareHeaders: Record<string, string> = {};
	let adminMedicalHeaders: Record<string, string> = {};
	let doctorTwoHeaders: Record<string, string> = {};
	let soloDoctorHeaders: Record<string, string> = {};
	let otherOwnerHeaders: Record<string, string> = {};
	let dbReady = true;

	function mutHeaders(base: Record<string, string>): Record<string, string> {
		return {
			...base,
			"content-type": "application/json",
			"idempotency-key": generateUuidV7(),
		};
	}

	function headersFor(role: TestRole): Record<string, string> {
		const h = smallHeaders.get(role);
		assert.ok(h, `Missing headers for role ${role}`);
		return h;
	}

	before(async () => {
		try {
			await purgeFixtureOrganizations([ORG_SMALL, ORG_SOLO, ORG_OTHER]);

			await withFixtureTenant(ORG_SMALL, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_SMALL,
						name: "ООО «Многоврачевая Стоматология RBAC»",
						clinicMode: "small_clinic",
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
					})
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({
						id: CLINIC_SMALL,
						organizationId: ORG_SMALL,
						name: "Основной филиал",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();

				for (let i = 0; i < TEST_ROLES.length; i++) {
					const role = TEST_ROLES[i]!;
					await tx
						.insert(users)
						.values({
							id: roleUserId(100, i),
							organizationId: ORG_SMALL,
							role,
							fullName: `Сотрудник ${role}`,
							isActive: true,
							isMedicalWorker:
								role === "doctor" ||
								role === "head_doctor" ||
								role === "assistant" ||
								role === "senior_nurse" ||
								role === "owner",
							canSignMedicalRecords:
								role === "doctor" || role === "head_doctor" || role === "owner",
						})
						.onConflictDoNothing();
				}

				await tx
					.insert(users)
					.values([
						{
							id: ADMIN_BARE_ID,
							organizationId: ORG_SMALL,
							role: "admin",
							fullName: "Админ без медобразования",
							isActive: true,
							isMedicalWorker: false,
							canSignMedicalRecords: false,
						},
						{
							id: ADMIN_MEDICAL_ID,
							organizationId: ORG_SMALL,
							role: "admin",
							fullName: "Админ врач-стоматолог",
							isActive: true,
							isMedicalWorker: true,
							canSignMedicalRecords: true,
						},
						{
							id: DOCTOR_TWO_ID,
							organizationId: ORG_SMALL,
							role: "doctor",
							fullName: "Второй Врач Коллега",
							isActive: true,
							isMedicalWorker: true,
							canSignMedicalRecords: true,
						},
					])
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_SMALL,
						organizationId: ORG_SMALL,
						fullName: "Тестова Мария Ивановна",
						birthDate: "1990-04-12",
						phone: "+79990001122",
						status: "active",
					})
					.onConflictDoNothing();

				await tx
					.insert(visits)
					.values({
						id: VISIT_SMALL,
						organizationId: ORG_SMALL,
						patientId: PATIENT_SMALL,
						status: "draft",
						diagnosis: "K02.1 Кариес дентина",
					})
					.onConflictDoNothing();

				await tx
					.insert(visitDiaries)
					.values({
						id: DIARY_SMALL,
						organizationId: ORG_SMALL,
						visitId: VISIT_SMALL,
						patientId: PATIENT_SMALL,
						doctorId: roleUserId(100, TEST_ROLES.indexOf("doctor")),
						complaint: "Чувствительность 16",
						statusLocalis: "Кариозная полость 16",
						diagnosisIcd10: "K02.1",
						treatmentDescription: "Осмотр",
					})
					.onConflictDoNothing();

				await tx
					.insert(warrantyCertificates)
					.values({
						id: CERT_SMALL,
						organizationId: ORG_SMALL,
						patientId: PATIENT_SMALL,
						certificateNumber: "WARR-RBAC-01",
						itemsJson: [],
						integritySha256: "a".repeat(64),
						warrantyMonths: 12,
						serviceLifeMonths: 36,
						expiresAt: new Date("2028-01-01T00:00:00Z"),
					})
					.onConflictDoNothing();

				await tx
					.insert(patientReclamations)
					.values({
						id: REC_SMALL,
						organizationId: ORG_SMALL,
						patientId: PATIENT_SMALL,
						doctorId: roleUserId(100, TEST_ROLES.indexOf("doctor")),
						complicationDetails: "Тестовая претензия для проверки RBAC",
						status: "under_review",
					})
					.onConflictDoNothing();

				await tx
					.insert(generatedDocuments)
					.values({
						id: DOC_SMALL_VISIT,
						organizationId: ORG_SMALL,
						patientId: PATIENT_SMALL,
						visitId: VISIT_SMALL,
						kind: "informed_consent",
						status: "draft",
						title: "ИДС по визиту врача #1",
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_SOLO,
						name: "ИП «Соло Врач RBAC»",
						clinicMode: "solo_doctor",
						inn: "770123456703",
						ogrn: "321774600012345",
					})
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({
						id: CLINIC_SOLO,
						organizationId: ORG_SOLO,
						name: "Кабинет соло-врача",
						timezone: "Europe/Moscow",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: roleUserId(200, 0),
						organizationId: ORG_SOLO,
						role: "doctor",
						fullName: "Соло Врач Петров",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_SOLO,
						organizationId: ORG_SOLO,
						fullName: "Пациент Соло Кабинета",
						birthDate: "1992-08-20",
						phone: "+79990003344",
						status: "active",
					})
					.onConflictDoNothing();
				await tx
					.insert(visits)
					.values({
						id: VISIT_SOLO,
						organizationId: ORG_SOLO,
						patientId: PATIENT_SOLO,
						status: "draft",
						diagnosis: "K02.1",
					})
					.onConflictDoNothing();
				await tx
					.insert(warrantyCertificates)
					.values({
						id: CERT_SOLO,
						organizationId: ORG_SOLO,
						patientId: PATIENT_SOLO,
						certificateNumber: "WARR-SOLO-01",
						itemsJson: [],
						integritySha256: "b".repeat(64),
						warrantyMonths: 12,
						serviceLifeMonths: 36,
						expiresAt: new Date("2028-01-01T00:00:00Z"),
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_OTHER, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_OTHER,
						name: "ООО «Чужая Клиника BOLA»",
						clinicMode: "small_clinic",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: OTHER_OWNER,
						organizationId: ORG_OTHER,
						role: "owner",
						fullName: "Владелец Чужой Клиники",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_OTHER,
						organizationId: ORG_OTHER,
						fullName: "Чужой Пациент",
						status: "active",
					})
					.onConflictDoNothing();
				await tx
					.insert(patientReclamations)
					.values({
						id: REC_OTHER,
						organizationId: ORG_OTHER,
						patientId: PATIENT_OTHER,
						doctorId: OTHER_OWNER,
						complicationDetails: "Чужая претензия BOLA",
						status: "under_review",
					})
					.onConflictDoNothing();

				await tx
					.insert(generatedDocuments)
					.values({
						id: DOC_OTHER,
						organizationId: ORG_OTHER,
						patientId: PATIENT_OTHER,
						kind: "informed_consent",
						status: "draft",
						title: "Чужой документ другой клиники",
					})
					.onConflictDoNothing();
			});

			const secret = authTokenSecret();
			clinicTokenSmall = signToken({ organizationId: ORG_SMALL }, secret, 3600);
			clinicTokenSolo = signToken({ organizationId: ORG_SOLO }, secret, 3600);
			clinicTokenOther = signToken({ organizationId: ORG_OTHER }, secret, 3600);

			for (let i = 0; i < TEST_ROLES.length; i++) {
				const role = TEST_ROLES[i]!;
				const uid = roleUserId(100, i);
				const session = await withFixtureTenant(ORG_SMALL, (tx) =>
					issueStaffSession({
						organizationId: ORG_SMALL,
						user: {
							id: uid,
							fullName: `Сотрудник ${role}`,
							role,
							isMedicalWorker:
								role === "doctor" ||
								role === "head_doctor" ||
								role === "assistant" ||
								role === "senior_nurse" ||
								role === "owner",
							canSignMedicalRecords:
								role === "doctor" || role === "head_doctor" || role === "owner",
						},
						tx,
					}),
				);
				smallHeaders.set(role, {
					[CLINIC_TOKEN_HEADER]: clinicTokenSmall,
					[STAFF_TOKEN_HEADER]: session.staffToken,
				});
			}

			const [adminBareSession, adminMedSession] = await Promise.all([
				withFixtureTenant(ORG_SMALL, (tx) =>
					issueStaffSession({
						organizationId: ORG_SMALL,
						user: {
							id: ADMIN_BARE_ID,
							fullName: "Админ без медобразования",
							role: "admin",
							isMedicalWorker: false,
							canSignMedicalRecords: false,
						},
						tx,
					}),
				),
				withFixtureTenant(ORG_SMALL, (tx) =>
					issueStaffSession({
						organizationId: ORG_SMALL,
						user: {
							id: ADMIN_MEDICAL_ID,
							fullName: "Админ врач-стоматолог",
							role: "admin",
							isMedicalWorker: true,
							canSignMedicalRecords: true,
						},
						tx,
					}),
				),
			]);
			adminBareHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenSmall,
				[STAFF_TOKEN_HEADER]: adminBareSession.staffToken,
			};
			adminMedicalHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenSmall,
				[STAFF_TOKEN_HEADER]: adminMedSession.staffToken,
			};

			const doctorTwoSession = await withFixtureTenant(ORG_SMALL, (tx) =>
				issueStaffSession({
					organizationId: ORG_SMALL,
					user: {
						id: DOCTOR_TWO_ID,
						fullName: "Второй Врач Коллега",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					tx,
				}),
			);
			doctorTwoHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenSmall,
				[STAFF_TOKEN_HEADER]: doctorTwoSession.staffToken,
			};

			const soloSession = await withFixtureTenant(ORG_SOLO, (tx) =>
				issueStaffSession({
					organizationId: ORG_SOLO,
					user: {
						id: roleUserId(200, 0),
						fullName: "Соло Врач Петров",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					tx,
				}),
			);
			soloDoctorHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenSolo,
				[STAFF_TOKEN_HEADER]: soloSession.staffToken,
			};

			const otherSession = await withFixtureTenant(ORG_OTHER, (tx) =>
				issueStaffSession({
					organizationId: ORG_OTHER,
					user: {
						id: OTHER_OWNER,
						fullName: "Владелец Чужой Клиники",
						role: "owner",
					},
					tx,
				}),
			);
			otherOwnerHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenOther,
				[STAFF_TOKEN_HEADER]: otherSession.staffToken,
			};

			app = await createTenantTestApp();
			await app.register(registerMedLegalRoutes);
			await app.register(registerPatientReclamationRoutes);
			await app.register(registerDiaryRevisionRoutes);
			await app.register(registerNdflRoutes);
			await app.register(registerTaxXmlRoutes);
			await app.register(registerEgiszModularRoutes);
			await app.ready();
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbReady = false;
				throw new Error("PostgreSQL 18 must be reachable for medlegal RBAC parity suite");
			}
			throw err;
		}
	});

	after(async () => {
		if (app) await app.close();
		for (let i = 0; i < TEST_ROLES.length; i++) {
			invalidateStaffSessionCache(roleUserId(100, i), ORG_SMALL);
		}
		invalidateStaffSessionCache(ADMIN_BARE_ID, ORG_SMALL);
		invalidateStaffSessionCache(ADMIN_MEDICAL_ID, ORG_SMALL);
		invalidateStaffSessionCache(DOCTOR_TWO_ID, ORG_SMALL);
		invalidateStaffSessionCache(roleUserId(200, 0), ORG_SOLO);
		invalidateStaffSessionCache(OTHER_OWNER, ORG_OTHER);
		invalidateRoleMatrixCache(ORG_SMALL);
		if (dbReady) {
			await purgeFixtureOrganizations([ORG_SMALL, ORG_SOLO, ORG_OTHER]);
		}
	});

	it("1. L4 Tax Deductions: enforces exact role matrix (blocks non-solo doctor/nursing/curator/lab/call_center/marketer; allows owner/accountant/admin/registrar/sysadmin read & solo_doctor full)", async () => {
		const blockedAll: TestRole[] = [
			"doctor",
			"assistant",
			"senior_nurse",
			"curator",
			"lab_technician",
			"call_center_operator",
			"marketer",
		];
		for (const role of blockedAll) {
			const listRes = await app.inject({
				method: "GET",
				url: "/api/medlegal/tax-deductions",
				headers: headersFor(role),
			});
			assert.equal(listRes.statusCode, 403, `GET tax-deductions must block ${role}`);

			const prepRes = await app.inject({
				method: "POST",
				url: "/api/medlegal/tax-deductions/batch-prepare",
				headers: mutHeaders(headersFor(role)),
				payload: { taxYear: 2026, items: [{ patientId: PATIENT_SMALL, paymentIds: [DUMMY_UUID] }] },
			});
			assert.equal(prepRes.statusCode, 403, `POST batch-prepare must block ${role}`);

			const corrRes = await app.inject({
				method: "POST",
				url: `/api/medlegal/tax-deductions/${DUMMY_UUID}/correct`,
				headers: mutHeaders(headersFor(role)),
				payload: { refundedCode1Kopecks: 0 },
			});
			assert.equal(corrRes.statusCode, 403, `POST correct must block ${role}`);

			const zipRes = await app.inject({
				method: "POST",
				url: `/api/medlegal/tax-deductions/${DUMMY_UUID}/export-tks-zip`,
				headers: mutHeaders(headersFor(role)),
				payload: { responseFormat: "json", notifyPatient: false },
			});
			assert.equal(zipRes.statusCode, 403, `POST export-tks-zip must block ${role}`);
		}

		// Allowed reads (incl. system_admin & head_doctor & accountant & front-desk)
		for (const role of [
			"owner",
			"head_doctor",
			"manager",
			"accountant",
			"senior_admin",
			"administrator",
			"registrar",
			"system_admin",
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/medlegal/tax-deductions",
				headers: headersFor(role),
			});
			assert.equal(res.statusCode, 200, `GET tax-deductions must allow ${role}, got ${res.statusCode}: ${res.body}`);
		}

		// Tax write allowed for owner, accountant, manager, senior_admin, administrator, registrar -> reaches handler (404/409, NOT 403)
		for (const role of ["owner", "manager", "accountant", "senior_admin", "administrator", "registrar"] as const) {
			const res = await app.inject({
				method: "POST",
				url: `/api/medlegal/tax-deductions/${DUMMY_UUID}/correct`,
				headers: mutHeaders(headersFor(role)),
				payload: { refundedCode1Kopecks: 0 },
			});
			assert.equal(res.statusCode, 404, `POST tax correct for ${role} must pass RBAC -> 404, got ${res.statusCode}: ${res.body}`);
		}

		// head_doctor and system_admin are read-only on tax mutations -> 403
		for (const role of ["head_doctor", "system_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: `/api/medlegal/tax-deductions/${DUMMY_UUID}/correct`,
				headers: mutHeaders(headersFor(role)),
				payload: { refundedCode1Kopecks: 0 },
			});
			assert.equal(res.statusCode, 403, `POST tax correct must block ${role}`);
		}

		// solo_doctor has full autonomy
		const soloList = await app.inject({
			method: "GET",
			url: "/api/medlegal/tax-deductions",
			headers: soloDoctorHeaders,
		});
		assert.equal(soloList.statusCode, 200, soloList.body);
		const soloCorr = await app.inject({
			method: "POST",
			url: `/api/medlegal/tax-deductions/${DUMMY_UUID}/correct`,
			headers: mutHeaders(soloDoctorHeaders),
			payload: { refundedCode1Kopecks: 0 },
		});
		assert.equal(soloCorr.statusCode, 404, soloCorr.body);

		// Sibling NDFL routes: non-solo doctor/curator/assistant/nursing/lab/marketer/call_center blocked!
		for (const role of [
			"doctor",
			"curator",
			"assistant",
			"senior_nurse",
			"lab_technician",
			"marketer",
			"call_center_operator",
		] as const) {
			const prevRes = await app.inject({
				method: "GET",
				url: `/api/documents/tax-deduction/preview/${PATIENT_SMALL}`,
				headers: headersFor(role),
			});
			assert.equal(prevRes.statusCode, 403, `NDFL preview must block ${role}`);

			const xmlRes = await app.inject({
				method: "GET",
				url: `/api/documents/${DUMMY_UUID}/tax-xml`,
				headers: headersFor(role),
			});
			assert.equal(xmlRes.statusCode, 403, `tax-xml must block ${role}`);

			const postXmlRes = await app.inject({
				method: "POST",
				url: "/api/documents/tax-deduction/xml",
				headers: mutHeaders(headersFor(role)),
				payload: {},
			});
			assert.equal(postXmlRes.statusCode, 403, `POST ndfl xml must block ${role}`);
		}
		const accTaxXml = await app.inject({
			method: "GET",
			url: `/api/documents/${DUMMY_UUID}/tax-xml`,
			headers: headersFor("accountant"),
		});
		assert.equal(accTaxXml.statusCode, 404, `accountant tax-xml must pass RBAC -> 404`);
		const soloTaxXml = await app.inject({
			method: "GET",
			url: `/api/documents/${DUMMY_UUID}/tax-xml`,
			headers: soloDoctorHeaders,
		});
		assert.equal(soloTaxXml.statusCode, 404, `solo_doctor tax-xml must pass RBAC -> 404`);
	});

	it("2. L5 EGISZ SLA, MO Sign, DSS Sign & MDLP Batch Route: isolates non-solo doctor & non-backoffice roles while preserving solo_doctor and leadership parity", async () => {
		for (const role of [
			"doctor",
			"assistant",
			"senior_nurse",
			"curator",
			"lab_technician",
			"call_center_operator",
			"marketer",
		] as const) {
			const slaRes = await app.inject({
				method: "GET",
				url: "/api/medlegal/egisz/sla-monitor",
				headers: headersFor(role),
			});
			assert.equal(slaRes.statusCode, 403, `egisz/sla-monitor must block ${role}`);

			const moRes = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(headersFor(role)),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "server_cli_batch" },
			});
			assert.equal(moRes.statusCode, 403, `egisz/batch-sign-mo must block ${role}`);

			const dssRes = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(headersFor(role)),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "cryptopro_dss_cloud" },
			});
			assert.equal(dssRes.statusCode, 403, `egisz/batch-sign-mo DSS must block ${role}`);
		}

		// Allowed SLA reads (Shield Studio parity incl. accountant, registrar, system_admin)
		for (const role of [
			"owner",
			"head_doctor",
			"manager",
			"accountant",
			"senior_admin",
			"administrator",
			"registrar",
			"system_admin",
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/medlegal/egisz/sla-monitor",
				headers: headersFor(role),
			});
			assert.equal(res.statusCode, 200, `egisz/sla-monitor must allow ${role}, got ${res.statusCode}`);
		}

		// MO batch-sign / DSS sign allowed only for owner, head_doctor, system_admin (manager denied egisz.submit)
		for (const role of ["owner", "head_doctor", "system_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(headersFor(role)),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "server_cli_batch" },
			});
			assert.notEqual(res.statusCode, 403, `batch-sign-mo must not 403 ${role}: ${res.body}`);
		}
		for (const role of ["accountant", "registrar", "administrator", "senior_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(headersFor(role)),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "server_cli_batch" },
			});
			assert.equal(res.statusCode, 403, `batch-sign-mo must block ${role}`);
		}

		// Sibling EGISZ routes no longer bypass via clinical.read/clinical.write
		for (const role of ["assistant", "senior_nurse", "curator", "lab_technician"] as const) {
			const intStatus = await app.inject({
				method: "GET",
				url: "/api/clinical/egisz/integration-status",
				headers: headersFor(role),
			});
			assert.equal(intStatus.statusCode, 403, `egisz/integration-status must block ${role}`);

			const cdaRes = await app.inject({
				method: "GET",
				url: `/api/egisz/visits/${VISIT_SMALL}/cda`,
				headers: headersFor(role),
			});
			assert.equal(cdaRes.statusCode, 403, `egisz/visits/:id/cda must block ${role}`);
		}

		// MDLP batch route: non-solo doctor blocked, senior_nurse & owner & solo_doctor allowed
		for (const role of ["doctor", "assistant", "curator", "lab_technician", "accountant", "registrar", "marketer", "call_center_operator"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: mutHeaders(headersFor(role)),
				payload: {
					disposalReason: "defect",
					items: [{ sgtin: "04607008130117A1B2C3D4E5F6G" }],
				},
			});
			assert.equal(res.statusCode, 403, `mdlp/batch-route must block ${role}`);
		}
		for (const role of ["owner", "head_doctor", "manager", "senior_nurse", "senior_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/mdlp/batch-route",
				headers: mutHeaders(headersFor(role)),
				payload: {
					disposalReason: "defect",
					items: [{ sgtin: "04607008130117A1B2C3D4E5F6G" }],
				},
			});
			assert.equal(res.statusCode, 201, `mdlp/batch-route must allow ${role}, got ${res.statusCode}: ${res.body}`);
		}

		// solo_doctor passes EGISZ SLA, MO sign & MDLP
		const soloSla = await app.inject({
			method: "GET",
			url: "/api/medlegal/egisz/sla-monitor",
			headers: soloDoctorHeaders,
		});
		assert.equal(soloSla.statusCode, 200);
		const soloMdlp = await app.inject({
			method: "POST",
			url: "/api/medlegal/mdlp/batch-route",
			headers: mutHeaders(soloDoctorHeaders),
			payload: {
				disposalReason: "defect",
				items: [{ sgtin: "04607008130117S0L0D0C123456" }],
			},
		});
		assert.equal(soloMdlp.statusCode, 201, soloMdlp.body);
	});

	it("3. L6 PDN Compliance, VKK Quality Audits (785n) & DMS Legal Preflight: blocks clinical/nursing/non-backoffice roles; enforces exact leadership/admin/accountant parity", async () => {
		for (const role of [
			"doctor",
			"assistant",
			"senior_nurse",
			"curator",
			"lab_technician",
			"call_center_operator",
			"marketer",
		] as const) {
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/pdn-compliance", headers: headersFor(role) })).statusCode,
				403,
				`GET pdn-compliance must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/pdn-compliance/generate-lna",
					headers: mutHeaders(headersFor(role)),
					payload: { entityLegalForm: "ooo" },
				})).statusCode,
				403,
				`POST generate-lna must block ${role}`,
			);
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/vkk-audits", headers: headersFor(role) })).statusCode,
				403,
				`GET vkk-audits must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/vkk-audits/generate",
					headers: mutHeaders(headersFor(role)),
					payload: { quarterKey: "2026-Q4", sampleSize: 5 },
				})).statusCode,
				403,
				`POST vkk-audits/generate must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: `/api/medlegal/dms-registries/${DUMMY_UUID}/preflight-legal`,
					headers: mutHeaders(headersFor(role)),
					payload: {},
				})).statusCode,
				403,
				`POST dms preflight must block ${role}`,
			);
		}

		// PDN read: all Shield Studio roles get 200
		for (const role of [
			"owner",
			"head_doctor",
			"manager",
			"accountant",
			"senior_admin",
			"administrator",
			"registrar",
			"system_admin",
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/medlegal/pdn-compliance",
				headers: headersFor(role),
			});
			assert.equal(res.statusCode, 200, `GET pdn-compliance must allow ${role}`);
			const vkkGet = await app.inject({
				method: "GET",
				url: "/api/medlegal/vkk-audits",
				headers: headersFor(role),
			});
			assert.equal(vkkGet.statusCode, 200, `GET vkk-audits must allow ${role}`);
		}

		// PDN write: owner, head_doctor, manager, senior_admin, system_admin allowed; accountant/registrar/administrator blocked
		for (const role of ["accountant", "registrar", "administrator"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/pdn-compliance/generate-lna",
				headers: mutHeaders(headersFor(role)),
				payload: { entityLegalForm: "ooo" },
			});
			assert.equal(res.statusCode, 403, `POST generate-lna must block ${role}`);
		}
		for (const role of ["owner", "head_doctor", "manager", "senior_admin", "system_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/pdn-compliance/incidents",
				headers: mutHeaders(headersFor(role)),
				payload: {
					severity: "suspected",
					title: `Тест инцидент ${role}`,
					description: "Проверка доступа на запись инцидента 152-ФЗ.",
					affectedPatientsCount: 1,
				},
			});
			assert.equal(res.statusCode, 201, `POST pdn incident must allow ${role}, got ${res.statusCode}: ${res.body}`);
		}

		// VKK audit generate: only owner, head_doctor, manager, system_admin (+ solo_doctor)
		for (const role of ["accountant", "registrar", "administrator", "senior_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/vkk-audits/generate",
				headers: mutHeaders(headersFor(role)),
				payload: { quarterKey: "2026-Q4", sampleSize: 5 },
			});
			assert.equal(res.statusCode, 403, `POST vkk-audits/generate must block ${role}`);
		}
		for (const role of ["owner", "head_doctor", "manager", "system_admin"] as const) {
			const res = await app.inject({
				method: "POST",
				url: "/api/medlegal/vkk-audits/generate",
				headers: mutHeaders(headersFor(role)),
				payload: { quarterKey: "2026-Q4", sampleSize: 5 },
			});
			assert.equal(res.statusCode, 201, `POST vkk-audits/generate must allow ${role}, got ${res.statusCode}: ${res.body}`);
		}

		// DMS preflight: accountant/registrar/owner/manager/head_doctor/admin -> 404 (not found registry, passed RBAC); system_admin -> 403
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/dms-registries/${DUMMY_UUID}/preflight-legal`,
				headers: mutHeaders(headersFor("accountant")),
				payload: {},
			})).statusCode,
			404,
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/dms-registries/${DUMMY_UUID}/preflight-legal`,
				headers: mutHeaders(headersFor("system_admin")),
				payload: {},
			})).statusCode,
			403,
		);

		// solo_doctor passes L6 read & write
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/pdn-compliance", headers: soloDoctorHeaders })).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/pdn-compliance/generate-lna",
				headers: mutHeaders(soloDoctorHeaders),
				payload: { entityLegalForm: "ip_solo" },
			})).statusCode,
			201,
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/vkk-audits/generate",
				headers: mutHeaders(soloDoctorHeaders),
				payload: { quarterKey: "2026-Q4", sampleSize: 5 },
			})).statusCode,
			201,
		);
	});

	it("4. Preserves chairside doctor reads (evidence-score & diary revisions) while isolating back-office digest/vault/VKK protocol and enforcing cross-tenant BOLA", async () => {
		// Unauthenticated request MUST fail closed with 401
		const unauthScoreRes = await app.inject({
			method: "GET",
			url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
		});
		assert.equal(unauthScoreRes.statusCode, 401, `unauthenticated evidence-score must return 401: ${unauthScoreRes.body}`);

		// Chairside doctor reads MUST remain 200
		const scoreRes = await app.inject({
			method: "GET",
			url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
			headers: headersFor("doctor"),
		});
		assert.equal(scoreRes.statusCode, 200, `doctor chairside evidence-score must remain 200: ${scoreRes.body}`);

		const revRes = await app.inject({
			method: "GET",
			url: `/api/diaries/${DIARY_SMALL}/revisions`,
			headers: headersFor("doctor"),
		});
		assert.equal(revRes.statusCode, 200, `doctor diary revisions must remain 200: ${revRes.body}`);

		// Accountant MUST NOT read clinical diary revisions
		const accRevRes = await app.inject({
			method: "GET",
			url: `/api/diaries/${DIARY_SMALL}/revisions`,
			headers: headersFor("accountant"),
		});
		assert.equal(accRevRes.statusCode, 403, `accountant diary revisions must be 403`);

		// Back-office daily digest, judicial vault, EMK copy tracker, VKK protocol decisions
		for (const role of ["doctor", "assistant", "senior_nurse", "curator", "lab_technician", "marketer", "call_center_operator"] as const) {
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/digest/daily", headers: headersFor(role) })).statusCode,
				403,
				`digest/daily must block ${role}`,
			);
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/judicial-dossier", headers: headersFor(role) })).statusCode,
				403,
				`GET judicial-dossier must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
					headers: mutHeaders(headersFor(role)),
					payload: {
						targetTeeth: ["1.6"],
						commissionMembers: [
							{ name: "А", roleInCommission: "chair" },
							{ name: "Б", roleInCommission: "member" },
							{ name: "В", roleInCommission: "secretary" },
						],
					},
				})).statusCode,
				403,
				`POST vkk-protocol must block ${role}`,
			);
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/emk-copy-requests", headers: headersFor(role) })).statusCode,
				403,
				`GET emk-copy-requests must block ${role}`,
			);
		}

		// system_admin / registrar / accountant get 200 on digest; registrar gets 403 on VKK protocol decision (clinical decision)
		for (const role of ["owner", "head_doctor", "accountant", "registrar", "administrator", "senior_admin", "system_admin"] as const) {
			assert.equal(
				(await app.inject({ method: "GET", url: "/api/medlegal/digest/daily", headers: headersFor(role) })).statusCode,
				200,
				`digest/daily must allow ${role}`,
			);
		}
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
				headers: mutHeaders(headersFor("registrar")),
				payload: {
					targetTeeth: ["1.6"],
					commissionMembers: [
						{ name: "Иванов И.И.", roleInCommission: "chair" },
						{ name: "Петров П.П.", roleInCommission: "member" },
						{ name: "Сидорова С.С.", roleInCommission: "secretary" },
					],
				},
			})).statusCode,
			403,
			"registrar must not issue VKK protocol decision",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_SMALL}/medical-extract`,
				headers: mutHeaders(headersFor("registrar")),
				payload: {},
			})).statusCode,
			200,
			"registrar CAN issue patient medical extract per Patient/Reclamation workflow",
		);

		// solo_doctor passes daily digest & vault & warranties
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/digest/daily", headers: soloDoctorHeaders })).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/warranty/certificates/${CERT_SOLO}/cycles`, headers: soloDoctorHeaders })).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/warranty/certificates/${CERT_SMALL}/cycles`, headers: headersFor("doctor") })).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({ method: "GET", url: `/api/warranty/certificates/${CERT_SMALL}/cycles`, headers: headersFor("assistant") })).statusCode,
			403,
		);

		// Cross-tenant BOLA: ORG_OTHER owner cannot read/mutate ORG_SMALL records
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
				headers: mutHeaders(otherOwnerHeaders),
				payload: {
					targetTeeth: ["1.6"],
					commissionMembers: [
						{ name: "Иванов И.И.", roleInCommission: "chair" },
						{ name: "Петров П.П.", roleInCommission: "member" },
						{ name: "Сидорова С.С.", roleInCommission: "secretary" },
					],
				},
			})).statusCode,
			404,
		);
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/warranty/certificates/${CERT_SMALL}/cycles`,
				headers: otherOwnerHeaders,
			})).statusCode,
			404,
		);
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
				headers: otherOwnerHeaders,
			})).statusCode,
			404,
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_OTHER}/vkk-invitation`,
				headers: mutHeaders(headersFor("owner")),
				payload: { commissionDateIso: "2027-01-15T10:00:00Z" },
			})).statusCode,
			404,
		);
	});

	it("5. Hardens bare non-medical admin, non-medical manager VKK decisions, system_admin write isolation, one_chair solo mode, and org roleMatrixOverrides revocation", async () => {
		// Bare non-medical admin: read-only SLA/tax/PDN/vault allowed, clinical/EGISZ signing & VKK decisions blocked
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/egisz/sla-monitor", headers: adminBareHeaders })).statusCode,
			200,
			"bare admin can read EGISZ SLA monitor",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(adminBareHeaders),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "server_cli_batch" },
			})).statusCode,
			403,
			"bare non-medical admin must be blocked from egisz/batch-sign-mo",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/egisz/batch-sign-mo",
				headers: mutHeaders(adminBareHeaders),
				payload: { outboxIds: [DUMMY_UUID], signingMode: "cryptopro_dss_cloud" },
			})).statusCode,
			403,
			"bare non-medical admin must be blocked from egisz/batch-sign-mo DSS",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
				headers: mutHeaders(adminBareHeaders),
				payload: {
					targetTeeth: ["1.6"],
					commissionMembers: [
						{ name: "Иванов И.И.", roleInCommission: "chair" },
						{ name: "Петров П.П.", roleInCommission: "member" },
						{ name: "Сидорова С.С.", roleInCommission: "secretary" },
					],
				},
			})).statusCode,
			403,
			"bare non-medical admin must be blocked from vkk-protocol",
		);

		// Medically qualified admin passes RBAC on egisz/batch-sign-mo & vkk-protocol
		const medAdminMo = await app.inject({
			method: "POST",
			url: "/api/medlegal/egisz/batch-sign-mo",
			headers: mutHeaders(adminMedicalHeaders),
			payload: { outboxIds: [DUMMY_UUID], signingMode: "server_cli_batch" },
		});
		assert.notEqual(medAdminMo.statusCode, 403, `medically qualified admin must pass RBAC on batch-sign-mo: ${medAdminMo.body}`);

		const medAdminVkk = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
			headers: mutHeaders(adminMedicalHeaders),
			payload: {
				targetTeeth: ["1.6"],
				commissionMembers: [
					{ name: "Иванов И.И.", roleInCommission: "chair" },
					{ name: "Петров П.П.", roleInCommission: "member" },
					{ name: "Сидорова С.С.", roleInCommission: "secretary" },
				],
			},
		});
		assert.notEqual(medAdminVkk.statusCode, 403, `medically qualified admin must pass RBAC on vkk-protocol: ${medAdminVkk.body}`);

		// Non-medical manager MUST NOT issue clinical VKK protocol
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-protocol`,
				headers: mutHeaders(headersFor("manager")),
				payload: {
					targetTeeth: ["1.6"],
					commissionMembers: [
						{ name: "Иванов И.И.", roleInCommission: "chair" },
						{ name: "Петров П.П.", roleInCommission: "member" },
						{ name: "Сидорова С.С.", roleInCommission: "secretary" },
					],
				},
			})).statusCode,
			403,
			"non-medical manager must be blocked from vkk-protocol",
		);

		// system_admin & accountant blocked from patient legal writes/exports (read-only parity on Shield Studio)
		for (const role of ["system_admin", "accountant"] as const) {
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/emk-copy-requests",
					headers: mutHeaders(headersFor(role)),
					payload: {
						patientId: PATIENT_SMALL,
						requesterType: "patient",
						requesterFullName: "Тест",
						requestedDocumentKinds: ["medical_card"],
					},
				})).statusCode,
				403,
				`POST emk-copy-requests must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/judicial-dossier",
					headers: mutHeaders(headersFor(role)),
					payload: { patientId: PATIENT_SMALL, purpose: "court" },
				})).statusCode,
				403,
				`POST judicial-dossier must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: `/api/medlegal/reclamations/${REC_SMALL}/formal-response`,
					headers: mutHeaders(headersFor(role)),
					payload: { outcome: "satisfied", responseText: "Проверка отказа." },
				})).statusCode,
				403,
				`POST formal-response must block ${role}`,
			);
		}
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/emk-copy-requests", headers: headersFor("system_admin") })).statusCode,
			200,
			"system_admin keeps read-only EMK copy queue view",
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/judicial-dossier", headers: headersFor("system_admin") })).statusCode,
			200,
			"system_admin keeps read-only judicial vault list view",
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/emk-copy-requests", headers: headersFor("accountant") })).statusCode,
			403,
			"accountant must be blocked from EMK copy requests",
		);
		assert.equal(
			(await app.inject({ method: "GET", url: "/api/medlegal/judicial-dossier", headers: headersFor("accountant") })).statusCode,
			403,
			"accountant must be blocked from judicial dossier",
		);

		// Warranty claims read/write parity: registrar passes patients.write, assistant blocked
		const regClaimRes = await app.inject({
			method: "GET",
			url: `/api/warranty/claims?patientId=${PATIENT_SMALL}`,
			headers: headersFor("registrar"),
		});
		assert.equal(regClaimRes.statusCode, 200, `registrar can read warranty claims: ${regClaimRes.body}`);
		const astClaimRes = await app.inject({
			method: "GET",
			url: `/api/warranty/claims?patientId=${PATIENT_SMALL}`,
			headers: headersFor("assistant"),
		});
		assert.equal(astClaimRes.statusCode, 403, "assistant must be blocked from warranty claims");

		// Front-desk registrar passes reclamation admin actions (vkk-invitation)
		const regInv = await app.inject({
			method: "POST",
			url: `/api/medlegal/reclamations/${REC_SMALL}/vkk-invitation`,
			headers: mutHeaders(headersFor("registrar")),
			payload: { commissionDateIso: "2027-01-15T10:00:00Z" },
		});
		assert.notEqual(regInv.statusCode, 403, `registrar vkk-invitation must pass RBAC: ${regInv.body}`);

		// PDN destruction acts & incident patch blocked for non-solo doctor, accountant, registrar
		for (const role of ["doctor", "accountant", "registrar"] as const) {
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/pdn-compliance/destruction-acts",
					headers: mutHeaders(headersFor(role)),
					payload: {
						actNumber: "АКТ-001",
						pdnCategories: ["phone"],
						reason: "Окончание срока хранения",
						destructionMethod: "cryptographic_erase",
						commissionMembers: ["Иванов И.И."],
					},
				})).statusCode,
				403,
				`POST destruction-acts must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "PATCH",
					url: `/api/medlegal/pdn-compliance/incidents/${DUMMY_UUID}`,
					headers: mutHeaders(headersFor(role)),
					payload: { severity: "confirmed" },
				})).statusCode,
				403,
				`PATCH pdn incident must block ${role}`,
			);
		}

		// Explicit roleMatrixOverrides revocation MUST deny system_admin even on allowWithoutBasePermissionRoles
		try {
			await withFixtureTenant(ORG_SMALL, async (tx) => {
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							roleMatrixOverrides: {
								system_admin: { "finance.read": false },
							},
						},
					})
					.where(eq(organizations.id, ORG_SMALL));
			});
			invalidateRoleMatrixCache(ORG_SMALL);
			const revokedRes = await app.inject({
				method: "GET",
				url: "/api/medlegal/tax-deductions",
				headers: headersFor("system_admin"),
			});
			assert.equal(revokedRes.statusCode, 403, "explicit org override finance.read=false must block system_admin");
		} finally {
			await withFixtureTenant(ORG_SMALL, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_SMALL));
			});
			invalidateRoleMatrixCache(ORG_SMALL);
		}

		// Fail-closed parity (Audit14 / DEFAULT_CLINIC_MODE='one_chair'):
		// one_chair must NOT escalate a hired doctor to solo_doctor on tax-deductions;
		// explicit solo_doctor continues to grant access.
		try {
			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.update(organizations)
					.set({ clinicMode: "one_chair" })
					.where(eq(organizations.id, ORG_SOLO));
			});
			const oneChairTax = await app.inject({
				method: "GET",
				url: "/api/medlegal/tax-deductions",
				headers: soloDoctorHeaders,
			});
			assert.equal(oneChairTax.statusCode, 403, "one_chair must stay fail-closed for doctor on tax-deductions");
		} finally {
			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.update(organizations)
					.set({ clinicMode: "solo_doctor" })
					.where(eq(organizations.id, ORG_SOLO));
			});
		}
		const explicitSoloTax = await app.inject({
			method: "GET",
			url: "/api/medlegal/tax-deductions",
			headers: soloDoctorHeaders,
		});
		assert.equal(explicitSoloTax.statusCode, 200, "explicit solo_doctor must access tax-deductions");
	});

	it("6. Enforces visit ownership for non-solo doctors (evidence-score, signing-packets, CDA, EGISZ send), splits clinic EGISZ settings/bulk ops from single-visit CDA, and blocks call_center from PEP signing", async () => {
		// Doctor #2 cannot read/sign/export Doctor #1's visit (DIARY_SMALL has doctorId = doctor #1)
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
				headers: doctorTwoHeaders,
			})).statusCode,
			403,
			"non-solo colleague doctor must be blocked from another doctor's visit evidence-score",
		);
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/egisz/visits/${VISIT_SMALL}/cda`,
				headers: doctorTwoHeaders,
			})).statusCode,
			403,
			"non-solo colleague doctor must be blocked from another doctor's visit CDA",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/signing-packets",
				headers: mutHeaders(doctorTwoHeaders),
				payload: {
					patientId: PATIENT_SMALL,
					visitId: VISIT_SMALL,
					documentIds: [DUMMY_UUID],
				},
			})).statusCode,
			403,
			"non-solo colleague doctor must be blocked from creating signing-packet on another doctor's visit",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/egisz/send",
				headers: mutHeaders(doctorTwoHeaders),
				payload: {
					patientId: PATIENT_SMALL,
					visitId: VISIT_SMALL,
				},
			})).statusCode,
			403,
			"non-solo colleague doctor must be blocked from sending another doctor's visit to EGISZ",
		);

		// Attending doctor #1, head_doctor, and owner DO pass CDA & evidence-score ownership checks (not 403)
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
				headers: headersFor("doctor"),
			})).statusCode,
			200,
			"attending doctor can read own visit evidence-score",
		);
		const ownCda = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_SMALL}/cda`,
			headers: headersFor("doctor"),
		});
		assert.notEqual(ownCda.statusCode, 403, `attending doctor passes RBAC on own visit CDA: ${ownCda.body}`);
		const headCda = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${VISIT_SMALL}/cda`,
			headers: headersFor("head_doctor"),
		});
		assert.notEqual(headCda.statusCode, 403, `head_doctor passes RBAC on visit CDA: ${headCda.body}`);

		// Clinic-wide EGISZ settings & bulk dispatch MUST block non-solo doctor, assistant, curator, marketer, call_center
		for (const role of ["doctor", "assistant", "senior_nurse", "curator", "lab_technician", "marketer", "call_center_operator"] as const) {
			assert.equal(
				(await app.inject({
					method: "GET",
					url: "/api/clinical/egisz/integration-status",
					headers: headersFor(role),
				})).statusCode,
				403,
				`integration-status must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "GET",
					url: "/api/integrations/egisz-blank-permissions",
					headers: headersFor(role),
				})).statusCode,
				403,
				`GET egisz-blank-permissions must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "PATCH",
					url: `/api/integrations/egisz-blank-permissions/${DUMMY_UUID}`,
					headers: mutHeaders(headersFor(role)),
					payload: { isExportAllowed: false },
				})).statusCode,
				403,
				`PATCH egisz-blank-permissions must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/egisz/outbox/dispatch",
					headers: mutHeaders(headersFor(role)),
					payload: {},
				})).statusCode,
				403,
				`POST egisz/outbox/dispatch must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/egisz/outbox/sync-status",
					headers: mutHeaders(headersFor(role)),
					payload: {},
				})).statusCode,
				403,
				`POST egisz/outbox/sync-status must block ${role}`,
			);
		}
		// Leadership & system_admin & solo_doctor pass clinic-wide EGISZ settings
		for (const hdrs of [headersFor("owner"), headersFor("head_doctor"), headersFor("system_admin"), soloDoctorHeaders]) {
			assert.equal(
				(await app.inject({
					method: "GET",
					url: "/api/clinical/egisz/integration-status",
					headers: hdrs,
				})).statusCode,
				200,
			);
			assert.equal(
				(await app.inject({
					method: "PATCH",
					url: `/api/integrations/egisz-blank-permissions/${DUMMY_UUID}`,
					headers: mutHeaders(hdrs),
					payload: { isExportAllowed: false },
				})).statusCode,
				404,
			);
		}

		// call_center_operator, marketer, assistant, nurse, curator, lab, accountant, system_admin blocked from PEP/signing/evidence/ortho-handover
		for (const role of ["call_center_operator", "marketer", "assistant", "senior_nurse", "curator", "lab_technician", "accountant", "system_admin"] as const) {
			assert.equal(
				(await app.inject({
					method: "GET",
					url: `/api/medlegal/visits/${VISIT_SMALL}/evidence-score`,
					headers: headersFor(role),
				})).statusCode,
				403,
				`evidence-score must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/pep-agreement",
					headers: mutHeaders(headersFor(role)),
					payload: {
						patientId: PATIENT_SMALL,
						signerRole: "patient",
						trustedPhoneE164: "+79990001122",
						establishedVia: "in_clinic_passport",
					},
				})).statusCode,
				403,
				`POST pep-agreement must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: "/api/medlegal/signing-packets",
					headers: mutHeaders(headersFor(role)),
					payload: {
						patientId: PATIENT_SMALL,
						documentIds: [DUMMY_UUID],
					},
				})).statusCode,
				403,
				`POST signing-packets must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "POST",
					url: `/api/medlegal/documents/${DUMMY_UUID}/freeze`,
					headers: mutHeaders(headersFor(role)),
					payload: {},
				})).statusCode,
				403,
				`POST documents/:id/freeze must block ${role}`,
			);
		}
		for (const role of ["assistant", "senior_nurse", "curator", "lab_technician", "marketer", "call_center_operator"] as const) {
			assert.equal(
				(await app.inject({
					method: "GET",
					url: "/api/medlegal/orthodontics/handover-acts",
					headers: headersFor(role),
				})).statusCode,
				403,
				`GET ortho handover-acts must block ${role}`,
			);
		}
		assert.equal(
			(await app.inject({
				method: "GET",
				url: "/api/medlegal/orthodontics/handover-acts",
				headers: headersFor("doctor"),
			})).statusCode,
			200,
			"doctor can read ortho handover-acts",
		);
		assert.equal(
			(await app.inject({
				method: "GET",
				url: `/api/medlegal/visits/${VISIT_SOLO}/evidence-score`,
				headers: soloDoctorHeaders,
			})).statusCode,
			200,
			"solo_doctor can read own visit evidence-score",
		);
	});

	it("7. Closes reclamation mutation leaks (call_center/marketer/lab/assistant/curator/doctor -> 403) and blocks document.visitId BOLA on freeze & signing-packets", async () => {
		for (const role of [
			"call_center_operator",
			"marketer",
			"lab_technician",
			"assistant",
			"senior_nurse",
			"curator",
			"doctor",
			"accountant",
			"system_admin",
		] as const) {
			assert.equal(
				(await app.inject({
					method: "POST",
					url: `/api/patients/${PATIENT_SMALL}/reclamations`,
					headers: mutHeaders(headersFor(role)),
					payload: {
						complicationDetails: `Попытка ${role}`,
						doctorId: roleUserId(100, TEST_ROLES.indexOf("doctor")),
					},
				})).statusCode,
				403,
				`POST /api/patients/:id/reclamations must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "PUT",
					url: `/api/patients/${PATIENT_SMALL}/reclamations/${REC_SMALL}`,
					headers: mutHeaders(headersFor(role)),
					payload: { status: "resolved" },
				})).statusCode,
				403,
				`PUT /api/patients/:id/reclamations/:id must block ${role}`,
			);
			assert.equal(
				(await app.inject({
					method: "DELETE",
					url: `/api/patients/${PATIENT_SMALL}/reclamations/${REC_SMALL}`,
					headers: {
						...headersFor(role),
						"idempotency-key": generateUuidV7(),
					},
				})).statusCode,
				403,
				`DELETE /api/patients/:id/reclamations/:id must block ${role}`,
			);
		}

		// Allowed roles pass RBAC on reclamations (registrar, senior_admin, owner, head_doctor, solo_doctor)
		for (const hdrs of [
			headersFor("registrar"),
			headersFor("head_doctor"),
			headersFor("owner"),
			soloDoctorHeaders,
		]) {
			const res = await app.inject({
				method: "POST",
				url: `/api/patients/${hdrs === soloDoctorHeaders ? PATIENT_SOLO : PATIENT_SMALL}/reclamations`,
				headers: mutHeaders(hdrs),
				payload: { complicationDetails: "   " },
			});
			assert.equal(res.statusCode, 400, `Allowed role must pass RBAC -> 400 validation, got ${res.statusCode}: ${res.body}`);
		}

		// Doctor #2 cannot freeze Doctor #1's document (derived via document.visitId even without visitId param)
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/documents/${DOC_SMALL_VISIT}/freeze`,
				headers: mutHeaders(doctorTwoHeaders),
				payload: {},
			})).statusCode,
			403,
			"doctorTwo must be blocked (403) from freezing doctorOne's document via document.visitId",
		);

		// Doctor #2 cannot create signing-packet for Doctor #1's document without explicit visitId
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/signing-packets",
				headers: mutHeaders(doctorTwoHeaders),
				payload: {
					patientId: PATIENT_SMALL,
					documentIds: [DOC_SMALL_VISIT],
				},
			})).statusCode,
			403,
			"doctorTwo must be blocked (403) from creating signing-packet for doctorOne's document without visitId",
		);

		// Cross-tenant documentId MUST return 404 (no existence or visitId leak)
		assert.equal(
			(await app.inject({
				method: "POST",
				url: `/api/medlegal/documents/${DOC_OTHER}/freeze`,
				headers: mutHeaders(headersFor("doctor")),
				payload: {},
			})).statusCode,
			404,
			"Cross-tenant document freeze must return 404",
		);
		assert.equal(
			(await app.inject({
				method: "POST",
				url: "/api/medlegal/signing-packets",
				headers: mutHeaders(headersFor("doctor")),
				payload: {
					patientId: PATIENT_SMALL,
					documentIds: [DOC_OTHER],
				},
			})).statusCode,
			404,
			"Cross-tenant documentId in signing-packets must return 404",
		);
	});
});
