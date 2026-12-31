/**
 * Фоновый разбор очереди исходящих сообщений.
 *
 * ЗАЧЕМ: services/notificationWorker.ts объявлял `setInterval` в 10 секунд и
 * ниоткуда не вызывался — startNotificationWorker не встречается в проекте
 * нигде, кроме собственного теста. Очередь не разбиралась вообще.
 *
 * Устройство повторяет startDenteTelegramOutboxDueWorker в routes/telegram.ts:
 * следующий тик планируется только после завершения предыдущего, наложение
 * тиков исключено, а сам обработчик выключается переменной окружения — на
 * машине разработчика фоновые отправки не нужны.
 */

import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import {
	loadNonContactablePatients,
	type PatientNonContactableReason,
} from "../../db/patientArchiveReasonsAndBlacklistsQuery.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { createApiLogger } from "../../observability/logger.js";
import { withCrossTenantInfra } from "../../security/publicTokenResolver.js";
import { communicationTasks } from "../../db/schema.js";
import { runEphemeralRecordsRetentionBatch } from "../daemons/ephemeralRecordsRetentionService.js";
import { processInboundEvents } from "../messengerIngestion.js";
import { purgeExpiredActionCodes } from "./appointmentActionLinks.js";
import {
	type ReminderScheduleReport,
	scheduleAppointmentReminders,
} from "./appointmentReminders.js";
import {
	completeFinishedCampaigns,
	launchScheduledCampaigns,
} from "./campaigns.js";
import type { CommunicationChannelCode } from "./channelRouter.js";
import {
	type CommunicationIntentCode,
	type DispatchReport,
	dispatchDueMessages,
	enqueueMessage,
	isAutopilotMasterEnabled,
	isGlobalAutopilotKillSwitchActive,
} from "./dispatcher.js";

const careTaskLogger = createApiLogger("dispatchWorker");

const CARE_TASK_NON_CONTACTABLE_REASONS: Readonly<Record<PatientNonContactableReason, string>> = {
	deceased: "Пациент умер: отправка сообщений запрещена.",
	merged: "Карта пациента объединена с другой: отправка сообщений запрещена.",
	blacklisted: "Пациент в чёрном списке: отправка сообщений запрещена.",
	archived: "Пациент в архиве: отправка сообщений запрещена.",
};

const VALID_CHANNELS: readonly CommunicationChannelCode[] = [
	"phone",
	"sms",
	"whatsapp",
	"telegram",
	"email",
	"in_person",
	"vk",
	"max",
];

const VALID_INTENTS: readonly CommunicationIntentCode[] = [
	"appointment_confirmation",
	"payment_reminder",
	"post_visit_instruction",
	"recall",
	"document_ready",
	"imaging_review",
	"general",
	"transactional_reply",
];

function toChannelCode(channel: string | null | undefined): CommunicationChannelCode {
	if (channel) {
		for (const candidate of VALID_CHANNELS) {
			if (candidate === channel) return candidate;
		}
	}
	return "telegram";
}

function toIntentCode(intent: string | null | undefined): CommunicationIntentCode {
	if (intent) {
		for (const candidate of VALID_INTENTS) {
			if (candidate === intent) return candidate;
		}
	}
	return "post_visit_instruction";
}

export type DispatchWorkerLogger = {
	info: (payload: Record<string, unknown>, message: string) => void;
	warn: (payload: Record<string, unknown>, message: string) => void;
	error: (payload: Record<string, unknown>, message: string) => void;
};

export type DispatchWorkerHandle = {
	readonly enabled: boolean;
	stop: () => void;
	runOnce: () => Promise<DispatchReport | null>;
	/** Отдельный прогон планировщика напоминаний — для теста и ручного запуска. */
	scheduleRemindersOnce: () => Promise<ReminderScheduleReport | null>;
};

/**
 * Состояние автоматической отправки — для показа в интерфейсе.
 *
 * ЗАЧЕМ ЭТО ОТДЕЛЬНО. Обработчик выключен по умолчанию, и это правильно: рассылка
 * пациентам не должна включаться сама на чьей-то машине. Но узнать об этом из
 * интерфейса было НЕЛЬЗЯ. Клиника видела очередь, в которой копятся сообщения, и
 * не имела ни одного признака, что их никто не отправляет. Худший исход такой:
 * администратор уверен, что напоминания уходят, пациенты не приходят, и никто не
 * связывает одно с другим неделями.
 */
export type AutomaticSendingState = {
	readonly enabled: boolean;
	readonly intervalSeconds: number | null;
	readonly batchSize: number | null;
	/** Что делать человеку, читающему это на экране. */
	readonly detail: string;
	/** Имя переменной окружения — чтобы не искать её по документации. */
	readonly enableWith: string;
};

export interface DispatchCareTasksOptions {
	/** Максимум организаций на одну страницу выборки (по умолчанию 50, в пределах 1..200). */
	readonly maxOrgs?: number | undefined;
	/** Максимум задач теле-ухода за один проход (по умолчанию 50, в пределах 1..200). */
	readonly maxTasks?: number | undefined;
	/** Защитный потолок просмотренных организаций за один проход (по умолчанию max(maxOrgs, 500), до 2000). */
	readonly maxScannedOrgs?: number | undefined;
}

function clampSweepLimit(value: number | undefined, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return Math.max(1, Math.min(200, Math.trunc(value)));
}

function clampMaxScannedOrgs(value: number | undefined, maxOrgs: number): number {
	const defaultMax = Math.max(maxOrgs, 500);
	if (typeof value !== "number" || !Number.isFinite(value)) return defaultMax;
	return Math.max(maxOrgs, Math.min(2000, Math.trunc(value)));
}

export interface DispatchCareTasksResult {
	readonly queued: number;
	readonly problems: string[];
	readonly scannedOrgs: number;
	readonly scanLimitReached: boolean;
}

/**
 * Перенос созревших задач постоперационного теле-ухода (communicationTasks) в очередь отправки (communicationOutbox).
 */
export async function dispatchDueCareTasks(
	now = new Date(),
	options: DispatchCareTasksOptions = {},
): Promise<DispatchCareTasksResult> {
	const problems: string[] = [];
	let queued = 0;
	let scannedOrgs = 0;
	let scanLimitReached = false;
	const maxOrgs = clampSweepLimit(options.maxOrgs, 50);
	const maxTasks = clampSweepLimit(options.maxTasks, 50);
	const maxScannedOrgs = clampMaxScannedOrgs(options.maxScannedOrgs, maxOrgs);

	try {
		// Keyset-paged fair cross-tenant peek using exact PG timestamptz microsecond UTC strings:
		// keeps settings checks strictly inside withTenantWriteCtx while preventing disabled clinics
		// from head-of-line blocking active clinics behind page 1.
		const minDueAtExpr = sql`MIN(${communicationTasks.dueAt})`;
		let remainingBudget = maxTasks;
		let lastPageFull = false;
		let cursor: { readonly minDueAtText: string; readonly organizationId: string } | null = null;

		while (remainingBudget > 0 && scannedOrgs < maxScannedOrgs) {
			const pageLimit = Math.min(maxOrgs, maxScannedOrgs - scannedOrgs);
			const currentCursor = cursor;
			const pageRows = await withCrossTenantInfra(async (tx) => {
				const baseQuery = tx
					.select({
						organizationId: communicationTasks.organizationId,
						minDueAtText: sql<string>`to_char(${minDueAtExpr} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
					})
					.from(communicationTasks)
					.where(
						and(
							eq(communicationTasks.status, "scheduled"),
							lte(communicationTasks.dueAt, now),
						),
					)
					.groupBy(communicationTasks.organizationId);
				const filteredQuery = currentCursor
					? baseQuery.having(
							sql`(${minDueAtExpr} > ${currentCursor.minDueAtText}::timestamptz OR (${minDueAtExpr} = ${currentCursor.minDueAtText}::timestamptz AND ${communicationTasks.organizationId} > ${currentCursor.organizationId}::uuid))`,
						)
					: baseQuery;
				return filteredQuery
					.orderBy(asc(minDueAtExpr), asc(communicationTasks.organizationId))
					.limit(pageLimit);
			});

			if (pageRows.length === 0) {
				break;
			}
			scannedOrgs += pageRows.length;
			const lastRow = pageRows[pageRows.length - 1];
			if (!lastRow) {
				break;
			}
			cursor = {
				minDueAtText: lastRow.minDueAtText,
				organizationId: lastRow.organizationId,
			};

			for (const candidate of pageRows) {
				if (remainingBudget <= 0) break;
				const orgId = candidate.organizationId;
				await withTenantWriteCtx(orgId, async (tx) => {
					if (remainingBudget <= 0) return;
					if (!(await isAutopilotMasterEnabled(orgId, { tx }))) return;
					const due = await tx
						.select()
						.from(communicationTasks)
						.where(
							and(
								eq(communicationTasks.organizationId, orgId),
								eq(communicationTasks.status, "scheduled"),
								lte(communicationTasks.dueAt, now),
							),
						)
						.orderBy(asc(communicationTasks.dueAt), asc(communicationTasks.id))
						.for("update", { skipLocked: true })
						.limit(remainingBudget);

					if (due.length === 0) {
						return;
					}
					remainingBudget -= due.length;

					const queuedIds: string[] = [];
					const failedEntries: Array<{ id: string; reason: string }> = [];
					const nonContactable = await loadNonContactablePatients(
						tx,
						orgId,
						due.map((task) => task.patientId),
					);

					// Enqueue atomically inside the same tenant TX (no network I/O) so a process crash
					// between claim and outbox insert can never strand tasks in status='queued'.
					for (const task of due) {
						const restriction = nonContactable.get(task.patientId);
						if (restriction) {
							const reason = CARE_TASK_NON_CONTACTABLE_REASONS[restriction];
							failedEntries.push({ id: task.id, reason });
							continue;
						}
						try {
							const res = await enqueueMessage(
								{
									organizationId: task.organizationId,
									clinicId: task.clinicId,
									patientId: task.patientId,
									taskId: task.id,
									channel: toChannelCode(task.channel),
									intent: toIntentCode(task.intent),
									scope: "service",
									body: task.body || task.title,
									dedupeKey: `care_task:${task.id}`,
									scheduledAt: now,
								},
								tx,
							);

							if (res.ok) {
								queuedIds.push(task.id);
								if (!res.duplicate) {
									queued += 1;
								}
							} else {
								problems.push(`Task ${task.id}: ${res.reason}`);
								failedEntries.push({ id: task.id, reason: res.reason });
							}
						} catch (taskErr) {
							const errMsg = taskErr instanceof Error ? taskErr.message : String(taskErr);
							problems.push(`Task ${task.id}: ${errMsg}`);
							failedEntries.push({ id: task.id, reason: errMsg });
						}
					}

					if (queuedIds.length > 0) {
						await tx
							.update(communicationTasks)
							.set({ status: "queued", lastEventAt: now })
							.where(
								and(
									eq(communicationTasks.organizationId, orgId),
									eq(communicationTasks.status, "scheduled"),
									inArray(communicationTasks.id, queuedIds),
								),
							);
					}

					if (failedEntries.length > 0) {
						const valuesSql = sql.join(
							failedEntries.map(
								(entry) => sql`(${entry.id}::uuid, ${entry.reason}::text)`,
							),
							sql`, `,
						);
						await tx.execute(sql`
							UPDATE communication_tasks AS ct
							SET
								status = 'failed',
								last_error_message = v.reason,
								last_event_at = ${now}
							FROM (VALUES ${valuesSql}) AS v(id, reason)
							WHERE ct.id = v.id
								AND ct.organization_id = ${orgId}::uuid
						`);
					}
				});
			}

			if (pageRows.length < pageLimit) {
				lastPageFull = false;
				break;
			}
			lastPageFull = true;
		}
		if (lastPageFull && remainingBudget > 0 && scannedOrgs >= maxScannedOrgs) {
			scanLimitReached = true;
			careTaskLogger.warn(
				{ scannedOrgs, maxScannedOrgs, remainingBudget, queued },
				"[dispatchDueCareTasks] Reached maxScannedOrgs ceiling before exhausting scheduled care tasks",
			);
		}
	} catch (err) {
		problems.push(err instanceof Error ? err.message : String(err));
	}

	return { queued, problems, scannedOrgs, scanLimitReached };
}

/**
 * Чистая функция: читает окружение и объясняет состояние словами. Вынесена из
 * тела обработчика, чтобы её можно было и показать в интерфейсе, и проверить
 * тестом без запуска таймеров.
 */
export function describeAutomaticSending(
	env: NodeJS.ProcessEnv = process.env,
): AutomaticSendingState {
	if (isGlobalAutopilotKillSwitchActive(env)) {
		return {
			enabled: false,
			intervalSeconds: null,
			batchSize: null,
			detail: "Автоматическая рассылка остановлена аварийным kill-switch (DENTE_AUTOPILOT_GLOBAL_KILL=1).",
			enableWith: "Снимите DENTE_AUTOPILOT_GLOBAL_KILL и включите DENTE_COMMUNICATION_WORKER_ENABLED=1",
		};
	}
	const enabled = resolveCommunicationWorkerEnabled(env);
	if (!enabled) {
		return {
			enabled: false,
			intervalSeconds: null,
			batchSize: null,
			detail:
				"Автоматическая отправка выключена на сервере: сообщения копятся в очереди и никуда не уходят. " +
				// Название кнопки указано ровно то, что стоит на экране
				// (MessageDeliveryConsole): текст, отсылающий к несуществующей
				// кнопке, — это тупик, а не подсказка.
				"Пока она выключена, очередь разбирается вручную кнопкой «Отправить из очереди».",
			enableWith: "DENTE_COMMUNICATION_WORKER_ENABLED",
		};
	}

	const intervalMs = parseInteger(
		env.DENTE_COMMUNICATION_WORKER_INTERVAL_MS,
		30_000,
		5_000,
		15 * 60_000,
	);
	return {
		enabled: true,
		intervalSeconds: Math.round(intervalMs / 1000),
		batchSize: parseInteger(
			env.DENTE_COMMUNICATION_WORKER_BATCH_SIZE,
			25,
			1,
			200,
		),
		detail: `Очередь разбирается автоматически каждые ${Math.round(intervalMs / 1000)} с.`,
		enableWith: "DENTE_COMMUNICATION_WORKER_ENABLED",
	};
}

function resolveCommunicationWorkerEnabled(env: NodeJS.ProcessEnv): boolean {
	if (isGlobalAutopilotKillSwitchActive(env)) {
		return false;
	}
	const raw = env.DENTE_COMMUNICATION_WORKER_ENABLED;
	if (raw === undefined) {
		return true;
	}
	const normalized = raw.trim().toLowerCase();
	if (normalized === "") {
		return true;
	}
	if (
		normalized === "0" ||
		normalized === "false" ||
		normalized === "no" ||
		normalized === "off"
	) {
		return false;
	}
	return (
		normalized === "1" ||
		normalized === "true" ||
		normalized === "yes" ||
		normalized === "on"
	);
}

function parseInteger(
	value: string | undefined,
	fallback: number,
	min: number,
	max: number,
): number {
	const parsed = Number.parseInt(value?.trim() ?? "", 10);
	if (!Number.isFinite(parsed)) return fallback;
	return Math.max(min, Math.min(max, parsed));
}

let activeCommunicationWorkerHandle: DispatchWorkerHandle | null = null;

/**
 * Останавливает глобально активный экземпляр воркера коммуникаций, если он запущен.
 */
export function stopCommunicationDispatchWorker(): void {
	if (activeCommunicationWorkerHandle) {
		activeCommunicationWorkerHandle.stop();
		activeCommunicationWorkerHandle = null;
	}
}

export function startCommunicationDispatchWorker(
	options: { logger?: DispatchWorkerLogger; env?: NodeJS.ProcessEnv } = {},
): DispatchWorkerHandle {
	const env = options.env ?? process.env;
	const logger = options.logger;

	if (!resolveCommunicationWorkerEnabled(env)) {
		return {
			enabled: false,
			stop: () => undefined,
			runOnce: async () => null,
			scheduleRemindersOnce: async () => null,
		};
	}

	const intervalMs = parseInteger(
		env.DENTE_COMMUNICATION_WORKER_INTERVAL_MS,
		30_000,
		5_000,
		15 * 60_000,
	);
	const batchSize = parseInteger(
		env.DENTE_COMMUNICATION_WORKER_BATCH_SIZE,
		25,
		1,
		200,
	);
	const stuckLockMinutes = parseInteger(
		env.DENTE_COMMUNICATION_WORKER_STUCK_LOCK_MINUTES,
		10,
		1,
		240,
	);
	const workerId = `${env.DENTE_COMMUNICATION_WORKER_ID?.trim() || "api"}:${process.pid}`;
	// Напоминания ставятся реже, чем разбирается очередь: приёмы не появляются
	// каждые полминуты, а лишний проход — это лишние запросы к базе.
	const reminderEveryTicks = parseInteger(
		env.DENTE_COMMUNICATION_REMINDER_EVERY_TICKS,
		10,
		1,
		200,
	);
	let ticksSinceReminders = reminderEveryTicks;

	let stopped = false;
	let inFlight = false;
	let timer: ReturnType<typeof setTimeout> | null = null;

	const schedule = (delayMs: number) => {
		if (stopped) return;
		timer = setTimeout(() => {
			void tick();
		}, delayMs);
		// Тик не должен удерживать процесс при завершении работы.
		timer.unref?.();
	};

	const runOnce = async (): Promise<DispatchReport | null> => {
		if (stopped || inFlight) return null;
		if (isGlobalAutopilotKillSwitchActive()) return null;
		inFlight = true;
		try {
			return await dispatchDueMessages({
				batchSize,
				workerId,
				stuckLockMinutes,
			});
		} finally {
			inFlight = false;
		}
	};

	const scheduleRemindersOnce =
		async (): Promise<ReminderScheduleReport | null> => {
			if (stopped || isGlobalAutopilotKillSwitchActive()) return null;
			return scheduleAppointmentReminders();
		};

	const tick = async () => {
		if (stopped) return;
		if (isGlobalAutopilotKillSwitchActive()) {
			logger?.warn({}, "DENTE_AUTOPILOT_GLOBAL_KILL активен: тик фоновой рассылки пропущен");
			schedule(intervalMs);
			return;
		}
		if (inFlight) {
			logger?.warn(
				{},
				"Разбор очереди сообщений: предыдущий тик ещё идёт, пропуск",
			);
			schedule(intervalMs);
			return;
		}
		try {
			// Входящие разбираются на каждом тике, а не раз в десять: ответ
			// «СТОП» должен остановить рассылку до следующей отправки, а не
			// после неё.
			//
			// До этого разбор запускался только из вебхуков WhatsApp и MAX, без
			// ожидания результата и без повтора: упавшее событие не разбиралось
			// больше никогда, а входящие из других каналов — вообще.
			const inbound = await processInboundEvents({ limit: 100 });
			if (inbound.processed > 0) {
				logger?.info(
					{
						processed: inbound.processed,
						matched: inbound.matchedToPatient,
						leads: inbound.leadsCreated,
						optOuts: inbound.optOuts,
						ambiguous: inbound.ambiguous,
					},
					"Входящие сообщения разобраны",
				);
			}
			for (const problem of inbound.problems)
				logger?.warn({ problem }, "Входящее сообщение не разобрано");
		} catch (error) {
			logger?.error({ error }, "Разбор входящих сообщений не удался");
		}

		try {
			// Сначала поставить напоминания, потом разобрать очередь: то, что
			// поставлено сейчас, уйдёт этим же проходом.
			if (ticksSinceReminders >= reminderEveryTicks) {
				ticksSinceReminders = 0;

				// Отложенные рассылки: время пришло — ставим получателей в очередь.
				const campaigns = await launchScheduledCampaigns();
				if (campaigns.launched > 0) {
					logger?.info(
						{ launched: campaigns.launched },
						"Отложенные рассылки запущены",
					);
				}
				for (const problem of campaigns.problems)
					logger?.warn({ problem }, "Отложенная рассылка не запущена");

				// Запущенная рассылка без остатка в очереди считается завершённой.
				// Без этого «выполняется» остаётся навсегда.
				const finished = await completeFinishedCampaigns();
				if (finished > 0) logger?.info({ finished }, "Рассылки завершены");

				// Просроченные коды ссылок: держим неделю после истечения на случай
				// разбора «я нажал, а не сработало», дальше они только занимают место.
				const purged = await purgeExpiredActionCodes(
					new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
				);
				if (purged > 0)
					logger?.info({ purged }, "Просроченные ссылки подтверждения убраны");

				const retention = await runEphemeralRecordsRetentionBatch();
				if (retention.totalDeleted > 0) {
					logger?.info(
						{ ...retention },
						"Плановая очистка просроченных эфемерных записей (OTP/токены/лизы/сессии)",
					);
				}

				const reminders = await scheduleAppointmentReminders();
				if (reminders.queued > 0 || reminders.problems.length > 0) {
					logger?.info(
						{
							queued: reminders.queued,
							examined: reminders.examined,
							problems: reminders.problems.length,
						},
						"Напоминания о приёме поставлены в очередь",
					);
				}
				for (const problem of reminders.problems)
					logger?.warn({ problem }, "Напоминания о приёме: помеха");

				const careTasks = await dispatchDueCareTasks();
				if (careTasks.queued > 0) {
					logger?.info(
						{ queued: careTasks.queued, scannedOrgs: careTasks.scannedOrgs },
						"Задачи теле-ухода поставлены в очередь",
					);
				}
				if (careTasks.scanLimitReached) {
					logger?.warn(
						{ scannedOrgs: careTasks.scannedOrgs, queued: careTasks.queued },
						"Задачи теле-ухода: достигнут лимит просмотра организаций за один проход",
					);
				}
				for (const problem of careTasks.problems) {
					logger?.warn(
						{ problem },
						"Задачи теле-ухода: ошибка переноса в очередь",
					);
				}
			} else {
				ticksSinceReminders += 1;
			}
		} catch (error) {
			logger?.error({ error }, "Планировщик напоминаний не отработал");
		}

		try {
			const report = await runOnce();
			// Логируется только непустой проход: иначе журнал заполняется нулями.
			if (report && report.claimed > 0) {
				logger?.info({ ...report }, "Разбор очереди сообщений завершён");
			}
			if (report && report.releasedStuck > 0) {
				logger?.warn(
					{ releasedStuck: report.releasedStuck },
					"Возвращены зависшие отправки",
				);
			}
		} catch (error) {
			logger?.error({ error }, "Разбор очереди сообщений не удался");
		}
		schedule(intervalMs);
	};

	schedule(intervalMs);

	const handle: DispatchWorkerHandle = {
		enabled: true,
		stop: () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			timer = null;
			if (activeCommunicationWorkerHandle === handle) {
				activeCommunicationWorkerHandle = null;
			}
		},
		runOnce,
		scheduleRemindersOnce,
	};

	activeCommunicationWorkerHandle = handle;
	return handle;
}

/**
 * Канонический алиас для обратной совместимости и единообразия наименования.
 */
export const startDispatchWorker = startCommunicationDispatchWorker;

