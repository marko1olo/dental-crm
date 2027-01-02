/**
 * batch620Audit59ImagingAiAnalytics6G.test.ts
 *
 * Real PG18 + Fastify 6G integration suite covering Audit59-RO fixes in Batch620:
 * - A59-10: promote-before-INSERT atomicity & collision handling in ingestPipeline.ts
 * - A59-14: strict Y-M-D calendar validation, clinicTimezone parsing, 2-hop merge canonical resolution
 * - A59-20: /daemon/dismiss RBAC & non-failed status, /daemon/scan-now RBAC,
 *           /daemon/pending keyset/offset + totalCount + hasMore (>100), bind-patient A->B dose cleanup
 * - A59-18: SARGable doctor revenue PK joins (visitId / invoiceId / documentId / voided excluded)
 *           and insurance registry 3-branch split + contractDate: null
 * - A59-21: resolveExecutivePnlWithOverrides explicit-deny precedence & SSOT delegation
 * - A59-22: HARD_LOCK enforcement in autonomous mode + domainCatalog riskLevel sync
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import zlib from "node:zlib";
import { buildStudyStorageFolderName, generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { handleCrmCallBatch, isHardLockedCrmCallArgs } from "../../ai/dentalTools/crmCoreMetaTools.js";
import { resolveExecutivePnlWithOverrides } from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import { isHardLockedDentalTool } from "../../ai/dentalTools/index.js";
import { findCrmActionSpec } from "../../ai/harness/discovery/domainCatalog.js";
import {
	HARD_LOCK_MULTIPLEXER_ACTIONS,
	isHardLockedMultiplexerAction,
	ToolDispatcher,
} from "../../ai/harness/toolDispatcher.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { queryExecutiveDepartmentsAndDoctors } from "../../routes/analytics/executiveDoctorsQuery.js";
import { registerDicomRoutes } from "../../routes/imaging/dicomRoutes.js";
import { registerInsuranceAnalyticsRoutes } from "../../routes/insuranceRoutes/insuranceAnalyticsHandlers.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { isExecutiveRole } from "../../security/permissions.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	parseSafeStudyCapturedAt,
	processArchiveCandidate,
	promoteArchiveStagingDir,
} from "../../services/dicom/crawler/ingestPipeline.js";
import type {
	CrawlerPipelineContext,
	DicomCrawlerDiscoveredStudy,
} from "../../services/dicom/crawler/types.js";
import { resolveOrAutoCreatePatientForDicom } from "../../services/dicom/dicomPatientAutoBinder.js";
import { parseStudyCapturedAtDate } from "../../services/dicom/ingest/metadataParser.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch620-${crypto.randomUUID()}`;
const TEST_SECRET = "batch620-audit59-imaging-ai-analytics-secret-key-64chars-long".padEnd(64, "x");

const ORG_SOLO = fixtureUuid(NS, 1);
const ORG_TEAM = fixtureUuid(NS, 2);
const ORG_OTHER = fixtureUuid(NS, 3);
const ALL_ORGS = [ORG_SOLO, ORG_TEAM, ORG_OTHER] as const;

const SOLO_DOC = fixtureUuid(NS, 10);
const TEAM_DOC = fixtureUuid(NS, 11);
const TEAM_SYSADMIN = fixtureUuid(NS, 12);
const TEAM_ACCOUNTANT = fixtureUuid(NS, 13);
const OTHER_DOC = fixtureUuid(NS, 14);

const PAT_A = fixtureUuid(NS, 20);
const PAT_B = fixtureUuid(NS, 21);
const PAT_MERGE_A = fixtureUuid(NS, 22);
const PAT_MERGE_B = fixtureUuid(NS, 23);
const PAT_MERGE_C = fixtureUuid(NS, 24);
const PAT_DMS = fixtureUuid(NS, 25);
const PAT_OTHER = fixtureUuid(NS, 26);

const STUDY_DISMISS = fixtureUuid(NS, 30);
const STUDY_REBIND = fixtureUuid(NS, 31);
const PENDING_IDS = Array.from({ length: 105 }, (_, idx) => fixtureUuid(NS, 1000 + idx));

function computeCrc32(buf: Buffer): number {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		crc ^= buf[i] ?? 0;
		for (let j = 0; j < 8; j += 1) {
			crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildSyntheticDicomSlice(studyUid: string, patientName: string, studyDate = "20260915"): Buffer {
	const parts: Buffer[] = [];
	const sopUid = `${studyUid}.1`;
	const addTag = (group: number, element: number, vr: string, rawVal: string): void => {
		const valBuf = Buffer.from(rawVal, "utf8");
		const padded = valBuf.length % 2 === 1 ? Buffer.concat([valBuf, Buffer.from(" ")]) : valBuf;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(element, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		parts.push(hdr, padded);
	};
	addTag(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2");
	addTag(0x0002, 0x0003, "UI", sopUid);
	addTag(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	addTag(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	addTag(0x0008, 0x0018, "UI", sopUid);
	addTag(0x0008, 0x0020, "DA", studyDate);
	addTag(0x0008, 0x0060, "CS", "CT");
	addTag(0x0010, 0x0010, "PN", patientName);
	addTag(0x0010, 0x0020, "LO", "UNKNOWN-620");
	addTag(0x0020, 0x000d, "UI", studyUid);
	addTag(0x0020, 0x000e, "UI", `${studyUid}.series1`);
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...parts]);
}

function buildZipBuffer(entries: readonly { name: string; content: Buffer }[]): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const crc = computeCrc32(entry.content);
		const comp = zlib.deflateRawSync(entry.content);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(comp.length, 18);
		local.writeUInt32LE(entry.content.length, 22);
		local.writeUInt16LE(nameBuf.length, 26);
		locals.push(local, nameBuf, comp);

		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt16LE(8, 10);
		cd.writeUInt32LE(crc, 16);
		cd.writeUInt32LE(comp.length, 20);
		cd.writeUInt32LE(entry.content.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		centrals.push(cd, nameBuf);
		offset += local.length + nameBuf.length + comp.length;
	}
	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, cdBuf, eocd]);
}

function makeCrawlerContext(cacheDir: string): {
	ctx: CrawlerPipelineContext;
	duplicates: () => number;
} {
	let duplicatesCount = 0;
	const ctx: CrawlerPipelineContext = {
		config: {
			enabled: true,
			autoUnpack: true,
			cacheDir,
			watchPaths: [],
			pollIntervalMinutes: 15,
			defaultOrganizationId: ORG_SOLO,
		},
		registeredStudies: new BoundedTtlMap<string, DicomCrawlerDiscoveredStudy>({
			maxEntries: 100,
			ttlMs: 60_000,
		}),
		fingerprintIndex: new BoundedTtlMap<string, string>({
			maxEntries: 100,
			ttlMs: 60_000,
		}),
		errors: [],
		incrementDuplicatesAvoided: () => {
			duplicatesCount += 1;
		},
		incrementJunkSkipped: () => {},
		emitEvent: () => {},
	};
	return { ctx, duplicates: () => duplicatesCount };
}

describe("Batch620: Audit59-RO Backend Fixes (Imaging, Analytics, Insurance, AI Security)", () => {
	let app: FastifyInstance;
	let tempRoot = "";
	let soloClinicToken = "";
	let teamClinicToken = "";
	let soloDocToken = "";
	let teamDocToken = "";
	let teamSysadminToken = "";
	let teamAccountantToken = "";

	const prevEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	const soloHeaders = (): Record<string, string> => ({
		[CLINIC_TOKEN_HEADER]: soloClinicToken,
		[STAFF_TOKEN_HEADER]: soloDocToken,
		authorization: `Bearer ${soloDocToken}`,
	});
	const teamHeaders = (staffToken: string): Record<string, string> => ({
		[CLINIC_TOKEN_HEADER]: teamClinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations([...ALL_ORGS]);

		tempRoot = await mkdtemp(path.join(os.tmpdir(), "dente-b620-"));

		// Seed SOLO clinic for imaging tests
		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_SOLO,
				name: "Соло КТ B620",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.clinics).values({
				id: fixtureUuid(NS, 100),
				organizationId: ORG_SOLO,
				name: "Кабинет Соло B620",
				timezone: "Europe/Moscow",
			});
			await tx.insert(schema.users).values({
				id: SOLO_DOC,
				organizationId: ORG_SOLO,
				fullName: "Врач Соло B620",
				email: "solo-b620@local.test",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(schema.patients).values([
				{ id: PAT_A, organizationId: ORG_SOLO, fullName: "Пациент Альфа B620", phone: "+79990006201" },
				{ id: PAT_B, organizationId: ORG_SOLO, fullName: "Пациент Бета B620", phone: "+79990006202" },
				{ id: PAT_MERGE_C, organizationId: ORG_SOLO, fullName: "Канон Слитый B620", phone: "+79990006203", mergedIntoPatientId: null },
			]);
			await tx.insert(schema.patients).values({
				id: PAT_MERGE_B,
				organizationId: ORG_SOLO,
				fullName: "Промежуточный Дубль B620",
				phone: "+79990006204",
				mergedIntoPatientId: PAT_MERGE_C,
			});
			await tx.insert(schema.patients).values({
				id: PAT_MERGE_A,
				organizationId: ORG_SOLO,
				fullName: "Исходный Дубль B620",
				phone: "+79990006205",
				mergedIntoPatientId: PAT_MERGE_B,
				administrativeProfile: { chartNumber: "CHART-620-MERGE" },
			});

			const baseTs = Date.UTC(2026, 8, 1, 10, 0, 0);
			await tx.insert(schema.imagingStudies).values([
				{
					id: STUDY_DISMISS,
					organizationId: ORG_SOLO,
					patientId: null,
					kind: "cbct",
					title: "Отклоняемый снимок B620",
					capturedAt: new Date(baseTs + 1000),
					sourceKind: "folder_watch",
					sourceName: "Test B620",
					status: "needs_review",
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					dicomStudyUid: "1.2.840.620.dismiss",
					studyInstanceUid: "1.2.840.620.dismiss",
				},
				{
					id: STUDY_REBIND,
					organizationId: ORG_SOLO,
					patientId: null,
					kind: "cbct",
					title: "Перепривязываемый снимок B620",
					capturedAt: new Date(baseTs + 2000),
					sourceKind: "folder_watch",
					sourceName: "Test B620",
					status: "needs_review",
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					dicomStudyUid: "1.2.840.620.rebind",
					studyInstanceUid: "1.2.840.620.rebind",
				},
			]);
		});

		// Seed TEAM clinic for RBAC, doctor analytics & DMS registry
		await withFixtureTenant(ORG_TEAM, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_TEAM,
				name: "Команда B620",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: fixtureUuid(NS, 101),
				organizationId: ORG_TEAM,
				name: "Филиал Команда B620",
				timezone: "Europe/Moscow",
			});
			await tx.insert(schema.users).values([
				{ id: TEAM_DOC, organizationId: ORG_TEAM, fullName: "Врач Аналитика B620", email: "doc-b620@local.test", role: "doctor", isActive: true },
				{ id: TEAM_SYSADMIN, organizationId: ORG_TEAM, fullName: "Сисадмин B620", email: "sys-b620@local.test", role: "system_admin", isActive: true },
				{ id: TEAM_ACCOUNTANT, organizationId: ORG_TEAM, fullName: "Бухгалтер B620", email: "acc-b620@local.test", role: "accountant", isActive: true },
			]);
			await tx.insert(schema.patients).values({
				id: PAT_DMS,
				organizationId: ORG_TEAM,
				fullName: "Пациент ДМС B620",
				phone: "+79990006210",
				administrativeProfile: { insurancePolicyNumber: "DMS-620-001" },
			});

			// Doctor revenue fixture: 3 appointments/visits + 4 payments (visitId, invoiceId-only, documentId-only, voided invoice)
			const apptVisit = fixtureUuid(NS, 201);
			const apptInv = fixtureUuid(NS, 202);
			const apptDoc = fixtureUuid(NS, 203);
			const visitDirect = fixtureUuid(NS, 211);
			const visitInv = fixtureUuid(NS, 212);
			const visitDoc = fixtureUuid(NS, 213);
			const invActive = fixtureUuid(NS, 221);
			const invDoc = fixtureUuid(NS, 222);
			const invVoided = fixtureUuid(NS, 223);

			const t0 = new Date("2026-09-10T09:00:00.000Z");
			await tx.insert(schema.appointments).values([
				{ id: apptVisit, organizationId: ORG_TEAM, patientId: PAT_DMS, doctorUserId: TEAM_DOC, status: "completed", startsAt: t0, endsAt: new Date("2026-09-10T09:30:00.000Z") },
				{ id: apptInv, organizationId: ORG_TEAM, patientId: PAT_DMS, doctorUserId: TEAM_DOC, status: "completed", startsAt: new Date("2026-09-11T09:00:00.000Z"), endsAt: new Date("2026-09-11T09:30:00.000Z") },
				{ id: apptDoc, organizationId: ORG_TEAM, patientId: PAT_DMS, doctorUserId: TEAM_DOC, status: "completed", startsAt: new Date("2026-09-12T09:00:00.000Z"), endsAt: new Date("2026-09-12T09:30:00.000Z") },
			]);
			await tx.insert(schema.visits).values([
				{ id: visitDirect, organizationId: ORG_TEAM, patientId: PAT_DMS, appointmentId: apptVisit, status: "signed", signedAt: new Date("2026-09-10T10:00:00.000Z"), createdAt: t0 },
				{ id: visitInv, organizationId: ORG_TEAM, patientId: PAT_DMS, appointmentId: apptInv, status: "draft", signedAt: null, createdAt: new Date("2026-09-11T10:00:00.000Z") },
				{ id: visitDoc, organizationId: ORG_TEAM, patientId: PAT_DMS, appointmentId: apptDoc, status: "signed", signedAt: new Date("2025-01-10T10:00:00.000Z"), createdAt: new Date("2025-01-10T10:00:00.000Z") },
			]);
			await tx.insert(schema.patientInvoices).values([
				{ id: invActive, organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitInv, totalPriceKopecks: 200_000n, status: "paid" },
				{ id: invDoc, organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitDoc, totalPriceKopecks: 300_000n, status: "paid" },
				{ id: invVoided, organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitDirect, totalPriceKopecks: 400_000n, status: "voided" },
			]);
			await tx.insert(schema.payments).values([
				{ id: fixtureUuid(NS, 231), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitDirect, amountKopecks: 100_000n, method: "card", status: "paid", paidAt: new Date("2026-09-10T10:05:00.000Z") },
				{ id: fixtureUuid(NS, 232), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: null, invoiceId: invActive, amountKopecks: 200_000n, method: "card", status: "paid", paidAt: new Date("2026-09-11T10:05:00.000Z") },
				{ id: fixtureUuid(NS, 233), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: null, invoiceId: null, documentId: invDoc, amountKopecks: 300_000n, method: "card", status: "paid", paidAt: new Date("2026-09-12T10:05:00.000Z") },
				{ id: fixtureUuid(NS, 234), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: null, invoiceId: invVoided, amountKopecks: 400_000n, method: "card", status: "paid", paidAt: new Date("2026-09-12T11:05:00.000Z") },
			]);

			// DMS registry fixture (NO active contract -> contractDate MUST be null!)
			await tx.insert(schema.dmsGuaranteeLetters).values({
				id: fixtureUuid(NS, 240),
				organizationId: ORG_TEAM,
				patientId: PAT_DMS,
				patientFullName: "Пациент ДМС B620",
				policyNumber: "DMS-620-001",
				insurerKey: "sogaz",
				insurerName: "СОГАЗ",
				letterNumber: "GL-620-1",
				issueDate: "2026-09-01",
				validFrom: "2026-09-01",
				validUntil: "2026-09-30",
				maxCoverageKopecks: 5_000_000n,
				usedAmountKopecks: 0n,
				franchisePct: 0,
				status: "approved",
			});
			await tx.insert(schema.treatmentItems).values([
				// Branch 1: visitId IS NULL
				{ id: fixtureUuid(NS, 251), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: null, title: "Услуга без визита", quantity: "1", unitPriceKopecks: 100_000n, priceKopecks: 100_000n, discountKopecks: 0n, status: "proposed" },
				// Branch 2: signedAt inside period
				{ id: fixtureUuid(NS, 252), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitDirect, title: "Услуга подписанный визит", quantity: "1", unitPriceKopecks: 200_000n, priceKopecks: 200_000n, discountKopecks: 0n, status: "proposed" },
				// Branch 3: signedAt IS NULL, createdAt inside period
				{ id: fixtureUuid(NS, 253), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitInv, title: "Услуга неподписанный визит", quantity: "1", unitPriceKopecks: 300_000n, priceKopecks: 300_000n, discountKopecks: 0n, status: "proposed" },
				// Excluded: visitDoc is in 2025 (outside 2026-09)
				{ id: fixtureUuid(NS, 254), organizationId: ORG_TEAM, patientId: PAT_DMS, visitId: visitDoc, title: "Услуга прошлый год", quantity: "1", unitPriceKopecks: 999_000n, priceKopecks: 999_000n, discountKopecks: 0n, status: "proposed" },
			]);
		});

		// Foreign tenant isolation check for DMS registry
		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_OTHER,
				name: "Чужая клиника B620",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.users).values({
				id: OTHER_DOC,
				organizationId: ORG_OTHER,
				fullName: "Чужой врач B620",
				email: "other-b620@local.test",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(schema.patients).values({
				id: PAT_OTHER,
				organizationId: ORG_OTHER,
				fullName: "Чужой пациент B620",
				phone: "+79990006299",
				administrativeProfile: { insurancePolicyNumber: "DMS-FOREIGN-620" },
			});
			await tx.insert(schema.treatmentItems).values({
				id: fixtureUuid(NS, 299),
				organizationId: ORG_OTHER,
				patientId: PAT_OTHER,
				visitId: null,
				title: "Чужая услуга B620",
				quantity: "1",
				unitPriceKopecks: 777_000n,
				priceKopecks: 777_000n,
				discountKopecks: 0n,
				status: "proposed",
			});
		});

		const secret = authTokenSecret();
		soloClinicToken = signToken({ organizationId: ORG_SOLO, type: "clinic" }, secret, 3600);
		teamClinicToken = signToken({ organizationId: ORG_TEAM, type: "clinic" }, secret, 3600);
		soloDocToken = (await issueStaffSession({ organizationId: ORG_SOLO, user: { id: SOLO_DOC, fullName: "Врач Соло B620", role: "doctor" } })).staffToken;
		teamDocToken = (await issueStaffSession({ organizationId: ORG_TEAM, user: { id: TEAM_DOC, fullName: "Врач Аналитика B620", role: "doctor" } })).staffToken;
		teamSysadminToken = (await issueStaffSession({ organizationId: ORG_TEAM, user: { id: TEAM_SYSADMIN, fullName: "Сисадмин B620", role: "system_admin" } })).staffToken;
		teamAccountantToken = (await issueStaffSession({ organizationId: ORG_TEAM, user: { id: TEAM_ACCOUNTANT, fullName: "Бухгалтер B620", role: "accountant" } })).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerDicomRoutes(app);
		await registerInsuranceAnalyticsRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(SOLO_DOC, ORG_SOLO);
		invalidateStaffSessionCache(TEAM_DOC, ORG_TEAM);
		invalidateStaffSessionCache(TEAM_SYSADMIN, ORG_TEAM);
		invalidateStaffSessionCache(TEAM_ACCOUNTANT, ORG_TEAM);
		invalidateStaffSessionCache(OTHER_DOC, ORG_OTHER);
		await app.close();
		await purgeFixtureOrganizations([...ALL_ORGS]);
		if (tempRoot) {
			await rm(tempRoot, { recursive: true, force: true });
		}
		for (const [k, v] of Object.entries(prevEnv)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
		await endPool();
	});

	test("A59-10: promoteArchiveStagingDir runs before INSERT with collision handling & zero orphaned staging dir", async () => {
		const cacheDir = path.join(tempRoot, "cache-a59-10");
		const dropDir = path.join(tempRoot, "drop-a59-10");
		await mkdir(cacheDir, { recursive: true });
		await mkdir(dropDir, { recursive: true });

		const studyUid = `1.2.840.620.archive.${Date.now()}`;
		const zipPath = path.join(dropDir, "scan_a59_10.zip");
		await writeFile(
			zipPath,
			buildZipBuffer([{ name: "slice_001.dcm", content: buildSyntheticDicomSlice(studyUid, "Unknown^Scan") }]),
		);

		// Pre-create colliding targetCacheDir to prove collision fallback promotes cleanly before INSERT
		const expectedFolder = buildStudyStorageFolderName({
			studyDate: "20260915",
			patientName: "Unknown^Scan",
			modality: "CT",
			sliceCount: 1,
			studyInstanceUid: studyUid,
		});
		const collidingDir = path.join(cacheDir, expectedFolder);
		await mkdir(collidingDir, { recursive: true });
		await writeFile(path.join(collidingDir, "sentinel.txt"), "keep-me");

		const { ctx, duplicates } = makeCrawlerContext(cacheDir);
		const first = await processArchiveCandidate(zipPath, ORG_SOLO, ctx);
		assert.ok(first, "Archive must be registered");
		assert.equal(first.status, "unpacked");

		const [row] = await withTenantReadCtx(ORG_SOLO, (tx) =>
			tx
				.select({ id: schema.imagingStudies.id, storagePath: schema.imagingStudies.storagePath })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_SOLO),
						eq(schema.imagingStudies.studyInstanceUid, studyUid),
					),
				),
		);
		assert.ok(row?.storagePath, "storagePath must be recorded");
		assert.notEqual(row.storagePath, collidingDir, "Must avoid clobbering pre-existing target dir");
		assert.equal(path.basename(row.storagePath).startsWith(".unpack-tmp-"), false, "storagePath must not remain on staging dir");
		assert.equal(existsSync(row.storagePath), true, "Promoted storagePath must exist on disk");
		assert.equal(existsSync(path.join(collidingDir, "sentinel.txt")), true, "Colliding directory must remain untouched");

		// Repeat scan with fresh registry cache hits DB duplicate without deleting existing storagePath or leaking .unpack-tmp-*
		const { ctx: secondCtx, duplicates: secondDuplicates } = makeCrawlerContext(cacheDir);
		const second = await processArchiveCandidate(zipPath, ORG_SOLO, secondCtx);
		assert.ok(second);
		assert.equal(second.status, "duplicate_resolved");
		assert.equal(secondDuplicates(), 1);
		assert.equal(duplicates(), 0);
		assert.equal(existsSync(row.storagePath), true, "Existing study directory must survive duplicate scan");
		const entries = await readdir(cacheDir);
		assert.equal(entries.some((e) => e.startsWith(".unpack-tmp-")), false, "Zero orphaned .unpack-tmp-* dirs allowed");

		// Direct unit check on promoteArchiveStagingDir collision fallback
		const stg = await mkdtemp(path.join(cacheDir, ".unpack-tmp-unit-"));
		await writeFile(path.join(stg, "unit.dcm"), "dicom");
		const promoted = await promoteArchiveStagingDir(stg, collidingDir, ORG_SOLO, "uid-unit-test");
		assert.equal(promoted.promoted, true);
		assert.notEqual(promoted.finalPath, collidingDir);
		assert.equal(existsSync(promoted.finalPath), true);
		assert.equal(existsSync(stg), false);

		// Clean up the archive study row so pending pagination test asserts exact seeded count
		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx
				.delete(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_SOLO),
						eq(schema.imagingStudies.id, row.id),
					),
				);
		});
	});

	test("A59-14: strict Y-M-D calendar validation, clinicTimezone parsing, and 2-hop patient merge resolution", async () => {
		const invalidSafe = parseSafeStudyCapturedAt("2026-02-30");
		assert.equal(invalidSafe.dateOnlyIso, null);
		assert.notEqual(invalidSafe.capturedAt.toISOString().slice(0, 10), "2026-03-02");

		const invalidCompact = parseSafeStudyCapturedAt("20260230");
		assert.equal(invalidCompact.dateOnlyIso, null);
		assert.notEqual(invalidCompact.capturedAt.toISOString().slice(0, 10), "2026-03-02");

		const invalidTs = parseSafeStudyCapturedAt("2026-02-30T12:00:00Z");
		assert.equal(invalidTs.dateOnlyIso, null);
		assert.notEqual(invalidTs.capturedAt.toISOString().slice(0, 10), "2026-03-02");

		const validSafe = parseSafeStudyCapturedAt("20260915");
		assert.equal(validSafe.dateOnlyIso, "2026-09-15");
		assert.equal(validSafe.capturedAt.toISOString().slice(0, 10), "2026-09-15");

		const invalidMetaDate = parseStudyCapturedAtDate({
			patientFullName: null,
			patientChartNumber: null,
			patientBirthDate: null,
			patientSex: null,
			studyDate: "2026-02-30",
			studyTime: "10:00:00",
			studyInstanceUid: null,
			seriesInstanceUid: null,
			sopInstanceUid: null,
			sopClassUid: null,
			studyDescription: null,
			seriesDescription: null,
			instanceNumber: null,
			manufacturer: null,
			manufacturerModelName: null,
			stationName: null,
			institutionName: null,
			kvp: null,
			ma: null,
			exposureTimeMs: null,
			exposureInMas: null,
			doseAreaProductDap: null,
			ctdiVol: null,
			estimatedEffectiveDoseMsv: null,
			rows: null,
			columns: null,
			bitsAllocated: null,
			bitsStored: null,
			pixelSpacing: null,
			sliceThickness: null,
			sliceLocation: null,
			spacingBetweenSlices: null,
			windowCenter: null,
			windowWidth: null,
			rescaleIntercept: null,
			rescaleSlope: null,
			modalityRaw: "CT",
			modalityKind: "ct",
			suggestedStudyTitle: "Test",
			warnings: [],
		});
		assert.notEqual(invalidMetaDate.toISOString().slice(0, 10), "2026-03-02");

		const vlatDate = parseStudyCapturedAtDate(
			{
				patientFullName: null,
				patientChartNumber: null,
				patientBirthDate: null,
				patientSex: null,
				studyDate: "2026-09-15",
				studyTime: "14:30:00",
				studyInstanceUid: null,
				seriesInstanceUid: null,
				sopInstanceUid: null,
				sopClassUid: null,
				studyDescription: null,
				seriesDescription: null,
				instanceNumber: null,
				manufacturer: null,
				manufacturerModelName: null,
				stationName: null,
				institutionName: null,
				kvp: null,
				ma: null,
				exposureTimeMs: null,
				exposureInMas: null,
				doseAreaProductDap: null,
				ctdiVol: null,
				estimatedEffectiveDoseMsv: null,
				rows: null,
				columns: null,
				pixelSpacing: null,
				sliceThickness: null,
				sliceLocation: null,
				spacingBetweenSlices: null,
				windowCenter: null,
				windowWidth: null,
				rescaleIntercept: null,
				rescaleSlope: null,
				modalityRaw: "CT",
				modalityKind: "ct",
				suggestedStudyTitle: "Test",
				warnings: [],
			},
			"Asia/Vladivostok",
		);
		assert.equal(vlatDate.toISOString(), "2026-09-15T04:30:00.000Z");

		// 2-hop merge A -> B -> C must resolve directly to C by both UUID and chartNumber
		const byUuid = await resolveOrAutoCreatePatientForDicom(ORG_SOLO, {
			patientFullName: null,
			patientChartNumber: PAT_MERGE_A,
			patientBirthDate: null,
			autoCreateDraftIfNotFound: false,
		});
		assert.equal(byUuid.patientId, PAT_MERGE_C);
		assert.equal(byUuid.patientFullName, "Канон Слитый B620");

		const byChart = await resolveOrAutoCreatePatientForDicom(ORG_SOLO, {
			patientFullName: null,
			patientChartNumber: "CHART-620-MERGE",
			patientBirthDate: null,
			autoCreateDraftIfNotFound: false,
		});
		assert.equal(byChart.patientId, PAT_MERGE_C);
		assert.equal(byChart.patientFullName, "Канон Слитый B620");
	});

	test("A59-20: dismiss/scan-now RBAC, dismiss non-failed status, pending keyset pagination >100, and A->B dose cleanup", async () => {
		// Non-clinical system_admin (has workstation.write) MUST be denied on /dismiss
		const sysDismiss = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/dismiss",
			headers: { ...teamHeaders(teamSysadminToken), "idempotency-key": generateUuidV7() },
			payload: { studyId: STUDY_DISMISS },
		});
		assert.equal(sysDismiss.statusCode, 403, sysDismiss.body);
		assert.equal(sysDismiss.json().error, "PermissionDenied");
		assert.equal(sysDismiss.json().permission, "clinical.imaging.read");

		// Non-solo team doctor MUST be denied on /scan-now
		const docScanNow = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/scan-now",
			headers: { ...teamHeaders(teamDocToken), "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(docScanNow.statusCode, 403, docScanNow.body);
		assert.equal(docScanNow.json().error, "DoctorsNotAllowed");

		// solo_doctor passes /scan-now RBAC guard (not 403)
		const soloScanNow = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/scan-now",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { paths: [] },
		});
		assert.notEqual(soloScanNow.statusCode, 403, soloScanNow.body);

		// Dismiss sets status='available' (not 'failed') and bindingStatus='dismissed'
		const dismissOk = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/dismiss",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: STUDY_DISMISS },
		});
		assert.equal(dismissOk.statusCode, 200, dismissOk.body);
		const [dismissedRow] = await withTenantReadCtx(ORG_SOLO, (tx) =>
			tx
				.select({ status: schema.imagingStudies.status, bindingStatus: schema.imagingStudies.bindingStatus })
				.from(schema.imagingStudies)
				.where(and(eq(schema.imagingStudies.organizationId, ORG_SOLO), eq(schema.imagingStudies.id, STUDY_DISMISS))),
		);
		assert.equal(dismissedRow?.status, "available");
		assert.equal(dismissedRow?.bindingStatus, "dismissed");

		// Seed 105 pending studies (plus STUDY_REBIND = 106 total) and verify keyset + offset pagination
		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			const baseMs = Date.UTC(2026, 8, 10, 12, 0, 0);
			await tx.insert(schema.imagingStudies).values(
				PENDING_IDS.map((id, idx) => ({
					id,
					organizationId: ORG_SOLO,
					patientId: null,
					kind: "periapical" as const,
					title: `Pending B620 #${idx}`,
					capturedAt: new Date(baseMs + idx * 1000),
					sourceKind: "folder_watch" as const,
					sourceName: "Test B620",
					status: "needs_review" as const,
					bindingStatus: "unassigned",
					bindingConfidence: 0,
				})),
			);
		});

		const badCursorRes = await app.inject({
			method: "GET",
			url: "/api/imaging/daemon/pending?cursor=invalid-cursor",
			headers: soloHeaders(),
		});
		assert.equal(badCursorRes.statusCode, 400);

		const page1Res = await app.inject({
			method: "GET",
			url: "/api/imaging/daemon/pending",
			headers: soloHeaders(),
		});
		assert.equal(page1Res.statusCode, 200, page1Res.body);
		const page1 = page1Res.json();
		assert.equal(page1.count, 100);
		assert.equal(page1.totalCount, 106);
		assert.equal(page1.hasMore, true);
		assert.ok(typeof page1.nextCursor === "string" && page1.nextCursor.includes("|"));

		const page2Res = await app.inject({
			method: "GET",
			url: `/api/imaging/daemon/pending?cursor=${encodeURIComponent(page1.nextCursor)}`,
			headers: soloHeaders(),
		});
		assert.equal(page2Res.statusCode, 200, page2Res.body);
		const page2 = page2Res.json();
		assert.equal(page2.count, 6);
		assert.equal(page2.totalCount, 106);
		assert.equal(page2.hasMore, false);
		assert.equal(page2.nextCursor, null);
		const ids1 = new Set<string>(page1.pendingStudies.map((s: { id: string }) => s.id));
		assert.equal(page2.pendingStudies.some((s: { id: string }) => ids1.has(s.id)), false);

		const offsetRes = await app.inject({
			method: "GET",
			url: "/api/imaging/daemon/pending?offset=100&limit=10",
			headers: soloHeaders(),
		});
		assert.equal(offsetRes.statusCode, 200, offsetRes.body);
		assert.equal(offsetRes.json().count, 6);
		assert.equal(offsetRes.json().hasMore, false);
		assert.equal(offsetRes.json().totalCount, 106);

		// Bind study to patient A -> verify dose sheet entry created; rebind A -> B -> verify A cleared and B recorded
		const bindMissingRes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/bind-patient",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: fixtureUuid(NS, 9999), patientId: PAT_A },
		});
		assert.equal(bindMissingRes.statusCode, 404, bindMissingRes.body);
		assert.equal(bindMissingRes.json().error, "ImagingStudyNotFound");

		const bindARes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/bind-patient",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: STUDY_REBIND, patientId: PAT_A },
		});
		assert.equal(bindARes.statusCode, 200, bindARes.body);

		const readDoseSummary = async (patientId: string): Promise<{ count: number; totalMsv: number }> => {
			const docs = await withTenantReadCtx(ORG_SOLO, (tx) =>
				tx
					.select({ payloadJson: schema.generatedDocuments.payloadJson })
					.from(schema.generatedDocuments)
					.where(
						and(
							eq(schema.generatedDocuments.organizationId, ORG_SOLO),
							eq(schema.generatedDocuments.patientId, patientId),
							eq(schema.generatedDocuments.kind, "radiation_dose_sheet"),
						),
					),
			);
			let count = 0;
			let totalMsv = 0;
			for (const doc of docs) {
				if (!doc.payloadJson) continue;
				const parsed: { exposureEntries?: unknown[]; annualSummary?: { totalDoseMsv?: number } } = JSON.parse(doc.payloadJson);
				count += Array.isArray(parsed.exposureEntries) ? parsed.exposureEntries.length : 0;
				totalMsv += Number(parsed.annualSummary?.totalDoseMsv ?? 0);
			}
			return { count, totalMsv };
		};

		const doseABefore = await readDoseSummary(PAT_A);
		assert.equal(doseABefore.count, 1);
		assert.ok(doseABefore.totalMsv > 0);

		const bindBRes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/bind-patient",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: STUDY_REBIND, patientId: PAT_B },
		});
		assert.equal(bindBRes.statusCode, 200, bindBRes.body);

		const doseAAfter = await readDoseSummary(PAT_A);
		const doseBAfter = await readDoseSummary(PAT_B);
		assert.equal(doseAAfter.count, 0, "Patient A must have 0 phantom dose entries after rebind A -> B");
		assert.equal(doseAAfter.totalMsv, 0);
		assert.equal(doseBAfter.count, 1, "Patient B must receive the study dose entry");
		assert.ok(doseBAfter.totalMsv > 0);

		// Idempotent repeat rebind B -> B must NOT duplicate the dose entry
		const bindBRepeatRes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/bind-patient",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: STUDY_REBIND, patientId: PAT_B },
		});
		assert.equal(bindBRepeatRes.statusCode, 200, bindBRepeatRes.body);
		const doseBAfterRepeat = await readDoseSummary(PAT_B);
		assert.equal(doseBAfterRepeat.count, 1, "Repeat bind B -> B must not duplicate dose entry");
		assert.equal(doseBAfterRepeat.totalMsv, doseBAfter.totalMsv);

		// Edge case: study attached to merged patient PAT_MERGE_A whose dose was written to canonical PAT_MERGE_C,
		// then rebound to PAT_A -> canonical PAT_MERGE_C dose MUST be removed!
		const mergedDoseStudyId = fixtureUuid(NS, 9901);
		const mergedDoseUid = "1.2.840.620.merged-dose";
		await withTenantWriteCtx(ORG_SOLO, async (tx) => {
			await tx.insert(schema.imagingStudies).values({
				id: mergedDoseStudyId,
				organizationId: ORG_SOLO,
				patientId: PAT_MERGE_A,
				kind: "cbct",
				title: "Снимок на слитом пациенте B620",
				capturedAt: new Date("2026-09-05T10:00:00.000Z"),
				sourceKind: "folder_watch",
				sourceName: "Test B620",
				status: "available",
				bindingStatus: "manual_bound",
				bindingConfidence: 100,
				dicomStudyUid: mergedDoseUid,
				studyInstanceUid: mergedDoseUid,
			});
			await tx.insert(schema.generatedDocuments).values({
				organizationId: ORG_SOLO,
				patientId: PAT_MERGE_C,
				visitId: null,
				kind: "radiation_dose_sheet",
				status: "draft",
				title: "Лист доз B620",
				taxYear: 2026,
				totalAmountKopecks: 0n,
				payloadJson: JSON.stringify({
					formNumber: "Лист дозовых нагрузок",
					clinicLegalName: "Соло КТ B620",
					patientFullName: "Канон Слитый B620",
					patientBirthDate: "1990-01-01",
					patientSex: "male",
					medicalCardNumber: "1",
					reportingYear: 2026,
					exposureEntries: [
						{
							id: crypto.randomUUID(),
							studyDate: "2026-09-05",
							studyType: "cbct_full_maxillofacial_15x15",
							anatomicalArea: "Челюстно-лицевая область",
							apparatusModel: "КТ",
							tubeVoltageKv: 85,
							tubeCurrentMa: 7,
							exposureTimeSeconds: 0.12,
							effectiveDoseMsv: 0.055,
							effectiveDoseMicrosieverts: 55,
							radiologistFullName: "",
							notes: `Исследование DICOM UID: ${mergedDoseUid}`,
						},
					],
					annualSummary: { totalDoseMsv: 0.055, totalDoseMicrosv: 55, totalDoseYearMsv: 0.055, studiesCount: 1, sanpinLimitMsv: 1, percentageOfSanpinLimit: 5.5, hasExceededLimit: false, riskCategory: "safe", safetyZone: "green_optimal", safetyZoneLabel: "", safetyRecommendation: "", interpretation: "" },
					responsibleOfficerFullName: "",
				}),
			});
		});
		const rebindMergedRes = await app.inject({
			method: "POST",
			url: "/api/imaging/daemon/bind-patient",
			headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
			payload: { studyId: mergedDoseStudyId, patientId: PAT_A },
		});
		assert.equal(rebindMergedRes.statusCode, 200, rebindMergedRes.body);
		const canonDoseAfter = await readDoseSummary(PAT_MERGE_C);
		const patADoseAfterMerged = await readDoseSummary(PAT_A);
		assert.equal(canonDoseAfter.count, 0, "Canonical merged previous patient C must have 0 phantom dose entries");
		assert.equal(patADoseAfterMerged.count, 1, "New patient A must receive the rebound study dose entry");

		// Concurrent rebind race test: fire A -> B and A -> PAT_MERGE_C simultaneously;
		// FOR UPDATE on imaging_studies must serialize them so only the final owner keeps 1 dose entry.
		const [raceRes1, raceRes2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
				payload: { studyId: mergedDoseStudyId, patientId: PAT_B },
			}),
			app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: { ...soloHeaders(), "idempotency-key": generateUuidV7() },
				payload: { studyId: mergedDoseStudyId, patientId: PAT_MERGE_C },
			}),
		]);
		assert.equal(raceRes1.statusCode, 200, raceRes1.body);
		assert.equal(raceRes2.statusCode, 200, raceRes2.body);
		const [finalBoundStudy] = await withTenantReadCtx(ORG_SOLO, (tx) =>
			tx
				.select({ patientId: schema.imagingStudies.patientId })
				.from(schema.imagingStudies)
				.where(and(eq(schema.imagingStudies.organizationId, ORG_SOLO), eq(schema.imagingStudies.id, mergedDoseStudyId))),
		);
		assert.ok(finalBoundStudy?.patientId === PAT_B || finalBoundStudy?.patientId === PAT_MERGE_C);
		const loserId = finalBoundStudy.patientId === PAT_B ? PAT_MERGE_C : PAT_B;
		const winnerDose = await readDoseSummary(finalBoundStudy.patientId);
		const countStudyDoseEntries = async (pid: string, uid: string): Promise<number> => {
			const docs = await withTenantReadCtx(ORG_SOLO, (tx) =>
				tx
					.select({ payloadJson: schema.generatedDocuments.payloadJson })
					.from(schema.generatedDocuments)
					.where(
						and(
							eq(schema.generatedDocuments.organizationId, ORG_SOLO),
							eq(schema.generatedDocuments.patientId, pid),
							eq(schema.generatedDocuments.kind, "radiation_dose_sheet"),
						),
					),
			);
			let matched = 0;
			for (const doc of docs) {
				if (!doc.payloadJson) continue;
				const parsed: { exposureEntries?: Array<{ notes?: string }> } = JSON.parse(doc.payloadJson);
				for (const entry of parsed.exposureEntries ?? []) {
					if (typeof entry.notes === "string" && entry.notes.includes(`DICOM UID: ${uid}`)) {
						matched += 1;
					}
				}
			}
			return matched;
		};
		assert.ok(winnerDose.count >= 1);
		assert.equal(await countStudyDoseEntries(finalBoundStudy.patientId, mergedDoseUid), 1, "Final owner must have exactly 1 dose entry for the rebound study");
		assert.equal(await countStudyDoseEntries(loserId, mergedDoseUid), 0, "Losing concurrent patient must have 0 phantom dose entries for the rebound study");
		assert.equal(await countStudyDoseEntries(PAT_A, mergedDoseUid), 0, "Previous patient A must have 0 phantom dose entries after concurrent rebind");
	});

	test("A59-18: SARGable doctor revenue PK joins and DMS registry 3-branch split + contractDate: null", async () => {
		const execRes = await queryExecutiveDepartmentsAndDoctors(
			ORG_TEAM,
			new Date("2026-09-01T00:00:00.000Z"),
			new Date("2026-09-30T23:59:59.999Z"),
		);
		const doc = execRes.topDoctors.find((d) => d.doctorUserId === TEAM_DOC);
		assert.ok(doc, "Doctor analytics row must exist");
		assert.equal(doc.revenueKopecks, 600_000, "Must sum visitId (100k) + invoiceId (200k) + documentId (300k) and exclude voided (400k)");

		const regRes = await app.inject({
			method: "GET",
			url: "/api/insurance/registry?periodStart=2026-09-01&periodEnd=2026-09-30",
			headers: teamHeaders(teamAccountantToken),
		});
		assert.equal(regRes.statusCode, 200, regRes.body);
		const body = regRes.json();
		assert.equal(body.insuranceCompany.contractDate, null, "Must return null instead of synthetic Jan 1 date");
		assert.equal(body.records.length, 3, "Must include null-visit, signed-visit, and unsigned-visit items in period and exclude 2025 & foreign org");
		assert.equal(body.totals.totalGrossKopecks, 600_000);

		const xmlRes = await app.inject({
			method: "GET",
			url: "/api/insurance/registry?periodStart=2026-09-01&periodEnd=2026-09-30&format=xml",
			headers: teamHeaders(teamAccountantToken),
		});
		assert.equal(xmlRes.statusCode, 200, xmlRes.body);
		assert.equal(xmlRes.body.includes("<ДатаДоговора>"), false, "XML must omit empty/synthetic contractDate when null");
	});

	test("A59-21: resolveExecutivePnlWithOverrides explicit-deny beats grants & delegates roles to SSOT", () => {
		assert.equal(
			resolveExecutivePnlWithOverrides("registrar", {
				registrar: { "analytics.pnl": true, "finance.reports_pnl": false },
			}),
			false,
		);
		assert.equal(
			resolveExecutivePnlWithOverrides("registrar", {
				registrar: { "analytics.pnl": "full", "finance.reports_pnl": "none" },
			}),
			false,
		);
		assert.equal(
			resolveExecutivePnlWithOverrides("accountant", {
				accountant: { "finance.reports_pnl": false },
			}),
			false,
		);
		assert.equal(
			resolveExecutivePnlWithOverrides("accountant", {
				accountant: { "analytics.pnl": "none" },
			}),
			false,
		);
		assert.equal(
			resolveExecutivePnlWithOverrides("registrar", {
				registrar: { "analytics.pnl": true },
			}),
			true,
		);
		assert.equal(
			resolveExecutivePnlWithOverrides("registrar", {
				registrar: { "finance.reports_pnl": "read" },
			}),
			true,
		);
		assert.equal(resolveExecutivePnlWithOverrides("unknown_non_ssot_role", {}), false);
		assert.equal(
			resolveExecutivePnlWithOverrides("director", {
				director: { "finance.reports_pnl": false },
			}),
			false,
		);
		// Without overrides, `director` follows SSOT `isExecutiveRole` (roleRegistry.ts:75 -> owner)
		assert.equal(resolveExecutivePnlWithOverrides("director", {}), isExecutiveRole("director"));
	});

	test("A59-22: newly added HARD_LOCK actions and status='deceased' pause even in autonomous mode", async () => {
		const catalogChecks = [
			{ tool: "manage_billing_and_cashbox", domain: "cashbox", action: "open_shift", args: { action: "open_shift" } },
			{ tool: "manage_inventory_and_lab", domain: "inventory", action: "receive_batch", args: { action: "receive_batch", inventoryItemId: PAT_A, batchNumber: "B1", expirationDate: "2028-01-01", quantity: 1 } },
			{ tool: "manage_inventory_and_lab", domain: "sanpin", action: "log_autoclave_batch", args: { action: "log_autoclave_batch", dateKey: "2026-09-15", cycles: [] } },
			{ tool: "manage_documents_and_consents", domain: "documents", action: "create_warranty_passport", args: { action: "create_warranty_passport", patientId: PAT_A, items: [] } },
			{ tool: "manage_clinical_specialties", domain: "specialties", action: "create_implant_passport", args: { action: "create_implant_passport", patientId: PAT_A, toothNumber: 36, gtin: "0460", lotNumber: "L1" } },
		] as const;

		const dispatcher = new ToolDispatcher(
			{ organizationId: ORG_SOLO, userId: SOLO_DOC, userRole: "owner", clinicMode: "solo_doctor" },
			false,
			undefined,
			"autonomous",
		);

		for (const item of catalogChecks) {
			assert.equal(HARD_LOCK_MULTIPLEXER_ACTIONS[item.tool]?.has(item.action), true, `${item.tool}.${item.action} must be HARD_LOCK`);
			assert.equal(isHardLockedMultiplexerAction(item.tool, item.args), true);
			assert.equal(isHardLockedDentalTool(item.tool, item.args), true);
			assert.equal(findCrmActionSpec(item.domain, item.action)?.riskLevel, "hard_lock", `${item.domain}.${item.action} catalog riskLevel must be hard_lock`);
			assert.equal(isHardLockedCrmCallArgs({ domain: item.domain, action: item.action, args: item.args }), true);

			const res = await dispatcher.dispatchToolCall({
				id: `call-${item.action}`,
				type: "function",
				function: {
					name: item.tool,
					arguments: JSON.stringify({ ...item.args, confirmed: true }),
				},
			});
			assert.equal(res.isConfirmationRequired, true, `autonomous mode must still require confirmation for ${item.tool}.${item.action}`);
			assert.equal("confirmed" in res.parsedArgs, false, `LLM-supplied confirmed must be stripped on ${item.tool}.${item.action}`);

			// Same guard through crm_call in autonomous mode (strips both top-level and nested args.confirmed)
			const crmCallRes = await dispatcher.dispatchToolCall({
				id: `call-crm-${item.action}`,
				type: "function",
				function: {
					name: "crm_call",
					arguments: JSON.stringify({
						domain: item.domain,
						action: item.action,
						args: { ...item.args, confirmed: true },
						confirmed: true,
					}),
				},
			});
			assert.equal(crmCallRes.isConfirmationRequired, true, `autonomous crm_call must pause for ${item.domain}.${item.action}`);
			assert.equal("confirmed" in crmCallRes.parsedArgs, false, `crm_call top-level confirmed must be stripped for ${item.domain}.${item.action}`);
			const nestedCrmArgs = Reflect.get(crmCallRes.parsedArgs, "args");
			assert.equal(
				typeof nestedCrmArgs === "object" && nestedCrmArgs !== null && "confirmed" in nestedCrmArgs,
				false,
				`crm_call nested args.confirmed must be stripped for ${item.domain}.${item.action}`,
			);
		}

		// status === "deceased" defense-in-depth check (direct + crm_call)
		const deceasedArgs = { action: "update", patientId: PAT_A, status: "deceased" };
		assert.equal(isHardLockedMultiplexerAction("manage_patient", deceasedArgs), true);
		assert.equal(isHardLockedDentalTool("manage_patient", deceasedArgs), true);
		assert.equal(isHardLockedCrmCallArgs({ domain: "patients", action: "update", args: deceasedArgs }), true);
		const deceasedDispatch = await dispatcher.dispatchToolCall({
			id: "call-deceased",
			type: "function",
			function: {
				name: "manage_patient",
				arguments: JSON.stringify({ ...deceasedArgs, confirmed: true }),
			},
		});
		assert.equal(deceasedDispatch.isConfirmationRequired, true, "status='deceased' must pause in autonomous mode");
		assert.equal("confirmed" in deceasedDispatch.parsedArgs, false, "status='deceased' must strip confirmed");
		const deceasedCrmDispatch = await dispatcher.dispatchToolCall({
			id: "call-crm-deceased",
			type: "function",
			function: {
				name: "crm_call",
				arguments: JSON.stringify({
					domain: "patients",
					action: "update",
					args: { ...deceasedArgs, confirmed: true },
					confirmed: true,
				}),
			},
		});
		assert.equal(deceasedCrmDispatch.isConfirmationRequired, true, "crm_call status='deceased' must pause in autonomous mode");
		assert.equal("confirmed" in deceasedCrmDispatch.parsedArgs, false);
		const nestedDeceasedArgs = Reflect.get(deceasedCrmDispatch.parsedArgs, "args");
		assert.equal(
			typeof nestedDeceasedArgs === "object" && nestedDeceasedArgs !== null && "confirmed" in nestedDeceasedArgs,
			false,
		);

		// Verify deceased guard only gates status-change updates, NEVER read/lookup/print actions
		assert.equal(
			isHardLockedMultiplexerAction("manage_patient", { action: "list_recalls", status: "deceased" }),
			false,
		);
		assert.equal(
			isHardLockedCrmCallArgs({ domain: "patients", action: "get_card", args: { patientId: PAT_A } }),
			false,
		);
		assert.equal(
			isHardLockedDentalTool("get_patient_emr_and_odontogram", { patientId: PAT_A }),
			false,
		);
		assert.equal(
			isHardLockedDentalTool("print_document", { documentType: "emr_card", patientId: PAT_A }),
			false,
		);

		// 3rd path: crm_call_batch MUST reject all 5 newly hardened actions as BATCH_MUTATION_FORBIDDEN
		const batchOutcome = await handleCrmCallBatch(
			{
				calls: catalogChecks.map((item) => ({
					domain: item.domain,
					action: item.action,
					args: { ...item.args, confirmed: true },
				})),
			},
			{ organizationId: ORG_SOLO, userId: SOLO_DOC, userRole: "owner", clinicMode: "solo_doctor" },
		);
		assert.equal(batchOutcome.succeededCount, 0);
		assert.equal(batchOutcome.failedCount, catalogChecks.length);
		assert.equal(batchOutcome.ok, false);
		for (const item of batchOutcome.results) {
			assert.equal(item.code, "BATCH_MUTATION_FORBIDDEN", `crm_call_batch must block ${item.domain}.${item.action}`);
		}

		// Partial failure: 1 valid read + 1 HARD_LOCK mutation (open_shift) + 1 valid read
		// Must honestly report ok=false and per-item status (never fold into blind ok: true).
		const partialBatch = await handleCrmCallBatch(
			{
				calls: [
					{ domain: "patients", action: "list_waitlist", args: { status: "waiting", limit: 5 } },
					{ domain: "cashbox", action: "open_shift", args: { confirmed: true } },
					{ domain: "patients", action: "find_duplicates", args: { limit: 5 } },
				],
			},
			{ organizationId: ORG_SOLO, userId: SOLO_DOC, userRole: "owner", clinicMode: "solo_doctor" },
		);
		assert.equal(partialBatch.totalCount, 3);
		assert.equal(partialBatch.ok, false);
		assert.equal(partialBatch.succeededCount, 2);
		assert.equal(partialBatch.failedCount, 1);
		assert.equal(partialBatch.results[0]?.ok, true);
		assert.equal(partialBatch.results[1]?.ok, false);
		assert.equal(partialBatch.results[1]?.code, "BATCH_MUTATION_FORBIDDEN");
		assert.equal(partialBatch.results[2]?.ok, true);
	});
});
