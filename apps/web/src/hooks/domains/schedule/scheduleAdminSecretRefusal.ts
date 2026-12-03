/**
 * Сервер отказал в изменении расписания и требует секрет администратора.
 *
 * Маршруты расписания отвечают `ScheduleAdminSecretRequired`, когда секрет
 * задан в окружении и не совпал, и `ScheduleAdminSecretMissing`, когда секрет
 * на сервере не задан вовсе, а незащищённые изменения запрещены. Только в этих
 * двух случаях у пользователя имеет смысл спрашивать секрет.
 */
import { logger } from "../../../utils/logger";

export async function scheduleAdminSecretRefusal(
	response: Response,
): Promise<string | null> {
	if (response.status !== 403 && response.status !== 503) return null;
	try {
		const payload: unknown = await response.clone().json();
		const code =
			typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
				? payload.error
				: "";
		if (
			code !== "ScheduleAdminSecretRequired" &&
			code !== "ScheduleAdminSecretMissing"
		)
			return null;
		return code;
	} catch (parseErr: unknown) {
		logger.debug("[scheduleAdminSecretRefusal] Failed to parse refusal JSON:", parseErr);
		return null;
	}
}
