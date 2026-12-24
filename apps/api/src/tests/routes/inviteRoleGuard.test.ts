import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { withTenantWriteCtx } from "../../db/rls.js";
import { organizations, users } from "../../db/schema.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ПРИГЛАШЕНИЕ СОТРУДНИКА МОГЛО ВЫДАТЬ ПРАВА ВЛАДЕЛЬЦА.
 *
 * Два дефекта в одном маршруте `/api/auth/invites/create`.
 *
 * 1. Роль из тела запроса ложилась в `user_invitations.role` БЕЗ ПРОВЕРКИ, а
 *    `/api/auth/invites/accept` переносит её в `users.role` тоже без проверки.
 *    Экран настроек отправлял `admin` — роли с таким написанием в
 *    `staffRoleSchema` нет вовсе (owner, doctor, administrator, assistant,
 *    manager). Дальше `getFilteredAppViews` на незнакомой роли доходит до ветки
 *    «вернуть все разделы»: приглашённый администратор получал 14 разделов
 *    вместо 9, то есть фактически права владельца. Экранную часть починили
 *    отдельно, но проверка обязана стоять на сервере: клиент — не место для
 *    проверки прав.
 *
 * 2. Право приглашать проверялось как `role !== 'owner' && role !== 'admin'` —
 *    по тому же несуществующему написанию. Настоящий `administrator` получал
 *    403, и приглашать сотрудников мог только владелец.
 *
 * ПОЧЕМУ БЕЗ БАЗЫ. Оба отказа происходят ДО единственной записи в базу, поэтому
 * ни организация, ни пользователь здесь не нужны, и тест ничего за собой не
 * убирает. Ключевая проверка построена так, что доказывает оба исправления
 * разом: администратор с НЕВЕРНОЙ ролью обязан получить 400 (значит, мимо
 * проверки прав он прошёл), а не 403.
 */
const ORG_ID = fixtureUuid("inviteRoleGuard-org", 1);
const ROLE_USERS = [
	{ role: "owner", id: fixtureUuid("inviteRoleGuard-user", 1), fullName: "Владелец Тест" },
	{ role: "administrator", id: fixtureUuid("inviteRoleGuard-user", 2), fullName: "Администратор Тест" },
	{ role: "admin", id: fixtureUuid("inviteRoleGuard-user", 3), fullName: "Легаси Админ Тест" },
	{ role: "manager", id: fixtureUuid("inviteRoleGuard-user", 4), fullName: "Управляющий Тест" },
	{ role: "doctor", id: fixtureUuid("inviteRoleGuard-user", 5), fullName: "Врач Тест" },
] as const;

describe("приглашение сотрудника: роль проверяется на сервере", () => {
	let app: FastifyInstance;
	const tokensByRole = new Map<string, string>();

	function tokenFor(role: string): string {
		const token = tokensByRole.get(role);
		if (!token) {
			throw new Error(`Missing issued session token for role: ${role}`);
		}
		return token;
	}

	async function createInvite(
		role: string,
		inviterRole: string,
		email = "novyj.sotrudnik@example.com",
	) {
		return app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": tokenFor(inviterRole) },
			payload: { email, role },
		});
	}

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Тест Приглашений",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values(
					ROLE_USERS.map((u) => ({
						id: u.id,
						organizationId: ORG_ID,
						fullName: u.fullName,
						role: u.role,
						isActive: true,
					})),
				)
				.onConflictDoNothing();
			for (const u of ROLE_USERS) {
				const issued = await issueStaffSession({
					organizationId: ORG_ID,
					user: { id: u.id, fullName: u.fullName, role: u.role },
					tx,
				});
				tokensByRole.set(u.role, issued.staffToken);
			}
		});

		app = createTenantTestApp();
		await registerAuthRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("роль, которой нет в схеме, не принимается", async () => {
		const response = await createInvite("admin", "owner");
		assert.equal(
			response.statusCode,
			400,
			`роль «admin» принята с кодом ${response.statusCode}: она дошла бы до users.role и дала бы права владельца`,
		);
	});

	test("выдуманная роль тоже не принимается", async () => {
		const response = await createInvite("glavnyj-po-vsemu", "owner");
		assert.equal(
			response.statusCode,
			400,
			"в приглашение прошла произвольная строка вместо должности",
		);
	});

	test("отказ объяснён по-русски и без имён полей запроса", async () => {
		const response = await createInvite("admin", "owner");
		const body = response.json() as { message?: string };
		assert.ok(
			typeof body.message === "string" && /должност/i.test(body.message),
			`отказ не называет должность человеческим словом: ${String(body.message).slice(0, 120)}`,
		);
		assert.ok(
			!/role|staffRoleSchema|enum|invalid/i.test(String(body.message)),
			`в отказе латиница и имена полей: ${String(body.message).slice(0, 120)}`,
		);
	});

	test("настоящая должность из схемы принимается проверкой прав и роли", async () => {
		const response = await createInvite("doctor", "owner", "novyj.doctor@example.com");
		assert.equal(
			response.statusCode,
			200,
			`должность «doctor» из staffRoleSchema отвергнута кодом ${response.statusCode}: ${response.body}`,
		);
		const body = response.json<{ ok?: boolean; inviteLink?: string }>();
		assert.equal(body.ok, true);
		assert.ok(typeof body.inviteLink === "string" && body.inviteLink.includes("token="));
	});

	test("администратор клиники имеет право приглашать, а не получает 403", async () => {
		/*
		 * САМАЯ ВАЖНАЯ ПРОВЕРКА. Прежде здесь стоял 403: право сравнивалось с
		 * написанием `admin`, которого не бывает. Роль в теле намеренно неверная —
		 * значит 400 доказывает, что до проверки роли администратор ДОШЁЛ.
		 */
		const response = await createInvite("admin", "administrator");
		assert.equal(
			response.statusCode,
			400,
			`администратор получил ${response.statusCode}: право приглашать сотрудников снова проверяется по несуществующему написанию роли`,
		);
	});

	test("врач приглашать сотрудников не может", async () => {
		const response = await createInvite("doctor", "doctor");
		assert.equal(
			response.statusCode,
			403,
			"врач смог выдать приглашение — административное действие открыто всем",
		);
	});

	/*
	 * S14-1: ЭСКАЛАЦИЯ ДО ВЛАДЕЛЬЦА. Роль `owner` проходит схему
	 * staffRoleSchema.exclude(["admin"]), поэтому администратор клиники
	 * приглашал владельца, а accept переносил роль в users.role без проверки.
	 * Приглашённый получал полный доступ: P&L, настройки безопасности, роли.
	 *
	 * Матрица по 18 ролям приглашающего: назначить владельца может только
	 * владелец. Проверка до записи в базу — тест остаётся безбазовым.
	 */
	test("администратор не может пригласить с ролью owner (S14-1)", async () => {
		const response = await createInvite("owner", "administrator");
		assert.equal(
			response.statusCode,
			403,
			`администратор создал приглашение владельца (код ${response.statusCode}) — эскалация до владельца открыта`,
		);
	});

	test("легаси-админ не может пригласить с ролью owner (S14-1)", async () => {
		const response = await createInvite("owner", "admin");
		assert.equal(
			response.statusCode,
			403,
			"легаси-админ создал приглашение владельца — эскалация до владельца открыта",
		);
	});

	test("управляющий не может пригласить с ролью owner (S14-1)", async () => {
		const response = await createInvite("owner", "manager");
		assert.equal(
			response.statusCode,
			403,
			"manager создал приглашение владельца — эскалация до владельца открыта",
		);
	});

	test("владелец может пригласить с ролью owner (S14-1)", async () => {
		const response = await createInvite("owner", "owner", "novyj.owner@example.com");
		assert.equal(
			response.statusCode,
			200,
			`владельцу отказано в приглашении владельца (код ${response.statusCode}): ${response.body}`,
		);
		const body = response.json<{ ok?: boolean; inviteLink?: string }>();
		assert.equal(body.ok, true);
		assert.ok(typeof body.inviteLink === "string" && body.inviteLink.includes("token="));
	});
});
