/**
 * unhandledRejectionPolicy.ts — гранулированная политика unhandledRejection (R24 P0, F26).
 *
 * КОНТРАКТ (не «тихий проглот»):
 *  - Каждая unhandled rejection в рантайме обязана быть видимой:
 *      1. лог error с полным стеком (санитизированным) и correlation ID из ALS-контекста запроса;
 *      2. инкремент метрики `dente_unhandled_rejections_total` (Prometheus);
 *      3. процесс ПРОДОЛЖАЕТ жить — плавающий промис фонового воркера не кладёт сервер для всех клиник.
 *  - Fail-fast остаётся для действительно невосстановимых состояний:
 *      - init-фаза сервера (до app.ready()/listen) — частично инициализированный сервер не отвечает 200;
 *      - шторм-бюджет: если rejection'ов больше N за окно — fail-fast вместо зомби-состояния;
 *      - uncaughtException — обрабатывается отдельно и остаётся fatal.
 *  - Легальное подавление ERR_HTTP_HEADERS_SENT сохранено (раньше это был единственный кейс).
 *  - Аварийный рубильник: env `DENTE_UNHANDLED_REJECTION_FATAL=1` возвращает старое
 *    поведение (fatal на любой rejection), по умолчанию выключен.
 */

export interface UnhandledRejectionPolicyLogger {
	error: (obj: unknown, msg: string) => void;
	fatal: (obj: unknown, msg: string) => void;
}

export interface UnhandledRejectionPolicyDeps {
	logger: UnhandledRejectionPolicyLogger;
	/** Достаёт correlation ID из ALS-контекста активного HTTP-запроса (или null). */
	getCorrelationId: () => string | null;
	/** Инкремент прометеус-счётчика dente_unhandled_rejections_total. */
	incrementMetric: () => void;
	/** Injectable exit для тестов (по умолчанию process.exit). */
	fatalExit?: (code: number) => void;
	/** Аварийный рубильник: вернуть старое fatal-поведение (default: false). */
	fatalOnRuntime?: boolean | undefined;
	/** Порог защиты от шторма: после N rejection за окно — fail-fast (зомби-защита). */
	runtimeRejectionBudget?: number | undefined;
	/** Окно бюджета в мс (default: 60_000). */
	runtimeRejectionBudgetWindowMs?: number | undefined;
}

export type UnhandledRejectionPhase = "init" | "runtime";

export interface HandleRejectionOptions {
	phase?: UnhandledRejectionPhase | undefined;
	reason: unknown;
	promise?: Promise<unknown> | undefined;
}

export interface UnhandledRejectionPolicyHandle {
	/** Обработка одного rejection (используется и process-хендлером, и тестами). */
	handleRejection: (options: HandleRejectionOptions) => void;
	/** Перевод политики в рантайм-фазу (после app.listen/ready). */
	markRuntimePhase: () => void;
	/** Текущая фаза (для тестов). */
	getPhase: () => UnhandledRejectionPhase;
	/** Снимает process-хендлер (для тестов). */
	dispose: () => void;
}

const DEFAULT_REJECTION_BUDGET = 20;
const DEFAULT_BUDGET_WINDOW_MS = 60_000;

function describeReason(reason: unknown): Record<string, unknown> {
	if (reason instanceof Error) {
		return {
			name: reason.name,
			message: reason.message,
			stack: reason.stack,
		};
	}
	if (typeof reason === "object" && reason !== null) {
		return reason as Record<string, unknown>;
	}
	return { reason: String(reason) };
}

export function installUnhandledRejectionPolicy(
	deps: UnhandledRejectionPolicyDeps,
): UnhandledRejectionPolicyHandle {
	const fatalExit = deps.fatalExit ?? ((code: number) => process.exit(code));
	const budget =
		Number.isFinite(deps.runtimeRejectionBudget) && (deps.runtimeRejectionBudget ?? 0) > 0
			? (deps.runtimeRejectionBudget as number)
			: DEFAULT_REJECTION_BUDGET;
	const budgetWindowMs =
		Number.isFinite(deps.runtimeRejectionBudgetWindowMs) &&
		(deps.runtimeRejectionBudgetWindowMs ?? 0) > 0
			? (deps.runtimeRejectionBudgetWindowMs as number)
			: DEFAULT_BUDGET_WINDOW_MS;

	let phase: UnhandledRejectionPhase = "init";
	let rejectionTimestamps: number[] = [];

	const handleRejection = ({
		phase: phaseOverride,
		reason,
	}: HandleRejectionOptions): void => {
		const effectivePhase = phaseOverride ?? phase;
		const described = describeReason(reason);
		const reasonCode =
			typeof described.code === "string" ? described.code : undefined;
		const reasonMessage = typeof described.message === "string" ? described.message : "";

		// Легальное подавление: ERR_HTTP_HEADERS_SENT — известный шум откликов Fastify.
		if (
			reasonCode === "ERR_HTTP_HEADERS_SENT" ||
			reasonMessage.includes("Cannot set headers after they are sent")
		) {
			deps.logger.error(
				{ reason: described },
				"ERR_HTTP_HEADERS_SENT caught in unhandledRejection; suppressing crash to keep server live",
			);
			return;
		}

		// Init-фаза: truly невосстановимо — частично инициализированный сервер не должен жить.
		if (effectivePhase === "init" || deps.fatalOnRuntime === true) {
			deps.logger.fatal(
				{ err: described, phase: effectivePhase },
				deps.fatalOnRuntime === true
					? "Unhandled Rejection (DENTE_UNHANDLED_REJECTION_FATAL=1). Shutting down..."
					: "Unhandled Rejection during server INIT phase. Shutting down (fail-fast)...",
			);
			fatalExit(1);
			return;
		}

		const now = Date.now();
		rejectionTimestamps = rejectionTimestamps.filter((ts) => now - ts < budgetWindowMs);
		rejectionTimestamps.push(now);

		// Фаза runtime: log + metric + live.
		const correlationId = deps.getCorrelationId();
		deps.logger.error(
			{
				err: described,
				correlationId,
				unhandledRejectionCount: rejectionTimestamps.length,
				rejectionBudget: budget,
			},
			`Unhandled Rejection caught (process stays alive). Correlation ID: ${correlationId ?? "<none>"}`,
		);
		deps.incrementMetric();

		// Зомби-защита: шторм rejection'ов = деградировавшее состояние — fail-fast.
		if (rejectionTimestamps.length > budget) {
			deps.logger.fatal(
				{ count: rejectionTimestamps.length, budgetWindowMs },
				"Unhandled Rejection storm budget exhausted — failing fast to avoid zombie state",
			);
			fatalExit(1);
		}
	};

	const listener = (reason: unknown, promise: Promise<unknown>): void => {
		handleRejection({ reason, promise });
	};
	process.on("unhandledRejection", listener);

	return {
		handleRejection,
		markRuntimePhase: () => {
			phase = "runtime";
		},
		getPhase: () => phase,
		dispose: () => {
			process.removeListener("unhandledRejection", listener);
		},
	};
}
