import assert from "node:assert";
import { afterEach, describe, test } from "node:test";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import {
	configuredClinicalAccessSecret,
	configuredClinicalMutationSecret,
	configuredSuperadminSecret,
	denteAdminSecretHeader,
	isDemoShowcaseMode,
	namedDevelopmentModeActive,
	requireAuthTokenSecret,
	requireClinicalMutationAccess,
	requireClinicalReadAccess,
	requireNonDoctorAccess,
	requireSuperadmin,
	resolveOrganizationId,
	unguardedBypassAllowed,
} from "../accessGuard.js";
import { signToken } from "../utils/cryptoHelper.js";

type TestHeaders = Record<string, string | string[] | undefined>;

async function runGuard(
	headers: TestHeaders,
	guard: (request: FastifyRequest, reply: FastifyReply) => Promise<boolean>,
	rawHeaderOverrides?: TestHeaders,
): Promise<{ result: boolean; statusCode: number | null; body: unknown }> {
	const app = Fastify();
	let result = false;
	app.get("/probe", async (request, reply) => {
		if (rawHeaderOverrides) {
			for (const [key, value] of Object.entries(rawHeaderOverrides)) {
				request.headers[key] = value;
			}
		}
		result = await guard(request, reply);
		if (!reply.sent) {
			return reply.code(204).send();
		}
	});
	const cleanHeaders: Record<string, string | string[]> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (value !== undefined) cleanHeaders[key] = value;
	}
	try {
		const response = await app.inject({
			method: "GET",
			url: "/probe",
			headers: cleanHeaders,
		});
		if (response.statusCode === 204) {
			return { result, statusCode: null, body: undefined };
		}
		return {
			result,
			statusCode: response.statusCode,
			body: response.body ? response.json() : undefined,
		};
	} finally {
		await app.close();
	}
}

async function runResolveOrg(headers: TestHeaders): Promise<string | null> {
	const app = Fastify();
	let orgId: string | null = null;
	app.get("/probe", async (request, reply) => {
		orgId = await resolveOrganizationId(request);
		return reply.code(204).send();
	});
	const cleanHeaders: Record<string, string | string[]> = {};
	for (const [key, value] of Object.entries(headers)) {
		if (value !== undefined) cleanHeaders[key] = value;
	}
	try {
		await app.inject({ method: "GET", url: "/probe", headers: cleanHeaders });
		return orgId;
	} finally {
		await app.close();
	}
}

describe("accessGuard", () => {
	const MOCK_SECRET =
		process.env.TEST_ADMIN_SECRET || `mock-admin-secret-${Date.now()}`;
	const WRONG_SECRET =
		process.env.TEST_WRONG_SECRET || `wrong-admin-secret-${Date.now()}`;

	const originalEnv = { ...process.env };

	afterEach(() => {
		process.env = { ...originalEnv };
	});

	describe("configuredClinicalAccessSecret", () => {
		test("returns trimmed secret when set", () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "  my-secret  ";
			assert.strictEqual(configuredClinicalAccessSecret(), "my-secret");
		});

		test("returns null when not set", () => {
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			assert.strictEqual(configuredClinicalAccessSecret(), null);
		});

		test("returns null when empty", () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "   ";
			assert.strictEqual(configuredClinicalAccessSecret(), null);
		});
	});

	describe("configuredClinicalMutationSecret", () => {
		test("returns trimmed secret when set", () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "  my-secret  ";
			assert.strictEqual(configuredClinicalMutationSecret(), "my-secret");
		});

		test("returns null when not set", () => {
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			assert.strictEqual(configuredClinicalMutationSecret(), null);
		});

		test("returns null when empty", () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "   ";
			assert.strictEqual(configuredClinicalMutationSecret(), null);
		});
	});

	describe("requireClinicalMutationAccess", () => {
		test("missing admin secret and guarded -> 503", async () => {
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;

			const res = await runGuard({}, requireClinicalMutationAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 503);
			assert.deepStrictEqual(res.body, {
				error: "ClinicalAdminSecretMissing",
				message:
					"На сервере не задан секрет администратора клиники для изменения защищенных данных.",
				protectedArea: "clinical mutation",
			});
		});

		test("missing admin secret, but unguarded allowed in test -> true", async () => {
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";

			const res = await runGuard({}, requireClinicalMutationAccess);
			assert.strictEqual(res.result, true);
			assert.strictEqual(res.statusCode, null);
		});

		test("missing admin secret, unguarded allowed but env is production -> 503", async () => {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";

			const res = await runGuard({}, requireClinicalMutationAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 503);
		});

		test("secret configured, missing header -> 403", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const res = await runGuard({}, requireClinicalMutationAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 403);
			assert.deepStrictEqual(res.body, {
				error: "ClinicalAdminSecretRequired",
				message:
					"Нужен действующий секрет администратора клиники для изменения защищенных данных.",
				protectedArea: "clinical mutation",
			});
		});

		test("secret configured, incorrect header -> 403", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const res = await runGuard(
				{ [denteAdminSecretHeader]: WRONG_SECRET },
				requireClinicalMutationAccess,
			);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 403);
		});

		test("secret configured, correct header -> true", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const res = await runGuard(
				{ [denteAdminSecretHeader]: MOCK_SECRET },
				requireClinicalMutationAccess,
			);
			assert.strictEqual(res.result, true);
			assert.strictEqual(res.statusCode, null);
		});

		test("secret configured with spaces, correct header -> true", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = ` ${MOCK_SECRET} `;
			const res = await runGuard(
				{ [denteAdminSecretHeader]: MOCK_SECRET },
				requireClinicalMutationAccess,
			);
			assert.strictEqual(res.result, true);
		});

		test("secret configured, array header -> true (and comma-joined HTTP header -> 403)", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const arrayRes = await runGuard(
				{},
				requireClinicalMutationAccess,
				{ [denteAdminSecretHeader]: [MOCK_SECRET, "other"] },
			);
			assert.strictEqual(arrayRes.result, true);
			assert.strictEqual(arrayRes.statusCode, null);

			const joinedRes = await runGuard(
				{ [denteAdminSecretHeader]: [MOCK_SECRET, "other"] },
				requireClinicalMutationAccess,
			);
			assert.strictEqual(joinedRes.result, false);
			assert.strictEqual(joinedRes.statusCode, 403);
		});
	});

	describe("requireClinicalReadAccess", () => {
		test("missing admin secret and guarded -> 503", async () => {
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;

			const res = await runGuard({}, requireClinicalReadAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 503);
			assert.deepStrictEqual(res.body, {
				error: "ClinicalReadSecretMissing",
				message:
					"На сервере не задан секрет администратора клиники для просмотра защищенных данных.",
				protectedArea: "clinical read",
			});
		});

		test("missing admin secret, but unguarded allowed in test -> true", async () => {
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

			const res = await runGuard({}, requireClinicalReadAccess);
			assert.strictEqual(res.result, true);
			assert.strictEqual(res.statusCode, null);
		});

		test("missing admin secret, unguarded allowed but env is production -> 503", async () => {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

			const res = await runGuard({}, requireClinicalReadAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 503);
		});

		test("secret configured, missing header -> 403", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET =
				process.env.TEST_SECRET || `test-secret-${Date.now()}`;
			const res = await runGuard({}, requireClinicalReadAccess);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 403);
			assert.deepStrictEqual(res.body, {
				error: "ClinicalReadSecretRequired",
				message:
					"Нужен действующий секрет администратора клиники для просмотра защищенных данных.",
				protectedArea: "clinical read",
			});
		});

		test("secret configured, incorrect header -> 403", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const res = await runGuard(
				{ [denteAdminSecretHeader]: WRONG_SECRET },
				requireClinicalReadAccess,
			);
			assert.strictEqual(res.result, false);
			assert.strictEqual(res.statusCode, 403);
		});

		test("secret configured, correct header -> true", async () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const res = await runGuard(
				{ [denteAdminSecretHeader]: MOCK_SECRET },
				requireClinicalReadAccess,
			);
			assert.strictEqual(res.result, true);
			assert.strictEqual(res.statusCode, null);
		});
	});

	describe("режим обхода определяется по имени, а не по «не production»", () => {
		async function gateDecisionsFor(nodeEnv: string | undefined) {
			if (nodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = nodeEnv;
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

			const mutationRes = await runGuard({}, requireClinicalMutationAccess);
			const readRes = await runGuard({}, requireClinicalReadAccess);
			const codes: number[] = [];
			if (mutationRes.statusCode !== null) codes.push(mutationRes.statusCode);
			if (readRes.statusCode !== null) codes.push(readRes.statusCode);
			return { mutation: mutationRes.result, read: readRes.result, codes };
		}

		test("незаданный NODE_ENV не даёт обхода даже с выставленными флагами", async () => {
			const decisions = await gateDecisionsFor(undefined);

			assert.strictEqual(
				decisions.mutation,
				false,
				"ДЕФЕКТ: пустое окружение разрешило изменение защищённых данных без секрета администратора",
			);
			assert.strictEqual(
				decisions.read,
				false,
				"ДЕФЕКТ: пустое окружение разрешило чтение защищённых данных без секрета администратора",
			);
			assert.deepStrictEqual(decisions.codes, [503, 503]);
		});

		test("пустая строка в NODE_ENV не является режимом разработки", async () => {
			const decisions = await gateDecisionsFor("");

			assert.strictEqual(decisions.mutation, false);
			assert.strictEqual(decisions.read, false);
			assert.deepStrictEqual(decisions.codes, [503, 503]);
		});

		test("незнакомое имя режима не разрешает обход", async () => {
			for (const mode of [
				"staging",
				"prod",
				"qa",
				"developement",
				"PRODUCTION",
			]) {
				const decisions = await gateDecisionsFor(mode);

				assert.strictEqual(
					decisions.mutation,
					false,
					`режим ${mode} разрешил изменение защищённых данных`,
				);
				assert.strictEqual(
					decisions.read,
					false,
					`режим ${mode} разрешил чтение защищённых данных`,
				);
			}
		});

		test("названный режим разработки плюс флаг даёт обход", async () => {
			for (const mode of ["development", "test"]) {
				const decisions = await gateDecisionsFor(mode);

				assert.strictEqual(
					decisions.mutation,
					true,
					`режим ${mode} должен разрешать обход при флаге`,
				);
				assert.strictEqual(
					decisions.read,
					true,
					`режим ${mode} должен разрешать обход при флаге`,
				);
				assert.deepStrictEqual(
					decisions.codes,
					[],
					`режим ${mode}: ответ клиенту отправлять не нужно`,
				);
			}
		});

		test("флаг чтения не открывает запись", async () => {
			process.env.NODE_ENV = "development";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "1";

			const readRes = await runGuard({}, requireClinicalReadAccess);
			const mutationRes = await runGuard({}, requireClinicalMutationAccess);

			assert.strictEqual(readRes.result, true);
			assert.strictEqual(
				mutationRes.result,
				false,
				"флаг чтения не должен открывать изменение защищённых данных",
			);
			assert.strictEqual(mutationRes.statusCode, 503);
		});
	});

	describe("unguardedBypassAllowed — предикат обхода сам по себе", () => {
		const PROBE_FLAG = "DENTE_TEST_PROBE_ALLOW_UNGUARDED";

		function bypassWith(nodeEnv: string | undefined) {
			if (nodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = nodeEnv;
			process.env[PROBE_FLAG] = "1";
			return unguardedBypassAllowed(PROBE_FLAG);
		}

		test("пустое окружение плюс флаг обхода НЕ даёт", () => {
			assert.strictEqual(
				bypassWith(undefined),
				false,
				"ДЕФЕКТ: незаданный NODE_ENV сработал как режим разработки и разрешил обход",
			);
			delete process.env.NODE_ENV;
			assert.strictEqual(namedDevelopmentModeActive(), false);
		});

		test("названный режим разработки плюс флаг даёт обход", () => {
			for (const mode of ["development", "test"]) {
				assert.strictEqual(
					bypassWith(mode),
					true,
					`режим ${mode} должен разрешать обход при флаге`,
				);
				assert.strictEqual(
					namedDevelopmentModeActive(),
					true,
					`режим ${mode} — названный режим разработки`,
				);
			}
		});

		test("production плюс флаг обхода не даёт", () => {
			assert.strictEqual(bypassWith("production"), false);
			assert.strictEqual(namedDevelopmentModeActive(), false);
		});

		test("неизвестное имя флага закрывает доступ, а не открывает", () => {
			process.env.NODE_ENV = "development";
			assert.strictEqual(
				unguardedBypassAllowed("DENTE_TEST_FLAG_KOTOROGO_NET"),
				false,
			);
		});

		test("значение флага, отличное от «1», обхода не даёт", () => {
			process.env.NODE_ENV = "development";
			for (const value of ["0", "true", "yes", "", " 1 "]) {
				process.env[PROBE_FLAG] = value;
				assert.strictEqual(
					unguardedBypassAllowed(PROBE_FLAG),
					false,
					`значение «${value}» не должно включать обход`,
				);
			}
		});
	});

	describe("isDemoShowcaseMode and demo token gating", () => {
		test("isDemoShowcaseMode requires development/test AND explicit demo flag", () => {
			process.env.NODE_ENV = "production";
			process.env.DENTE_DEMO_MODE = "1";
			process.env.DENTE_DEMO_SHOWCASE = "true";
			process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
			assert.strictEqual(isDemoShowcaseMode(), false);

			process.env.NODE_ENV = "development";
			delete process.env.DENTE_DEMO_MODE;
			delete process.env.DENTE_DEMO_SHOWCASE;
			delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			assert.strictEqual(isDemoShowcaseMode(), false);

			process.env.DENTE_DEMO_MODE = "1";
			assert.strictEqual(isDemoShowcaseMode(), true);

			delete process.env.DENTE_DEMO_MODE;
			process.env.DENTE_DEMO_SHOWCASE = "true";
			assert.strictEqual(isDemoShowcaseMode(), true);
		});

		test("demo showcase clinic/staff tokens allow clinical access only when demo showcase is active", async () => {
			process.env.NODE_ENV = "test";
			process.env.DENTE_DEMO_SHOWCASE = "true";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;

			const demoClinic = await runGuard(
				{ "x-dente-clinic-token": "demo-showcase-token-org1" },
				requireClinicalMutationAccess,
			);
			const demoStaff = await runGuard(
				{ "x-dente-staff-token": "demo-showcase-staff-token-owner" },
				requireClinicalReadAccess,
			);
			const unrelated = await runGuard(
				{ "x-dente-clinic-token": "real-invalid-token" },
				requireClinicalMutationAccess,
			);

			assert.strictEqual(demoClinic.result, true);
			assert.strictEqual(demoStaff.result, true);
			assert.strictEqual(unrelated.result, false);
			assert.strictEqual(unrelated.statusCode, 503);
		});
	});

	describe("Signed token identity, requireSuperadmin, and requireNonDoctorAccess", () => {
		test("requireClinicalMutationAccess and requireClinicalReadAccess accept verified clinic+staff tokens without admin secret", async () => {
			process.env.NODE_ENV = "test";
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
			const secret = requireAuthTokenSecret();
			const orgId = "11111111-1111-4111-8111-111111111111";
			const clinicToken = signToken({ organizationId: orgId, role: "owner" }, secret);
			const staffToken = signToken({ organizationId: orgId, userId: "user-1", role: "doctor" }, secret);
			const bothHeaders: TestHeaders = {
				"x-dente-clinic-token": clinicToken,
				"x-dente-staff-token": staffToken,
			};

			assert.strictEqual((await runGuard(bothHeaders, requireClinicalMutationAccess)).result, true);
			assert.strictEqual((await runGuard(bothHeaders, requireClinicalReadAccess)).result, true);
			assert.strictEqual(await runResolveOrg(bothHeaders), orgId);

			assert.strictEqual(await runResolveOrg({}), null);

			const clinicNoRoleToken = signToken({ organizationId: orgId }, secret);
			const missingRoleRes = await runGuard(
				{ "x-dente-clinic-token": clinicNoRoleToken },
				requireClinicalMutationAccess,
			);
			assert.strictEqual(missingRoleRes.result, false);
		});

		test("configuredSuperadminSecret uses DENTE_SUPERADMIN_SECRET only and never falls back to clinical secret", () => {
			process.env.DENTE_CLINICAL_ADMIN_SECRET = "clin-sec";
			delete process.env.DENTE_SUPERADMIN_SECRET;
			assert.strictEqual(configuredSuperadminSecret(), null);

			process.env.DENTE_SUPERADMIN_SECRET = "  super-sec  ";
			assert.strictEqual(configuredSuperadminSecret(), "super-sec");
		});

		test("requireSuperadmin enforces secret headers, superadmin/owner roles, 503/403 separation, and dev bypass", async () => {
			process.env.NODE_ENV = "test";
			process.env.DENTE_SUPERADMIN_SECRET = "super-secret-xyz";
			delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;

			const okHeader = await runGuard(
				{ "x-dente-superadmin-secret": "super-secret-xyz" },
				requireSuperadmin,
			);
			assert.strictEqual(okHeader.result, true);

			const badHeader = await runGuard(
				{ "x-dente-superadmin-secret": "wrong" },
				requireSuperadmin,
			);
			assert.strictEqual(badHeader.result, false);
			assert.strictEqual(badHeader.statusCode, 403);

			const authSecret = requireAuthTokenSecret();
			const orgId = "11111111-1111-4111-8111-111111111111";
			const ownerHeaders: TestHeaders = {
				"x-dente-clinic-token": signToken({ organizationId: orgId }, authSecret),
				"x-dente-staff-token": signToken({ organizationId: orgId, userId: "u1", role: "owner" }, authSecret),
			};
			// Explicit DENTE_SUPERADMIN_SECRET set -> clinic owner is NOT superadmin
			const ownerWithSecret = await runGuard(ownerHeaders, requireSuperadmin);
			assert.strictEqual(ownerWithSecret.result, false);
			assert.strictEqual(ownerWithSecret.statusCode, 403);

			// Without explicit DENTE_SUPERADMIN_SECRET -> clinic owner STILL gets 403 (escalation closed)
			delete process.env.DENTE_SUPERADMIN_SECRET;
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const ownerWithoutSuperSecret = await runGuard(ownerHeaders, requireSuperadmin);
			assert.strictEqual(ownerWithoutSuperSecret.result, false);
			assert.strictEqual(ownerWithoutSuperSecret.statusCode, 403);

			// Explicit superadmin role passes without secret header
			const superadminHeaders: TestHeaders = {
				"x-dente-clinic-token": signToken({ organizationId: orgId }, authSecret),
				"x-dente-staff-token": signToken({ organizationId: orgId, userId: "u-sa", role: "superadmin" }, authSecret),
			};
			assert.strictEqual((await runGuard(superadminHeaders, requireSuperadmin)).result, true);

			// Missing secrets & unguarded off -> 503; unguarded on in test -> true
			delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			const missingSecret = await runGuard({}, requireSuperadmin);
			assert.strictEqual(missingSecret.result, false);
			assert.strictEqual(missingSecret.statusCode, 503);

			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "1";
			assert.strictEqual((await runGuard({}, requireSuperadmin)).result, true);
		});

		test("requireNonDoctorAccess blocks role doctor with 403 DoctorsNotAllowed and delegates non-doctors", async () => {
			process.env.NODE_ENV = "test";
			process.env.DENTE_CLINICAL_ADMIN_SECRET = MOCK_SECRET;
			const secret = requireAuthTokenSecret();
			const orgId = "11111111-1111-4111-8111-111111111111";

			const doctorRes = await runGuard(
				{
					"x-dente-clinic-token": signToken({ organizationId: orgId }, secret),
					"x-dente-staff-token": signToken({ organizationId: orgId, userId: "d1", role: "doctor" }, secret),
				},
				(req, reply) => requireNonDoctorAccess(req, reply, "billing"),
			);
			assert.strictEqual(doctorRes.result, false);
			assert.strictEqual(doctorRes.statusCode, 403);

			const adminRes = await runGuard(
				{
					"x-dente-clinic-token": signToken({ organizationId: orgId }, secret),
					"x-dente-staff-token": signToken({ organizationId: orgId, userId: "a1", role: "administrator" }, secret),
				},
				(req, reply) => requireNonDoctorAccess(req, reply, "billing"),
			);
			assert.strictEqual(adminRes.result, true);
		});
	});
});
