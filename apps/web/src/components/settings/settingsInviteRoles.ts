/**
 * Роли, на которые можно пригласить сотрудника, и разбор ответа сервера.
 *
 * Единственный источник истины (SSOT) для ролей и их названий —
 * `STAFF_ROLE_VALUES`, `staffRoleSchema` и `ROLE_REGISTRY` в
 * `packages/shared/src/security/roleRegistry.ts`, а подписи в интерфейсе
 * приходят из `workspaceUiLabels.staffRoleLabels` (производной от `ROLE_REGISTRY`).
 *
 * Историческая справка:
 * - Раньше форма приглашения отправляла голую строку `"admin"` вместо
 *   `"administrator"` (ресепшен), а в словарях и фильтрах разделов `"admin"`
 *   либо отсутствовала, либо ошибочно трактовалась как владелец.
 * - В актуальном `ROLE_REGISTRY` роль `admin` сохранена как отдельная
 *   legacy-роль уровня клиники (`labelRu: "Администратор клиники"`,
 *   `adminTier: "clinic_admin"`, `executivePnl: false`, `assignable: false`,
 *   `invitable: false`). Назначать и приглашать её через форму нельзя — для
 *   ресепшена используется `administrator`, а для ИТ-сопровождения `system_admin`.
 */

import {
	ROLE_METADATA_REGISTRY,
	type StaffRole,
} from "@dental/shared";
import { logger } from "../../utils/logger";
import { isPlainRecord } from "../../utils/typeGuards";

import { staffRoleLabels } from "../../workspaceUiLabels";

/**
 * Кого можно пригласить, в порядке от самой частой роли к самой редкой.
 *
 * Тип `StaffRole` здесь не украшение: он берётся из `staffRoleSchema`, поэтому
 * опечатка вроде «admin» не доходит до сервера — она не собирается.
 *
 * «Владелец» оставлен, как было: второго владельца заводят при передаче клиники,
 * и запрещать это здесь — отдельное решение, а не побочный итог правки списка.
 */
export const INVITABLE_STAFF_ROLES: readonly StaffRole[] = [
	"doctor",
	"administrator",
	"assistant",
	"curator",
	"senior_admin",
	"registrar",
	"senior_nurse",
	"head_doctor",
	"accountant",
	"manager",
	"call_center_operator",
	"marketer",
	"dental_technician",
	"owner",
];

/**
 * Подпись роли для человека — из того же справочника, по которому интерфейс
 * печатает роль сотрудника в других местах. Отдельного набора подписей здесь
 * нет намеренно: два справочника одних и тех же ролей разойдутся.
 */
export function inviteRoleTitle(role: StaffRole): string {
	return staffRoleLabels[role];
}

/**
 * Кого можно завести карточкой сотрудника прямо в клинике, без приглашения.
 *
 * «Владельца» здесь нет намеренно, и это не пропуск: карточка создаётся без
 * пароля, а владелец — тот, кто уже вошёл. Заводить второго владельца — передача
 * клиники, и делается она приглашением на почту, а не кнопкой «Создать
 * сотрудника».
 *
 * Список тоже был набран руками. Здесь ему повезло — значения совпали со схемой;
 * повезло именно потому, что в соседней форме приглашения не повезло, и это
 * стоило прав доступа. Поэтому и этот список выведен из общего.
 */
export const CREATABLE_STAFF_ROLES: readonly StaffRole[] =
	INVITABLE_STAFF_ROLES.filter((role) => role !== "owner" && role !== "curator");

/**
 * Подпись роли сотрудника, у которой всегда есть текст.
 *
 * `staffRoleLabels[role]` возвращает `undefined` для роли вне схемы — а такие
 * роли в базе есть: их создала форма приглашения, пока отправляла «admin».
 * В списке персонала на месте должности у такого сотрудника было пусто, и
 * администратор не мог понять, чего у человека не хватает.
 */
export function staffRoleTitle(role: string): string {
	const known = (staffRoleLabels as Record<string, string | undefined>)[role];
	if (known) return known;
	const granularMeta = (
		ROLE_METADATA_REGISTRY as Record<string, { title: string } | undefined>
	)[role];
	if (granularMeta?.title) return granularMeta.title;
	const code = role.trim();
	if (code.length === 0) return "Должность не указана";
	if (code === "unknown") return "Роль не распознана";
	return `Должность не распознана — сообщите администратору код «${code}»`;
}

/** Итог создания приглашения без fetch и DOM: разбирается и проверяется отдельно. */
export type InviteCreationOutcome =
	| { readonly ok: true; readonly inviteLink: string }
	/** `message` — текст сервера по-русски, если он его прислал. */
	| {
			readonly ok: false;
			readonly status: number;
			readonly message: string | null;
	  };

function asRecord(value: unknown): Record<string, unknown> | null {
	return isPlainRecord(value) ? value : null;
}

function textOrNull(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0
		? value.trim()
		: null;
}

/**
 * Разбор ответа `POST /api/auth/invites/create` из УЖЕ прочитанного тела.
 *
 * БЫЛО: `const data = await response.json()` ДО проверки `response.ok`. На
 * пустом теле и на HTML от прокси (502, 504) `res.json()` бросает исключение, и
 * `showToast(err.message)` печатал администратору английское
 * «Unexpected token '<', "<html>"... is not valid JSON». То же при обрыве связи:
 * «Failed to fetch». Тело поэтому читается строкой, а решение принимается здесь.
 *
 * Успешный ответ без `inviteLink` — тоже отказ: кнопка «Копировать» скопировала
 * бы адрес вида `https://клиника/undefined`, и администратор отправил бы его
 * новому сотруднику.
 */
export function parseInviteCreationPayload(
	status: number,
	rawBody: string,
): InviteCreationOutcome {
	let payload: unknown = null;
	try {
		payload = rawBody.trim().length > 0 ? JSON.parse(rawBody) : null;
	} catch (err: unknown) {
		logger.warn("[приглашение] ответ сервера не является корректным JSON", { status, err });
		payload = null;
	}
	const record = asRecord(payload);
	if (status < 200 || status >= 300) {
		// Сервер приглашений отвечает на отказ телом {error,message} по-русски —
		// его и показываем; иначе причину назовёт общий модуль по коду ответа.
		return { ok: false, status, message: textOrNull(record?.message) };
	}
	const inviteLink = textOrNull(record?.inviteLink);
	if (!inviteLink) {
		return { ok: false, status, message: null };
	}
	return { ok: true, inviteLink };
}

/**
 * Полный адрес приглашения. Сервер отдаёт путь от корня (`/#/auth/accept-invite…`),
 * поэтому адрес клиники дописывается здесь — на то же окно, в котором работает
 * администратор.
 */
export function inviteLinkForClipboard(
	origin: string,
	inviteLink: string,
): string {
	return `${origin}${inviteLink}`;
}

/**
 * Итог изменения сотрудника (создание карточки, смена PIN-кода, смена пароля).
 *
 * `message` — текст сервера, если он его прислал. Маршруты
 * `/api/settings/staff*` отвечают на отказ телом `{error, message}`, и `message`
 * там по-русски («Не удалось обновить доступы.», «ID сотрудника обязателен.»), а
 * `error` — машинный код. Показывать можно только `message`.
 */
export type StaffMutationOutcome =
	| { readonly ok: true }
	| {
			readonly ok: false;
			readonly status: number;
			readonly message: string | null;
	  };

/**
 * Разбор ответа маршрутов сотрудников из УЖЕ прочитанного тела.
 *
 * БЫЛО во всех трёх обработчиках: `const data = await res.json()` ДО проверки
 * `res.ok`, а затем `catch (err) { showToast(err.message) }`. Отсюда два разных
 * английских текста в лицо администратору:
 *   пустое тело или HTML от прокси — «Unexpected token '<' … is not valid JSON»;
 *   обрыв связи — «Failed to fetch».
 * Оба выглядели как ответ программы о PIN-коде сотрудника.
 */
export function parseStaffMutationPayload(
	status: number,
	rawBody: string,
): StaffMutationOutcome {
	if (status >= 200 && status < 300) {
		return { ok: true };
	}
	let payload: unknown = null;
	try {
		payload = rawBody.trim().length > 0 ? JSON.parse(rawBody) : null;
	} catch (err: unknown) {
		logger.warn("[сотрудники] ответ сервера не является корректным JSON", { status, err });
		payload = null;
	}
	return { ok: false, status, message: textOrNull(asRecord(payload)?.message) };
}
