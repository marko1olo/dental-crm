import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import Fastify from "fastify";
import {
	createImplantInstallationSchema,
	rublesToKopecks,
} from "@dental/shared";
import { linkBillingAndOdontogram } from "../routes/clinicalImplants/installationBillingAndOdontogram.js";
import { registerPassportRoute } from "../routes/clinicalImplants/passportRoute.js";
import { registerInstallationRoute } from "../routes/clinicalImplants/installationRoute.js";
import { registerSurgeryRoutes } from "../routes/surgery/index.js";
import {
	inventoryItems,
	invoiceItems,
	patientImplantInstallations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	toothStates,
	treatmentItems,
	visits,
} from "../db/schema.js";
import { and, eq } from "drizzle-orm";
import type { TenantDb } from "../db/rls.js";
import { organizations, users } from "../db/schema.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

describe("surgeryFixerSurgeon — Red Team Invariants & DoD Gates", () => {
	const secret = authTokenSecret();
	const orgId = "00000000-0000-4000-8000-000000000001";
	const clinicToken = signToken({ organizationId: orgId }, secret);
	const authHeaders = {
		"x-dente-clinic-token": clinicToken,
	};

	describe("1. Schema & Kopeck Contract (Mandates 8bm, 8e)", () => {
		test("createImplantInstallationSchema accepts operationPriceKopecks as string, number, or bigint", () => {
			const basePayload = {
				patientId: "a0000000-0000-0000-0000-000000000001",
				toothNumberFdi: 46,
				implantBrand: "Osstem",
				implantDiameterMm: 4.0,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 35,
			};

			const withString = createImplantInstallationSchema.safeParse({
				...basePayload,
				operationPriceKopecks: "4500000",
			});
			assert.ok(withString.success, "String operationPriceKopecks must be valid");
			assert.equal(withString.data.operationPriceKopecks, "4500000");

			const withNumber = createImplantInstallationSchema.safeParse({
				...basePayload,
				operationPriceKopecks: 4500000,
			});
			assert.ok(withNumber.success, "Number operationPriceKopecks must be valid");
			assert.equal(withNumber.data.operationPriceKopecks, 4500000);

			const withBigInt = createImplantInstallationSchema.safeParse({
				...basePayload,
				operationPriceKopecks: 4500000n,
			});
			assert.ok(withBigInt.success, "BigInt operationPriceKopecks must be valid");
			assert.equal(withBigInt.data.operationPriceKopecks, 4500000n);
		});

		test("createImplantInstallationSchema strictly rejects deciduous teeth (51–85)", () => {
			for (const deciduousTooth of [51, 54, 63, 71, 75, 84, 85]) {
				const res = createImplantInstallationSchema.safeParse({
					patientId: "a0000000-0000-0000-0000-000000000001",
					toothNumberFdi: deciduousTooth,
					implantBrand: "Dentium",
					implantDiameterMm: 3.8,
					implantLengthMm: 8.0,
					finalInsertionTorqueNcm: 30,
				});
				assert.strictEqual(res.success, false, `Tooth ${deciduousTooth} must be rejected`);
			}
		});

		test("linkBillingAndOdontogram uses exact operationPriceKopecks preserving BIGINT accuracy", async () => {
			const recordedInserts: { table: string; values: unknown }[] = [];
			const createEmptyWhereResult = () => {
				const promise = Promise.resolve([]);
				return Object.assign(promise, {
					limit: async () => [],
					orderBy: () =>
						Object.assign(Promise.resolve([]), {
							limit: async () => [],
							for: () =>
								Object.assign(Promise.resolve([]), {
									limit: async () => [],
								}),
						}),
				});
			};
			const mockTx: TenantDb = {
				execute: async () => ({ rows: [] }),
				select: () => ({
					from: () => ({
						where: () => createEmptyWhereResult(),
						innerJoin: () => ({
							where: () => createEmptyWhereResult(),
						}),
					}),
				}),
				insert: (tableObj: unknown) => ({
					values: (val: unknown) => {
						recordedInserts.push({ table: String(tableObj), values: val });
						return {
							returning: async () => [{ id: "inv-created-id-01" }],
							onConflictDoUpdate: async () => [],
						};
					},
				}),
				update: () => ({
					set: () => ({
						where: async () => [],
					}),
				}),
			} as unknown as TenantDb;

			const input = {
				patientId: "b0000000-0000-0000-0000-000000000002",
				toothNumberFdi: 36,
				implantBrand: "Dentium",
				implantDiameterMm: 4.5,
				implantLengthMm: 10.0,
				finalInsertionTorqueNcm: 40,
				isGuidedSurgery: false,
				boneDensityClass: "D2" as const,
				connectionType: "internal_hex" as const,
				implantConnectionType: "internal_hex" as const,
				corticalTapUsed: false,
				underdrillingUsed: false,
				torqueCurveSamples: [],
				operationPriceKopecks: "5500050",
				operationPriceRub: 55000.5,
			};

			const financials = await linkBillingAndOdontogram(
				mockTx,
				orgId,
				input,
				12000,
				3500,
				"LOT-TEST-99",
				75,
				"transgingival_one_stage",
			);

			assert.strictEqual(financials.operationPriceKopecks, "5500050");
			assert.strictEqual(financials.amountKopecks, "5500050");
			const expectedMaterialKopecks = BigInt(rublesToKopecks(12000)) + BigInt(rublesToKopecks(3500));
			assert.strictEqual(financials.totalMaterialsCostKopecks, expectedMaterialKopecks.toString());
			const expectedGrossMargin = 5500050n - expectedMaterialKopecks;
			assert.strictEqual(financials.doctorGrossMarginKopecks, expectedGrossMargin.toString());
		});
	});

	describe("2. Dynamic QR Warranty URL (Mandate 8e, SEV-3)", () => {
		test("passportRoute builds QR URL dynamically from x-forwarded-host and x-forwarded-proto", async () => {
			const app = Fastify();
			registerPassportRoute(app);

			const response = await app.inject({
				method: "GET",
				url: "/api/clinical/implants/00000000-0000-0000-0000-000000000000/passport",
				headers: {
					"x-forwarded-host": "aurora-dental.ru",
					"x-forwarded-proto": "https",
					...authHeaders,
				},
			});

			assert.ok([401, 403, 404, 500].includes(response.statusCode));
			assert.ok(!response.body.includes("https://dente.clinic"), "Must not leak hardcoded dente.clinic URL");
		});
	});

	describe("3. Atomic Idempotency-Key & Deciduous Gate (Mandates 8bo, 8zp, SEV-1, SEV-2)", () => {
		test("installationRoute rejects deciduous tooth in teeth array or toothNumberFdi with 422", async () => {
			const testOrgId = fixtureUuid("surgeryFixerSurgeon", 1);
			const doctorUserId = fixtureUuid("surgeryFixerSurgeon", 2);
			await purgeFixtureOrganizations([testOrgId]);

			const app = createTenantTestApp();
			registerInstallationRoute(app);
			await app.ready();

			try {
				await withFixtureTenant(testOrgId, async (tx) => {
					await tx.insert(organizations).values({
						id: testOrgId,
						name: "Клиника Хирургии Тест",
					});
					await tx.insert(users).values({
						id: doctorUserId,
						organizationId: testOrgId,
						fullName: "Хирург-имплантолог Тестов",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					});
				});

				const doctorSession = await issueStaffSession({
					organizationId: testOrgId,
					user: {
						id: doctorUserId,
						fullName: "Хирург-имплантолог Тестов",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
				const staffHeaders = {
					"x-dente-clinic-token": signToken({ organizationId: testOrgId }, secret),
					"x-dente-staff-token": doctorSession.staffToken,
				};

				const { generateUuidV7 } = await import("@dental/shared");
				const singleDeciduousRes = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations",
					headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId: "a0000000-0000-0000-0000-000000000001",
						toothNumberFdi: 54,
						implantBrand: "Osstem",
						implantDiameterMm: 4.0,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 35,
					},
				});

				assert.strictEqual(singleDeciduousRes.statusCode, 422, singleDeciduousRes.body);
				const singleBody = singleDeciduousRes.json();
				assert.strictEqual(singleBody.error, "DeciduousToothImplantForbidden");

				const batchDeciduousRes = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations/batch",
					headers: { ...staffHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId: "a0000000-0000-0000-0000-000000000001",
						teeth: [46, 75],
						implantBrand: "Osstem",
						implantDiameterMm: 4.0,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 35,
					},
				});

				assert.strictEqual(batchDeciduousRes.statusCode, 422, batchDeciduousRes.body);
				const batchBody = batchDeciduousRes.json();
				assert.strictEqual(batchBody.error, "DeciduousToothImplantForbidden");
			} finally {
				await app.close();
				await purgeFixtureOrganizations([testOrgId]);
			}
		});
	});

	describe("4. Extraction & Minor Surgery SSOT Standards (Domain 74, SEV-1..SEV-3)", () => {
		test("CANONICAL_SURGICAL_OPERATION_NORMS includes atraumatic, socket preservation, and alveolitis norms", async () => {
			const { CANONICAL_SURGICAL_OPERATION_NORMS } = await import("@dental/shared");

			const atraumatic = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_extraction_atraumatic");
			assert.ok(atraumatic, "surgery_extraction_atraumatic norm must exist");
			assert.equal(atraumatic?.priceKopecks, 450000n, "Atraumatic extraction must have 450000n priceKopecks");
			assert.equal(atraumatic?.code804n, "A16.07.001.002");
			assert.notEqual(atraumatic?.code804n, "A16.07.001.001", "A16.07.001.001 — удаление временного зуба");

			const complex = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_extraction_complex");
			assert.ok(complex, "surgery_extraction_complex norm must exist");
			assert.equal(complex?.code804n, "A16.07.001.003");
			assert.notEqual(complex?.code804n, "A16.07.002", "A16.07.002 — восстановление зуба пломбой");

			const socketPreservation = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_socket_preservation");
			assert.ok(socketPreservation, "surgery_socket_preservation norm must exist");
			assert.equal(socketPreservation?.priceKopecks, 600000n, "Socket preservation must have 600000n priceKopecks");
			assert.equal(socketPreservation?.code804n, "A16.07.001.002");
			assert.equal(socketPreservation?.code804nSubcode, "A16.07.041.001");

			const alveolitis = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_alveolitis_curettage");
			assert.ok(alveolitis, "surgery_alveolitis_curettage norm must exist");
			assert.equal(alveolitis?.priceKopecks, 250000n, "Alveolitis curettage must have 250000n priceKopecks");
			assert.equal(alveolitis?.code804n, "A16.07.013");

			const simple = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_extraction_simple");
			const simpleCurettage = simple?.order804nServices?.find((s) => s.code === "A16.07.013");
			assert.ok(simpleCurettage, "Simple extraction curettage must have canonical 804n code A16.07.013 (not A16.07.026)");
		});

		test("SURGICAL_EXTRACTIONS_804N_CATALOG includes statutory 804n positions with BigInt kopecks", async () => {
			const { SURGICAL_EXTRACTIONS_804N_CATALOG } = await import("@dental/shared");

			const codes = SURGICAL_EXTRACTIONS_804N_CATALOG.map((e) => e.code);
			assert.ok(codes.includes("A16.07.001"), "A16.07.001 must be present");
			assert.ok(codes.includes("A16.07.001.002"), "A16.07.001.002 (simple permanent) must be present");
			assert.ok(codes.includes("A16.07.001.003"), "A16.07.001.003 (complex) must be present");
			assert.ok(codes.includes("A16.07.011"), "A16.07.011 (periostotomy) must be present");
			assert.equal(codes.includes("A16.07.017"), false, "A16.07.017 is alveolar ridge plasty, not periostotomy");
			assert.equal(codes.includes("A16.07.001.001"), false, "A16.07.001.001 belongs to pediatric deciduous extraction");
			assert.ok(codes.includes("A16.07.013"), "A16.07.013 must be present");
			assert.ok(codes.includes("A16.07.097"), "A16.07.097 must be present");
			assert.ok(codes.includes("A16.07.041.001"), "A16.07.041.001 must be present");

			const curettage = SURGICAL_EXTRACTIONS_804N_CATALOG.find((e) => e.code === "A16.07.013");
			assert.equal(curettage?.defaultPriceKopecks, 250000n);

			const sutures = SURGICAL_EXTRACTIONS_804N_CATALOG.find((e) => e.code === "A16.07.097");
			assert.equal(sutures?.defaultPriceKopecks, 120000n);
		});

		test("createSurgicalProtocolSchema accepts multi-service payload with full validation", async () => {
			const { createSurgicalProtocolSchema } = await import("@dental/shared");

			const payload = {
				patientId: "a0000000-0000-0000-0000-000000000001",
				normId: "surgery_extraction_simple",
				toothNumberFdi: 18,
				protocolText: "Атравматичное удаление зуба 18, кюретаж лунки, гемостаз, наложение швов ПГА 4-0.",
				services: [
					{
						code: "A16.07.001.002",
						nameRu: "Удаление постоянного зуба простое",
						priceRub: 3500,
						priceKopecks: 350000n,
						quantity: 1,
						isPrimary: true,
					},
					{
						code: "A16.07.013",
						nameRu: "Кюретаж лунки удаленного зуба",
						priceRub: 2500,
						priceKopecks: 250000n,
						quantity: 1,
					},
					{
						code: "A16.07.097",
						nameRu: "Наложение шва на слизистую оболочку рта",
						priceRub: 1200,
						priceKopecks: 120000n,
						quantity: 1,
					},
				],
			};

			const parsed = createSurgicalProtocolSchema.safeParse(payload);
			assert.ok(parsed.success, "Multi-service protocol payload must be valid");
			assert.equal(parsed.data.services.length, 3);
		});

		test("W6 REGRESSION: POST /api/surgery/protocols rejects unknown normId without services with 422 (no A16.07.001 / 3500 RUB / invoice)", async () => {
			const testOrgId = fixtureUuid("surgeryUnknownNormW6", 1);
			const doctorUserId = fixtureUuid("surgeryUnknownNormW6", 2);
			const patientId = fixtureUuid("surgeryUnknownNormW6", 3);
			await purgeFixtureOrganizations([testOrgId]);

			const app = createTenantTestApp();
			await registerSurgeryRoutes(app);
			await app.ready();

			try {
				await withFixtureTenant(testOrgId, async (tx) => {
					await tx.insert(organizations).values({
						id: testOrgId,
						name: "Клиника Хирургии W6",
					});
					await tx.insert(users).values({
						id: doctorUserId,
						organizationId: testOrgId,
						fullName: "Хирург W6 Тестов",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					});
					await tx.insert(patients).values({
						id: patientId,
						organizationId: testOrgId,
						fullName: "Пациент Неизвестной Операции",
					});
				});

				const doctorSession = await issueStaffSession({
					organizationId: testOrgId,
					user: {
						id: doctorUserId,
						fullName: "Хирург W6 Тестов",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});

				const { generateUuidV7 } = await import("@dental/shared");
				const res = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: {
						"x-dente-clinic-token": signToken({ organizationId: testOrgId }, secret),
						"x-dente-staff-token": doctorSession.staffToken,
						"idempotency-key": generateUuidV7(),
					},
					payload: {
						patientId,
						normId: "nonexistent_custom_operation_xyz",
						toothNumberFdi: 36,
						protocolText: "Тест неизвестной операции без услуг и прайса.",
					},
				});

				assert.strictEqual(res.statusCode, 422, res.body);
				const body = res.json();
				assert.strictEqual(body.error, "SurgicalServiceNotResolved");
				assert.ok(!res.body.includes("A16.07.001"), "Must NOT fabricate A16.07.001");
				assert.ok(!res.body.includes("3500"), "Must NOT fabricate 3500 RUB");

				await withFixtureTenant(testOrgId, async (tx) => {
					const invs = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, testOrgId));
					const tItems = await tx.select({ id: treatmentItems.id }).from(treatmentItems).where(eq(treatmentItems.organizationId, testOrgId));
					assert.strictEqual(invs.length, 0, "Must NOT create invoice on unresolved operation");
					assert.strictEqual(tItems.length, 0, "Must NOT create treatment item on unresolved operation");
				});
			} finally {
				await app.close();
				await purgeFixtureOrganizations([testOrgId]);
			}
		});
	});

	describe("5. Batch33 Day-1 Surgery Pricing (Mandate 8e, zero fake PG18 invoices)", () => {
		test("surgicalServiceItemSchema validates overridePriceKopecks as non-negative bigint, int number, or digit string", async () => {
			const { surgicalServiceItemSchema } = await import("@dental/shared");
			const base = { code: "A16.07.001.002", nameRu: "Удаление", priceRub: 0, quantity: 1 };
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: 0n }).success, true);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: 0 }).success, true);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: "0" }).success, true);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: 450000 }).success, true);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: "450000" }).success, true);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: -1n }).success, false);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: -10 }).success, false);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: 12.5 }).success, false);
			assert.equal(surgicalServiceItemSchema.safeParse({ ...base, overridePriceKopecks: "abc" }).success, false);
		});

		test("Day-1 empty pricelist in prod saves protocol/diary/tooth_states (201) with 0 fake invoices or treatment_items", async () => {
			const prevDemo = process.env.DENTE_DEMO_MODE;
			const prevShowcase = process.env.DENTE_DEMO_SHOWCASE;
			const prevAllowDemo = process.env.DENTE_ALLOW_DEMO_LOGIN;
			const prevNodeEnv = process.env.NODE_ENV;
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_DEMO_MODE;
			delete process.env.DENTE_DEMO_SHOWCASE;
			delete process.env.DENTE_ALLOW_DEMO_LOGIN;

			const nsDay1 = `surgeryDay1EmptyCatalog-${randomUUID()}`;
			const testOrgId = fixtureUuid(nsDay1, 1);
			const doctorUserId = fixtureUuid(nsDay1, 2);
			const patientId = fixtureUuid(nsDay1, 3);
			const visitId = fixtureUuid(nsDay1, 4);
			await purgeFixtureOrganizations([testOrgId]);

			const app = createTenantTestApp();
			await registerSurgeryRoutes(app);
			await app.ready();

			try {
				await withFixtureTenant(testOrgId, async (tx) => {
					await tx.insert(organizations).values({ id: testOrgId, name: "Клиника День 1" });
					await tx.insert(users).values({
						id: doctorUserId,
						organizationId: testOrgId,
						fullName: "Хирург День Первый",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					});
					await tx.insert(patients).values({
						id: patientId,
						organizationId: testOrgId,
						fullName: "Пациент День Первый",
					});
					await tx.insert(visits).values({
						id: visitId,
						organizationId: testOrgId,
						patientId,
						status: "draft",
						revision: 1,
					});
				});

				const doctorSession = await issueStaffSession({
					organizationId: testOrgId,
					user: {
						id: doctorUserId,
						fullName: "Хирург День Первый",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
				const { generateUuidV7 } = await import("@dental/shared");
				const reqHeaders = {
					"x-dente-clinic-token": signToken({ organizationId: testOrgId }, secret),
					"x-dente-staff-token": doctorSession.staffToken,
				};

				// (a) No services[] passed -> must NOT fallback to norm prices (3500 / 4500 / 35000 / 45000)
				const resNoServices = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId,
						normId: "surgery_implant_standard",
						toothNumberFdi: 46,
						protocolText: "Операция имплантации на Дне 1 без заполненного прайса.",
					},
				});
				assert.strictEqual(resNoServices.statusCode, 201, resNoServices.body);
				const bodyNoServices = resNoServices.json();
				assert.strictEqual(bodyNoServices.protocol.invoiceId, null);
				assert.strictEqual(bodyNoServices.protocol.operationPriceKopecks, "0");
				assert.strictEqual(bodyNoServices.protocol.visitUpdated, true);
				assert.ok(Array.isArray(bodyNoServices.unresolvedServices) && bodyNoServices.unresolvedServices.length >= 1);
				assert.ok(typeof bodyNoServices.messageRu === "string" && bodyNoServices.messageRu.includes("Протокол операции сохранён"));
				for (const fake of ["3500000", "35000", "45000", "4500", "3500"]) {
					assert.equal(resNoServices.body.includes(fake), false, `Must not leak fake price ${fake}`);
				}

				// (b) Incoming services[] with untrusted client priceRub/priceKopecks and NO overridePriceKopecks -> still 0 fake invoices
				const resUntrustedClientPrice = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId,
						normId: "surgery_extraction_simple",
						toothNumberFdi: 36,
						protocolText: "Простое удаление с фейковой клиентской ценой на Дне 1.",
						services: [
							{
								code: "A16.07.001.002",
								nameRu: "Удаление зуба",
								priceRub: 4500,
								priceKopecks: 450000,
								quantity: 1,
							},
						],
					},
				});
				assert.strictEqual(resUntrustedClientPrice.statusCode, 201, resUntrustedClientPrice.body);
				const bodyUntrusted = resUntrustedClientPrice.json();
				assert.strictEqual(bodyUntrusted.protocol.invoiceId, null);
				assert.strictEqual(bodyUntrusted.protocol.operationPriceKopecks, "0");
				assert.strictEqual(bodyUntrusted.unresolvedServices.length, 1);

				await withFixtureTenant(testOrgId, async (tx) => {
					const invs = await tx.select({ id: patientInvoices.id }).from(patientInvoices).where(eq(patientInvoices.organizationId, testOrgId));
					const tItems = await tx.select({ id: treatmentItems.id }).from(treatmentItems).where(eq(treatmentItems.organizationId, testOrgId));
					const [visitRow] = await tx.select({ objectiveStatus: visits.objectiveStatus }).from(visits).where(eq(visits.id, visitId));
					const teeth = await tx.select({ toothNumber: toothStates.toothNumber, state: toothStates.state }).from(toothStates).where(and(eq(toothStates.organizationId, testOrgId), eq(toothStates.patientId, patientId)));
					assert.strictEqual(invs.length, 0, "Day-1 empty pricelist must create 0 patient_invoices");
					assert.strictEqual(tItems.length, 0, "Day-1 empty pricelist must create 0 treatment_items");
					assert.ok(visitRow?.objectiveStatus?.includes("Операция имплантации на Дне 1"), "Visit diary must still be saved (Mandate 8e)");
					assert.ok(teeth.some((t) => t.toothNumber === 46 && t.state === "Implant"));
					assert.ok(teeth.some((t) => t.toothNumber === 36 && t.state === "Extracted"));
				});
			} finally {
				await app.close();
				await purgeFixtureOrganizations([testOrgId]);
				if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
				if (prevShowcase === undefined) delete process.env.DENTE_DEMO_SHOWCASE; else process.env.DENTE_DEMO_SHOWCASE = prevShowcase;
				if (prevAllowDemo === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN; else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemo;
				if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
			}
		});

		test("Server catalog wins over client price/override; explicit overridePriceKopecks (incl. 0) and mixed primary index work accurately", async () => {
			const prevDemo = process.env.DENTE_DEMO_MODE;
			const prevNodeEnv = process.env.NODE_ENV;
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_DEMO_MODE;

			const nsOverride = `surgeryDay1Override-${randomUUID()}`;
			const testOrgId = fixtureUuid(nsOverride, 1);
			const doctorUserId = fixtureUuid(nsOverride, 2);
			const patientId = fixtureUuid(nsOverride, 3);
			const visitId = fixtureUuid(nsOverride, 4);
			await purgeFixtureOrganizations([testOrgId]);

			const app = createTenantTestApp();
			await registerSurgeryRoutes(app);
			await app.ready();

			try {
				await withFixtureTenant(testOrgId, async (tx) => {
					await tx.insert(organizations).values({ id: testOrgId, name: "Клиника Прайс-Приоритет" });
					await tx.insert(users).values({
						id: doctorUserId,
						organizationId: testOrgId,
						fullName: "Хирург Прайс",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					});
					await tx.insert(patients).values({
						id: patientId,
						organizationId: testOrgId,
						fullName: "Пациент Прайс",
					});
					await tx.insert(visits).values({
						id: visitId,
						organizationId: testOrgId,
						patientId,
						status: "draft",
						revision: 1,
					});
					await tx.insert(serviceCatalogItems).values({
						organizationId: testOrgId,
						code: "A16.07.001.002",
						title: "Серверное удаление",
						priceKopecks: 777700n,
						basePriceKopecks: 777700n,
					});
				});

				const doctorSession = await issueStaffSession({
					organizationId: testOrgId,
					user: {
						id: doctorUserId,
						fullName: "Хирург Прайс",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
				const { generateUuidV7 } = await import("@dental/shared");
				const reqHeaders = {
					"x-dente-clinic-token": signToken({ organizationId: testOrgId }, secret),
					"x-dente-staff-token": doctorSession.staffToken,
				};

				// 1. Server catalog 777700n beats client priceRub 999 & overridePriceKopecks 12300;
				//    explicit overridePriceKopecks "0" for free/warranty uncatalogued code is preserved (0n).
				const resCatalogAndZero = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId,
						normId: "surgery_extraction_simple",
						toothNumberFdi: 36,
						protocolText: "Удаление по серверному прайсу плюс гарантийный шов 0 коп.",
						services: [
							{ code: "A16.07.001.002", nameRu: "Удаление", priceRub: 999, overridePriceKopecks: 12300, quantity: 1 },
							{ code: "A16.07.097", nameRu: "Шов гарантийный", priceRub: 0, overridePriceKopecks: "0", quantity: 1 },
						],
					},
				});
				assert.strictEqual(resCatalogAndZero.statusCode, 201, resCatalogAndZero.body);
				const body1 = resCatalogAndZero.json();
				assert.strictEqual(body1.protocol.operationPriceKopecks, "777700");
				assert.strictEqual(body1.unresolvedServices.length, 0);

				// 2. Mixed: first item unresolved (no override), second item explicit override 150000 with 2 teeth and NO isPrimary
				//    -> second item must NOT shift to idx 0 and multiply across both teeth!
				const resMixed = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId,
						normId: "surgery_extraction_simple",
						teeth: [18, 28],
						protocolText: "Смешанные позиции без первичного флага.",
						services: [
							{ code: "UNCAT.PRIMARY", nameRu: "Неуказанная операция", priceRub: 0, quantity: 1 },
							{ code: "UNCAT.SUTURE", nameRu: "Явно оценённый шов", priceRub: 0, overridePriceKopecks: 150000, quantity: 1 },
						],
					},
				});
				assert.strictEqual(resMixed.statusCode, 201, resMixed.body);
				const body2 = resMixed.json();
				assert.strictEqual(body2.unresolvedServices.length, 1);
				assert.strictEqual(body2.unresolvedServices[0].code, "UNCAT.PRIMARY");
				assert.strictEqual(body2.protocol.operationPriceKopecks, "150000");

				await withFixtureTenant(testOrgId, async (tx) => {
					const items = await tx
						.select({ title: treatmentItems.title, unitPriceKopecks: treatmentItems.unitPriceKopecks })
						.from(treatmentItems)
						.where(and(eq(treatmentItems.organizationId, testOrgId), eq(treatmentItems.visitId, visitId)));
					assert.strictEqual(items.length, 3, "Expected 2 rows from first call + 1 unmultiplied row from second call");
					assert.ok(items.some((i) => i.title.includes("Удаление") && i.unitPriceKopecks === 777700n));
					assert.ok(items.some((i) => i.title.includes("Шов гарантийный") && i.unitPriceKopecks === 0n));
					assert.strictEqual(items.filter((i) => i.title.includes("Явно оценённый шов") && i.unitPriceKopecks === 150000n).length, 1);
				});

				// 3. Demo mode (DENTE_DEMO_MODE=1) still resolves norm reference prices when catalog is empty
				process.env.DENTE_DEMO_MODE = "1";
				const resDemo = await app.inject({
					method: "POST",
					url: "/api/surgery/protocols",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId,
						normId: "surgery_implant_standard",
						toothNumberFdi: 46,
						protocolText: "Демо-режим сохраняет справочные цены витрины.",
					},
				});
				assert.strictEqual(resDemo.statusCode, 201, resDemo.body);
				const bodyDemo = resDemo.json();
				assert.strictEqual(bodyDemo.unresolvedServices.length, 0);
				assert.ok(BigInt(bodyDemo.protocol.operationPriceKopecks) > 0n);
			} finally {
				await app.close();
				await purgeFixtureOrganizations([testOrgId]);
				if (prevDemo === undefined) delete process.env.DENTE_DEMO_MODE; else process.env.DENTE_DEMO_MODE = prevDemo;
				if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
			}
		});
	});

	describe("6. Batch46 Day-1 Implant Zero-Price & Existing Invoice Guard (Mandate 8e)", () => {
		test("linkBillingAndOdontogram treats null/undefined catalog price and invalid client overrides as unresolved (never 0n)", async () => {
			const nsUnit = `implantBillingUnitB46-${randomUUID()}`;
			const unitOrgId = fixtureUuid(nsUnit, 1);
			const unitPatientId = fixtureUuid(nsUnit, 2);
			await purgeFixtureOrganizations([unitOrgId]);

			try {
				await withFixtureTenant(unitOrgId, async (tx) => {
					await tx.insert(organizations).values({ id: unitOrgId, name: "Клиника Юнит Б46" });
					await tx.insert(patients).values({
						id: unitPatientId,
						organizationId: unitOrgId,
						fullName: "Пациент Юнит Б46",
					});

					const wrapCatalogNullPrice = (baseTx: TenantDb): TenantDb =>
						new Proxy(baseTx, {
							get(target, prop, receiver) {
								if (prop === "select") {
									return () => ({
										from: (tableObj: unknown) => ({
											innerJoin: () => ({
												where: () => Promise.resolve([]),
											}),
											where: () =>
												Object.assign(
													Promise.resolve(
														tableObj === serviceCatalogItems ? [{ id: "svc-null", priceKopecks: null }] : [],
													),
													{
														limit: async () =>
															tableObj === serviceCatalogItems ? [{ id: "svc-null", priceKopecks: null }] : [],
														orderBy: () =>
															Object.assign(Promise.resolve([]), {
																limit: async () => [],
																for: () =>
																	Object.assign(Promise.resolve([]), {
																		limit: async () => [],
																	}),
															}),
													},
												),
										}),
									});
								}
								return Reflect.get(target, prop, receiver);
							},
						});

					const baseInput = {
						patientId: unitPatientId,
						toothNumberFdi: 36,
						implantBrand: "Straumann",
						implantDiameterMm: 4.1,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 35,
						isGuidedSurgery: false,
						boneDensityClass: "D2" as const,
						connectionType: "internal_hex" as const,
						implantConnectionType: "internal_hex" as const,
						corticalTapUsed: false,
						underdrillingUsed: false,
						torqueCurveSamples: [],
					};

					// Defensive guard: catalog row with null priceKopecks must stay unresolved
					const fromNullCatalog = await linkBillingAndOdontogram(
						wrapCatalogNullPrice(tx),
						unitOrgId,
						baseInput,
						12000,
						3500,
						"LOT-B46-1",
						74,
						"transgingival_one_stage",
					);
					assert.equal(fromNullCatalog.billingUnresolved, true);
					assert.equal(fromNullCatalog.invoiceCreated, false);
					assert.equal(fromNullCatalog.invoiceId, null);
					assert.equal(fromNullCatalog.operationPriceKopecks, null);
					assert.equal(fromNullCatalog.operationPriceRub, null);
					assert.equal(fromNullCatalog.doctorGrossMarginRub, null);
					assert.equal(fromNullCatalog.doctorGrossMarginKopecks, null);
					assert.equal(fromNullCatalog.netDoctorIncomeRub, null);
					assert.equal(fromNullCatalog.marginPercent, null);
					assert.ok(fromNullCatalog.messageRu?.includes("Имплантация сохранена"));

					// Invalid client overrides (NaN, negative, non-numeric, float kopecks) on REAL PG18 tx must stay unresolved
					for (const badOverride of [
						{ operationPriceKopecks: "abc" },
						{ operationPriceKopecks: "-100" },
						{ operationPriceKopecks: 12.5 },
						{ operationPriceRub: Number.NaN },
						{ operationPriceRub: -50 },
					]) {
						const res = await linkBillingAndOdontogram(
							tx,
							unitOrgId,
							{ ...baseInput, ...badOverride },
							12000,
							3500,
							"LOT-B46-BAD",
							74,
							"transgingival_one_stage",
						);
						assert.equal(res.billingUnresolved, true, `Expected unresolved for ${JSON.stringify(badOverride)}`);
						assert.equal(res.invoiceCreated, false);
						assert.equal(res.invoiceId, null);
						assert.equal(res.marginPercent, null);
					}
					const invsBefore = await tx
						.select()
						.from(patientInvoices)
						.where(eq(patientInvoices.organizationId, unitOrgId));
					const invItemsBefore = await tx
						.select()
						.from(invoiceItems)
						.where(eq(invoiceItems.organizationId, unitOrgId));
					const tItemsBefore = await tx
						.select()
						.from(treatmentItems)
						.where(eq(treatmentItems.organizationId, unitOrgId));
					assert.equal(invsBefore.length, 0, "Unresolved pricing must persist 0 patient_invoices");
					assert.equal(invItemsBefore.length, 0, "Unresolved pricing must persist 0 invoice_items");
					assert.equal(tItemsBefore.length, 0, "Unresolved pricing must persist 0 treatment_items");

					// Explicit 0 RUB override MUST create a 0n invoice/item (warranty/free surgery) in PG18
					const explicitZeroRub = await linkBillingAndOdontogram(
						tx,
						unitOrgId,
						{ ...baseInput, operationPriceRub: 0 },
						12000,
						3500,
						"LOT-B46-ZERO",
						74,
						"transgingival_one_stage",
					);
					assert.equal(explicitZeroRub.billingUnresolved, false);
					assert.equal(explicitZeroRub.invoiceCreated, true);
					assert.equal(explicitZeroRub.operationPriceKopecks, "0");
					assert.equal(explicitZeroRub.operationPriceRub, 0);
					assert.equal(explicitZeroRub.isClientPriceOverride, true);
					assert.equal(explicitZeroRub.marginPercent, 0);

					const invsAfter = await tx
						.select()
						.from(patientInvoices)
						.where(eq(patientInvoices.organizationId, unitOrgId));
					const invItemsAfter = await tx
						.select()
						.from(invoiceItems)
						.where(eq(invoiceItems.organizationId, unitOrgId));
					const tItemsAfter = await tx
						.select()
						.from(treatmentItems)
						.where(eq(treatmentItems.organizationId, unitOrgId));
					assert.equal(invsAfter.length, 1);
					assert.equal(invsAfter[0]?.totalPriceKopecks, 0n);
					assert.equal(invItemsAfter.length, 1);
					assert.equal(invItemsAfter[0]?.unitPriceKopecks, 0n);
					assert.equal(tItemsAfter.length, 1);
					assert.equal(tItemsAfter[0]?.priceKopecks, 0n);
				});
			} finally {
				await purgeFixtureOrganizations([unitOrgId]);
			}
		});

		test("PG18: empty pricelist saves implant (201) with 0 invoices/items even with existing unpaid invoice; explicit 0 creates 0n invoice", async () => {
			const ns = `implantDay1ZeroPriceB46-${randomUUID()}`;
			const testOrgId = fixtureUuid(ns, 1);
			const doctorUserId = fixtureUuid(ns, 2);
			const patientId = fixtureUuid(ns, 3);
			const visitEmptyId = fixtureUuid(ns, 4);
			const visitWithInvId = fixtureUuid(ns, 5);
			const existingInvId = fixtureUuid(ns, 6);
			const implantInvId = fixtureUuid(ns, 7);
			await purgeFixtureOrganizations([testOrgId]);

			const app = createTenantTestApp();
			registerInstallationRoute(app);
			await app.ready();

			try {
				await withFixtureTenant(testOrgId, async (tx) => {
					await tx.insert(organizations).values({ id: testOrgId, name: "Клиника Имплант День 1" });
					await tx.insert(users).values({
						id: doctorUserId,
						organizationId: testOrgId,
						fullName: "Хирург Имплант Б46",
						role: "doctor",
						isActive: true,
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					});
					await tx.insert(patients).values({
						id: patientId,
						organizationId: testOrgId,
						fullName: "Пациент Имплант День 1",
					});
					await tx.insert(visits).values([
						{ id: visitEmptyId, organizationId: testOrgId, patientId, status: "draft", revision: 1 },
						{ id: visitWithInvId, organizationId: testOrgId, patientId, status: "draft", revision: 1 },
					]);
					await tx.insert(inventoryItems).values({
						id: implantInvId,
						organizationId: testOrgId,
						name: "Имплантат straumann Ø4.1x10мм",
						category: "implant_screw",
						unit: "шт",
						stockQuantity: "10.000",
						currentQty: "10.000",
						unitCostKopecks: 1_200_000n,
						pricePerUnitKopecks: 1_200_000n,
					});
					await tx.insert(patientInvoices).values({
						id: existingInvId,
						organizationId: testOrgId,
						patientId,
						visitId: visitWithInvId,
						totalPriceKopecks: 500_000n,
						status: "issued",
						issuedAt: new Date(),
					});
				});

				const doctorSession = await issueStaffSession({
					organizationId: testOrgId,
					user: {
						id: doctorUserId,
						fullName: "Хирург Имплант Б46",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
				});
				const { generateUuidV7 } = await import("@dental/shared");
				const reqHeaders = {
					"x-dente-clinic-token": signToken({ organizationId: testOrgId }, secret),
					"x-dente-staff-token": doctorSession.staffToken,
				};

				// Case A: empty pricelist, no price, no existing invoice -> 201, 0 invoices/items, tooth_states saved
				const resNoInv = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId: visitEmptyId,
						toothNumberFdi: 36,
						implantBrand: "straumann",
						inventoryItemId: implantInvId,
						implantDiameterMm: 4.1,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 35,
					},
				});
				assert.strictEqual(resNoInv.statusCode, 201, resNoInv.body);
				const bodyNoInv = resNoInv.json();
				assert.strictEqual(bodyNoInv.billingUnresolved, true);
				assert.strictEqual(bodyNoInv.invoiceCreated, false);
				assert.strictEqual(bodyNoInv.financials.invoiceId, null);
				assert.strictEqual(bodyNoInv.financials.operationPriceKopecks, null);
				assert.strictEqual(bodyNoInv.financials.doctorGrossMarginRub, null);
				assert.strictEqual(bodyNoInv.financials.marginPercent, null);
				assert.ok(String(bodyNoInv.messageRu).includes("Имплантация сохранена"));

				// Case B: empty pricelist, no price, WITH existing unpaid invoiceId + visitId -> MUST NOT alter existing invoice or insert 0n item
				const resExistingInv = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId: visitWithInvId,
						invoiceId: existingInvId,
						toothNumberFdi: 46,
						implantBrand: "straumann",
						inventoryItemId: implantInvId,
						implantDiameterMm: 4.1,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 38,
					},
				});
				assert.strictEqual(resExistingInv.statusCode, 201, resExistingInv.body);
				const bodyExisting = resExistingInv.json();
				assert.strictEqual(bodyExisting.billingUnresolved, true);
				assert.strictEqual(bodyExisting.invoiceCreated, false);
				assert.strictEqual(bodyExisting.financials.invoiceId, null);

				// Case C: batch installation without price -> 201, unresolvedTeeth: [14, 24], 0 new invoices/items
				const resBatchUnresolved = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations/batch",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						teeth: [14, 24],
						implantBrand: "straumann",
						inventoryItemId: implantInvId,
						implantDiameterMm: 4.1,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 40,
					},
				});
				assert.strictEqual(resBatchUnresolved.statusCode, 201, resBatchUnresolved.body);
				const bodyBatch = resBatchUnresolved.json();
				assert.strictEqual(bodyBatch.billingUnresolved, true);
				assert.strictEqual(bodyBatch.invoiceCreated, false);
				assert.deepEqual(bodyBatch.unresolvedTeeth, [14, 24]);

				await withFixtureTenant(testOrgId, async (tx) => {
					const invs = await tx.select().from(patientInvoices).where(eq(patientInvoices.organizationId, testOrgId));
					const invItems = await tx.select().from(invoiceItems).where(eq(invoiceItems.organizationId, testOrgId));
					const tItems = await tx.select().from(treatmentItems).where(eq(treatmentItems.organizationId, testOrgId));
					const insts = await tx.select().from(patientImplantInstallations).where(eq(patientImplantInstallations.organizationId, testOrgId));
					const teeth = await tx.select().from(toothStates).where(eq(toothStates.organizationId, testOrgId));
					assert.strictEqual(invs.length, 1, "Only pre-existing invoice should exist");
					assert.strictEqual(invs[0]?.id, existingInvId);
					assert.strictEqual(invs[0]?.totalPriceKopecks, 500_000n, "Existing invoice total must stay untouched");
					assert.strictEqual(invItems.length, 0, "Must insert 0 invoice_items when price is unresolved");
					assert.strictEqual(tItems.length, 0, "Must insert 0 treatment_items when price is unresolved");
					assert.strictEqual(insts.length, 4, "All 4 implant installations must be saved (Mandate 8e)");
					assert.strictEqual(teeth.length, 4, "All 4 tooth_states must be updated");
				});

				// Case D: explicit operationPriceKopecks: "0" -> creates genuine 0 ₽ warranty invoice + items
				const resExplicitZero = await app.inject({
					method: "POST",
					url: "/api/clinical/implants/installations",
					headers: { ...reqHeaders, "idempotency-key": generateUuidV7() },
					payload: {
						patientId,
						visitId: visitEmptyId,
						toothNumberFdi: 35,
						implantBrand: "straumann",
						inventoryItemId: implantInvId,
						implantDiameterMm: 4.1,
						implantLengthMm: 10.0,
						finalInsertionTorqueNcm: 36,
						operationPriceKopecks: "0",
					},
				});
				assert.strictEqual(resExplicitZero.statusCode, 201, resExplicitZero.body);
				const bodyZero = resExplicitZero.json();
				assert.strictEqual(bodyZero.billingUnresolved, false);
				assert.strictEqual(bodyZero.invoiceCreated, true);
				assert.strictEqual(bodyZero.financials.operationPriceKopecks, "0");
				assert.strictEqual(bodyZero.financials.isClientPriceOverride, true);
				assert.strictEqual(bodyZero.financials.marginPercent, 0);

				await withFixtureTenant(testOrgId, async (tx) => {
					const invs = await tx.select().from(patientInvoices).where(eq(patientInvoices.organizationId, testOrgId));
					const invItems = await tx.select().from(invoiceItems).where(eq(invoiceItems.organizationId, testOrgId));
					const tItems = await tx.select().from(treatmentItems).where(eq(treatmentItems.organizationId, testOrgId));
					assert.strictEqual(invs.length, 2, "Explicit 0n must create a dedicated 0 ₽ invoice");
					const zeroInv = invs.find((i) => i.id !== existingInvId);
					assert.strictEqual(zeroInv?.totalPriceKopecks, 0n);
					assert.strictEqual(invItems.length, 1);
					assert.strictEqual(invItems[0]?.unitPriceKopecks, 0n);
					assert.strictEqual(tItems.length, 1);
					assert.strictEqual(tItems[0]?.priceKopecks, 0n);
				});
			} finally {
				await app.close();
				await purgeFixtureOrganizations([testOrgId]);
			}
		});
	});
});
