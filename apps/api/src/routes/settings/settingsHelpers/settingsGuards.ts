import type { FastifyReply, FastifyRequest } from "fastify";
import { getApiContainerForRequest } from "../../../di/createApiContainer.js";
import type { DenteApiContainer, VerifyStaffSessionFn } from "../../../di/types.js";
import { clinicalAdminSecret } from "../../../security/authSecret.js";
import { unguardedBypassAllowed } from "../../../security/bypass.js";
import { resolveSingleOrganizationId } from "../../../security/publicTokenResolver.js";
import { getRequestIdentity, verifyActiveStaffSession } from "../../../security/identity.js";
import {
	enforcePermissionWhenStaffKnown,
	roleHasPermission,
	type Permission,
} from "../../../security/permissions.js";
import { timingSafeSecretEqual } from "../../../utils/timingSafeSecretEqual.js";
import { denteAdminSecretHeader } from "../types.js";

export function configuredSettingsAdminSecret(): string | null {
	return process.env.DENTE_SETTINGS_ADMIN_SECRET?.trim() || null;
}

/**
 * Послабление для разработки на обработчиках настроек клиники:
 * работает ТОЛЬКО при явно названном режиме разработки (`development` / `test`)
 * и явно выставленном флаге `DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS=1`.
 * При передаче DenteApiContainer берётся напрямую из `container.policies.allowUnguardedSettingsMutations`.
 */
export function settingsUnguardedMutationsAllowed(): boolean {
	return unguardedBypassAllowed("DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS");
}

/**
 * Барьер доступа к настройкам: секрет администратора клиники плюс организация
 * запроса, либо `null` — значит ответ уже отправлен и обработчику остаётся выйти.
 *
 * ЧЕТЫРЕ `reply.send` НИЖЕ ОСТАЮТСЯ И ЭТО НЕ ПРОПУСК. Контракт функции —
 * `Promise<string | null>`: вернуть отсюда тело ответа нельзя, не переписав
 * форму вызова во всех двадцати с лишним обработчиках файла. Отложенного COMMIT
 * на этих ветках не возникает по существу: барьер стоит ПЕРВОЙ строкой каждого
 * обработчика, до него не выполнено ни одного запроса на запись, и откладывать
 * фиксацию нечего.
 */
export interface SettingsAccessOptions {
	/** Запрещает доступ по голому clinicToken без личного staffToken (если не передан админ-секрет). */
	requireStaffSessionForVerifiedClinic?: boolean | undefined;
	/** Явный DI-контейнер для изоляции зависимостей и политик. */
	container?: DenteApiContainer | undefined;
	/** Явное переопределение политики unguarded-мутаций (DI без чтения env). */
	allowUnguardedMutations?: boolean | undefined;
	/** Явная функция проверки активной сессии сотрудника (DI). */
	verifyStaffSession?: VerifyStaffSessionFn | undefined;
	/** Явный флаг отключения персистентности (DI). */
	statePersistenceOff?: boolean | undefined;
}

function hasValidSettingsAdminSecret(request: FastifyRequest): boolean {
	const providedSecret = request.headers[denteAdminSecretHeader];
	const normalizedProvidedSecret = Array.isArray(providedSecret)
		? providedSecret[0]
		: providedSecret;
	const candidate =
		typeof normalizedProvidedSecret === "string"
			? normalizedProvidedSecret
			: null;
	if (!candidate) return false;

	const settingsSecret = configuredSettingsAdminSecret();
	if (settingsSecret && timingSafeSecretEqual(candidate, settingsSecret)) {
		return true;
	}
	const clinicalSecret = clinicalAdminSecret();
	if (clinicalSecret && timingSafeSecretEqual(candidate, clinicalSecret)) {
		return true;
	}
	return false;
}

export async function requireSettingsAccess(
	request: FastifyRequest,
	reply: FastifyReply,
	options?: SettingsAccessOptions,
): Promise<string | null> {
	const container = options?.container ?? getApiContainerForRequest(request);
	const allowUnguarded =
		options?.allowUnguardedMutations ??
		container?.policies.allowUnguardedSettingsMutations ??
		settingsUnguardedMutationsAllowed();
	const checkStaffSession =
		options?.verifyStaffSession ??
		container?.security.verifyActiveStaffSession ??
		verifyActiveStaffSession;
	const statePersistenceOff =
		options?.statePersistenceOff ??
		container?.policies.statePersistenceOff ??
		process.env.DENTAL_STATE_PERSISTENCE === "off";

	// Авторизация сотрудника / кабинета клиники по подписанному токену сессии
	const identity = getRequestIdentity(request);
	if (identity.organizationId && identity.verified) {
		if (identity.userId) {
			const sessionOk = await checkStaffSession(
				request,
				reply,
				identity.organizationId,
				identity.userId,
				identity.sessionId,
			);
			if (!sessionOk) return null;
			return identity.organizationId;
		}
		if (
			options?.requireStaffSessionForVerifiedClinic &&
			!hasValidSettingsAdminSecret(request) &&
			!allowUnguarded
		) {
			reply.code(401).send({
				error: "StaffAuthRequired",
				message:
					"Требуется личная авторизация сотрудника (x-dente-staff-token) или секрет администратора клиники.",
			});
			return null;
		}
		return identity.organizationId;
	}

	const adminSecret = configuredSettingsAdminSecret();
	let hasAdminSecretAccess = false;

	if (adminSecret) {
		const providedSecret = request.headers[denteAdminSecretHeader];
		const normalizedProvidedSecret = Array.isArray(providedSecret)
			? providedSecret[0]
			: providedSecret;
		if (
			timingSafeSecretEqual(
				typeof normalizedProvidedSecret === "string"
					? normalizedProvidedSecret
					: null,
				adminSecret,
			)
		) {
			hasAdminSecretAccess = true;
		}
	}

	if (!hasAdminSecretAccess) {
		if (allowUnguarded) {
			hasAdminSecretAccess = true;
		} else if (!adminSecret) {
			reply.code(503).send({
				error: "SettingsAdminSecretMissing",
				message:
					"На сервере не задан секрет администратора клиники для изменения настроек клиники.",
			});
			return null;
		} else {
			reply.code(403).send({
				error: "SettingsAdminSecretRequired",
				message:
					"Для изменения настроек клиники нужен действующий секрет администратора клиники.",
			});
			return null;
		}
	}

	// Организация запроса: если токен был передан (включая dev-заголовок при admin bypass)
	const tokenOrganizationId = identity.organizationId;
	if (tokenOrganizationId) return tokenOrganizationId;

	if (statePersistenceOff) {
		return "00000000-0000-0000-0000-000000000001";
	}

	// Фолбэк для одноклиниковой установки MVP: единственная организация в базе.
	const resolvedSingle = await resolveSingleOrganizationId();
	if (resolvedSingle.status === "multiple") {
		reply.code(401).send({
			error: "AuthRequired",
			message:
				"В базе несколько клиник — войдите в кабинет, чтобы изменить настройки.",
		});
		return null;
	}
	if (resolvedSingle.status === "empty") {
		reply.code(500).send({
			error: "NoOrganizationFound",
			message: "Не найдена организация в базе данных.",
		});
		return null;
	}
	return resolvedSingle.organizationId;
}

/**
 * Барьер ИЗМЕНЕНИЯ настроек: то же, что requireSettingsAccess, плюс право роли.
 *
 * ЧТО БЫЛО. requireSettingsAccess проверяет периметр (подписанный токен клиники
 * или секрет администратора), но НЕ роль: любой сотрудник с личным токеном —
 * ассистент, куратор, врач — проходил на POST/PUT/DELETE профиля клиники,
 * прайса, кресел, шаблонов протоколов и сотрудников. Роль проверял только
 * интерфейс (кнопки скрыты), а маршрут был открыт любому токену клиники.
 *
 * ЧТО ЗДЕСЬ. Мягкий режим из permissions.ts (enforcePermissionWhenStaffKnown):
 * сотрудник ОПОЗНАН и роль не даёт права — отказ 403 с человеческим текстом;
 * запрос без личности (секрет/токен кабинета) решают прежние барьеры. Это
 * заранее заявленный staged-переход: когда вход сотрудника станет обязательным
 * везде, вызовы меняются на строгий requirePermission без смены мест вызова.
 *
 * Право: settings.write — владелец и admin (матрица ROLE_PERMISSIONS). Ставится
 * ТОЛЬКО на мутации; чтения (кресла для расписания, реквизиты для печати,
 * темы интерфейса) нужны всем ролям и гардом не трогаются.
 */
export async function requireSettingsMutationAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	const orgId = await requireSettingsAccess(request, reply, {
		requireStaffSessionForVerifiedClinic: true,
	});
	if (!orgId) return null;

	const identity = getRequestIdentity(request);
	if (identity.userId) {
		if (!enforcePermissionWhenStaffKnown(request, reply, "settings.write")) {
			return null;
		}
	}
	return orgId;
}

/**
 * Барьер изменения каталога услуг и прейскуранта:
 * В отличие от общих настроек клиники (requireSettingsMutationAccess / settings.write),
 * прейскурант и клинический каталог услуг ДОЛЖЕН быть доступен врачу у кресла
 * (Мандаты 8e / 8n / Автономия врача). Врач имеет право создавать разовые клинические позиции,
 * корректировать услуги и спецификации процедур без блокировки 403 Forbidden.
 * Разрешено: owner, admin, manager, administrator, doctor (или любое право из clinical.write / finance.write / settings.write).
 * Запрещено: assistant, curator и неавторизованные роли.
 */
export async function requireCatalogMutationAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	const identity = getRequestIdentity(request);
	if (identity.userId && identity.role) {
		const allowedRoles = new Set([
			"owner",
			"admin",
			"manager",
			"administrator",
			"doctor",
		]);
		const hasAccess =
			allowedRoles.has(identity.role) ||
			roleHasPermission(identity.role, "clinical.write") ||
			roleHasPermission(identity.role, "finance.write") ||
			roleHasPermission(identity.role, "settings.write");

		if (!hasAccess) {
			reply.code(403).send({
				error: "PermissionDenied",
				permission: "catalog.write",
				role: identity.role,
				message:
					"Для изменения прейскуранта и каталога услуг требуются полномочия врача, администратора или руководства клиники.",
			});
			return null;
		}
	}
	return requireSettingsAccess(request, reply);
}

/**
 * Барьер чтения чувствительного: настройки, которые не нужны рядовым ролям
 * (например, список резервных копий). Мягкий режим, право settings.read.
 */
export async function requireSettingsSensitiveReadAccess(
	request: FastifyRequest,
	reply: FastifyReply,
): Promise<string | null> {
	if (!enforcePermissionWhenStaffKnown(request, reply, "settings.read")) {
		return null;
	}
	return requireSettingsAccess(request, reply, {
		requireStaffSessionForVerifiedClinic: true,
	});
}

export type SettingsPermission = Permission;

/** Safely extracts a string route parameter without blind `as` casts. */
export function extractRouteParam(params: unknown, key: string): string | undefined {
	if (typeof params !== "object" || params === null || !(key in params)) {
		return undefined;
	}
	const value = Reflect.get(params, key);
	return typeof value === "string" ? value : undefined;
}
