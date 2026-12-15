import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../../db/rls.js";
import {
	organizations,
	patientImplantPassports,
	patients,
	proactiveClinicalAlerts,
	toothStateHistory,
	toothStates,
	users,
	visits,
	warrantyCertificates,
} from "../../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import { ImplantOrthoDomainError } from "../../implantOrthoErrors.js";
import {
	createManufacturerClaimInTx,
	getPublicImplantPassportByToken,
	listPatientImplantPassportsInTx,
	scanInstallImplantInTx,
	updateOsseointegrationCheckpointInTx,
} from "../../implantPassportService.js";
import {
	buildToothImplantMerge,
	buildWarrantyCertificateSpec,
	resolveImplantUdiFields,
} from "../implantPassport.pure.js";
import { buildClaimXmlDocument } from "../implantPassportSerializer.pure.js";

const FIXTURE = "implantPassportModules6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const DOCTOR_ID = fixtureUuid(FIXTURE, 2);
const PATIENT_ID = randomUUID();
const VISIT_ID = randomUUID();
const RUN_TAG = randomUUID().slice(0, 8);

describe("implantPassportModules 6G: pure GS1 UDI/XML/warranty & PG18 lifecycle under STRICT_TENANT_DB_TRAP", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Имплант Центр 6G",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Хирург Имплантологов",
					email: "implant.6g@dente.local",
					role: "doctor",
					passwordHash: "synthetic-hash-imp6g",
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Скрытый Пациент ПДн",
				phone: "+79008887766",
			});
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("pure GS1 UDI validation, warranty minimum service life, tooth merge & XML escaping", () => {
		const validUdi = resolveImplantUdiFields(
			{
				patientId: PATIENT_ID,
				toothNumber: 36,
				rawGs1Datamatrix: "(01)04601234567893(17)291231(10)LOT9988(21)SN7766",
				sinusLiftPerformed: false,
				deductFromStock: false,
				enqueueMdlpMarking: false,
				updateOdontogram: true,
			},
			new Date("2026-12-15T10:00:00Z"),
		);
		assert.equal(validUdi.resolvedGtin, "04601234567893");
		assert.equal(validUdi.resolvedLot, "LOT9988");
		assert.equal(validUdi.resolvedSerial, "SN7766");

		assert.throws(
			() =>
				resolveImplantUdiFields(
					{
						patientId: PATIENT_ID,
						toothNumber: 36,
						rawGs1Datamatrix: "(01)04601234567893(17)240101(10)OLDLOT",
						sinusLiftPerformed: false,
						deductFromStock: false,
						enqueueMdlpMarking: false,
						updateOdontogram: true,
					},
					new Date("2026-12-15T10:00:00Z"),
				),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError && err.code === "ExpiredImplantLot",
		);

		assert.throws(
			() =>
				resolveImplantUdiFields(
					{
						patientId: PATIENT_ID,
						toothNumber: 36,
						sinusLiftPerformed: false,
						deductFromStock: false,
						enqueueMdlpMarking: false,
						updateOdontogram: true,
					},
					new Date("2026-12-15T10:00:00Z"),
				),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError && err.code === "MissingUdiFields",
		);

		const warranty = buildWarrantyCertificateSpec({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			toothNumber: 36,
			resolvedGtin: "04601234567893",
			resolvedLot: "LOT9988",
			resolvedSerial: "SN7766",
			warrantyMonths: 24,
			now: new Date("2026-12-15T10:00:00Z"),
		});
		assert.equal(warranty.serviceLifeMonths, 120);
		assert.equal(warranty.integritySha256.length, 64);

		const merged = buildToothImplantMerge({
			existingSurfaces: ["M", "implant_site"],
			existingNotes: "Предыдущая заметка",
			systemName: null,
			resolvedLot: "LOT9988",
			resolvedSerial: "SN7766",
		});
		assert.deepEqual(merged.mergedSurfaces, ["M", "implant_site"]);
		assert.ok(merged.mergedNotes.includes("Имплантат UDI (LOT: LOT9988, SN: SN7766)"));

		const xml = buildClaimXmlDocument({
			generatedAt: "2026-12-15T10:00:00.000Z",
			passportId: randomUUID(),
			gtin: "04601234567893",
			lotNumber: "LOT<1>",
			serialNumber: 'SN&"2"',
			catalogArticle: null,
			expiryDate: null,
			manufacturerName: "Med & Co",
			systemName: "Implant'X",
			diameterMm: 4.1,
			lengthMm: 10,
			toothNumber: 36,
			installedAt: "2026-12-15T10:00:00.000Z",
			explantedAt: "2026-12-16T10:00:00.000Z",
			explantationReason: "Переимплантит <тяжёлый>",
			boneDensityType: "D2",
			sinusLiftPerformed: false,
			primaryTorqueNcm: 35,
			primaryIsq: 72,
			secondaryIsq: null,
		});
		assert.ok(xml.includes("LOT&lt;1&gt;"));
		assert.ok(xml.includes("SN&amp;&quot;2&quot;"));
		assert.ok(xml.includes("Implant&apos;X"));
	});

	test("PG18 scanInstall -> duplicate serial guard -> checkpoints -> manufacturer claim -> Zero-PHI QR passport", async () => {
		const installed = await withTenantWriteCtx(ORG_ID, (tx) =>
			scanInstallImplantInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: DOCTOR_ID,
				body: {
					patientId: PATIENT_ID,
					visitId: VISIT_ID,
					toothNumber: 46,
					rawGs1Datamatrix: `(01)04601234567893(17)291231(10)LOT${RUN_TAG}(21)SN${RUN_TAG}`,
					manufacturerName: "Клиническая Система",
					systemName: "Implant Line",
					diameterMm: 4.2,
					lengthMm: 10,
					boneDensityType: "D2",
					sinusLiftPerformed: false,
					primaryTorqueNcm: 38,
					primaryIsq: 71,
					warrantyMonths: 60,
					deductFromStock: false,
					enqueueMdlpMarking: false,
					updateOdontogram: true,
				},
			}),
		);

		assert.equal(installed.passport.toothNumber, 46);
		assert.equal(installed.passport.status, "osseointegrating");
		assert.equal(installed.checkpoints.length, 4);
		assert.ok(installed.passport.warrantyCertificateId);

		// Duplicate active serial must reject with 409
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					scanInstallImplantInTx(tx, {
						organizationId: ORG_ID,
						actorUserId: DOCTOR_ID,
						body: {
							patientId: PATIENT_ID,
							toothNumber: 36,
							gtin: "04601234567893",
							lotNumber: `LOT${RUN_TAG}`,
							serialNumber: `SN${RUN_TAG}`,
							sinusLiftPerformed: false,
							deductFromStock: false,
							enqueueMdlpMarking: false,
							updateOdontogram: false,
						},
					}),
				),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError &&
				err.statusCode === 409 &&
				err.code === "DuplicateActiveImplantSerial",
		);

		// Check warranty, proactive alert, odontogram and history
		const [cert] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(warrantyCertificates)
				.where(eq(warrantyCertificates.id, installed.passport.warrantyCertificateId ?? ""))
				.limit(1),
		);
		assert.equal(cert?.serviceLifeMonths, 120);

		const alerts = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(eq(proactiveClinicalAlerts.patientId, PATIENT_ID)),
		);
		assert.equal(alerts.length, 1);

		const [tooth] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(toothStates)
				.where(eq(toothStates.patientId, PATIENT_ID))
				.limit(1),
		);
		assert.equal(tooth?.state, "Implant");

		const history = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(toothStateHistory)
				.where(eq(toothStateHistory.patientId, PATIENT_ID)),
		);
		assert.equal(history.length, 1);

		// List passports with checkpoints
		const list = await withTenantReadCtx(ORG_ID, (tx) =>
			listPatientImplantPassportsInTx(tx, ORG_ID, PATIENT_ID),
		);
		assert.equal(list.length, 1);
		assert.equal(list[0]?.checkpoints.length, 4);

		// Advance osseointegration checkpoints -> ready_for_loading -> loaded
		const isqCp = installed.checkpoints.find(
			(c) => c.milestoneType === "isq_healing_abutment",
		);
		assert.ok(isqCp);
		const afterIsq = await withTenantWriteCtx(ORG_ID, (tx) =>
			updateOsseointegrationCheckpointInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: DOCTOR_ID,
				checkpointId: isqCp.id,
				body: {
					status: "completed",
					isqValue: 78,
					clinicalNotes: "Стабильность отличная",
				},
			}),
		);
		assert.equal(afterIsq.passport.status, "ready_for_loading");
		assert.equal(afterIsq.passport.secondaryIsq, 78);

		// Public QR passport returns zero patient PHI
		const publicDto = await getPublicImplantPassportByToken(installed.qrToken);
		assert.ok(publicDto);
		assert.equal(publicDto.passportId, installed.passport.id);
		assert.equal(publicDto.clinicDisplayName, "Имплант Центр 6G");
		assert.equal(JSON.stringify(publicDto).includes("Скрытый Пациент"), false);
		assert.equal(JSON.stringify(publicDto).includes("+79008887766"), false);

		// Manufacturer claim marks explanted and locks checkpoints
		const claimed = await withTenantWriteCtx(ORG_ID, (tx) =>
			createManufacturerClaimInTx(tx, {
				organizationId: ORG_ID,
				actorUserId: DOCTOR_ID,
				passportId: installed.passport.id,
				body: { explantationReason: "Отторжение на этапе нагрузки & микроподвижность" },
			}),
		);
		assert.equal(claimed.passport.status, "explanted");
		assert.ok(claimed.claimPackage.xmlDocument.includes("&amp;"));

		const prostheticCp = installed.checkpoints.find(
			(c) => c.milestoneType === "prosthetic_handoff",
		);
		assert.ok(prostheticCp);
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					updateOsseointegrationCheckpointInTx(tx, {
						organizationId: ORG_ID,
						actorUserId: DOCTOR_ID,
						checkpointId: prostheticCp.id,
						body: { status: "completed" },
					}),
				),
			(err: unknown) =>
				err instanceof ImplantOrthoDomainError &&
				err.statusCode === 409 &&
				err.code === "ImplantAlreadyExplanted",
		);

		// Confirm persisted status in DB
		const [dbRow] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientImplantPassports)
				.where(eq(patientImplantPassports.id, installed.passport.id))
				.limit(1),
		);
		assert.equal(dbRow?.status, "explanted");
	});
});
