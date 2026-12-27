import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../../../db/client.js";
import { withSuperuserBypass, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { withTxLocalRlsTesterRole } from "../../../tests/support/rlsTesterRole.js";
import { checkEgiszBlankPermissionsAndOptOut } from "../../egisz/egiszOptOutPolicy.js";
import { NdflTaxService } from "../ndflTaxService.js";
import {
	listCountryFiscalCodesInTx,
	loadClinicAndPatientForStatutoryForm,
	recordEgiszRefusalInTx,
	recordStandalonePdnConsentInTx,
	renderEgiszRefusalA4,
	renderStandalonePdnConsentA4,
	upsertCountryFiscalCodeInTx,
} from "../statutoryLegalFormsService.js";

function readPgErrorCode(err: unknown): string | undefined {
	if (!err || typeof err !== "object") return undefined;
	const direct = Reflect.get(err, "code");
	if (typeof direct === "string") return direct;
	const cause = Reflect.get(err, "cause");
	if (cause && typeof cause === "object") {
		const nested = Reflect.get(cause, "code");
		if (typeof nested === "string") return nested;
	}
	return undefined;
}

describe("W17 (DDL 0343) + W09 (KND 1151156, 420-FZ PDn, EGISZ Refusal) Live PG18 6G Suite", () => {
	let orgAId = "";
	let orgBId = "";
	let serviceAId = "";
	let serviceBId = "";
	let patientAId = "";

	before(async () => {
		const { orgA, orgB } = await withSuperuserBypass(async (tx) => {
			const [insertedA] = await tx
				.insert(schema.organizations)
				.values({
					name: "Клиника Тест А (W17/W09)",
					inn: "7707083893",
					ogrn: "1027700132195",
					legalAddress: "г. Москва, ул. Тверская, д. 10",
					medicalLicenseNumber: "Л041-01137-77/00123456",
					countryCode: "RU",
					currencyCode: "RUB",
					defaultLocale: "ru",
					supportedLocales: ["ru", "en"],
				})
				.returning({ id: schema.organizations.id });

			const [insertedB] = await tx
				.insert(schema.organizations)
				.values({
					name: "Клиника Тест Б Бишкек (W17)",
					countryCode: "KG",
					currencyCode: "KGS",
					defaultLocale: "ky",
					supportedLocales: ["ky", "ru"],
				})
				.returning({ id: schema.organizations.id });

			return { orgA: insertedA, orgB: insertedB };
		});

		assert.ok(orgA?.id && orgB?.id, "Test organizations must be inserted");
		orgAId = orgA.id;
		orgBId = orgB.id;

		await withTenantWriteCtx(orgAId, async (tx) => {
			const [svcA] = await tx
				.insert(schema.serviceCatalogItems)
				.values({
					organizationId: orgAId,
					code: "A16.07.054",
					title: "Установка дентального имплантата",
					priceKopecks: 4_500_000n,
					basePriceKopecks: 4_500_000n,
					translations: {
						ru: "Установка дентального имплантата",
						kk: "Тіс имплантатын орнату",
						uz: "Tish implantatini o'rnatish",
						en: "Dental implant placement",
					},
				})
				.returning({ id: schema.serviceCatalogItems.id });
			assert.ok(svcA?.id);
			serviceAId = svcA.id;

			const [patA] = await tx
				.insert(schema.patients)
				.values({
					organizationId: orgAId,
					fullName: "Ковалёв Дмитрий Андреевич",
					birthDate: "1987-06-14",
					phone: "+79035551122",
					administrativeProfile: {
						identityDocument: "45 11 223344",
						registrationAddress: "г. Москва, пр-т Мира, д. 5",
					},
				})
				.returning({ id: schema.patients.id });
			assert.ok(patA?.id);
			patientAId = patA.id;
		});

		await withTenantWriteCtx(orgBId, async (tx) => {
			const [svcB] = await tx
				.insert(schema.serviceCatalogItems)
				.values({
					organizationId: orgBId,
					code: "UZ-IMP-01",
					title: "Имплантация зуба",
					priceKopecks: 5_000_000n,
					basePriceKopecks: 5_000_000n,
					translations: { uz: "Tish implantatsiyasi" },
				})
				.returning({ id: schema.serviceCatalogItems.id });
			assert.ok(svcB?.id);
			serviceBId = svcB.id;
		});
	});

	after(async () => {
		try {
			if (orgAId) {
				await withTenantWriteCtx(orgAId, async (tx) => {
					await tx
						.delete(schema.countryFiscalCodes)
						.where(eq(schema.countryFiscalCodes.organizationId, orgAId));
					await tx
						.delete(schema.patientConsents)
						.where(eq(schema.patientConsents.organizationId, orgAId));
					await tx
						.delete(schema.serviceCatalogItems)
						.where(eq(schema.serviceCatalogItems.organizationId, orgAId));
					await tx
						.delete(schema.patients)
						.where(eq(schema.patients.organizationId, orgAId));
				});
				await withSuperuserBypass(async (tx) => {
					await tx
						.delete(schema.organizations)
						.where(eq(schema.organizations.id, orgAId));
				});
			}
			if (orgBId) {
				await withTenantWriteCtx(orgBId, async (tx) => {
					await tx
						.delete(schema.countryFiscalCodes)
						.where(eq(schema.countryFiscalCodes.organizationId, orgBId));
					await tx
						.delete(schema.serviceCatalogItems)
						.where(eq(schema.serviceCatalogItems.organizationId, orgBId));
				});
				await withSuperuserBypass(async (tx) => {
					await tx
						.delete(schema.organizations)
						.where(eq(schema.organizations.id, orgBId));
				});
			}
		} finally {
			await pool.end();
		}
	});

	it("1. DDL 0343 enables FORCE RLS, enforces 17-digit UZ IKPU + ON DELETE RESTRICT, and isolates tenants on country_fiscal_codes", async () => {
		// Verify pg_class FORCE RLS flags on country_fiscal_codes
		const rlsCheck = await withSuperuserBypass(async (tx) =>
			tx.execute(sql`
				SELECT relrowsecurity, relforcerowsecurity
				FROM pg_class
				WHERE relname = 'country_fiscal_codes'
			`),
		);
		const firstRls = rlsCheck.rows[0];
		assert.equal(Reflect.get(firstRls ?? {}, "relrowsecurity"), true);
		assert.equal(Reflect.get(firstRls ?? {}, "relforcerowsecurity"), true);

		// Tenant A stores RU KND Code 2 & valid 17-digit UZ IKPU
		await withTenantWriteCtx(orgAId, async (tx) => {
			const ruRow = await upsertCountryFiscalCodeInTx(tx, orgAId, {
				serviceCatalogItemId: serviceAId,
				countryCode: "RU",
				fiscalCode: "A16.07.054",
				taxDeductionCode: "2",
			});
			assert.equal(ruRow?.taxDeductionCode, "2");

			const uzRow = await upsertCountryFiscalCodeInTx(tx, orgAId, {
				serviceCatalogItemId: serviceAId,
				countryCode: "UZ",
				fiscalCode: "08601001001000000",
				packageCode: "123456",
			});
			assert.equal(uzRow?.fiscalCode, "08601001001000000");

			// Invalid UZ IKPU (<17 digits) must be rejected by service validation
			await assert.rejects(
				() =>
					upsertCountryFiscalCodeInTx(tx, orgAId, {
						serviceCatalogItemId: serviceAId,
						countryCode: "UZ",
						fiscalCode: "08601",
					}),
				/17 цифр/,
			);

			// Direct SQL CHECK constraint must also reject non-17-digit UZ IKPU (PG 23514)
			await assert.rejects(
				async () => {
					await tx.execute(sql`SAVEPOINT sp_bad_ikpu`);
					try {
						await tx.insert(schema.countryFiscalCodes).values({
							organizationId: orgAId,
							serviceCatalogItemId: serviceAId,
							countryCode: "UZ",
							fiscalCode: "SHORT_CODE",
						});
					} catch (e) {
						await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_bad_ikpu`);
						throw e;
					}
				},
				(err: unknown) => readPgErrorCode(err) === "23514",
			);

			// ON DELETE RESTRICT: deleting referenced service_catalog_item must fail with PG 23001 (restrict_violation) / 23503
			await assert.rejects(
				async () => {
					await tx.execute(sql`SAVEPOINT sp_restrict_fk`);
					try {
						await tx
							.delete(schema.serviceCatalogItems)
							.where(eq(schema.serviceCatalogItems.id, serviceAId));
					} catch (e) {
						await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_restrict_fk`);
						throw e;
					}
				},
				(err: unknown) => {
					const code = readPgErrorCode(err);
					return code === "23001" || code === "23503";
				},
			);
		});

		const w17Tables = ["country_fiscal_codes", "service_catalog_items", "organizations"] as const;
		// Positive control: Tenant A sees its own fiscal codes under tx-local non-superuser role
		const ownVisibleToA = await withTxLocalRlsTesterRole(
			{ tenantId: orgAId, selectTables: w17Tables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return tx
					.select({ id: schema.countryFiscalCodes.id })
					.from(schema.countryFiscalCodes)
					.where(eq(schema.countryFiscalCodes.organizationId, orgAId));
			},
		);
		assert.ok(ownVisibleToA.length >= 2, "Tenant A must see its own fiscal codes under tx-local FORCE RLS role");

		// Empty tenant context fails closed (0 rows)
		const unscopedVisible = await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: w17Tables },
			async (tx) =>
				tx
					.select({ id: schema.countryFiscalCodes.id })
					.from(schema.countryFiscalCodes)
					.where(eq(schema.countryFiscalCodes.organizationId, orgAId)),
		);
		assert.equal(unscopedVisible.length, 0, "Empty tenant context must see 0 fiscal codes under FORCE RLS");

		// Tenant B under real tx-local non-superuser FORCE RLS role MUST NOT see Tenant A's fiscal codes
		await withTxLocalRlsTesterRole(
			{ tenantId: orgBId, selectTables: w17Tables, insertTables: ["country_fiscal_codes"], updateTables: ["country_fiscal_codes"] },
			async (tx) => {
				const unfilteredVisibleToB = await tx
					.select({ id: schema.countryFiscalCodes.id })
					.from(schema.countryFiscalCodes);
				assert.equal(
					unfilteredVisibleToB.length,
					0,
					"FORCE RLS under non-superuser role must hide Tenant A rows from Tenant B even on unfiltered SELECT",
				);

				const insertedB = await upsertCountryFiscalCodeInTx(tx, orgBId, {
					serviceCatalogItemId: serviceBId,
					countryCode: "KG",
					fiscalCode: "KG-86.23.11",
				});
				assert.equal(insertedB?.countryCode, "KG");
			},
		);

		// Persist KG row in orgB for downstream tests (since tx-local role rolls back)
		await withTenantWriteCtx(orgBId, async (tx) => {
			await upsertCountryFiscalCodeInTx(tx, orgBId, {
				serviceCatalogItemId: serviceBId,
				countryCode: "KG",
				fiscalCode: "KG-86.23.11",
			});
		});
	});

	it("2. Generates KND 1151156 XML separating Code 1 (up to 150 000 RUB) and Code 2 (expensive, unlimited) in BigInt", () => {
		const xmlRes = NdflTaxService.generateXml({
			documentNumber: "2026-42",
			documentDate: "2026-12-10",
			taxYear: 2026,
			taxInspectionCode: "7707",
			certificateKind: "1",
			correctionNumber: 0,
			clinic: {
				inn: "7707083893",
				kpp: "770701001",
				ogrn: "1027700132195",
				name: "ООО Стоматологическая клиника ДЕНТЕ",
				isIndividualEntrepreneur: false,
				directorName: "Иванов Сергей Петрович",
				license: {
					number: "Л041-01137-77/00123456",
					date: "2023-05-12",
				},
			},
			payer: {
				fullName: { family: "Ковалёв", given: "Дмитрий", patronymic: "Андреевич" },
				inn: "770712345678",
				birthDate: "1987-06-14",
				identityDocument: {
					docTypeCode: "21",
					seriesAndNumber: "45 11 223344",
					issueDate: "2010-08-20",
				},
			},
			patient: { patientKinshipCode: "1" },
			expenses: {
				code1AmountKopecks: 18_500_000, // 185 000 RUB (capped to 150 000 RUB for 13% refund)
				code2AmountKopecks: 32_000_000, // 320 000 RUB expensive implantation (uncapped!)
			},
			signatory: {
				signatoryRole: "1",
				fullName: { family: "Иванов", given: "Сергей", patronymic: "Петрович" },
			},
		});

		assert.ok(xmlRes.xmlContent.includes('КодУслуг="1" СумОпл="185000.00"'));
		assert.ok(xmlRes.xmlContent.includes('КодУслуг="2" СумОпл="320000.00"'));
		assert.equal(xmlRes.code1Kopecks, 18_500_000);
		assert.equal(xmlRes.code2Kopecks, 32_000_000);
		// Eligible = 150 000 (Code 1 cap) + 320 000 (Code 2 uncapped) = 470 000 -> 13% = 61 100 RUB
		assert.equal(xmlRes.estimatedTaxRefundRub, 61100);
	});

	it("3. Renders and records standalone 420-FZ PDn Consent (separate from contract) and EGISZ Refusal (honored by opt-out policy)", async () => {
		await withTenantWriteCtx(orgAId, async (tx) => {
			const loaded = await loadClinicAndPatientForStatutoryForm(
				tx,
				orgAId,
				patientAId,
			);
			assert.ok(loaded !== null);

			// 3a. Standalone PDn consent (152-FZ / 420-FZ)
			const pdnDoc = renderStandalonePdnConsentA4(loaded.clinic, loaded.patient, {
				allowMessengerNotifications: true,
				allowClinicalPhotoBiometrics: true,
				issueDateRu: "10.12.2026",
			});
			assert.equal(pdnDoc.isEmbeddedInContract, false);
			assert.ok(pdnDoc.html.includes("420-ФЗ"));
			assert.ok(pdnDoc.html.includes("отдельно от договора"));
			assert.ok(pdnDoc.html.includes("background: #ffffff"));
			assert.ok(pdnDoc.html.includes("Ковалёв Дмитрий Андреевич"));

			const pdnConsent = await recordStandalonePdnConsentInTx(
				tx,
				orgAId,
				patientAId,
			);
			assert.equal(pdnConsent.kind, "personal_data_processing_420fz");

			// 3b. Official EGISZ Refusal when patient declines SNILS (never blocks even without SNILS)
			assert.equal(loaded.patient.snils, "не предоставлен");
			const egiszDoc = renderEgiszRefusalA4(loaded.clinic, loaded.patient, {
				reason: "declined_snils",
				issueDateRu: "10.12.2026",
			});
			assert.equal(egiszDoc.careContinuityGuaranteed, true);
			assert.ok(egiszDoc.html.includes("ОФИЦИАЛЬНЫЙ ОТКАЗ ПАЦИЕНТА ОТ ПЕРЕДАЧИ ДАННЫХ В ЕГИСЗ"));
			assert.ok(egiszDoc.html.includes("СНИЛС"));
			assert.ok(egiszDoc.html.includes("не является основанием для отказа в оказании медицинской помощи"));

			const refusal = await recordEgiszRefusalInTx(tx, orgAId, patientAId);
			assert.equal(refusal.kind, "egisz_opt_out");

			// Live EGISZ policy MUST now honor the recorded refusal and block transmission!
			const policyCheck = await checkEgiszBlankPermissionsAndOptOut({
				orgId: orgAId,
				patientId: patientAId,
				docTypeNsiCode: "108",
				targetDb: tx,
			});
			assert.equal(policyCheck.allowed, false);
			if (!policyCheck.allowed) {
				assert.equal(policyCheck.error, "PatientEgiszOptOut");
			}

			// Verify both consents exist in DB
			const savedConsents = await tx
				.select({ kind: schema.patientConsents.kind })
				.from(schema.patientConsents)
				.where(
					and(
						eq(schema.patientConsents.organizationId, orgAId),
						eq(schema.patientConsents.patientId, patientAId),
					),
				);
			const kinds = new Set(savedConsents.map((c) => c.kind));
			assert.ok(kinds.has("personal_data_processing_420fz"));
			assert.ok(kinds.has("egisz_opt_out"));
		});
	});
});
