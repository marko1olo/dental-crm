/**
 * batch603Audit55To57Hardening6G.test.ts
 *
 * End-to-end 6G integration & negative security tests for Batch603
 * (Audit55-RO / Audit56-RO / Audit57-RO / B590):
 * 1. Control-plane Trade-In -20% admin verify/reject (PG18 + InMemory + CloudRelay HTTP):
 *    403 without/wrong admin secret, 400 invalid body, exact BigInt recalculation of discount/net/partner reward,
 *    409 on double review or finalized order, 404 on missing order/trade-in.
 * 2. Offsite delta & snapshot Ed25519 signing (defaultOffsiteHttpUpload <-> real CloudRelayServer):
 *    pure Ed25519 mode (no Bearer token), wrong key 401 + preserved watermark, nonce replay 401,
 *    RSA key fail-closed, Bearer fallback preserved when no node key is configured.
 * 3. GET /api/onboarding/status pre-PIN redaction: bare clinic_token omits phone & sets schedule=null;
 *    authenticated staff_token receives full phone & schedule.
 * 4. POST /api/staff-chat/intercom-ping & /intercom-ack RBAC: accountant/dental_technician 403,
 *    marketer 403 on doctor_sos, doctor/assistant/receptionist allowed, roleMatrixOverrides revoke -> 403.
 * 5. POST /api/ai/models/sync AND POST /api/ai/models/network-online SSOT system.secrets.write guard:
 *    doctor/registrar 403 on both, owner/system_admin pass, roleMatrixOverrides grant/revoke honored.
 * 6. insuranceAnalyticsHandlers empty-exclusion guard & memoized substring matching across repeated rows.
 */

import assert from "node:assert/strict";
import {
	generateKeyPairSync,
	randomBytes,
	randomUUID,
} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	applyControlPlaneBaselineDdl,
	ControlPlaneBillingError,
	ControlPlaneSaasBillingService,
	createControlPlanePool,
	InMemoryControlPlaneRepository,
	PgControlPlaneRepository,
	type ControlPlanePgPool,
} from "@dental/control-plane";
import {
	createCloudRelayServer,
	type CloudRelayServer,
} from "../../../../cloud-relay/src/server.js";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinics,
	dmsGuaranteeLetters,
	insuranceContracts,
	organizations,
	patients,
	serviceCatalogItems,
	staffChatMessages,
	syncDeviceWatermarks,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { registerAiModelsSyncRoutes } from "../../routes/aiModelsSyncRoutes.js";
import { registerInsuranceAnalyticsRoutes } from "../../routes/insuranceRoutes/insuranceAnalyticsHandlers.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { registerStaffChatRoutes } from "../../routes/staffChat.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/index.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	buildOffsiteNodeSignatureHeaders,
	buildOffsiteWatermarkClientId,
	pushOffsiteEncryptedSnapshot,
	pushOffsiteSyncDelta,
	resolveOffsiteBackupTarget,
} from "../../services/backup/offsiteDeltaPushService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch603Audit55To57Hardening6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_DMS = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 20);
const SYSADMIN_A = fixtureUuid(NS, 21);
const DOCTOR_A = fixtureUuid(NS, 22);
const ASSISTANT_A = fixtureUuid(NS, 23);
const RECEPTION_A = fixtureUuid(NS, 24);
const ACCOUNTANT_A = fixtureUuid(NS, 25);
const TECH_A = fixtureUuid(NS, 26);
const MARKETER_A = fixtureUuid(NS, 27);
const MANAGER_A = fixtureUuid(NS, 28);
const REGISTRAR_A = fixtureUuid(NS, 29);
const PATIENT_A = fixtureUuid(NS, 40);
const PATIENT_DMS = fixtureUuid(NS, 41);
const CONTRACT_DMS = fixtureUuid(NS, 50);
const LETTER_DMS = fixtureUuid(NS, 51);
const VISIT_DMS = fixtureUuid(NS, 52);
const SVC_EX = fixtureUuid(NS, 60);
const SVC_OK = fixtureUuid(NS, 61);
const TI_EX_1 = fixtureUuid(NS, 70);
const TI_EX_2 = fixtureUuid(NS, 71);
const TI_OK = fixtureUuid(NS, 72);

const CP_ADMIN_SECRET = "cp-admin-secret-b603-synthetic-key-0123456";
const TEST_ENCRYPTION_KEY = "b603-offsite-ed25519-test-key-32bytes-01";
const TEST_LEGAL_OPERATOR_CONFIG = {
	fullName: "ООО «Тест Оператор B603»",
	inn: "7707083893",
	ogrn: "1027700132195",
	legalAddress: "123456, г. Москва, ул. Тестовая, д. 603",
	privacyEmail: "privacy@b603.test",
	rknRegistryNumber: "77-00-000603",
	publishedDate: "2026-01-01",
} as const;

function makeEd25519Pair(): { publicKeyPem: string; privateKeyPem: string } {
	const pair = generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		publicKeyPem: String(pair.publicKey),
		privateKeyPem: String(pair.privateKey),
	};
}

function resolvePgUrl(): string {
	const fromEnv = process.env.CONTROL_PLANE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim();
	const envPath = path.resolve(process.cwd(), ".env");
	if (fs.existsSync(envPath)) {
		const content = fs.readFileSync(envPath, "utf8");
		for (const rawLine of content.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("DATABASE_URL=")) {
				return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
		}
	}
	throw new Error("DATABASE_URL not found for Batch603 PG18 tests");
}

function readErrorCode(body: unknown): string | null {
	if (typeof body !== "object" || body === null) return null;
	const code = Reflect.get(body, "error");
	return typeof code === "string" ? code : null;
}

describe("Batch603: Audit55/56/57 + B590 Hardening (PG18 + CloudRelay 6G)", { concurrency: 1 }, () => {
	const dbUrl = resolvePgUrl();
	const cpSchema = `cp_b603_${randomBytes(4).toString("hex")}`;
	const nodeKeys = makeEd25519Pair();
	const wrongNodeKeys = makeEd25519Pair();
	const licenseKeys = makeEd25519Pair();

	let app: FastifyInstance;
	let cpPool: ControlPlanePgPool;
	let cpService: ControlPlaneSaasBillingService;
	let relayServer: CloudRelayServer | null = null;
	let relayBaseUrl = "";
	let tmpRoot = "";
	let relayVaultDir = "";
	let backupDir = "";
	let prevEncKey: string | undefined;

	const tokens = new Map<string, string>();
	let clinicTokenA = "";
	let clinicTokenDms = "";

	before(async () => {
		prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;

		tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b603-"));
		relayVaultDir = path.join(tmpRoot, "relay-vault");
		backupDir = path.join(tmpRoot, "local-backups");

		cpPool = createControlPlanePool({
			connectionString: dbUrl,
			schemaName: cpSchema,
			maxConnections: 4,
		});
		await applyControlPlaneBaselineDdl(cpPool, { schemaName: cpSchema });
		cpService = new ControlPlaneSaasBillingService({
			repository: new PgControlPlaneRepository({
				pool: cpPool,
				ownsPool: false,
				legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
			}),
			defaultLicenseKeyId: "b603-key",
		});

		relayServer = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			controlPlaneEnabled: true,
			controlPlaneAdminSecret: CP_ADMIN_SECRET,
			saasLicensePrivateKeyPem: licenseKeys.privateKeyPem,
			controlPlaneRepository: cpService.repository,
			clinicPublicKeys: {
				[ORG_A]: nodeKeys.publicKeyPem,
			},
			offsiteVault: {
				storageDir: relayVaultDir,
			},
			silentLogs: true,
		});
		const addr = await relayServer.start();
		relayBaseUrl = `http://${addr.host}:${addr.port}`;

		await purgeFixtureOrganizations([ORG_A, ORG_DMS]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника B603",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "08:30",
					workdayEnd: "20:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 10,
				},
				workspaceFeatureFlags: {
					onboardingCompleted: true,
					defaultVisitMinutes: 40,
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал B603",
				phone: "+79991112233",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец B603", role: "owner", isActive: true },
				{ id: SYSADMIN_A, organizationId: ORG_A, fullName: "ИТ B603", role: "system_admin", isActive: true },
				{ id: DOCTOR_A, organizationId: ORG_A, fullName: "Врач B603", role: "doctor", isActive: true },
				{ id: ASSISTANT_A, organizationId: ORG_A, fullName: "Ассистент B603", role: "assistant", isActive: true },
				{ id: RECEPTION_A, organizationId: ORG_A, fullName: "Ресепшн B603", role: "receptionist", isActive: true },
				{ id: ACCOUNTANT_A, organizationId: ORG_A, fullName: "Бухгалтер B603", role: "accountant", isActive: true },
				{ id: TECH_A, organizationId: ORG_A, fullName: "Техник B603", role: "dental_technician", isActive: true },
				{ id: MARKETER_A, organizationId: ORG_A, fullName: "Маркетолог B603", role: "marketer", isActive: true },
				{ id: MANAGER_A, organizationId: ORG_A, fullName: "Управляющий B603", role: "manager", isActive: true },
				{ id: REGISTRAR_A, organizationId: ORG_A, fullName: "Регистратор B603", role: "registrar", isActive: true },
			]);
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Секретный Пациент B603",
				phone: "+79997776655",
			});
		});

		await withFixtureTenant(ORG_DMS, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_DMS, name: "ДМС B603" });
			await tx.insert(users).values({
				id: fixtureUuid(NS, 200),
				organizationId: ORG_DMS,
				fullName: "Владелец ДМС B603",
				role: "owner",
				isActive: true,
			});
			await tx.insert(insuranceContracts).values({
				id: CONTRACT_DMS,
				organizationId: ORG_DMS,
				companyName: "СОГАЗ B603",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_DMS,
				organizationId: ORG_DMS,
				fullName: "Пациент ДМС B603",
				phone: "+79990001122",
				administrativeProfile: {
					insurancePolicyNumber: "DMS-603",
					insuranceContractId: CONTRACT_DMS,
				},
			});
			await tx.insert(dmsGuaranteeLetters).values({
				id: LETTER_DMS,
				organizationId: ORG_DMS,
				patientId: PATIENT_DMS,
				contractId: CONTRACT_DMS,
				insurerKey: "sogaz",
				insurerName: "СОГАЗ B603",
				policyNumber: "DMS-603",
				letterNumber: "GL-603",
				patientFullName: "Пациент ДМС B603",
				issueDate: "2026-12-01",
				validFrom: "2026-01-01",
				validUntil: "2027-12-31",
				approvedLimitKopecks: 100_000_00,
				usedAmountKopecks: 0,
				franchisePct: 0,
				status: "active",
				programExclusions: ["", "   ", "  отбеливан  "],
			});
			await tx.insert(visits).values({
				id: VISIT_DMS,
				organizationId: ORG_DMS,
				patientId: PATIENT_DMS,
				status: "signed",
				signedAt: new Date("2026-12-10T10:00:00.000Z"),
			});
			await tx.insert(serviceCatalogItems).values([
				{ id: SVC_EX, organizationId: ORG_DMS, code: "B603-EX", title: "Проф. отбеливание", priceKopecks: 500_000 },
				{ id: SVC_OK, organizationId: ORG_DMS, code: "B603-OK", title: "Осмотр терапевта", priceKopecks: 200_000 },
			]);
			await tx.insert(treatmentItems).values([
				{
					id: TI_EX_1,
					organizationId: ORG_DMS,
					patientId: PATIENT_DMS,
					visitId: VISIT_DMS,
					serviceId: SVC_EX,
					title: "Кабинетное отбеливание",
					quantity: 1,
					priceKopecks: 500_000,
					unitPriceKopecks: 500_000,
					discountKopecks: 0,
					status: "completed",
				},
				{
					id: TI_EX_2,
					organizationId: ORG_DMS,
					patientId: PATIENT_DMS,
					visitId: VISIT_DMS,
					serviceId: SVC_EX,
					title: "Кабинетное отбеливание",
					quantity: 1,
					priceKopecks: 500_000,
					unitPriceKopecks: 500_000,
					discountKopecks: 0,
					status: "completed",
				},
				{
					id: TI_OK,
					organizationId: ORG_DMS,
					patientId: PATIENT_DMS,
					visitId: VISIT_DMS,
					serviceId: SVC_OK,
					title: "Осмотр терапевта",
					quantity: 1,
					priceKopecks: 200_000,
					unitPriceKopecks: 200_000,
					discountKopecks: 0,
					status: "completed",
				},
			]);
		});

		const staffDefs: ReadonlyArray<[string, string, string]> = [
			[OWNER_A, "owner", "Владелец B603"],
			[SYSADMIN_A, "system_admin", "ИТ B603"],
			[DOCTOR_A, "doctor", "Врач B603"],
			[ASSISTANT_A, "assistant", "Ассистент B603"],
			[RECEPTION_A, "receptionist", "Ресепшн B603"],
			[ACCOUNTANT_A, "accountant", "Бухгалтер B603"],
			[TECH_A, "dental_technician", "Техник B603"],
			[MARKETER_A, "marketer", "Маркетолог B603"],
			[MANAGER_A, "manager", "Управляющий B603"],
			[REGISTRAR_A, "registrar", "Регистратор B603"],
		];
		for (const [id, role, fullName] of staffDefs) {
			const session = await issueStaffSession({
				organizationId: ORG_A,
				user: { id, role, fullName },
			});
			tokens.set(role, session.staffToken);
		}
		const dmsOwnerSession = await issueStaffSession({
			organizationId: ORG_DMS,
			user: { id: fixtureUuid(NS, 200), role: "owner", fullName: "Владелец ДМС B603" },
		});
		tokens.set("dms_owner", dmsOwnerSession.staffToken);

		clinicTokenA = signToken({ organizationId: ORG_A }, authTokenSecret(), 3600);
		clinicTokenDms = signToken({ organizationId: ORG_DMS }, authTokenSecret(), 3600);

		invalidateStaffSessionCache();
		invalidateRoleMatrixCache();

		app = await createIdempotentTenantTestApp();
		await registerOnboardingRoutes(app);
		await registerStaffChatRoutes(app);
		await registerAiModelsSyncRoutes(app);
		await registerInsuranceAnalyticsRoutes(app);
		await app.ready();
	});

	after(async () => {
		try {
			await app?.close();
			await relayServer?.stop();
			if (cpPool) {
				await cpPool.query(`DROP SCHEMA IF EXISTS "${cpSchema}" CASCADE`);
				await cpPool.end();
			}
			await purgeFixtureOrganizations([ORG_A, ORG_DMS]);
			if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
			else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
			if (tmpRoot && fs.existsSync(tmpRoot)) {
				fs.rmSync(tmpRoot, { recursive: true, force: true });
			}
			invalidateStaffSessionCache();
			invalidateRoleMatrixCache();
		} finally {
			await endPool();
		}
	});

	function staffHeaders(role: string, withIdem = false, clinicTok = clinicTokenA): Record<string, string> {
		const token = tokens.get(role) ?? "";
		return {
			[CLINIC_TOKEN_HEADER]: clinicTok,
			[STAFF_TOKEN_HEADER]: token,
			authorization: `Bearer ${token}`,
			...(withIdem ? { "idempotency-key": generateUuidV7() } : {}),
		};
	}

	it("1. control-plane Trade-In verify/reject enforces admin auth, BigInt math, 409 double-review/paid guards, and InMemory parity", async () => {
		await cpService.registerPartner({
			partnerCode: "B603_PARTNER",
			partnerName: "ООО Партнёр B603",
			partnerInn: "7707083893",
		});

		const createdVerify = await cpService.createCheckoutOrder({
			clinicName: "ООО ТрейдИн Проверка",
			inn: "7700000016",
			contactEmail: "verify@b603.test",
			contactPhone: "+79175551234",
			planCode: "clinic",
			chairsCount: 6,
			months: 12,
			paymentMethod: "trade_in",
			referralCode: "B603_PARTNER",
			tradeInSourceCrm: "IDENT",
			tradeInProofRef: "INV-603-A",
			dpaAccepted: true,
			dpaVersion: "152fz-art6-2026.2",
		});
		assert.equal(createdVerify.tradeIn?.status, "applied");
		assert.equal(createdVerify.order.tradeInDiscountKopecks, 0);
		assert.equal(createdVerify.order.grossAmountKopecks, 9_588_000);
		assert.equal(createdVerify.order.netAmountKopecks, 9_588_000);

		const reviewUrl = `${relayBaseUrl}/api/control-plane/checkout/${createdVerify.order.id}/trade-in/review`;

		// Missing admin secret -> 403
		const noAuth = await fetch(reviewUrl, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ decision: "verify" }),
		});
		assert.equal(noAuth.status, 403);

		// Wrong admin secret -> 403
		const wrongAuth = await fetch(reviewUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": "wrong-secret-00000000",
			},
			body: JSON.stringify({ decision: "verify" }),
		});
		assert.equal(wrongAuth.status, 403);

		// Invalid body / extra property -> 400
		const badBody = await fetch(reviewUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": CP_ADMIN_SECRET,
			},
			body: JSON.stringify({ decision: "verify", discountKopecks: 999999 }),
		});
		assert.equal(badBody.status, 400);

		// Happy verify -> exact 20% BigInt discount & partner reward recalculation
		const verifyRes = await fetch(reviewUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": CP_ADMIN_SECRET,
			},
			body: JSON.stringify({ decision: "verify" }),
		});
		assert.equal(verifyRes.status, 200);
		const verifyJson: unknown = await verifyRes.json();
		const verifyData =
			typeof verifyJson === "object" && verifyJson !== null ? Reflect.get(verifyJson, "data") : null;
		const verifiedOrder =
			typeof verifyData === "object" && verifyData !== null ? Reflect.get(verifyData, "order") : null;
		const verifiedTi =
			typeof verifyData === "object" && verifyData !== null ? Reflect.get(verifyData, "tradeIn") : null;
		assert.equal(Reflect.get(verifiedTi, "status"), "verified");
		assert.equal(Reflect.get(verifiedTi, "discountKopecks"), 1_917_600);
		assert.equal(Reflect.get(verifiedOrder, "tradeInDiscountKopecks"), 1_917_600);
		assert.equal(Reflect.get(verifiedOrder, "netAmountKopecks"), 7_670_400);
		assert.equal(Reflect.get(verifiedOrder, "partnerRewardKopecks"), 1_534_080);

		// Double review -> 409 TRADE_IN_ALREADY_REVIEWED
		const repeatRes = await fetch(reviewUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": CP_ADMIN_SECRET,
			},
			body: JSON.stringify({ decision: "reject" }),
		});
		assert.equal(repeatRes.status, 409);
		assert.equal(readErrorCode(await repeatRes.json()), "TRADE_IN_ALREADY_REVIEWED");

		// Review after order paid -> 409 ORDER_INVALID_STATE
		await cpService.confirmOrderPaidAndIssueLicense(createdVerify.order.id, licenseKeys.privateKeyPem);
		const paidReviewRes = await fetch(reviewUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-control-plane-admin-secret": CP_ADMIN_SECRET,
			},
			body: JSON.stringify({ decision: "reject" }),
		});
		assert.equal(paidReviewRes.status, 409);
		assert.equal(readErrorCode(await paidReviewRes.json()), "ORDER_INVALID_STATE");

		// Reject branch on second order + non-trade-in order 404
		const createdReject = await cpService.createCheckoutOrder({
			clinicName: "ООО ТрейдИн Отказ",
			inn: "7700000016",
			contactEmail: "reject@b603.test",
			contactPhone: "+79175551235",
			planCode: "clinic",
			chairsCount: 6,
			months: 12,
			paymentMethod: "trade_in",
			referralCode: "B603_PARTNER",
			tradeInSourceCrm: "IDENT",
			tradeInProofRef: "INV-603-B",
			dpaAccepted: true,
			dpaVersion: "152fz-art6-2026.2",
		});
		const rejected = await cpService.reviewTradeInCredit(createdReject.order.id, "reject");
		assert.equal(rejected.tradeIn.status, "rejected");
		assert.equal(rejected.tradeIn.discountKopecks, 0);
		assert.equal(rejected.order.tradeInDiscountKopecks, 0);
		assert.equal(rejected.order.netAmountKopecks, 9_588_000);
		assert.equal(rejected.order.partnerRewardKopecks, 1_917_600);

		const plainOrder = await cpService.createCheckoutOrder({
			clinicName: "ООО Без ТрейдИн",
			inn: "7700000016",
			contactEmail: "plain@b603.test",
			contactPhone: "+79175551236",
			planCode: "solo",
			chairsCount: 2,
			months: 1,
			paymentMethod: "sbp",
			dpaAccepted: true,
			dpaVersion: "152fz-art6-2026.2",
		});
		await assert.rejects(
			() => cpService.reviewTradeInCredit(plainOrder.order.id, "verify"),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 404 && err.code === "TRADE_IN_NOT_FOUND",
		);
		await assert.rejects(
			() => cpService.reviewTradeInCredit("not-a-uuid", "verify"),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 404 && err.code === "ORDER_NOT_FOUND",
		);

		// InMemory parity check
		const memRepo = new InMemoryControlPlaneRepository({
			legalOperatorConfig: TEST_LEGAL_OPERATOR_CONFIG,
		});
		await memRepo.registerPartner({
			partnerCode: "MEM_P",
			partnerName: "Мем Партнёр",
			partnerInn: "7707083893",
		});
		const memOrder = await memRepo.createCheckoutOrder({
			clinicName: "ООО Мем",
			inn: "7700000016",
			contactEmail: "mem@b603.test",
			contactPhone: "+79175551237",
			planCode: "clinic",
			chairsCount: 6,
			months: 12,
			paymentMethod: "trade_in",
			referralCode: "MEM_P",
			tradeInSourceCrm: "IDENT",
			tradeInProofRef: "MEM-1",
			dpaAccepted: true,
			dpaVersion: "152fz-art6-2026.2",
		});
		const memVerified = await memRepo.reviewTradeInCredit(memOrder.order.id, "verify");
		assert.equal(memVerified.order.tradeInDiscountKopecks, 1_917_600);
		assert.equal(memVerified.order.partnerRewardKopecks, 1_534_080);
		await assert.rejects(
			() => memRepo.reviewTradeInCredit(memOrder.order.id, "reject"),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 409,
		);
	});

	it("2. offsiteDeltaPushService signs delta & snapshot with Ed25519 against CloudRelayServer, rejects wrong key/replay/RSA, and preserves Bearer fallback", async () => {
		const nodeId = "b603-ed25519-node";
		const clientId = buildOffsiteWatermarkClientId(nodeId);

		// Wrong Ed25519 key -> 401 and watermark stays untouched
		const badPush = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			offsiteBackupUrl: relayBaseUrl,
			nodePrivateKeyPem: wrongNodeKeys.privateKeyPem,
		});
		assert.equal(badPush.status, "upload_failed");
		assert.equal(badPush.uploadedBatches, 0);
		const [wmAfterFail] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ lastSyncedSeqId: syncDeviceWatermarks.lastSyncedSeqId })
				.from(syncDeviceWatermarks)
				.where(eq(syncDeviceWatermarks.clientId, clientId))
				.limit(1),
		);
		assert.equal(wmAfterFail, undefined);

		// Valid Ed25519 key without Bearer token -> synced!
		const okDelta = await pushOffsiteSyncDelta({
			organizationId: ORG_A,
			nodeId,
			offsiteBackupUrl: relayBaseUrl,
			nodePrivateKeyPem: nodeKeys.privateKeyPem,
		});
		assert.equal(okDelta.status, "synced", okDelta.error);
		assert.equal(okDelta.transport, "cloud_relay_http");
		assert.ok(okDelta.uploadedBatches >= 1);

		const okSnap = await pushOffsiteEncryptedSnapshot({
			organizationId: ORG_A,
			nodeId,
			offsiteBackupUrl: relayBaseUrl,
			nodePrivateKeyPem: nodeKeys.privateKeyPem,
			backupDir,
		});
		assert.equal(okSnap.status, "uploaded", okSnap.error);
		assert.equal(okSnap.transport, "cloud_relay_http");

		// Replay exact same signed nonce -> 401 OFFSITE_VAULT_UNAUTHORIZED
		const fakeBody = Buffer.from("DENTEDL1replaytest", "ascii");
		const fakeSha = "0".repeat(64);
		const idem = randomUUID();
		const replayHeaders = buildOffsiteNodeSignatureHeaders({
			organizationId: ORG_A,
			artifactKind: "delta",
			sha256: fakeSha,
			idempotencyKey: idem,
			privateKeyPem: nodeKeys.privateKeyPem,
			nonce: "replay-nonce-b603-01",
		});
		const firstAttempt = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				...replayHeaders,
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": fakeSha,
				"idempotency-key": idem,
			},
			body: fakeBody,
		});
		assert.equal(firstAttempt.status, 400); // sig passed, nonce consumed, sha/magic failed
		const secondAttempt = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				...replayHeaders,
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": fakeSha,
				"idempotency-key": idem,
			},
			body: fakeBody,
		});
		assert.equal(secondAttempt.status, 401);

		// Non-Ed25519 RSA key rejected fail-closed
		const rsaPair = generateKeyPairSync("rsa", {
			modulusLength: 2048,
			privateKeyEncoding: { type: "pkcs8", format: "pem" },
			publicKeyEncoding: { type: "spki", format: "pem" },
		});
		assert.throws(
			() =>
				buildOffsiteNodeSignatureHeaders({
					organizationId: ORG_A,
					artifactKind: "delta",
					sha256: fakeSha,
					idempotencyKey: idem,
					privateKeyPem: String(rsaPair.privateKey),
				}),
			/OFFSITE_NODE_SIGNING_KEY_MUST_BE_ED25519/,
		);

		// Target resolution: Bearer mode does NOT get hijacked by CLOUD_RELAY_PRIVATE_KEY_PEM; fallback activates when token absent
		const bearerTarget = resolveOffsiteBackupTarget({
			env: {
				DENTE_OFFSITE_BACKUP_URL: relayBaseUrl,
				DENTE_OFFSITE_BACKUP_TOKEN: "dedicated-bearer-token-123456",
				CLOUD_RELAY_PRIVATE_KEY_PEM: nodeKeys.privateKeyPem,
			},
		});
		assert.equal(bearerTarget.kind, "cloud_relay_http");
		if (bearerTarget.kind === "cloud_relay_http") {
			assert.equal(bearerTarget.authToken, "dedicated-bearer-token-123456");
			assert.equal(bearerTarget.nodePrivateKeyPem, undefined);
		}
		const keyFallbackTarget = resolveOffsiteBackupTarget({
			env: {
				DENTE_OFFSITE_BACKUP_URL: relayBaseUrl,
				CLOUD_RELAY_PRIVATE_KEY_PEM: nodeKeys.privateKeyPem,
			},
		});
		assert.equal(keyFallbackTarget.kind, "cloud_relay_http");
		if (keyFallbackTarget.kind === "cloud_relay_http") {
			assert.equal(keyFallbackTarget.nodePrivateKeyPem, nodeKeys.privateKeyPem.trim());
		}

		// Empty / malformed signature -> 401
		const emptySigRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				"x-dente-node-signature": "invalid-sig",
				"x-dente-node-timestamp": String(Date.now()),
				"x-dente-node-nonce": "bad-sig-nonce-b603",
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": fakeSha,
				"idempotency-key": randomUUID(),
			},
			body: fakeBody,
		});
		assert.equal(emptySigRes.status, 401);

		// Foreign orgId signed with ORG_A's key -> 401 (no cross-tenant vault write)
		const crossOrgIdem = randomUUID();
		const crossOrgHeaders = buildOffsiteNodeSignatureHeaders({
			organizationId: ORG_DMS,
			artifactKind: "delta",
			sha256: fakeSha,
			idempotencyKey: crossOrgIdem,
			privateKeyPem: nodeKeys.privateKeyPem,
			nonce: "cross-org-nonce-b603",
		});
		const crossOrgRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				...crossOrgHeaders,
				"x-dente-clinic-id": ORG_DMS,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": fakeSha,
				"idempotency-key": crossOrgIdem,
			},
			body: fakeBody,
		});
		assert.equal(crossOrgRes.status, 401);

		// Missing idempotency-key -> 400
		const missingIdemRes = await fetch(`${relayBaseUrl}/api/offsite-vault/ingest`, {
			method: "POST",
			headers: {
				...replayHeaders,
				"x-dente-clinic-id": ORG_A,
				"x-dente-artifact-kind": "delta",
				"x-dente-payload-sha256": fakeSha,
			},
			body: fakeBody,
		});
		assert.equal(missingIdemRes.status, 400);
	});

	it("3. GET /api/onboarding/status redacts phone and schedule under bare pre-PIN clinic_token", async () => {
		const bareRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA },
		});
		assert.equal(bareRes.statusCode, 200, bareRes.body);
		const bareBody = bareRes.json() as Record<string, unknown>;
		assert.equal("phone" in bareBody, false);
		assert.equal(bareBody.schedule, null);
		assert.equal(bareBody.completed, true);
		assert.equal(bareBody.clinicName, "Филиал B603");
		assert.equal(bareBody.timezone, "Europe/Samara");
		assert.equal(bareBody.defaultVisitMinutes, 40);

		const staffRes = await app.inject({
			method: "GET",
			url: "/api/onboarding/status",
			headers: staffHeaders("owner"),
		});
		assert.equal(staffRes.statusCode, 200, staffRes.body);
		const staffBody = staffRes.json() as Record<string, unknown>;
		assert.equal(staffBody.phone, "+79991112233");
		assert.deepEqual(staffBody.schedule, {
			workdayStart: "08:30",
			workdayEnd: "20:00",
			workingDays: [1, 2, 3, 4, 5],
			appointmentBufferMinutes: 10,
		});
	});

	it("4. intercomRoutes blocks read-only roles and marketer from doctor_sos, while preserving doctor/assistant/receptionist", async () => {
		for (const deniedRole of ["accountant", "dental_technician"]) {
			const sosRes = await app.inject({
				method: "POST",
				url: "/api/staff-chat/intercom-ping",
				headers: staffHeaders(deniedRole, true),
				payload: { presetKey: "call_assistant", targetAudience: "doctor_sos", cabinetNumber: "1" },
			});
			assert.equal(sosRes.statusCode, 403, `${deniedRole} must get 403 on doctor_sos: ${sosRes.body}`);
		}

		// Marketer has communications.write, still must be denied clinical doctor_sos
		const marketerSosRes = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ping",
			headers: staffHeaders("marketer", true),
			payload: { presetKey: "call_assistant", targetAudience: "doctor_sos", cabinetNumber: "1" },
		});
		assert.equal(marketerSosRes.statusCode, 403, marketerSosRes.body);

		// Doctor, assistant, receptionist succeed on doctor_sos with urgency=critical
		let lastMessageId = "";
		for (const allowedRole of ["doctor", "assistant", "receptionist"]) {
			const okRes = await app.inject({
				method: "POST",
				url: "/api/staff-chat/intercom-ping",
				headers: staffHeaders(allowedRole, true),
				payload: { presetKey: "call_assistant", targetAudience: "doctor_sos", cabinetNumber: "3" },
			});
			assert.equal(okRes.statusCode, 201, `${allowedRole} expected 201: ${okRes.body}`);
			const parsed = okRes.json() as { channelSlug: string; message: { id: string; urgency: string } };
			assert.equal(parsed.channelSlug, "general");
			assert.equal(parsed.message.urgency, "critical");
			lastMessageId = parsed.message.id;
		}

		// Read-only accountant cannot forge intercom-ack; assistant can
		const accAck = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ack",
			headers: staffHeaders("accountant", true),
			payload: { messageId: lastMessageId, ackType: "on_my_way" },
		});
		assert.equal(accAck.statusCode, 403, accAck.body);

		const asstAck = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ack",
			headers: staffHeaders("assistant", true),
			payload: { messageId: lastMessageId, ackType: "on_my_way" },
		});
		assert.equal(asstAck.statusCode, 200, asstAck.body);

		// Revoking write perms on doctor via roleMatrixOverrides -> 403
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						onboardingCompleted: true,
						defaultVisitMinutes: 40,
						roleMatrixOverrides: {
							doctor: {
								"communications.write": false,
								"clinical.write": false,
								"inventory.write": false,
							},
						},
					},
				})
				.where(eq(organizations.id, ORG_A)),
		);
		invalidateRoleMatrixCache(ORG_A);
		try {
			const revokedDocRes = await app.inject({
				method: "POST",
				url: "/api/staff-chat/intercom-ping",
				headers: staffHeaders("doctor", true),
				payload: { presetKey: "call_assistant", targetAudience: "doctor_sos", cabinetNumber: "3" },
			});
			assert.equal(revokedDocRes.statusCode, 403, revokedDocRes.body);
		} finally {
			await withTenantWriteCtx(ORG_A, (tx) =>
				tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							onboardingCompleted: true,
							defaultVisitMinutes: 40,
						},
					})
					.where(eq(organizations.id, ORG_A)),
			);
			invalidateRoleMatrixCache(ORG_A);
		}

		// Foreign patientId on intercom-ping -> 404 (no cross-tenant patient attach)
		const foreignPatientSos = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ping",
			headers: staffHeaders("doctor", true),
			payload: {
				presetKey: "call_assistant",
				targetAudience: "doctor_sos",
				cabinetNumber: "2",
				patientId: PATIENT_DMS,
			},
		});
		assert.equal(foreignPatientSos.statusCode, 404, foreignPatientSos.body);

		// Verify marketer left 0 persisted messages
		const msgs = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ senderUserId: staffChatMessages.senderUserId })
				.from(staffChatMessages)
				.where(eq(staffChatMessages.organizationId, ORG_A)),
		);
		assert.equal(msgs.some((m) => m.senderUserId === MARKETER_A), false);
	});

	it("5. aiModelsSyncRoutes locks BOTH /sync and /network-online behind SSOT system.secrets.write + roleMatrixOverrides", async () => {
		for (const deniedRole of ["doctor", "registrar"]) {
			for (const url of ["/api/ai/models/sync", "/api/ai/models/network-online"]) {
				const res = await app.inject({
					method: "POST",
					url,
					headers: staffHeaders(deniedRole, true),
					payload: {},
				});
				assert.equal(res.statusCode, 403, `${deniedRole} on ${url} must get 403: ${res.body}`);
			}
		}

		// Explicit roleMatrixOverrides revocation on system_admin -> 403 on BOTH endpoints
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						onboardingCompleted: true,
						defaultVisitMinutes: 40,
						roleMatrixOverrides: {
							system_admin: { "system.secrets.write": false },
							manager: { "system.secrets.write": true },
						},
					},
				})
				.where(eq(organizations.id, ORG_A)),
		);
		invalidateRoleMatrixCache(ORG_A);
		try {
			for (const url of ["/api/ai/models/sync", "/api/ai/models/network-online"]) {
				const deniedSys = await app.inject({
					method: "POST",
					url,
					headers: staffHeaders("system_admin", true),
					payload: {},
				});
				assert.equal(deniedSys.statusCode, 403, `Revoked system_admin on ${url}: ${deniedSys.body}`);
			}
			const grantedManager = await app.inject({
				method: "POST",
				url: "/api/ai/models/sync",
				headers: staffHeaders("manager", true),
				payload: { force: false, trigger: "manual" },
			});
			assert.notEqual(grantedManager.statusCode, 403, `Granted manager expected auth pass: ${grantedManager.body}`);
			assert.notEqual(grantedManager.statusCode, 401);
		} finally {
			await withTenantWriteCtx(ORG_A, (tx) =>
				tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							onboardingCompleted: true,
							defaultVisitMinutes: 40,
						},
					})
					.where(eq(organizations.id, ORG_A)),
			);
			invalidateRoleMatrixCache(ORG_A);
		}

		for (const allowedRole of ["owner", "system_admin"]) {
			for (const url of ["/api/ai/models/sync", "/api/ai/models/network-online"]) {
				const res = await app.inject({
					method: "POST",
					url,
					headers: staffHeaders(allowedRole, true),
					payload: {},
				});
				assert.notEqual(res.statusCode, 403, `${allowedRole} on ${url} must pass RBAC: ${res.body}`);
				assert.notEqual(res.statusCode, 401, `${allowedRole} on ${url} must pass auth: ${res.body}`);
			}
		}
	});

	it("6. insuranceAnalyticsHandlers ignores empty exclusions and accurately memoizes trimmed substring exclusions", async () => {
		const res = await app.inject({
			method: "GET",
			url: `/api/insurance/registry?insurerKey=sogaz&contractId=${CONTRACT_DMS}&periodStart=2026-12-01&periodEnd=2026-12-31`,
			headers: staffHeaders("dms_owner", false, clinicTokenDms),
		});
		assert.equal(res.statusCode, 200, res.body);
		const body = res.json() as {
			serviceRecords: Array<{ id: string; isExcluded: boolean; dmsCoveredKopecks: number; patientPaidKopecks: number }>;
		};
		const byId = new Map(body.serviceRecords.map((r) => [r.id, r]));
		assert.equal(byId.get(TI_EX_1)?.isExcluded, true);
		assert.equal(byId.get(TI_EX_1)?.patientPaidKopecks, 500_000);
		assert.equal(byId.get(TI_EX_2)?.isExcluded, true);
		assert.equal(byId.get(TI_EX_2)?.patientPaidKopecks, 500_000);
		assert.equal(byId.get(TI_OK)?.isExcluded, false);
		assert.equal(byId.get(TI_OK)?.dmsCoveredKopecks, 200_000);
		assert.equal(byId.get(TI_OK)?.patientPaidKopecks, 0);
	});
});
