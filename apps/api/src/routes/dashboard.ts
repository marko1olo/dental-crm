import type { FastifyInstance } from "fastify";
import { defineStreamRoute } from "../core/routeFactories.js";
import {
	ClinicOrganizationMissingError,
	getDashboardFromDb,
} from "../db/dashboardQuery.js";
import { requireOrganizationId } from "../security/identity.js";
import {
	DEMO_SHOWCASE_ORG_ID,
	ensureDemoShowcaseTenant,
} from "../services/demo/deepDemoSeeder.js";

export async function registerDashboardRoutes(app: FastifyInstance) {
	defineStreamRoute(app, {
		method: "GET",
		path: "/api/dashboard",
		permission: {
			anyOf: [
				"analytics.read",
				"clinical.read",
				"patients.read",
				"schedule.read",
				"finance.read",
				"settings.read",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
			allowAdminSecretBypass: true,
			allowUnverifiedHeaderRead: true,
		},
		handler: async ({ request, reply, runReadTx, runWriteTx }) => {
			// БЫЛО: без токена orgId молча становился "00000000-...-0001", и любой
			// анонимный запрос получал финансовую сводку демо-организации. Плюс секрет
			// подписи имел публичный фолбэк "dente_jwt_secret_demo" — токен можно было
			// подделать для любой клиники.
			// СТАЛО: организация только из подписанного токена, иначе 401.
			const orgId = requireOrganizationId(request, reply);
			if (!orgId) return reply;

			try {
				return orgId === DEMO_SHOWCASE_ORG_ID
					? await runWriteTx((tx) => getDashboardFromDb(orgId, tx))
					: await runReadTx((tx) => getDashboardFromDb(orgId, tx));
			} catch (error) {
				/*
				 * КЛИНИКИ ИЗ СЕССИИ В БАЗЕ НЕТ — ЭТО ОТКАЗ ПО ДОСТУПУ, А НЕ СБОЙ БАЗЫ.
				 *
				 * БЫЛО: такой сессии отдавалась пустая сводка с кодом 200, и в программу
				 * становилось невозможно войти — экран разблокировки смены сообщал «в
				 * клинике нет ни одного действующего сотрудника», хотя сотрудники есть, а
				 * не найдена сама клиника. Ниже стоящая ветка ответила бы 500 «Повторите
				 * позже»: сервер при этом исправен, и повтор не поможет никогда.
				 *
				 * 401 выбран сознательно: ключ входа указывает на клинику, которой нет, то
				 * есть непригоден, и единственный путь дальше — войти заново. Текст
				 * начинается словами «Требуется авторизация рабочего кабинета клиники» —
				 * той же формулировкой, что и отказ без токена (security/identity.ts), —
				 * потому что это одна и та же беда для человека за стойкой: сессия не
				 * годится. Клиника и её идентификатор в ответ не попадают.
				 */
				if (error instanceof ClinicOrganizationMissingError) {
					if (orgId === DEMO_SHOWCASE_ORG_ID) {
						request.log.info(
							{ organizationId: orgId },
							"[Dashboard] Изолированный демо-тенант ещё не засеян в БД: выполняем идемпотентный авто-засев",
						);
						try {
							await ensureDemoShowcaseTenant(undefined, { forceReset: false });
							return await runWriteTx((tx) => getDashboardFromDb(orgId, tx));
						} catch (seedErr) {
							request.log.error(
								{ err: seedErr },
								"[Dashboard] Ошибка авто-засева изолированного демо-тенанта",
							);
						}
					}
					request.log.warn(
						{ organizationId: orgId },
						"[Dashboard] Клиника из сессии отсутствует в базе: отдан отказ вместо пустой сводки",
					);
					return reply.code(401).send({
						error: "ClinicSessionOrganizationMissing",
						message:
							"Требуется авторизация рабочего кабинета клиники: клиника из вашей сессии не найдена в базе. " +
							"Войдите в кабинет клиники заново. Если это повторится, сообщите администратору: " +
							"ключ входа выдан для прежней или для другой установки программы.",
					});
				}
				// Раньше текст ошибки БД уходил клиенту (details: e.message) — это
				// раскрывало структуру базы и пути на сервере.
				request.log.error(
					{ err: error },
					"[Dashboard] Ошибка получения данных из БД",
				);
				return reply.code(500).send({
					error: "DatabaseError",
					message: "Не удалось загрузить сводные данные клиники.",
				});
			}
		},
	});
}
