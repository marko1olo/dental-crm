/**
 * @file scheduleManager.ts
 * @description Менеджер фоновых таймеров и регламентов (Reactive Wakeup).
 */

import { BoundedTtlMap } from "../../../lib/boundedTtlMap.js";
import { computeNextCronFireMs, parseCronExpression, type ParsedCronSchedule } from "./cronScheduleParser.js";
import type { WorkstationScheduleEntry } from "./desktopTypes.js";

const MAX_SET_TIMEOUT_MS = 2_147_483_647;

export class WorkstationScheduleManager {
	private static instance: WorkstationScheduleManager;
	private schedules = new BoundedTtlMap<string, WorkstationScheduleEntry>({
		maxEntries: 1000,
		ttlMs: 24 * 60 * 60_000,
		onEvict: (_id, entry) => {
			if (entry.timerHandle) {
				clearTimeout(entry.timerHandle);
				entry.timerHandle = undefined;
			}
		},
	});
	private counter = 0;

	private constructor() {}

	public static getInstance(): WorkstationScheduleManager {
		if (!WorkstationScheduleManager.instance) {
			WorkstationScheduleManager.instance = new WorkstationScheduleManager();
		}
		return WorkstationScheduleManager.instance;
	}

	public createOneShot(
		prompt: string,
		durationSeconds: number,
		timerCondition = "never",
		isDaemon = false,
	): WorkstationScheduleEntry {
		this.counter += 1;
		const scheduleId = `sched-${Date.now()}-${this.counter}`;
		const firesAt = new Date(Date.now() + durationSeconds * 1000);
		const entry: WorkstationScheduleEntry = {
			scheduleId,
			prompt,
			mode: "one_shot",
			durationSeconds,
			timerCondition,
			firesAtIso: firesAt.toISOString(),
			status: "active",
			iterationsFired: 0,
			isDaemon,
		};
		entry.timerHandle = setTimeout(() => {
			entry.status = "fired";
			entry.iterationsFired += 1;
		}, durationSeconds * 1000);
		entry.timerHandle.unref?.();
		this.schedules.set(scheduleId, entry);
		return entry;
	}

	public createCron(
		prompt: string,
		cronExpression: string,
		maxIterations?: number,
		isDaemon = false,
	): WorkstationScheduleEntry {
		const parsed = parseCronExpression(cronExpression);
		if (!parsed) {
			throw new Error(`Некорректное 5-позиционное cron-выражение: '${cronExpression}'.`);
		}
		const firstFireMs = computeNextCronFireMs(parsed, Date.now());
		if (firstFireMs === null) {
			throw new Error(`Не удалось вычислить ближайшее срабатывание для '${cronExpression}'.`);
		}
		this.counter += 1;
		const scheduleId = `cron-${Date.now()}-${this.counter}`;
		const entry: WorkstationScheduleEntry = {
			scheduleId,
			prompt,
			mode: "cron",
			cronExpression,
			firesAtIso: new Date(firstFireMs).toISOString(),
			status: "active",
			iterationsFired: 0,
			maxIterations,
			isDaemon,
		};
		this.armNextCronTick(entry, parsed, firstFireMs);
		this.schedules.set(scheduleId, entry);
		return entry;
	}

	private armNextCronTick(
		entry: WorkstationScheduleEntry,
		parsed: ParsedCronSchedule,
		targetFireMs: number,
	): void {
		if (entry.status !== "active") return;
		const remainingMs = Math.max(0, targetFireMs - Date.now());
		const delayMs = Math.min(remainingMs, MAX_SET_TIMEOUT_MS);
		const isFinalHop = remainingMs <= MAX_SET_TIMEOUT_MS;
		entry.timerHandle = setTimeout(() => {
			if (entry.status !== "active") return;
			if (!isFinalHop) {
				this.armNextCronTick(entry, parsed, targetFireMs);
				return;
			}
			entry.iterationsFired += 1;
			if (entry.maxIterations !== undefined && entry.iterationsFired >= entry.maxIterations) {
				entry.status = "fired";
				entry.timerHandle = undefined;
				return;
			}
			const nextFireMs = computeNextCronFireMs(parsed, Date.now());
			if (nextFireMs === null) {
				entry.status = "fired";
				entry.timerHandle = undefined;
				return;
			}
			entry.firesAtIso = new Date(nextFireMs).toISOString();
			this.armNextCronTick(entry, parsed, nextFireMs);
		}, delayMs);
		entry.timerHandle.unref?.();
	}

	public list(): Array<Omit<WorkstationScheduleEntry, "timerHandle">> {
		return Array.from(this.schedules.values()).map((s) => {
			const { timerHandle: _, ...safe } = s;
			return safe;
		});
	}

	public cancel(scheduleId: string): boolean {
		const entry = this.schedules.get(scheduleId);
		if (entry?.status !== "active") return false;
		if (entry.timerHandle) clearTimeout(entry.timerHandle);
		entry.status = "cancelled";
		return true;
	}

	public notifyTaskFinished(taskId: string): string[] {
		const earlyCancelledIds: string[] = [];
		for (const [id, entry] of this.schedules.entries()) {
			if (entry.status === "active") {
				if (entry.timerCondition === "any" || entry.timerCondition === taskId) {
					if (entry.timerHandle) clearTimeout(entry.timerHandle);
					entry.status = "early_cancelled";
					earlyCancelledIds.push(id);
				}
			}
		}
		return earlyCancelledIds;
	}

	public clear(): void {
		for (const entry of this.schedules.values()) {
			if (entry.timerHandle) clearTimeout(entry.timerHandle);
		}
		this.schedules.clear();
		this.counter = 0;
	}
}

export const workstationSchedules = WorkstationScheduleManager.getInstance();

