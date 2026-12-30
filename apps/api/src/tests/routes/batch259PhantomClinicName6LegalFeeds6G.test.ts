/**
 * Batch 259 — Phantom `"Стоматологическая клиника"` removal across 6 legal/external feeds:
 * 1. `consents/hash.ts` (+ `consents/index.ts` error mapping): 409 ClinicNameRequired on empty/whitespace org.name
 * 2. `invoiceRoutes/handlers/generateInvoiceHandler.ts`: 409 ClinicNameRequired BEFORE committing invoice
 *    when supplementary agreement is needed and both org.name & clinic.name are blank (Mandate 8e kept when
 *    no supplementary agreement is needed, and real clinic.name used when org.name is blank)
 * 3. `lab/pipelineModules/warrantyPassportHandler.ts` (+ `warrantyPassportIssueHandler.ts`): 409 ClinicNameRequired
 *    on GET & POST without writing warranty_certificates (and guards against shared formatter fallback)
 * 4. `insurance/dmsClaimsRegistryHelpers.ts`: 409 ClinicNameRequired on xml/csv/act_html when both org.name & clinic.name
 *    are blank, real clinic.name fallback allowed, valid org.name rendered cleanly
 * 5. `finance/enterpriseData1cModules/enterpriseData1cPgRepo.ts`: 409 ClinicNameRequired on blank org.name (after 400 INN check)
 * 6. `implantsOrtho/implantPassportModules/implantPassportQueryAndClaimRepo.ts`: read-only public QR returns `""`
 *    (zero phantom, QR stays available for emergency lookup) on blank org.name, real name when present.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7, sha256Hex } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	clinics,
	generatedDocuments,
	labOrders,
	organizations,
	patientConsents,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentPlans,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import {
	computeCanonicalConsentHash,
	ConsentClinicNameRequiredError,
} from "../../routes/consents/hash.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { registerEnterpriseData1cRoutes } from "../../routes/finance/enterpriseData1cRoutes.js";
import { registerImplantPassportRoutes } from "../../routes/implantsOrtho/implantsRoutes.js";
import { registerDmsRegistryRoutes } from "../../routes/insuranceRoutes/dmsRegistries/index.js";
import { registerInvoiceRoutes } from "../../routes/invoiceRoutes/index.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { deletePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	addItemsToDmsBillingRegistry,
	createDmsBillingRegistry,
} from "../../services/insurance/dmsClaimsRegistryService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch259PhantomClinicName6LegalFeeds6G";
const PHANTOM = "Стоматологическая клиника";
const VALID_ORG_NAME = "Клиника «Север-Дент»";
const VALID_CLINIC_BRANCH_NAME = "Филиал Профсоюзная";

const ORG_EMPTY = fixtureUuid(NS, 1);
const ORG_VALID = fixtureUuid(NS, 2);
const ORG_BRANCH_ONLY = fixtureUuid(NS, 3);

const OWNER_EMPTY = fixtureUuid(NS, 11);
const OWNER_VALID = fixtureUuid(NS, 12);
const OWNER_BRANCH = fixtureUuid(NS, 13);

const PATIENT_EMPTY = fixtureUuid(NS, 21);
const PATIENT_VALID = fixtureUuid(NS, 22);
const PATIENT_BRANCH = fixtureUuid(NS, 23);

const SERVICE_EMPTY = fixtureUuid(NS, 31);
const SERVICE_VALID = fixtureUuid(NS, 32);
const SERVICE_BRANCH = fixtureUuid(NS, 33);

const PLAN_EXPIRED_EMPTY = fixtureUuid(NS, 41);
const PLAN_FRESH_EMPTY = fixtureUuid(NS, 42);
const PLAN_EXPIRED_VALID = fixtureUuid(NS, 43);
const PLAN_EXPIRED_BRANCH = fixtureUuid(NS, 44);

const LAB_ORDER_EMPTY = fixtureUuid(NS, 51);
const LAB_ORDER_VALID = fixtureUuid(NS, 52);

const CLINIC_EMPTY_ROW = fixtureUuid(NS, 61);
const CLINIC_BRANCH_ROW = fixtureUuid(NS, 62);
const CLINIC_VALID_ROW = fixtureUuid(NS, 63);

const CONSENT_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><path d="M5 20 L80 20" stroke="#0f172a"/></svg>';

function authHeaders(
	clinicToken: string,
	staffToken: string,
	withIdempotency = false,
): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
	};
}

describe("Batch259 P1: zero phantom clinic name across 6 legal/external feeds", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let clinicTokenEmpty = "";
	let staffTokenEmpty = "";
	let clinicTokenValid = "";
	let staffTokenValid = "";
	let clinicTokenBranch = "";
	let staffTokenBranch = "";

	let dmsRegistryEmptyId = "";
	let dmsRegistryValidId = "";
	let dmsRegistryBranchId = "";

	let qrTokenEmpty = "";
	let qrTokenValid = "";

	const expiredDate = new Date(Date.now() - 45 * 86_400_000);
	const freshDate = new Date();

	async function seedOrgBase(params: {
		orgId: string;
		orgName: string;
		ownerId: string;
		patientId: string;
		serviceId: string;
		clinicId: string;
		clinicName: string;
		expiredPlanId: string;
		freshPlanId?: string;
		labOrderId?: string;
	}): Promise<{ clinicToken: string; staffToken: string }> {
		await withFixtureTenant(params.orgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: params.orgId,
					name: params.orgName,
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					legalAddress: "г. Москва, ул. Тверская, д. 1",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: params.orgName,
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
						legalAddress: "г. Москва, ул. Тверская, д. 1",
						clinicMode: "small_clinic",
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: params.clinicId,
					organizationId: params.orgId,
					name: params.clinicName,
					address: "г. Москва, ул. Тверская, д. 1",
					legalInn: "7707083893",
					timezone: "Europe/Moscow",
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: { name: params.clinicName },
				});
			await tx
				.insert(users)
				.values({
					id: params.ownerId,
					organizationId: params.orgId,
					fullName: "Владелец B259",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: params.patientId,
					organizationId: params.orgId,
					fullName: "Петров Сергей Иванович",
					phone: "+79001112233",
					birthDate: "1988-03-14",
					status: "active",
					administrativeProfile: {
						gender: "male",
						insurancePolicyNumber: "POL-B259-01",
					},
				})
				.onConflictDoNothing();
			await tx
				.insert(serviceCatalogItems)
				.values({
					id: params.serviceId,
					organizationId: params.orgId,
					code: "A16.07.002",
					order804nCode: "A16.07.002",
					title: "Восстановление зуба пломбой",
					priceKopecks: 650_000n,
					basePriceKopecks: 650_000n,
					category: "therapy",
				})
				.onConflictDoNothing();
			await tx
				.insert(treatmentPlans)
				.values({
					id: params.expiredPlanId,
					organizationId: params.orgId,
					patientId: params.patientId,
					name: "План истекший B259",
					title: "План истекший B259",
					createdAt: expiredDate,
				})
				.onConflictDoNothing();
			if (params.freshPlanId) {
				await tx
					.insert(treatmentPlans)
					.values({
						id: params.freshPlanId,
						organizationId: params.orgId,
						patientId: params.patientId,
						name: "План актуальный B259",
						title: "План актуальный B259",
						createdAt: freshDate,
					})
					.onConflictDoNothing();
			}
			if (params.labOrderId) {
				await tx
					.insert(labOrders)
					.values({
						id: params.labOrderId,
						organizationId: params.orgId,
						patientId: params.patientId,
						doctorId: params.ownerId,
						secureToken: `tok-b259-${params.labOrderId}`,
						toothFdi: "16",
						material: "Диоксид циркония",
						colorVita: "A2",
						status: "completed",
						isLockedInstalled: true,
						completedAt: freshDate,
						priceKopecks: 2_400_000n,
					})
					.onConflictDoNothing();
			}
		});

		const session = await issueStaffSession({
			organizationId: params.orgId,
			user: {
				id: params.ownerId,
				fullName: "Владелец B259",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const clinicToken = signToken(
			{ organizationId: params.orgId },
			authTokenSecret(),
			3600,
		);
		return { clinicToken, staffToken: session.staffToken };
	}

	async function seedDmsRegistry(orgId: string, ownerId: string, patientId: string, clinicId: string) {
		return withFixtureTenant(orgId, async (tx) => {
			const created = await createDmsBillingRegistry(tx, orgId, ownerId, {
				clinicId,
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				insurerInn: "7736035485",
				periodStart: "2026-12-01",
				periodEnd: "2026-12-31",
			});
			await addItemsToDmsBillingRegistry(tx, orgId, created.registry.id, {
				items: [
					{
						patientId,
						doctorUserId: ownerId,
						sourceKey: `b259-dms-${orgId.slice(0, 8)}`,
						serviceDate: "2026-12-10",
						patientFullName: "Петров Сергей Иванович",
						policyNumber: "POL-B259-01",
						letterNumber: "GP-B259-1",
						serviceCode804n: "A16.07.002",
						serviceName: "Восстановление зуба пломбой",
						diagnosisMkb10: "K02.1",
						quantity: 1,
						unitPriceKopecks: 650_000,
						totalGrossKopecks: 650_000,
						patientPaidKopecks: 0,
						insurerClaimedKopecks: 650_000,
					},
				],
			});
			return created.registry.id;
		});
	}

	before(async () => {
		await purgeFixtureOrganizations([ORG_EMPTY, ORG_VALID, ORG_BRANCH_ONLY]);

		const emptyAuth = await seedOrgBase({
			orgId: ORG_EMPTY,
			orgName: "   ",
			ownerId: OWNER_EMPTY,
			patientId: PATIENT_EMPTY,
			serviceId: SERVICE_EMPTY,
			clinicId: CLINIC_EMPTY_ROW,
			clinicName: "   ",
			expiredPlanId: PLAN_EXPIRED_EMPTY,
			freshPlanId: PLAN_FRESH_EMPTY,
			labOrderId: LAB_ORDER_EMPTY,
		});
		clinicTokenEmpty = emptyAuth.clinicToken;
		staffTokenEmpty = emptyAuth.staffToken;

		const validAuth = await seedOrgBase({
			orgId: ORG_VALID,
			orgName: VALID_ORG_NAME,
			ownerId: OWNER_VALID,
			patientId: PATIENT_VALID,
			serviceId: SERVICE_VALID,
			clinicId: CLINIC_VALID_ROW,
			clinicName: VALID_CLINIC_BRANCH_NAME,
			expiredPlanId: PLAN_EXPIRED_VALID,
			labOrderId: LAB_ORDER_VALID,
		});
		clinicTokenValid = validAuth.clinicToken;
		staffTokenValid = validAuth.staffToken;

		const branchAuth = await seedOrgBase({
			orgId: ORG_BRANCH_ONLY,
			orgName: "   ",
			ownerId: OWNER_BRANCH,
			patientId: PATIENT_BRANCH,
			serviceId: SERVICE_BRANCH,
			clinicId: CLINIC_BRANCH_ROW,
			clinicName: VALID_CLINIC_BRANCH_NAME,
			expiredPlanId: PLAN_EXPIRED_BRANCH,
		});
		clinicTokenBranch = branchAuth.clinicToken;
		staffTokenBranch = branchAuth.staffToken;

		dmsRegistryEmptyId = await seedDmsRegistry(ORG_EMPTY, OWNER_EMPTY, PATIENT_EMPTY, CLINIC_EMPTY_ROW);
		dmsRegistryValidId = await seedDmsRegistry(ORG_VALID, OWNER_VALID, PATIENT_VALID, CLINIC_VALID_ROW);
		dmsRegistryBranchId = await seedDmsRegistry(ORG_BRANCH_ONLY, OWNER_BRANCH, PATIENT_BRANCH, CLINIC_BRANCH_ROW);

		app = await createIdempotentTenantTestApp();
		await registerConsentRoutes(app);
		await registerInvoiceRoutes(app);
		await registerLabRoutes(app);
		await registerDmsRegistryRoutes(app);
		await registerEnterpriseData1cRoutes(app);
		await registerImplantPassportRoutes(app);
		await app.ready();

		const installEmptyRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/scan-install",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty, true),
			payload: {
				patientId: PATIENT_EMPTY,
				toothNumber: 36,
				gtin: "04601234567893",
				lotNumber: "LOT-B259-E",
				deductFromStock: false,
				updateOdontogram: false,
			},
		});
		assert.equal(installEmptyRes.statusCode, 201, installEmptyRes.body);
		qrTokenEmpty = String(installEmptyRes.json().qrToken ?? "");
		assert.ok(qrTokenEmpty.length >= 12);

		const installValidRes = await app.inject({
			method: "POST",
			url: "/api/clinical/implants/scan-install",
			headers: authHeaders(clinicTokenValid, staffTokenValid, true),
			payload: {
				patientId: PATIENT_VALID,
				toothNumber: 46,
				gtin: "04601234567893",
				lotNumber: "LOT-B259-V",
				deductFromStock: false,
				updateOdontogram: false,
			},
		});
		assert.equal(installValidRes.statusCode, 201, installValidRes.body);
		qrTokenValid = String(installValidRes.json().qrToken ?? "");
		assert.ok(qrTokenValid.length >= 12);
	});

	after(async () => {
		try {
			if (qrTokenEmpty) {
				await deletePublicRouteIndex("implant_passport_qr", sha256Hex(qrTokenEmpty));
			}
			if (qrTokenValid) {
				await deletePublicRouteIndex("implant_passport_qr", sha256Hex(qrTokenValid));
			}
		} catch (err) {
			process.stderr.write(`[batch259] cleanup publicRouteIndex failed: ${String(err)}\n`);
		}
		invalidateStaffSessionCache(OWNER_EMPTY, ORG_EMPTY);
		invalidateStaffSessionCache(OWNER_VALID, ORG_VALID);
		invalidateStaffSessionCache(OWNER_BRANCH, ORG_BRANCH_ONLY);
		await app?.close();
		await purgeFixtureOrganizations([ORG_EMPTY, ORG_VALID, ORG_BRANCH_ONLY]);
	});

	test("1. consents/hash.ts: rejects blank org.name with 409 ClinicNameRequired on direct, staff POST, and public sign; hashes valid org.name", async () => {
		await assert.rejects(
			() =>
				withTenantReadCtx(ORG_EMPTY, (tx) =>
					computeCanonicalConsentHash({
						organizationId: ORG_EMPTY,
						patientId: PATIENT_EMPTY,
						consentKind: "personal_data_processing_consent",
						consentTitle: "Согласие на обработку ПДн",
						executor: tx,
					}),
				),
			(err: unknown) =>
				err instanceof ConsentClinicNameRequiredError &&
				err.statusCode === 409 &&
				err.code === "ClinicNameRequired",
		);

		const staffEmptyRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_EMPTY}/consents`,
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty, true),
			payload: {
				kind: "personal_data_processing_consent",
				title: "Согласие на обработку ПДн",
				signatureSvg: CONSENT_SVG,
				isSigned: true,
			},
		});
		assert.equal(staffEmptyRes.statusCode, 409, staffEmptyRes.body);
		assert.equal(staffEmptyRes.json().error, "ClinicNameRequired");
		assert.equal(staffEmptyRes.body.includes(PHANTOM), false);

		const publicTokenEmpty = signToken(
			{ scope: "consent_share", pid: PATIENT_EMPTY, oid: ORG_EMPTY, kind: "personal_data_processing_consent" },
			authTokenSecret(),
			3600,
		);
		const publicEmptyRes = await app.inject({
			method: "POST",
			url: "/api/public/consents/sign",
			payload: {
				token: publicTokenEmpty,
				signatureSvg: CONSENT_SVG,
				signatureType: "digital_canvas",
			},
		});
		assert.equal(publicEmptyRes.statusCode, 409, publicEmptyRes.body);
		assert.equal(publicEmptyRes.json().error, "ClinicNameRequired");
		assert.equal(publicEmptyRes.body.includes(PHANTOM), false);

		const persistedEmpty = await withTenantReadCtx(ORG_EMPTY, async (tx) => {
			const c = await tx
				.select({ id: patientConsents.id })
				.from(patientConsents)
				.where(eq(patientConsents.organizationId, ORG_EMPTY));
			const d = await tx
				.select({ id: generatedDocuments.id })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.organizationId, ORG_EMPTY));
			return { consents: c.length, docs: d.length };
		});
		assert.deepEqual(persistedEmpty, { consents: 0, docs: 0 });

		const staffValidRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_VALID}/consents`,
			headers: authHeaders(clinicTokenValid, staffTokenValid, true),
			payload: {
				kind: "personal_data_processing_consent",
				title: "Согласие на обработку ПДн",
				signatureSvg: CONSENT_SVG,
				isSigned: true,
			},
		});
		assert.equal(staffValidRes.statusCode, 201, staffValidRes.body);
		const expectedHash = await withTenantReadCtx(ORG_VALID, (tx) =>
			computeCanonicalConsentHash({
				organizationId: ORG_VALID,
				patientId: PATIENT_VALID,
				consentKind: "personal_data_processing_consent",
				consentTitle: "Согласие на обработку ПДн",
				executor: tx,
			}),
		);
		assert.equal(staffValidRes.json().integrityHash, expectedHash);
		assert.match(expectedHash, /^[0-9a-f]{64}$/);
	});

	test("2. generateInvoiceHandler.ts: returns 409 BEFORE persisting invoice when supplementary agreement needs clinic name; keeps Mandate 8e when unchanged; uses branch/org name", async () => {
		const blockedRes = await app.inject({
			method: "POST",
			url: "/api/invoices/generate-from-plan",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty, true),
			payload: {
				patientId: PATIENT_EMPTY,
				planId: PLAN_EXPIRED_EMPTY,
				documentType: "invoice",
				items: [
					{
						itemId: "item-b259-empty",
						serviceId: SERVICE_EMPTY,
						code804n: "A16.07.002",
						nameRu: "Восстановление зуба пломбой",
						quantity: 1,
						planUnitPriceRub: 5000,
						effectiveUnitPriceRub: 6500,
						resolutionPolicy: "UPDATE_TO_CURRENT_PRICE",
					},
				],
			},
		});
		assert.equal(blockedRes.statusCode, 409, blockedRes.body);
		assert.equal(blockedRes.json().error, "ClinicNameRequired");
		assert.equal(blockedRes.body.includes(PHANTOM), false);

		const emptyInvRows = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(eq(patientInvoices.organizationId, ORG_EMPTY)),
		);
		assert.equal(emptyInvRows.length, 0, "409 must run BEFORE executeGenerateInvoiceTransaction (no committed invoice)");

		// Mandate 8e: unchanged price & fresh plan (no supplementary agreement) stays unblocked
		const unchangedRes = await app.inject({
			method: "POST",
			url: "/api/invoices/generate-from-plan",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty, true),
			payload: {
				patientId: PATIENT_EMPTY,
				planId: PLAN_FRESH_EMPTY,
				documentType: "invoice",
				items: [
					{
						itemId: "item-b259-unchanged",
						serviceId: SERVICE_EMPTY,
						code804n: "A16.07.002",
						nameRu: "Восстановление зуба пломбой",
						quantity: 1,
						planUnitPriceRub: 6500,
						effectiveUnitPriceRub: 6500,
					},
				],
			},
		});
		assert.equal(unchangedRes.statusCode, 201, unchangedRes.body);
		assert.equal(unchangedRes.json().supplementaryAgreement.html, null);

		const branchRes = await app.inject({
			method: "POST",
			url: "/api/invoices/generate-from-plan",
			headers: authHeaders(clinicTokenBranch, staffTokenBranch, true),
			payload: {
				patientId: PATIENT_BRANCH,
				planId: PLAN_EXPIRED_BRANCH,
				documentType: "invoice",
				items: [
					{
						itemId: "item-b259-branch",
						serviceId: SERVICE_BRANCH,
						code804n: "A16.07.002",
						nameRu: "Восстановление зуба пломбой",
						quantity: 1,
						planUnitPriceRub: 5000,
						effectiveUnitPriceRub: 6500,
						resolutionPolicy: "UPDATE_TO_CURRENT_PRICE",
					},
				],
			},
		});
		assert.equal(branchRes.statusCode, 201, branchRes.body);
		const branchHtml = String(branchRes.json().supplementaryAgreement.html ?? "");
		assert.ok(branchHtml.includes(VALID_CLINIC_BRANCH_NAME));
		assert.equal(branchHtml.includes(PHANTOM), false);

		const validRes = await app.inject({
			method: "POST",
			url: "/api/invoices/generate-from-plan",
			headers: authHeaders(clinicTokenValid, staffTokenValid, true),
			payload: {
				patientId: PATIENT_VALID,
				planId: PLAN_EXPIRED_VALID,
				documentType: "invoice",
				items: [
					{
						itemId: "item-b259-valid",
						serviceId: SERVICE_VALID,
						code804n: "A16.07.002",
						nameRu: "Восстановление зуба пломбой",
						quantity: 1,
						planUnitPriceRub: 5000,
						effectiveUnitPriceRub: 6500,
						resolutionPolicy: "UPDATE_TO_CURRENT_PRICE",
					},
				],
			},
		});
		assert.equal(validRes.statusCode, 201, validRes.body);
		const validHtml = String(validRes.json().supplementaryAgreement.html ?? "");
		assert.ok(validHtml.includes(VALID_ORG_NAME));
		assert.equal(validHtml.includes(PHANTOM), false);
	});

	test("3. warrantyPassportHandler.ts & issue handler: 409 ClinicNameRequired on blank org.name (no cert persisted); valid org.name returns real name", async () => {
		const directEmpty = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			buildWarrantyPassportSnapshotInTx(tx, ORG_EMPTY, LAB_ORDER_EMPTY),
		);
		assert.equal(directEmpty.kind, "clinic_name_required");

		const getEmptyRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_EMPTY}/warranty-passport`,
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
		});
		assert.equal(getEmptyRes.statusCode, 409, getEmptyRes.body);
		assert.equal(getEmptyRes.json().error, "ClinicNameRequired");
		assert.equal(getEmptyRes.body.includes(PHANTOM), false);

		const postEmptyRes = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_EMPTY}/warranty-passport`,
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty, true),
		});
		assert.equal(postEmptyRes.statusCode, 409, postEmptyRes.body);
		assert.equal(postEmptyRes.json().error, "ClinicNameRequired");
		assert.equal(postEmptyRes.body.includes(PHANTOM), false);

		const emptyCerts = await withTenantReadCtx(ORG_EMPTY, (tx) =>
			tx
				.select({ id: warrantyCertificates.id })
				.from(warrantyCertificates)
				.where(
					and(
						eq(warrantyCertificates.organizationId, ORG_EMPTY),
						eq(warrantyCertificates.patientId, PATIENT_EMPTY),
					),
				),
		);
		assert.equal(emptyCerts.length, 0);

		const getValidRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_VALID}/warranty-passport`,
			headers: authHeaders(clinicTokenValid, staffTokenValid),
		});
		assert.equal(getValidRes.statusCode, 200, getValidRes.body);
		assert.equal(getValidRes.json().passport.clinicName, VALID_ORG_NAME);
		assert.equal(getValidRes.body.includes(PHANTOM), false);
	});

	test("4. dmsClaimsRegistryHelpers.ts: 409 ClinicNameRequired across xml/csv/act_html when both names blank; branch & org names rendered cleanly", async () => {
		for (const fmt of ["xml", "csv", "act_html"] as const) {
			const emptyRes = await app.inject({
				method: "GET",
				url: `/api/insurance/dms-registries/${dmsRegistryEmptyId}?format=${fmt}`,
				headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
			});
			assert.equal(emptyRes.statusCode, 409, `format=${fmt}: ${emptyRes.body}`);
			assert.equal(emptyRes.json().error, "ClinicNameRequired");
			assert.equal(emptyRes.body.includes(PHANTOM), false);
		}

		const branchXmlRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${dmsRegistryBranchId}?format=xml`,
			headers: authHeaders(clinicTokenBranch, staffTokenBranch),
		});
		assert.equal(branchXmlRes.statusCode, 200, branchXmlRes.body);
		assert.ok(branchXmlRes.body.includes(`<Наименование>${VALID_CLINIC_BRANCH_NAME}</Наименование>`));
		assert.equal(branchXmlRes.body.includes(PHANTOM), false);

		const validXmlRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${dmsRegistryValidId}?format=xml`,
			headers: authHeaders(clinicTokenValid, staffTokenValid),
		});
		assert.equal(validXmlRes.statusCode, 200, validXmlRes.body);
		assert.ok(validXmlRes.body.includes(`<Наименование>${VALID_ORG_NAME}</Наименование>`));
		assert.equal(validXmlRes.body.includes(PHANTOM), false);

		const validActRes = await app.inject({
			method: "GET",
			url: `/api/insurance/dms-registries/${dmsRegistryValidId}?format=act_html`,
			headers: authHeaders(clinicTokenValid, staffTokenValid),
		});
		assert.equal(validActRes.statusCode, 200, validActRes.body);
		assert.ok(validActRes.body.includes(VALID_ORG_NAME));
		assert.equal(validActRes.body.includes(PHANTOM), false);
	});

	test("5. enterpriseData1cPgRepo.ts: 409 ClinicNameRequired on blank org.name; valid org.name exported in XML", async () => {
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/v1/integrations/1c/enterprise-data/export?startDateIso=2026-12-01&endDateIso=2026-12-31&format=xml",
			headers: authHeaders(clinicTokenEmpty, staffTokenEmpty),
		});
		assert.equal(emptyRes.statusCode, 409, emptyRes.body);
		assert.equal(emptyRes.json().error, "ClinicNameRequired");
		assert.equal(emptyRes.body.includes(PHANTOM), false);

		const validRes = await app.inject({
			method: "GET",
			url: "/api/v1/integrations/1c/enterprise-data/export?startDateIso=2026-12-01&endDateIso=2026-12-31&format=xml",
			headers: authHeaders(clinicTokenValid, staffTokenValid),
		});
		assert.equal(validRes.statusCode, 200, validRes.body);
		assert.ok(validRes.body.includes(`<ed:Наименование>${VALID_ORG_NAME}</ed:Наименование>`));
		assert.equal(validRes.body.includes(PHANTOM), false);
	});

	test("6. implantPassportQueryAndClaimRepo.ts: read-only public QR returns empty string on blank org.name and real name when set", async () => {
		const emptyQrRes = await app.inject({
			method: "GET",
			url: `/api/public/implant-passport/${qrTokenEmpty}`,
		});
		assert.equal(emptyQrRes.statusCode, 200, emptyQrRes.body);
		assert.equal(emptyQrRes.json().passport.clinicDisplayName, "");
		assert.equal(emptyQrRes.json().passport.lotNumber, "LOT-B259-E");
		assert.equal(emptyQrRes.body.includes(PHANTOM), false);

		const validQrRes = await app.inject({
			method: "GET",
			url: `/api/public/implant-passport/${qrTokenValid}`,
		});
		assert.equal(validQrRes.statusCode, 200, validQrRes.body);
		assert.equal(validQrRes.json().passport.clinicDisplayName, VALID_ORG_NAME);
		assert.equal(validQrRes.body.includes(PHANTOM), false);
	});
});
