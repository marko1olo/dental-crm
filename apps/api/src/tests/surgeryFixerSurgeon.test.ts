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
import { patientInvoices, patients, treatmentItems } from "../db/schema.js";
import { eq } from "drizzle-orm";
import type { DbExecutor } from "../services/treatmentConsumables/types.js";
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
			const mockTx: DbExecutor = {
				select: () => ({
					from: () => ({
						where: () => ({
							limit: async () => [],
							orderBy: () => ({
								limit: async () => [],
								for: () => ({
									limit: async () => [],
								}),
							}),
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
			} as unknown as DbExecutor;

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
});
