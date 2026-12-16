import { z } from "zod";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { parseResponseJsonSafe } from "../../lib/safeHttpJson.js";
import { createApiLogger } from "../../observability/logger.js";
import { logAndCountRejection } from "../../observability/detachedPromise.js";

/** F26: логгер для плавающего pollLoop-промиса. */
const pollingRunnerLogger = createApiLogger("TelegramPollingRunner");

const telegramGetUpdatesResponseSchema = z.object({
	ok: z.boolean(),
	result: z.array(z.object({ update_id: z.number() }).passthrough()).optional(),
	description: z.string().optional(),
});

export type TelegramPollingConfig = {
	botToken: string;
	organizationId: string;
	botConfigId?: string;
	pollIntervalMs?: number;
	timeoutSeconds?: number;
	onUpdate: (update: unknown) => Promise<void>;
	onError?: (error: Error) => void;
	onLog?: (message: string) => void;
};

/**
 * Автономный фоновый Long Polling раннер для Telegram-ботов.
 * Используется как отказоустойчивый fallback при отсутствии внешнего Webhook URL (за NAT, на dev VPS или в изолированных контурах клиник).
 */
export class TelegramPollingRunner {
	private isRunning = false;
	private lastUpdateId = 0;
	private abortController: AbortController | null = null;
	private currentTimeoutId: NodeJS.Timeout | null = null;

	constructor(private readonly config: TelegramPollingConfig) {}

	public start(): void {
		if (this.isRunning) return;
		this.isRunning = true;
		this.abortController = new AbortController();
		this.config.onLog?.(
			`[TelegramPollingRunner] Запуск Long Polling для организации ${this.config.organizationId}...`,
		);
		// F26: pollLoop имеет двойной try/catch внутри, но теперь финальный catch снаружи:
		// лог+метрика вместо потенциального unhandledRejection.
		void this.pollLoop().catch(
			logAndCountRejection(
				pollingRunnerLogger,
				"Telegram polling loop crashed",
				{ organizationId: this.config.organizationId },
			),
		);
	}

	public stop(): void {
		if (!this.isRunning) return;
		this.isRunning = false;
		if (this.currentTimeoutId) {
			clearTimeout(this.currentTimeoutId);
			this.currentTimeoutId = null;
		}
		if (this.abortController) {
			this.abortController.abort();
			this.abortController = null;
		}
		this.config.onLog?.(
			`[TelegramPollingRunner] Остановка Long Polling для организации ${this.config.organizationId}.`,
		);
	}

	public isActive(): boolean {
		return this.isRunning;
	}

	private async pollLoop(): Promise<void> {
		while (this.isRunning) {
			try {
				const updates = await this.fetchUpdates();
				if (updates && updates.length > 0) {
					for (const update of updates) {
						if (!this.isRunning) break;
						try {
							await this.config.onUpdate(update);
						} catch (processErr: unknown) {
							this.config.onError?.(
								processErr instanceof Error
									? processErr
									: new Error(String(processErr)),
							);
						}
					}
				}
			} catch (fetchErr: unknown) {
				if (!this.isRunning) break;
				this.config.onError?.(
					fetchErr instanceof Error ? fetchErr : new Error(String(fetchErr)),
				);
				// Задержка перед повторной попыткой при сетевой ошибке
				await new Promise((resolve) => {
					this.currentTimeoutId = setTimeout(
						resolve,
						this.config.pollIntervalMs || 3000,
					);
					this.currentTimeoutId.unref();
				});
			}
		}
	}

	private async fetchUpdates(): Promise<Array<{ update_id: number }> | null> {
		const offset = this.lastUpdateId > 0 ? this.lastUpdateId + 1 : 0;
		const timeout = this.config.timeoutSeconds || 20;

		const url = new URL(
			`https://api.telegram.org/bot${encodeURIComponent(this.config.botToken)}/getUpdates`,
		);
		url.searchParams.set("offset", String(offset));
		url.searchParams.set("timeout", String(timeout));
		url.searchParams.set("limit", "50");

		const controller = new AbortController();
		const runSignal = this.abortController?.signal;
		const onParentAbort = () => controller.abort(runSignal?.reason);
		if (runSignal) {
			if (runSignal.aborted) {
				controller.abort(runSignal.reason);
			} else {
				runSignal.addEventListener("abort", onParentAbort, { once: true });
			}
		}
		// Общий таймаут запроса = timeout + 5 сек запас (охватывает и чтение тела ответа)
		const timer = setTimeout(() => controller.abort(), (timeout + 5) * 1000);
		timer.unref();

		try {
			const res = await outboundCircuitBreakerRegistry.fetchWithCircuit(
				"telegram",
				url.toString(),
				{
					method: "GET",
					signal: controller.signal,
				},
				{ requestTimeoutMs: (timeout + 5) * 1000 },
			);

			if (!res.ok) {
				throw new Error(
					`Telegram getUpdates вернул статус ${res.status}: ${res.statusText}`,
				);
			}

			const jsonResult = await parseResponseJsonSafe(res, {
				provider: "telegram",
				operation: "getUpdates",
			});
			const parsed = telegramGetUpdatesResponseSchema.safeParse(jsonResult.data);
			if (!parsed.success || !parsed.data.ok || !Array.isArray(parsed.data.result)) {
				const description = parsed.success ? parsed.data.description : undefined;
				throw new Error(
					description || "getUpdates вернул некорректный ответ.",
				);
			}
			const updates = parsed.data.result;

			if (updates.length > 0) {
				const maxId = Math.max(...updates.map((u) => u.update_id));
				if (maxId > this.lastUpdateId) {
					this.lastUpdateId = maxId;
				}
			}

			return updates;
		} finally {
			clearTimeout(timer);
			runSignal?.removeEventListener("abort", onParentAbort);
		}
	}
}
