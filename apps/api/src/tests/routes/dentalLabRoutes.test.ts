import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { pool } from "../../db/client.js";
import { dentalLabPartners, labOrders, organizations, patients, users } from "../../db/schema.js";
import {
	calculateBusinessDaysDueDate,
	CANONICAL_DENTAL_LAB_PRESETS,
	checkPlanContinuitySchema,
} from "../../routes/lab/index.js";
import { createLabOrderHandler } from "../../routes/lab/ordersCrudModules/labOrderCreateHandler.js";
import { getLabOrdersHandler } from "../../routes/lab/ordersCrudModules/labOrderGetHandler.js";
import { putLabOrderHandler } from "../../routes/lab/ordersCrudModules/labOrderPutHandler.js";
import { handleCheckPlanContinuity } from "../../routes/lab/ordersCrudModules/labPresetsHandlers.js";
import { batchPatchLabOrdersHandler } from "../../routes/lab/patchModules/labOrderBatchPatchHandler.js";
import { patchLabOrderHandler } from "../../routes/lab/patchModules/labOrderPatchHandler.js";
import { labOrderPatchSchema } from "../../routes/lab/patchModules/labOrderPatchSchema.js";
import { handleGetWarrantyPassport } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerEnterpriseData1cRoutes } from "../../routes/finance/enterpriseData1cRoutes.js";
import { registerCloudKktRoutes } from "../../routes/fiscal/cloudKktRoutes.js";
import { handleDeductVisitRequest } from "../../routes/inventory/writeOffModules/writeOffAuditTrail.js";
import { warrantyCertificateItemSchema } from "../../routes/warranty/types.js";
import { fallbackApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import { WhiteLabelDomainError } from "../../services/whitelabel/index.js";
import { M7DomainError } from "../../services/migration/m7/index.js";
import { registerMigrationM7Routes } from "../../routes/migration/m7Routes.js";
import { registerWhiteLabelRoutes } from "../../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	getLabScanDownloadPresignedUrl,
	getLabScanUploadPresignedUrl,
	validateScanFileMeta,
} from "../../services/labScanDirectUpload.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const FIXTURE_NS = "dentalLabRoutes";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 101);
const DOCTOR_ID = fixtureUuid(FIXTURE_NS, 2);
const PATIENT_ID = fixtureUuid(FIXTURE_NS, 3);
const MISSING_PLAN_ID = fixtureUuid(FIXTURE_NS, 4);
const MISSING_ORDER_ID = fixtureUuid(FIXTURE_NS, 5);
const EXISTING_ORDER_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_LAB_ID = fixtureUuid(FIXTURE_NS, 102);

let app: FastifyInstance;
let clinicToken = "";
let staffToken = "";

before(async () => {
	await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx
			.insert(organizations)
			.values({ id: ORG_ID, name: "Dental Lab Routes Test Clinic", inn: "7700000914" })
			.onConflictDoNothing();
		await tx
			.insert(users)
			.values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Врач Ортопед Тестовый",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			})
			.onConflictDoNothing();
		await tx
			.insert(patients)
			.values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент ЗТЛ Тестовый",
				status: "active",
			})
			.onConflictDoNothing();
		await tx
			.insert(labOrders)
			.values({
				id: EXISTING_ORDER_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				secureToken: "dlr-existing-order-token",
				status: "draft",
			})
			.onConflictDoNothing();
	});
	await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
		await tx
			.insert(organizations)
			.values({ id: FOREIGN_ORG_ID, name: "Foreign Lab Clinic", inn: "7700000915" })
			.onConflictDoNothing();
		await tx
			.insert(dentalLabPartners)
			.values({
				id: FOREIGN_LAB_ID,
				organizationId: FOREIGN_ORG_ID,
				name: "Чужая лаборатория",
			})
			.onConflictDoNothing();
	});

	clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
	const issued = await issueStaffSession({
		organizationId: ORG_ID,
		user: {
			id: DOCTOR_ID,
			fullName: "Врач Ортопед Тестовый",
			role: "doctor",
			isMedicalWorker: true,
			canSignMedicalRecords: true,
		},
	});
	staffToken = issued.staffToken;

	app = Fastify({ logger: false });
	app.addHook("onRequest", async (request) => {
		getRequestIdentity(request);
	});
	app.post("/__test/plan-continuity", async (request, reply) =>
		handleCheckPlanContinuity(request, reply),
	);
	app.patch("/__test/batch-status", async (request, reply) =>
		batchPatchLabOrdersHandler(request, reply),
	);
	app.get("/__test/warranty-passport/:id", async (request, reply) =>
		handleGetWarrantyPassport(request, reply),
	);
	app.get("/__test/lab-orders", async (request, reply) =>
		getLabOrdersHandler(request, reply),
	);
	app.patch("/__test/lab-orders/:id", async (request, reply) =>
		patchLabOrderHandler(request, reply),
	);
	app.post("/__test/lab-orders", async (request, reply) =>
		createLabOrderHandler(request, reply),
	);
	app.put("/__test/lab-orders/:id", async (request, reply) =>
		putLabOrderHandler(request, reply),
	);
	await app.ready();
});

after(async () => {
	await app?.close();
	invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
	await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
});

describe("Dental Lab Express Presets & Autonomy Invariants", () => {
	it("contains standard preset for zirconia crown (5 business days, A2, anatomical shape)", () => {
		const stdPreset = CANONICAL_DENTAL_LAB_PRESETS.find((p) => p.id === "zirconia_a2_std");
		assert.ok(stdPreset, "Expected standard zirconia preset to exist");
		assert.equal(stdPreset.isDefaultPreset, true);
		assert.equal(stdPreset.turnaroundBusinessDays, 5);
		assert.equal(stdPreset.colorVita, "A2");
		assert.equal(stdPreset.constructionType, "crown_zirconia");
		assert.ok(
			stdPreset.nameRu.includes("Коронка из диоксида циркония, цвет А2, анатомическая форма, срок 5 рабочих дней"),
			"Expected canonical preset nameRu",
		);
	});

	it("contains canonical construction presets (ZrO2, E.max, Metal-ceramic, Removable)", () => {
		const types = CANONICAL_DENTAL_LAB_PRESETS.map((p) => p.constructionType);
		assert.ok(types.includes("crown_zirconia"), "Should contain ZrO2 crown");
		assert.ok(types.includes("crown_emax"), "Should contain E.max crown");
		assert.ok(types.includes("metal_ceramic"), "Should contain Metal-ceramic");
		assert.ok(types.includes("clasp_denture"), "Should contain Clasp denture");
		assert.ok(types.includes("aligners"), "Should contain Aligners/Splints");
	});

	it("calculateBusinessDaysDueDate correctly advances dates skipping Saturday and Sunday", () => {
		const friday = new Date(2026, 9, 2, 10, 0, 0);
		assert.equal(friday.getDay(), 5, "Should be Friday");

		const due = calculateBusinessDaysDueDate(friday, 5);
		assert.equal(due.getDay(), 5, "Due date should fall on Friday");
		assert.equal(due.getDate(), 9, "Due date should be the 9th");
	});

	it("handleCheckPlanContinuity validates schema and executes without blocking doctor", async () => {
		const validPayload = {
			patientId: PATIENT_ID,
			planAgeDays: 45,
		};
		const parsed = checkPlanContinuitySchema.safeParse(validPayload);
		assert.equal(parsed.success, true);

		const res = await app.inject({
			method: "POST",
			url: "/__test/plan-continuity",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: validPayload,
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			canProceed: boolean;
			blocked: boolean;
			isPlanExpired: boolean;
			planAgeDays: number;
			requiresChiefPhysicianApproval: boolean;
			requiresSeniorTechnicianApproval: boolean;
			autonomyCompliant: boolean;
			noticeRu: string;
		}>();
		assert.equal(body.canProceed, true, "Doctor autonomy must not be blocked");
		assert.equal(body.blocked, false, "blocked must be false");
		assert.equal(body.isPlanExpired, true, "Plan > 30 days is marked as expired");
		assert.equal(body.planAgeDays, 45);
		assert.equal(body.requiresChiefPhysicianApproval, false, "No chief physician bureaucracy");
		assert.equal(body.requiresSeniorTechnicianApproval, false);
		assert.equal(body.autonomyCompliant, true);
		assert.ok(
			body.noticeRu.includes("без блокировок"),
			"Notice informs doctor about autonomous continuation",
		);
	});

	it("handleCheckPlanContinuity returns 404 if treatmentPlanId does not exist for tenant", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/__test/plan-continuity",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: {
				patientId: PATIENT_ID,
				treatmentPlanId: MISSING_PLAN_ID,
			},
		});

		assert.equal(res.statusCode, 404, res.body);
		const body = res.json<{ error: string }>();
		assert.equal(body.error, "TreatmentPlanNotFound");
	});
});

describe("Lab 3D Scans Direct Upload & Tenant Protection", () => {
	it("validates 3D scan filenames and extensions strictly", () => {
		const validStl = validateScanFileMeta("upper_jaw_scan.stl", 1024 * 1024);
		assert.equal(validStl.isValid, true);
		assert.equal(validStl.extension, "stl");
		assert.equal(validStl.mimeType, "model/stl");

		const validPly = validateScanFileMeta("lower_jaw.PLY", 5 * 1024 * 1024);
		assert.equal(validPly.isValid, true);
		assert.equal(validPly.extension, "ply");

		const maliciousExe = validateScanFileMeta("trojan.exe", 100);
		assert.equal(maliciousExe.isValid, false);
		assert.ok(maliciousExe.error?.includes("Недопустимый формат файла"));

		const oversized = validateScanFileMeta("huge.stl", 600 * 1024 * 1024);
		assert.equal(oversized.isValid, false);
		assert.ok(oversized.error?.includes("превышает допустимый лимит 500 МБ"));
	});

	it("generates presigned upload URL with strict tenant prefix", () => {
		const orgId = "0192e2b0-8451-789a-bcde-000000000001";
		const labOrderId = "0192e2b0-8451-789a-bcde-000000000002";
		const result = getLabScanUploadPresignedUrl({
			organizationId: orgId,
			labOrderId,
			fileName: "mandible_scan.stl",
			fileSizeBytes: 2048,
		});

		assert.ok(result.uploadUrl, "Upload URL should be present");
		assert.ok(result.storageKey, "Storage key should be present");
		const expectedPrefix = `org_${orgId.replace(/[^a-zA-Z0-9_-]/g, "")}/lab_orders/${labOrderId.replace(/[^a-zA-Z0-9_-]/g, "")}/`;
		assert.ok(
			result.storageKey.startsWith(expectedPrefix),
			`Storage key ${result.storageKey} should start with ${expectedPrefix}`,
		);
	});

	it("generates presigned download URL and guards against missing key", () => {
		const storageKey = "org_123/lab_orders/456/test_scan.stl";
		const result = getLabScanDownloadPresignedUrl({ storageKey });
		assert.ok(result.downloadUrl);
		assert.equal(result.storageKey, storageKey);

		assert.throws(() => {
			getLabScanDownloadPresignedUrl({ storageKey: "" });
		}, /storageKey обязателен/);
	});

	it("batch-status route definition and handler enforce payload validation", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: "/__test/batch-status",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: { orderIds: [], status: "sent" },
		});

		assert.equal(res.statusCode, 400, res.body);
		const body = res.json<{ error: string }>();
		assert.equal(body.error, "ValidationError");
	});
});

describe("Dental Lab Warranty Passport & Circuit Integration", () => {
	it("handleGetWarrantyPassport validates UUID and guards access for non-existent orders", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/__test/warranty-passport/${MISSING_ORDER_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});

		assert.equal(res.statusCode, 404, res.body);
		const body = res.json<{ error: string }>();
		assert.equal(body.error, "LabOrderNotFound");
	});

	it("W7: handleGetWarrantyPassport does NOT fabricate crown_monolithic, zirconia, or shade for bare lab orders", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/__test/warranty-passport/${EXISTING_ORDER_ID}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
		});

		assert.equal(res.statusCode, 200, res.body);
		const body = res.json<{
			success: boolean;
			passport: {
				restorationType: string;
				frameworkMaterial: string;
				shade: string;
			};
		}>();
		assert.equal(body.success, true);
		assert.equal(body.passport.restorationType, "Не указано");
		assert.equal(body.passport.frameworkMaterial, "Не указан");
		assert.equal(body.passport.shade, "Не указан");
	});

	it("W7: createLabOrderHandler returns 422 LabMaterialRequired when toothFdi is provided without material", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/__test/lab-orders",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: {
				patientId: PATIENT_ID,
				doctorId: DOCTOR_ID,
				toothFdi: "11",
			},
		});

		assert.equal(res.statusCode, 422, res.body);
		const body = res.json<{ error: string; message: string }>();
		assert.equal(body.error, "LabMaterialRequired");
		assert.match(body.message, /материал/i);
	});
});

describe("Dental Lab & Warranty Contract & Patch Invariants (Red Team Fixes)", () => {
	it("warrantyCertificateItemSchema accepts clinicalWorkTitle and aliases to name", () => {
		const parsed = warrantyCertificateItemSchema.parse({
			clinicalWorkTitle: "Коронка из диоксида циркония",
			tooth: 16,
			material: "ZrO2",
			shade: "A2",
			batchCode: "LOT-9988",
		});
		assert.equal(parsed.name, "Коронка из диоксида циркония");
		assert.equal(parsed.clinicalWorkTitle, "Коронка из диоксида циркония");
		assert.equal(parsed.toothNumber, 16);
		assert.equal(parsed.materialName, "ZrO2");
		assert.equal(parsed.color, "A2");
		assert.equal(parsed.lot, "LOT-9988");
	});

	it("labOrderPatchSchema validates trial dates and delivery date without stripping", () => {
		const parsed = labOrderPatchSchema.parse({
			frameworkTrialDate: "2026-10-15T10:00:00.000Z",
			ceramicTrialDate: "2026-10-20T11:00:00.000Z",
			deliveryDate: "2026-10-25T12:00:00.000Z",
			stage: "fitting_ready",
		});
		assert.equal(parsed.frameworkTrialDate, "2026-10-15T10:00:00.000Z");
		assert.equal(parsed.ceramicTrialDate, "2026-10-20T11:00:00.000Z");
		assert.equal(parsed.deliveryDate, "2026-10-25T12:00:00.000Z");
		assert.equal(parsed.stage, "fitting_ready");
	});

	it("putLabOrderHandler returns distinct 404 errors for missing order vs missing/foreign related entities and updates valid order", async () => {
		const authHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
		};

		const missingOrderRes = await app.inject({
			method: "PUT",
			url: `/__test/lab-orders/${MISSING_ORDER_ID}`,
			headers: authHeaders,
			payload: { material: "zirconia" },
		});
		assert.equal(missingOrderRes.statusCode, 404, missingOrderRes.body);
		assert.equal(missingOrderRes.json<{ error: string }>().error, "LabOrderNotFound");

		const cases: ReadonlyArray<{
			readonly label: string;
			readonly payload: Record<string, string>;
			readonly expectedError: string;
			readonly messageContains: string;
		}> = [
			{
				label: "missing parentLabOrderId",
				payload: { parentLabOrderId: fixtureUuid(FIXTURE_NS, 201) },
				expectedError: "ParentLabOrderNotFound",
				messageContains: "Исходный заказ",
			},
			{
				label: "missing fittingAppointmentId",
				payload: { fittingAppointmentId: fixtureUuid(FIXTURE_NS, 202) },
				expectedError: "AppointmentNotFound",
				messageContains: "примерку",
			},
			{
				label: "missing laboratoryId",
				payload: { laboratoryId: fixtureUuid(FIXTURE_NS, 203) },
				expectedError: "LabPartnerNotFound",
				messageContains: "лаборатория",
			},
			{
				label: "foreign-tenant laboratoryId",
				payload: { laboratoryId: FOREIGN_LAB_ID },
				expectedError: "LabPartnerNotFound",
				messageContains: "лаборатория",
			},
			{
				label: "missing doctorId",
				payload: { doctorId: fixtureUuid(FIXTURE_NS, 204) },
				expectedError: "DoctorNotFound",
				messageContains: "врач",
			},
		];

		for (const item of cases) {
			const res = await app.inject({
				method: "PUT",
				url: `/__test/lab-orders/${EXISTING_ORDER_ID}`,
				headers: authHeaders,
				payload: item.payload,
			});
			assert.equal(res.statusCode, 404, `${item.label}: expected 404, got ${res.statusCode}: ${res.body}`);
			const body = res.json<{ error: string; message: string }>();
			assert.equal(body.error, item.expectedError, `${item.label}: wrong error code`);
			assert.ok(
				body.message.toLowerCase().includes(item.messageContains.toLowerCase()),
				`${item.label}: message "${body.message}" must mention "${item.messageContains}"`,
			);
		}

		const okRes = await app.inject({
			method: "PUT",
			url: `/__test/lab-orders/${EXISTING_ORDER_ID}`,
			headers: authHeaders,
			payload: { doctorId: DOCTOR_ID, material: "E.max" },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const okBody = okRes.json<{ success: boolean; data: { material: string } }>();
		assert.equal(okBody.success, true);
		assert.equal(okBody.data.material, "E.max");
	});
});

function extractSqlText(arg: unknown): string {
	if (typeof arg === "string") return arg;
	if (typeof arg === "object" && arg !== null && "text" in arg) {
		return String(Reflect.get(arg, "text"));
	}
	return "";
}

async function withLabPoolFault<T>(
	match: RegExp,
	errorFactory: () => Error,
	fn: () => Promise<T>,
): Promise<{ result: T; triggered: number }> {
	let triggered = 0;
	const origConnect = pool.connect.bind(pool);
	const origQueryByClient = new WeakMap<object, (...args: unknown[]) => unknown>();
	const patched: object[] = [];

	Reflect.set(pool, "connect", async (...args: unknown[]) => {
		const client = await Reflect.apply(origConnect, pool, args);
		if (
			client &&
			typeof client === "object" &&
			"query" in client &&
			typeof Reflect.get(client, "query") === "function" &&
			!origQueryByClient.has(client)
		) {
			const origQuery = Reflect.get(client, "query") as (...qArgs: unknown[]) => unknown;
			origQueryByClient.set(client, origQuery);
			patched.push(client);
			Reflect.set(client, "query", (...qArgs: unknown[]) => {
				if (triggered === 0 && match.test(extractSqlText(qArgs[0]))) {
					triggered += 1;
					const res = Reflect.apply(origQuery, client, qArgs);
					return Promise.resolve(res).then(() => {
						throw errorFactory();
					});
				}
				return Reflect.apply(origQuery, client, qArgs);
			});
		}
		return client;
	});

	try {
		const result = await fn();
		return { result, triggered };
	} finally {
		for (const client of patched) {
			const origQuery = origQueryByClient.get(client);
			if (origQuery) Reflect.set(client, "query", origQuery);
		}
		Reflect.set(pool, "connect", origConnect);
	}
}

describe("Lab 500 DatabaseError sanitization & logging (no SQL/details leak)", () => {
	it("GET warranty-passport, GET lab-orders, and PATCH lab-orders redact PG errors, omit details, and log error", async () => {
		const logLines: string[] = [];
		const loggedApp = Fastify({
			logger: {
				level: "error",
				stream: {
					write: (chunk: string) => {
						logLines.push(chunk);
					},
				},
			},
		});
		loggedApp.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		loggedApp.get("/__test/warranty-passport/:id", async (request, reply) =>
			handleGetWarrantyPassport(request, reply),
		);
		loggedApp.get("/__test/lab-orders", async (request, reply) =>
			getLabOrdersHandler(request, reply),
		);
		loggedApp.patch("/__test/lab-orders/:id", async (request, reply) =>
			patchLabOrderHandler(request, reply),
		);
		await loggedApp.ready();

		const authHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
		};

		const cases = [
			{
				label: "GET warranty-passport",
				method: "GET" as const,
				url: `/__test/warranty-passport/${EXISTING_ORDER_ID}`,
				sqlMatch: /from\s+"?lab_orders"?/i,
				errMsg: 'relation "secret_table" does not exist',
				errCode: "42P01",
				logToken: "secret_table",
			},
			{
				label: "GET lab-orders",
				method: "GET" as const,
				url: "/__test/lab-orders",
				sqlMatch: /from\s+"?lab_orders"?/i,
				errMsg: 'relation "secret_lab_orders" does not exist',
				errCode: "42P01",
				logToken: "secret_lab_orders",
			},
			{
				label: "PATCH lab-orders",
				method: "PATCH" as const,
				url: `/__test/lab-orders/${EXISTING_ORDER_ID}`,
				payload: { notes: "Проверка санитизации 500" },
				sqlMatch: /from\s+"?lab_orders"?/i,
				errMsg: 'update on table "lab_orders" violates foreign key constraint "secret_fk"',
				errCode: "23503",
				logToken: "secret_fk",
			},
		];

		try {
			for (const c of cases) {
				const beforeLogs = logLines.length;
				const fault = await withLabPoolFault(
					c.sqlMatch,
					() => Object.assign(new Error(c.errMsg), { code: c.errCode }),
					() =>
						loggedApp.inject({
							method: c.method,
							url: c.url,
							headers: authHeaders,
							...(c.payload !== undefined ? { payload: c.payload } : {}),
						}),
				);
				assert.equal(fault.triggered, 1, `${c.label}: PG fault must trigger`);
				assert.equal(fault.result.statusCode, 500, `${c.label}: ${fault.result.body}`);
				const body = fault.result.json<Record<string, unknown>>();
				assert.equal(body.error, "DatabaseError", c.label);
				assert.equal(body.message, fallbackApiErrorMessage(500), c.label);
				assert.equal("details" in body, false, `${c.label}: response must NOT include details`);
				for (const forbidden of [
					"secret_table",
					"secret_lab_orders",
					"secret_fk",
					"relation",
					"foreign key",
					"42P01",
					"23503",
					"SQLSTATE",
				]) {
					assert.equal(
						fault.result.body.includes(forbidden),
						false,
						`${c.label}: 500 response leaked "${forbidden}": ${fault.result.body}`,
					);
				}
				const newLogs = logLines.slice(beforeLogs).join("\n");
				assert.ok(
					newLogs.includes('"level":50'),
					`${c.label}: catch must log at error level`,
				);
				assert.ok(
					newLogs.includes(c.logToken),
					`${c.label}: error log should retain original diagnostic message (${c.logToken})`,
				);
			}
		} finally {
			await loggedApp.close();
		}
	});

	it("Additional 500 leak routes (enterpriseData1c, cloudKkt, writeOff, whitelabel, m7) redact SQL/internal details on 500", async () => {
		const extraApp = Fastify({ logger: false });
		extraApp.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerEnterpriseData1cRoutes(extraApp, {
			runReadTx: async () => {
				throw Object.assign(new Error('relation "secret_1c_ledger" does not exist'), { code: "42P01" });
			},
		});
		await registerCloudKktRoutes(extraApp);
		extraApp.post("/__test/write-off", async (request, reply) =>
			handleDeductVisitRequest(ORG_ID, request.body, request, reply),
		);
		await registerMigrationM7Routes(extraApp);
		await registerWhiteLabelRoutes(extraApp);
		await extraApp.ready();

		const ownerToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Владелец Тест 500",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		const ownerHeaders = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};

		try {
			// 1. GET & POST /api/v1/integrations/1c/enterprise-data/export
			const get1c = await extraApp.inject({
				method: "GET",
				url: "/api/v1/integrations/1c/enterprise-data/export?startDateIso=2026-08-01&endDateIso=2026-08-02&format=json",
				headers: ownerHeaders,
			});
			assert.equal(get1c.statusCode, 500, get1c.body);
			assert.equal(get1c.json<Record<string, unknown>>().message, fallbackApiErrorMessage(500));
			assert.equal(get1c.body.includes("secret_1c_ledger"), false);

			const post1c = await extraApp.inject({
				method: "POST",
				url: "/api/v1/integrations/1c/enterprise-data/export",
				headers: ownerHeaders,
				payload: { startDateIso: "2026-08-01", endDateIso: "2026-08-02", format: "json" },
			});
			assert.equal(post1c.statusCode, 500, post1c.body);
			assert.equal(post1c.json<Record<string, unknown>>().message, fallbackApiErrorMessage(500));
			assert.equal(post1c.body.includes("secret_1c_ledger"), false);

			// 2. handleDeductVisitRequest PG error
			const deductFault = await withLabPoolFault(
				/select/i,
				() => Object.assign(new Error('relation "secret_bom_table" does not exist'), { code: "42P01" }),
				() =>
					extraApp.inject({
						method: "POST",
						url: "/__test/write-off",
						headers: ownerHeaders,
						payload: {
							visitId: fixtureUuid(FIXTURE_NS, 250),
							items: [{ inventoryItemId: fixtureUuid(FIXTURE_NS, 251), quantity: 1 }],
						},
					}),
			);
			assert.equal(deductFault.result.statusCode, 500, deductFault.result.body);
			assert.equal(
				deductFault.result.json<Record<string, unknown>>().message,
				fallbackApiErrorMessage(500),
			);
			assert.equal(deductFault.result.body.includes("secret_bom_table"), false);

			// 3. Whitelabel & M7 500 guard (no details leaked when statusCode >= 500)
			const wlFault = await withLabPoolFault(
				/clinic_mobile_apps/i,
				() => new WhiteLabelDomainError(500, "WL_BOOM", 'SELECT * FROM secret_wl', { sql: "secret_wl" }),
				() =>
					extraApp.inject({
						method: "POST",
						url: "/api/settings/mobile-app/keystore",
						headers: ownerHeaders,
						payload: {
							keystoreBase64: Buffer.alloc(64, 0x30).toString("base64"),
							keyAlias: "alias",
							keyPassword: "password123",
						},
					}),
			);
			assert.equal(wlFault.triggered, 1, `wlFault must trigger (status=${wlFault.result.statusCode}, body=${wlFault.result.body})`);
			assert.equal(wlFault.result.statusCode, 500, wlFault.result.body);
			const wlBody = wlFault.result.json<Record<string, unknown>>();
			assert.equal("details" in wlBody, false);
			assert.equal(wlFault.result.body.includes("secret_wl"), false);

			const m7Fault = await withLabPoolFault(
				/migration_revenue_audit_reports/i,
				() => new M7DomainError(500, "M7_BOOM", 'SELECT * FROM secret_m7', { sql: "secret_m7" }),
				() =>
					extraApp.inject({
						method: "GET",
						url: `/api/migration/bundles/${fixtureUuid(FIXTURE_NS, 252)}/revenue-audit.pdf`,
						headers: ownerHeaders,
					}),
			);
			assert.equal(m7Fault.triggered, 1, `m7Fault must trigger (status=${m7Fault.result.statusCode}, body=${m7Fault.result.body})`);
			assert.equal(m7Fault.result.statusCode, 500, m7Fault.result.body);
			const m7Body = m7Fault.result.json<Record<string, unknown>>();
			assert.equal("details" in m7Body, false);
			assert.equal(m7Fault.result.body.includes("secret_m7"), false);
		} finally {
			await extraApp.close();
		}
	});
});
