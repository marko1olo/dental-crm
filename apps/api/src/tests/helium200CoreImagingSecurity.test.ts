import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import WebSocket from "ws";
import yazl from "yazl";
import { db, dbRaw } from "../db/client.js";
import { onTenantTxCommit, withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import * as schema from "../db/schema.js";
import { applyAppointmentStatusTransitions } from "../routes/appointments/appointmentsStatusRoutes.js";
import { calculateMatchScore } from "../routes/imaging/fioBinding/fioMatcher.js";
import { registerStudiesRoutes } from "../routes/imaging/modules/studiesRegistration.js";
import { registerPatientCrudRoutes } from "../routes/patients/crudRoutes.js";
import { PORTAL_TOKEN_KIND } from "../routes/portal/types.js";
import { registerRadiologyDicomRoutes } from "../routes/radiology/dicomReceiverRoutes.js";
import { registerStaffMutationRoutes } from "../routes/staff/staffMutationRoutes.js";
import { registerWebsocketRoutes } from "../routes/websocket.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../security/identity.js";
import { requirePermission } from "../security/permissionsModules/permissionGuards.js";
import { ensureClinicalStaffAccess } from "../security/tenantContext.js";
import { unpackZipArchive } from "../services/dicom/crawler/archiveInspector.js";
import { matchDicomWildcard } from "../services/dicom/cstoreScp/scpServerEngine.js";
import {
	WebsocketBrokerInstance,
	isClinicalWsEvent,
	type WsClientSocket,
} from "../services/websocketBroker.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const ORG_A = fixtureUuid("helium200Core", 1);
const ORG_B = fixtureUuid("helium200Core", 2);
const OWNER_ID = fixtureUuid("helium200Core", 11);
const INVESTOR_OWNER_ID = fixtureUuid("helium200Core", 12);
const HEAD_DOCTOR_ID = fixtureUuid("helium200Core", 13);
const DOCTOR_ID = fixtureUuid("helium200Core", 14);
const ADMIN_NON_CLINICAL_ID = fixtureUuid("helium200Core", 15);
const SYS_ADMIN_ID = fixtureUuid("helium200Core", 16);
const DICOM_DOCTOR_ID = fixtureUuid("helium200Core", 17);
const PATIENT_A_ID = fixtureUuid("helium200Core", 21);
const STUDY_ID = fixtureUuid("helium200Core", 31);
const CLINIC_ID = fixtureUuid("helium200Core", 40);
const CHAIR_ID = fixtureUuid("helium200Core", 41);
const APPT_ID = fixtureUuid("helium200Core", 51);
const VISIT_ID = fixtureUuid("helium200Core", 61);
const FOREIGN_OWNER_ID = fixtureUuid("helium200Core", 71);
const TEST_SECRET = "helium200-core-imaging-security-secret-48c!!".padEnd(48, "z");

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseWsFrame(raw: string): { type: string; payload?: Record<string, unknown> } | null {
	const parsed: unknown = JSON.parse(raw);
	if (!isPlainObject(parsed) || typeof parsed.type !== "string") return null;
	if (isPlainObject(parsed.payload)) {
		return { type: parsed.type, payload: parsed.payload };
	}
	return { type: parsed.type };
}

function makeClinicHeaders(orgId: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: orgId }, authTokenSecret(), 3600),
	};
}

function makeStaffHeaders(params: {
	orgId: string;
	userId: string;
	role: string;
	sessionId?: string | undefined;
	isMedicalWorker?: boolean | undefined;
	canSignMedicalRecords?: boolean | undefined;
	specialties?: string[] | undefined;
}): Record<string, string> {
	const secret = authTokenSecret();
	return {
		[CLINIC_TOKEN_HEADER]: signToken({ organizationId: params.orgId }, secret, 3600),
		[STAFF_TOKEN_HEADER]: signToken(
			{
				organizationId: params.orgId,
				userId: params.userId,
				role: params.role,
				type: "staff",
				...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
				...(params.isMedicalWorker !== undefined
					? { isMedicalWorker: params.isMedicalWorker }
					: {}),
				...(params.canSignMedicalRecords !== undefined
					? { canSignMedicalRecords: params.canSignMedicalRecords }
					: {}),
				...(params.specialties !== undefined ? { specialties: params.specialties } : {}),
			},
			secret,
			3600,
		),
	};
}

function makeMockSocket(): {
	socket: WsClientSocket;
	received: string[];
	closedCodes: Array<number | undefined>;
} {
	const received: string[] = [];
	const closedCodes: Array<number | undefined> = [];
	const socket: WsClientSocket = {
		readyState: 1,
		send(data: string, cb?: (err?: Error) => void) {
			received.push(data);
			if (cb) cb();
		},
		close(code?: number) {
			closedCodes.push(code);
		},
		terminate() {
			closedCodes.push(4999);
		},
	};
	return { socket, received, closedCodes };
}

function buildDicomPart10Sample(): Buffer {
	const buf = Buffer.alloc(160, 0);
	buf.write("DICM", 128, "ascii");
	return buf;
}

describe("Helium-200: Core, DB/TX, WebSocket, Imaging & Security Negative/Mutation Suite (PG18)", () => {
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.NODE_ENV = "test";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({
					id: ORG_A,
					name: "Helium-200 Test Clinic A",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_A,
						fullName: "Владелец Клинический",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: null,
					},
					{
						id: INVESTOR_OWNER_ID,
						organizationId: ORG_A,
						fullName: "Владелец Инвестор",
						role: "owner",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
						currentSessionId: null,
					},
					{
						id: HEAD_DOCTOR_ID,
						organizationId: ORG_A,
						fullName: "Главный Врач",
						role: "head_doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: null,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_A,
						fullName: "Врач Терапевт",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: "sess-doc-active-1",
					},
					{
						id: ADMIN_NON_CLINICAL_ID,
						organizationId: ORG_A,
						fullName: "Администратор Ресепшена",
						role: "admin",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
						currentSessionId: null,
					},
					{
						id: SYS_ADMIN_ID,
						organizationId: ORG_A,
						fullName: "Системный Администратор",
						role: "system_admin",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
						currentSessionId: null,
					},
					{
						id: DICOM_DOCTOR_ID,
						organizationId: ORG_A,
						fullName: "Врач Рентгенолог",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: null,
					},
				])
				.onConflictDoUpdate({
					target: schema.users.id,
					set: {
						role: sql`excluded.role`,
						isMedicalWorker: sql`excluded.is_medical_worker`,
						canSignMedicalRecords: sql`excluded.can_sign_medical_records`,
						isActive: sql`excluded.is_active`,
						currentSessionId: sql`excluded.current_session_id`,
						specialties: null,
					},
				});
			await tx
				.insert(schema.patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A,
					fullName: "Иванов Иван Петрович",
					birthDate: "1985-05-10",
					phone: "+79991112233",
					administrativeProfile: { snils: "123-456-789 01" },
					status: "active",
				})
				.onConflictDoUpdate({
					target: schema.patients.id,
					set: { status: "active" },
				});
			await tx
				.insert(schema.imagingStudies)
				.values({
					id: STUDY_ID,
					organizationId: ORG_A,
					patientId: PATIENT_A_ID,
					kind: "cbct",
					title: "КТ для проверки безопасности",
					status: "available",
					capturedAt: new Date(),
					sourceKind: "manual_upload",
					sourceName: "Test CBCT",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_A,
					name: "Главный филиал Helium-200",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORG_A,
					clinicId: CLINIC_ID,
					name: "Кабинет 1",
					isActive: true,
				})
				.onConflictDoNothing();
			const startsAt = new Date(Date.now() + 3600_000);
			const endsAt = new Date(startsAt.getTime() + 1800_000);
			await tx
				.insert(schema.appointments)
				.values({
					id: APPT_ID,
					organizationId: ORG_A,
					patientId: PATIENT_A_ID,
					doctorUserId: DOCTOR_ID,
					chairId: CHAIR_ID,
					status: "in_treatment",
					startsAt,
					endsAt,
					reason: "Осмотр",
				})
				.onConflictDoUpdate({
					target: schema.appointments.id,
					set: { status: "in_treatment", startsAt, endsAt },
				});
			await tx
				.insert(schema.visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_A,
					patientId: PATIENT_A_ID,
					appointmentId: APPT_ID,
					status: "draft",
				})
				.onConflictDoUpdate({
					target: schema.visits.id,
					set: { status: "draft" },
				});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({
					id: ORG_B,
					name: "Helium-200 Foreign Clinic B",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: ORG_B,
					fullName: "Владелец Чужой Клиники",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					currentSessionId: null,
				})
				.onConflictDoUpdate({
					target: schema.users.id,
					set: { isActive: true, currentSessionId: null },
				});
		});
	});

	after(async () => {
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		Object.assign(process.env, originalEnv);
		resetAuthSecretCacheForTests();
	});

	test("1. ensureClinicalStaffAccess rejects investor-owner (isMedicalWorker: false) with 403", async () => {
		const app = Fastify();
		app.get("/check-clinical", async (request, reply) => {
			if (!ensureClinicalStaffAccess(request, reply, "медицинской записи")) return;
			return reply.send({ ok: true });
		});
		try {
			const investorRes = await app.inject({
				method: "GET",
				url: "/check-clinical",
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: INVESTOR_OWNER_ID,
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				}),
			});
			assert.equal(investorRes.statusCode, 403);
			assert.equal(investorRes.json().error, "ClinicalAccessDenied");

			const docOwnerRes = await app.inject({
				method: "GET",
				url: "/check-clinical",
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: OWNER_ID,
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				}),
			});
			assert.equal(docOwnerRes.statusCode, 200);
		} finally {
			await app.close();
		}
	});

	test("2. requirePermission inside READ ONLY TX and failing write audit does not poison parent TX (no 25P02)", async () => {
		const app = Fastify();
		let readOnlyQueryOk = false;
		let writeQueryAfterAuditErrorOk = false;

		app.get("/check-perm-ro", async (request, reply) => {
			await withTenantReadCtx(ORG_A, async (tx) => {
				const allowed = await requirePermission(tx, request, reply, "patients.read");
				assert.ok(allowed);
				const probe = await tx.select({ id: schema.patients.id }).from(schema.patients).where(eq(schema.patients.organizationId, ORG_A)).limit(1);
				readOnlyQueryOk = probe.length === 1;
			});
			return reply.send({ ok: readOnlyQueryOk });
		});

		app.post("/check-perm-rw", async (request, reply) => {
			await withTenantWriteCtx(ORG_A, async (tx) => {
				const wrapAuditFailure = (executor: typeof tx): typeof tx =>
					new Proxy(executor, {
						get(target, prop, receiver) {
							if (prop === "insert") {
								const origInsert = target.insert.bind(target);
								return (table: unknown) => {
									if (table === schema.auditEvents) {
										return {
											values: async () => {
												// Force a real PG18 22012 division_by_zero inside the savepoint.
												await target.execute(sql`SELECT 1 / 0`);
											},
										};
									}
									return Reflect.apply(origInsert, target, [table]);
								};
							}
							if (prop === "transaction") {
								const origTx = target.transaction.bind(target);
								return (cb: (spTx: typeof tx) => Promise<unknown>) =>
									origTx(async (spTx) => cb(wrapAuditFailure(spTx)));
							}
							return Reflect.get(target, prop, receiver);
						},
					});
				const allowed = await requirePermission(
					wrapAuditFailure(tx),
					request,
					reply,
					"patients.read",
				);
				assert.ok(allowed);
				// Without withSavepoint rollback, this query would throw PG 25P02 (current transaction is aborted).
				const probe = await tx
					.select({ id: schema.patients.id })
					.from(schema.patients)
					.where(eq(schema.patients.organizationId, ORG_A))
					.limit(1);
				writeQueryAfterAuditErrorOk = probe.length === 1;
			});
			return reply.send({ ok: writeQueryAfterAuditErrorOk });
		});

		try {
			const headers = makeStaffHeaders({
				orgId: ORG_A,
				userId: DOCTOR_ID,
				role: "doctor",
				sessionId: "sess-doc-active-1",
				isMedicalWorker: true,
			});
			const roRes = await app.inject({ method: "GET", url: "/check-perm-ro", headers });
			assert.equal(roRes.statusCode, 200);
			assert.equal(readOnlyQueryOk, true);

			const rwRes = await app.inject({ method: "POST", url: "/check-perm-rw", headers });
			assert.equal(rwRes.statusCode, 200);
			assert.equal(writeQueryAfterAuditErrorOk, true);
		} finally {
			await app.close();
		}
	});

	test("3. websocketBroker enforces clinical secrecy on imaging/presence events and tenant guard in updatePresence", () => {
		assert.equal(isClinicalWsEvent({ type: "DICOM_CRAWLER_STUDY_DISCOVERED", payload: {} }), true);
		assert.equal(isClinicalWsEvent({ type: "IMAGING_STUDY_INGESTED", payload: {} }), true);
		assert.equal(isClinicalWsEvent({ type: "STAFF_PRESENCE_UPDATE", payload: {} }), true);
		assert.equal(isClinicalWsEvent({ type: "STAFF_PRESENCE_LEAVE", payload: {} }), true);

		const broker = new WebsocketBrokerInstance();
		const doctorSock = makeMockSocket();
		const adminSock = makeMockSocket();
		const patientSock = makeMockSocket();

		broker.addClient(doctorSock.socket, ORG_A, {
			roleOrClinical: "doctor",
			clinicalExtra: { isMedicalWorker: true },
			userId: DOCTOR_ID,
		});
		broker.addClient(adminSock.socket, ORG_A, {
			roleOrClinical: "admin",
			clinicalExtra: { isMedicalWorker: false },
			userId: ADMIN_NON_CLINICAL_ID,
		});
		broker.addClient(patientSock.socket, ORG_A, {
			roleOrClinical: "patient",
			patientId: PATIENT_A_ID,
			isPatient: true,
		});

		broker.deliverToOrganizationLocal(ORG_A, {
			type: "DICOM_CRAWLER_STUDY_DISCOVERED",
			payload: { patientId: PATIENT_A_ID, patientName: "Секретное ФИО", visitId: VISIT_ID },
		});
		assert.equal(doctorSock.received.length, 1);
		assert.equal(adminSock.received.length, 0);
		assert.equal(patientSock.received.length, 0);

		const crossOrgPresence = broker.updatePresence(doctorSock.socket, ORG_B, {
			staffId: DOCTOR_ID,
			staffName: "Врач",
			role: "doctor",
			patientId: PATIENT_A_ID,
			visitId: VISIT_ID,
			action: "editing",
		});
		assert.equal(crossOrgPresence, null);

		const validPresence = broker.updatePresence(doctorSock.socket, ORG_A, {
			staffId: DOCTOR_ID,
			staffName: "Врач",
			role: "doctor",
			patientId: PATIENT_A_ID,
			visitId: VISIT_ID,
			action: "editing",
		});
		assert.ok(validPresence);
		assert.equal(doctorSock.received.length, 2);
		assert.equal(adminSock.received.length, 0);
		broker.clear();
	});

	test("4. staffMutationRoutes blocks self-edit specialties, owner deactivation by head_doctor, and revokes sessions on terminate-session", async () => {
		const app = createTenantTestApp();
		await registerStaffMutationRoutes(app);
		await app.ready();
		try {
			const specRes = await app.inject({
				method: "PUT",
				url: `/api/staff/${ADMIN_NON_CLINICAL_ID}/profile`,
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: ADMIN_NON_CLINICAL_ID,
					role: "admin",
					isMedicalWorker: false,
				}),
				payload: { specialties: ["therapist"] },
			});
			assert.equal(specRes.statusCode, 403);

			const deactOwnerRes = await app.inject({
				method: "PUT",
				url: `/api/staff/${OWNER_ID}/profile`,
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: HEAD_DOCTOR_ID,
					role: "head_doctor",
					isMedicalWorker: true,
				}),
				payload: { active: false },
			});
			assert.equal(deactOwnerRes.statusCode, 403);

			const selfDeactRes = await app.inject({
				method: "PUT",
				url: `/api/staff/${HEAD_DOCTOR_ID}/profile`,
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: HEAD_DOCTOR_ID,
					role: "head_doctor",
					isMedicalWorker: true,
				}),
				payload: { active: false },
			});
			assert.equal(selfDeactRes.statusCode, 403);

			const termRes = await app.inject({
				method: "POST",
				url: `/api/staff/${DOCTOR_ID}/terminate-session`,
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: OWNER_ID,
					role: "owner",
					isMedicalWorker: true,
				}),
			});
			assert.equal(termRes.statusCode, 200);

			const [docAfter] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ currentSessionId: schema.users.currentSessionId })
					.from(schema.users)
					.where(and(eq(schema.users.id, DOCTOR_ID), eq(schema.users.organizationId, ORG_A)))
					.limit(1),
			);
			assert.ok(docAfter?.currentSessionId?.startsWith("revoked-"));
		} finally {
			await app.close();
		}
	});

	test("5. patients/crudRoutes ignores spoofed x-user-role headers, deduplicates Idempotency-Key on POST, and strips snils from 409", async () => {
		const app = createTenantTestApp();
		registerPatientCrudRoutes(app);
		await app.ready();
		try {
			const idemKey = randomUUID();
			const createPayload = {
				fullName: "Петров Пётр Петрович",
				birthDate: "1991-02-03",
				phone: "+79995554433",
			};
			const headers = {
				...makeStaffHeaders({
					orgId: ORG_A,
					userId: OWNER_ID,
					role: "owner",
					isMedicalWorker: true,
				}),
				"idempotency-key": idemKey,
			};
			const res1 = await app.inject({ method: "POST", url: "/api/patients", headers, payload: createPayload });
			const res2 = await app.inject({ method: "POST", url: "/api/patients", headers, payload: createPayload });
			assert.equal(res1.statusCode, 201);
			assert.equal(res2.statusCode, 201);
			assert.equal(res1.json().id, res2.json().id);

			const dupRes = await app.inject({
				method: "POST",
				url: "/api/patients",
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: OWNER_ID,
					role: "owner",
					isMedicalWorker: true,
				}),
				payload: {
					fullName: "Иванов Иван Петрович",
					birthDate: "1985-05-10",
					phone: "+79991112233",
				},
			});
			assert.equal(dupRes.statusCode, 409);
			const dupJson = dupRes.json();
			assert.equal("snils" in (dupJson.existingPatient ?? {}), false);

			const spoofedCheckStartedAt = new Date(Date.now() - 50);
			const spoofedGet = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_A_ID}`,
				headers: {
					...makeStaffHeaders({
						orgId: ORG_A,
						userId: ADMIN_NON_CLINICAL_ID,
						role: "admin",
						isMedicalWorker: false,
					}),
					"x-user-role": "doctor",
					"x-clinical-role": "doctor",
					"x-can-sign-medical-records": "true",
				},
			});
			assert.equal(spoofedGet.statusCode, 200);
			// afterRead writes audit_events asynchronously: wait briefly and assert DIAGNOSIS_ACCESS_STRIPPED
			let strippedAuditAction: string | null = null;
			for (let attempt = 0; attempt < 20; attempt++) {
				const [auditRow] = await withTenantReadCtx(ORG_A, (tx) =>
					tx
						.select({ action: schema.auditEvents.action })
						.from(schema.auditEvents)
						.where(
							and(
								eq(schema.auditEvents.organizationId, ORG_A),
								eq(schema.auditEvents.actorUserId, ADMIN_NON_CLINICAL_ID),
								eq(schema.auditEvents.entityId, PATIENT_A_ID),
								gte(schema.auditEvents.createdAt, spoofedCheckStartedAt),
							),
						)
						.orderBy(desc(schema.auditEvents.createdAt))
						.limit(1),
				);
				if (auditRow?.action) {
					strippedAuditAction = auditRow.action;
					break;
				}
				await new Promise((r) => setTimeout(r, 25));
			}
			assert.equal(strippedAuditAction, "DIAGNOSIS_ACCESS_STRIPPED");
		} finally {
			await app.close();
		}
	});

	test("6. studiesRegistration denies system_admin without clinical access and dicomReceiverRoutes denies clinic-only token without userId", async () => {
		const app = createTenantTestApp();
		await registerStudiesRoutes(app);
		await registerRadiologyDicomRoutes(app);
		await app.ready();
		try {
			const sysHeaders = makeStaffHeaders({
				orgId: ORG_A,
				userId: SYS_ADMIN_ID,
				role: "system_admin",
				isMedicalWorker: false,
			});
			const readStudyRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_ID}`,
				headers: sysHeaders,
			});
			assert.equal(readStudyRes.statusCode, 403);

			const delStudyRes = await app.inject({
				method: "DELETE",
				url: `/api/imaging/studies/${STUDY_ID}`,
				headers: sysHeaders,
			});
			assert.equal(delStudyRes.statusCode, 403);

			const clinicOnlyDicomRes = await app.inject({
				method: "POST",
				url: "/api/radiology/dicom/server/stop",
				headers: makeClinicHeaders(ORG_A),
				payload: {},
			});
			assert.equal(clinicOnlyDicomRes.statusCode, 401);
			assert.equal(clinicOnlyDicomRes.json().error, "StaffAuthRequired");

			const sysAdminDicomRes = await app.inject({
				method: "POST",
				url: "/api/radiology/dicom/server/stop",
				headers: sysHeaders,
				payload: {},
			});
			assert.equal(sysAdminDicomRes.statusCode, 403);
			assert.equal(sysAdminDicomRes.json().error, "AdminRoleRequired");

			const doctorDicomRes = await app.inject({
				method: "POST",
				url: "/api/radiology/dicom/server/stop",
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: DICOM_DOCTOR_ID,
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				}),
				payload: {},
			});
			assert.equal(doctorDicomRes.statusCode, 403);
			assert.equal(doctorDicomRes.json().error, "DoctorsNotAllowed");
		} finally {
			await app.close();
		}
	});

	test("7. archiveInspector blocks symlinks/Zip-Slip and preserves subfolder paths; fioMatcher blocks 1-year birth year conflict & 2-token FIO without DOB", async () => {
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-h200-zip-"));
		try {
			const zipPath = path.join(tmpRoot, "mixed.zip");
			const slipZipPath = path.join(tmpRoot, "slip.zip");
			const outDir = path.join(tmpRoot, "out");
			const slipOutDir = path.join(tmpRoot, "slip-out");
			await new Promise<void>((resolve, reject) => {
				const zipfile = new yazl.ZipFile();
				const dicom1 = buildDicomPart10Sample();
				const dicom2 = buildDicomPart10Sample();
				dicom2[150] = 0x42;
				zipfile.addBuffer(dicom1, "seriesA/img.dcm");
				zipfile.addBuffer(dicom2, "seriesB/img.dcm");
				zipfile.addBuffer(Buffer.from("MZ-fake-exe"), "viewer.exe");
				zipfile.addBuffer(Buffer.from("sym"), "link.dcm", {
					mode: 0o120777,
				});
				zipfile.end();
				const chunks: Buffer[] = [];
				zipfile.outputStream.on("data", (c: Buffer) => chunks.push(c));
				zipfile.outputStream.on("error", reject);
				zipfile.outputStream.on("end", () => {
					void fs.writeFile(zipPath, Buffer.concat(chunks)).then(resolve, reject);
				});
			});

			await new Promise<void>((resolve, reject) => {
				const zipfile = new yazl.ZipFile();
				// Same byte length as "../escaped.dcm" (14 bytes); patched into ZIP headers below
				// because yazl itself refuses to emit traversal paths.
				zipfile.addBuffer(Buffer.from("evil"), "__SLIP__/a.dcm");
				zipfile.end();
				const chunks: Buffer[] = [];
				zipfile.outputStream.on("data", (c: Buffer) => chunks.push(c));
				zipfile.outputStream.on("error", reject);
				zipfile.outputStream.on("end", () => {
					const rawZip = Buffer.concat(chunks);
					const placeholder = Buffer.from("__SLIP__/a.dcm", "ascii");
					const traversal = Buffer.from("../escaped.dcm", "ascii");
					let offset = 0;
					let patchedCount = 0;
					while (offset < rawZip.length) {
						const found = rawZip.indexOf(placeholder, offset);
						if (found === -1) break;
						traversal.copy(rawZip, found);
						patchedCount++;
						offset = found + traversal.length;
					}
					if (patchedCount < 2) {
						reject(new Error(`Expected >=2 ZIP header filename occurrences to patch, got ${patchedCount}`));
						return;
					}
					void fs.writeFile(slipZipPath, rawZip).then(resolve, reject);
				});
			});

			const errors: string[] = [];
			const extracted = await unpackZipArchive(zipPath, outDir, undefined, undefined, errors);
			assert.equal(extracted.length, 2, "Both seriesA/img.dcm and seriesB/img.dcm must survive without overwrite");
			assert.ok(extracted.some((p) => p.includes("seriesA")));
			assert.ok(extracted.some((p) => p.includes("seriesB")));
			assert.equal(extracted.some((p) => p.endsWith(".exe")), false);
			assert.equal(errors.some((e) => e.includes("символическая ссылка")), true);

			await assert.rejects(
				() => unpackZipArchive(slipZipPath, slipOutDir),
				/invalid relative path|небезопасный путь/i,
			);
			await assert.rejects(() => fs.access(path.join(tmpRoot, "escaped.dcm")));

			const oneYearConflict = calculateMatchScore(
				{ dicomPatientName: "Иванов Иван Петрович", dicomBirthDate: "19860510" },
				{ id: PATIENT_A_ID, fullName: "Иванов Иван Петрович", birthDate: "1985-05-10" },
			);
			assert.notEqual(oneYearConflict.status, "auto_bound");
			assert.ok(oneYearConflict.confidence <= 50);

			const twoTokenNoDob = calculateMatchScore(
				{ dicomPatientName: "Иванов Иван", dicomBirthDate: null },
				{ id: PATIENT_A_ID, fullName: "Иванов Иван Петрович", birthDate: "1985-05-10" },
			);
			assert.notEqual(twoTokenNoDob.status, "auto_bound");
			assert.equal(twoTokenNoDob.status, "pending_review");
		} finally {
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	test("8. appointmentsStatusRoutes does not auto-sign draft visit when completed by non-clinical admin", async () => {
		const app = Fastify();
		app.post("/complete-appt", async (request: FastifyRequest, reply: FastifyReply) => {
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await applyAppointmentStatusTransitions(tx, request, ORG_A, APPT_ID, "completed", "in_treatment");
			});
			return reply.send({ ok: true });
		});
		try {
			const res = await app.inject({
				method: "POST",
				url: "/complete-appt",
				headers: makeStaffHeaders({
					orgId: ORG_A,
					userId: ADMIN_NON_CLINICAL_ID,
					role: "admin",
					isMedicalWorker: false,
				}),
			});
			assert.equal(res.statusCode, 200);
			const [visitRow] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({ status: schema.visits.status })
					.from(schema.visits)
					.where(and(eq(schema.visits.id, VISIT_ID), eq(schema.visits.organizationId, ORG_A)))
					.limit(1),
			);
			assert.equal(visitRow?.status, "draft");
		} finally {
			await app.close();
		}
	});

	test("9. db.transaction nested rollback isolates onTenantTxCommit hooks", async () => {
		let committedHookFired = false;
		let rolledBackHookFired = false;

		await withTenantWriteCtx(ORG_A, async () => {
			onTenantTxCommit(() => {
				committedHookFired = true;
			});
			await assert.rejects(
				() =>
					db.transaction(async () => {
						onTenantTxCommit(() => {
							rolledBackHookFired = true;
						});
						throw new Error("ForceNestedRollback");
					}),
				/ForceNestedRollback/,
			);
		});

		assert.equal(committedHookFired, true);
		assert.equal(rolledBackHookFired, false);
	});

	test("10. scpServerEngine matchDicomWildcard finishes immediately on adversarial pattern", () => {
		const startedAt = Date.now();
		const matched = matchDicomWildcard("*a*a*a*a*a*a*a*b", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaac");
		const elapsedMs = Date.now() - startedAt;
		assert.equal(matched, false);
		assert.ok(elapsedMs < 50, `Expected linear-time wildcard match (<50ms), took ${elapsedMs}ms`);
		assert.equal(matchDicomWildcard("Иван* Петр?", "Иванов ПетрА"), true);
	});

	test("11. BOLA cross-tenant isolation rejects ORG_B token on ORG_A patient, staff, and study", async () => {
		const app = createTenantTestApp();
		registerPatientCrudRoutes(app);
		await registerStaffMutationRoutes(app);
		await registerStudiesRoutes(app);
		await app.ready();
		try {
			const orgBHeaders = makeStaffHeaders({
				orgId: ORG_B,
				userId: FOREIGN_OWNER_ID,
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			const patientRes = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_A_ID}`,
				headers: orgBHeaders,
			});
			assert.equal(patientRes.statusCode, 404);

			const staffRes = await app.inject({
				method: "PUT",
				url: `/api/staff/${DOCTOR_ID}/profile`,
				headers: orgBHeaders,
				payload: { fullName: "Перезаписано чужой клиникой" },
			});
			assert.equal(staffRes.statusCode, 404);

			const studyRes = await app.inject({
				method: "GET",
				url: `/api/imaging/studies/${STUDY_ID}`,
				headers: orgBHeaders,
			});
			assert.equal(studyRes.statusCode, 404);
		} finally {
			await app.close();
		}
	});

	test("Bonus: websocket suppresses SYNC_CATCHUP_DELTA for patient socket and caps/validates CLIENT_AUDIT_BATCH", async () => {
		const app = createTenantTestApp();
		await registerWebsocketRoutes(app);
		await app.ready();
		await app.listen({ port: 0, host: "127.0.0.1" });
		const addr = app.server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		assert.ok(port > 0);
		const wsUrl = `ws://127.0.0.1:${port}/api/ws/schedule`;

		try {
			const secret = authTokenSecret();
			const patientToken = signToken(
				{ kind: PORTAL_TOKEN_KIND, sub: PATIENT_A_ID, organizationId: ORG_A },
				secret,
				3600,
			);
			const patientFrames: Array<{ type: string; payload?: Record<string, unknown> }> = [];
			await new Promise<void>((resolve, reject) => {
				const ws = new WebSocket(wsUrl);
				const timer = setTimeout(() => {
					ws.terminate();
					reject(new Error("Patient WS AUTH_OK timeout"));
				}, 4000);
				ws.on("open", () => {
					ws.send(
						JSON.stringify({
							type: "AUTH",
							payload: { patientToken, lastSeqId: 0 },
						}),
					);
				});
				ws.on("message", (buf) => {
					const frame = parseWsFrame(buf.toString());
					if (!frame) return;
					patientFrames.push(frame);
					if (frame.type === "AUTH_OK") {
						setTimeout(() => {
							clearTimeout(timer);
							ws.close();
							resolve();
						}, 150);
					}
				});
				ws.on("error", (err) => {
					clearTimeout(timer);
					reject(err);
				});
			});
			assert.ok(patientFrames.some((f) => f.type === "AUTH_OK"));
			assert.equal(
				patientFrames.some((f) => f.type === "SYNC_CATCHUP_DELTA"),
				false,
				"Patient socket MUST NOT receive clinic SYNC_CATCHUP_DELTA",
			);

			const staffHeaders = makeStaffHeaders({
				orgId: ORG_A,
				userId: ADMIN_NON_CLINICAL_ID,
				role: "admin",
				isMedicalWorker: false,
			});
			const ackPayload = await new Promise<Record<string, unknown> | null>((resolve, reject) => {
				const ws = new WebSocket(wsUrl);
				const timer = setTimeout(() => {
					ws.terminate();
					reject(new Error("Staff WS CLIENT_AUDIT_BATCH_ACK timeout"));
				}, 4000);
				ws.on("open", () => {
					ws.send(
						JSON.stringify({
							type: "AUTH",
							payload: {
								clinicToken: staffHeaders[CLINIC_TOKEN_HEADER],
								staffToken: staffHeaders[STAFF_TOKEN_HEADER],
							},
						}),
					);
				});
				ws.on("message", (buf) => {
					const frame = parseWsFrame(buf.toString());
					if (!frame) return;
					if (frame.type === "AUTH_OK") {
						const events = [
							{ patientId: PATIENT_A_ID, actionType: "VIEW_CARD" },
							{ patientId: PATIENT_A_ID, actionType: "VIEW_CARD" },
							...Array.from({ length: 53 }, (_, idx) => ({
								patientId: `not-a-uuid-${idx}`,
								actionType: "INVALID",
							})),
						];
						ws.send(JSON.stringify({ type: "CLIENT_AUDIT_BATCH", payload: { events } }));
					} else if (frame.type === "CLIENT_AUDIT_BATCH_ACK") {
						clearTimeout(timer);
						ws.close();
						resolve(frame.payload ?? null);
					}
				});
				ws.on("error", (err) => {
					clearTimeout(timer);
					reject(err);
				});
			});
			assert.ok(ackPayload);
			assert.equal(ackPayload.truncated, true);
			assert.equal(ackPayload.count, 2);
			assert.equal(ackPayload.rejectedCount, 53);
		} finally {
			await app.close();
		}
	});
});
