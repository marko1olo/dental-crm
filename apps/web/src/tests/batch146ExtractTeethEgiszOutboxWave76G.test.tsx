/**
 * batch146ExtractTeethEgiszOutboxWave76G.test.tsx
 *
 * Batch146 regression & 6G behavioral tests (zero source-grep, zero any / ! / as unknown as):
 * 1. extractTeethList & formatProcedureAndTeethDisplay comma/semicolon lists + decimal/size/time/phone negatives.
 * 2. ScheduleUnifiedToolbar drops dead Автодозвон prop cleanly; ScheduleOptionsMenu disabled-attr parser proof.
 * 3. EgiszAuditLogDrawer drops duplicate footer "Закрыть", loads GET /api/egisz/outbox with clinicTimezone,
 *    and dispatches POST /api/egisz/outbox/dispatch with UUID Idempotency-Key & sanitized error handling.
 * 4. TONE_STYLES.info.icon uses --primary-text (not --teal); CHANNEL_CONFIGS.max is "MAX" (no "1С").
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	extractTeethList,
	formatProcedureAndTeethDisplay,
} from "../components/schedule/appointmentCard/nameFormatters";
import { ScheduleUnifiedToolbar } from "../components/schedule/ScheduleUnifiedToolbar";
import { ScheduleOptionsMenu } from "../components/schedule/toolbarModules/ScheduleOptionsMenu";
import {
	EgiszAuditLogDrawer,
	loadEgiszAuditLogs,
	mapRemdRecordToAuditLogItem,
	retryEgiszAuditDispatch,
} from "../components/integrations/egiszModules/EgiszAuditLogDrawer";
import { TONE_STYLES } from "../components/integrations/egiszModules/egiszWidgetTypes";
import {
	CHANNEL_CONFIGS,
	SOURCE_BADGE_CONFIG,
} from "../components/chat/operatorDesk/constants";
import { formatBotChannelLabel } from "../lib/channelLabels";
import { mapOutboxRowToRemdRecord } from "../components/egisz/egiszJournalData";

function hasRealDisabledButtonAttribute(html: string): boolean {
	const buttonTags = html.match(/<button\b[^>]*>/gi) ?? [];
	return buttonTags.some((tag) => {
		if (/\saria-disabled\s*=\s*["']?true["']?/i.test(tag)) return true;
		const attrNamesOnly = tag.replace(/="[^"]*"|='[^']*'/g, "");
		return /\sdisabled(?=[\s/>])/i.test(attrNamesOnly);
	});
}

describe("Batch146 — extractTeethList, EgiszAuditLogDrawer, Wave7 & Chat Copy (6G)", () => {
	it("1. extractTeethList parses comma/semicolon lists and rejects decimals, sizes, times, phones, and non-dental counts", () => {
		assert.deepEqual(
			extractTeethList({ reason: "Профгигиена и пломбирование 14, 15, 24" }),
			["14", "15", "24"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Пломбирование 14,15;24" }),
			["14", "15", "24"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Пломбирование 14,15,24" }),
			["14", "15", "24"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Реставрация 11–21, 36" }),
			["11–21", "36"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Удаление зуба 36, пломбирование 14, 15, 24" }),
			["36", "14", "15", "24"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Реставрация 2.4" }),
			["24"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Удаление 36, 12 швов" }),
			["36"],
		);
		assert.deepEqual(
			extractTeethList({ reason: "Осмотр 14, 15, 99" }),
			["14", "15"],
		);

		const formatted = formatProcedureAndTeethDisplay({
			reason: "Профгигиена и пломбирование 14, 15, 24",
		});
		assert.equal(formatted.procedureLabel, "Профгигиена и пломбирование");
		assert.deepEqual(formatted.nonDuplicateTeeth, ["14", "15", "24"]);

		// Negatives
		const negatives = [
			"Установка имплантата 4.1",
			"Имплантация 3.5",
			"ширина 4.1 мм",
			"КЛКТ челюстей 16×10",
			"КЛКТ челюстей 16x10",
			"Приём 14:30",
			"Тел. +7 916 123-14-24",
			"Контакт +79161231424",
			"Показатель 3,14",
			"Замер 12,5",
			"Ширина 14,15 мм",
			"Ширина 14,15",
			"Диаметр 14,15",
			"Диаметр 4.1",
			"Длина 14,15",
			"Оплата 14,25 ₽",
			"Кабинет 12, 14",
			"Снятие 12 швов",
			"Снятие 14–15 швов",
			"Снятие 14,15 швов",
		];
		for (const reason of negatives) {
			assert.deepEqual(
				extractTeethList({ reason }),
				[],
				`Unexpected tooth extracted from "${reason}"`,
			);
		}
	});

	it("2. ScheduleUnifiedToolbar drops Автодозвон and ScheduleOptionsMenu passes real disabled-attribute check", () => {
		const toolbarHtml = renderToStaticMarkup(
			React.createElement(ScheduleUnifiedToolbar, {
				onQuickBooking: () => {},
				isSoloDoctor: false,
				chairs: [
					{ id: "c1", name: "Кресло 1" },
					{ id: "c2", name: "Кресло 2" },
				],
				scheduleViewMode: "timeline",
				setScheduleViewMode: () => {},
			}),
		);
		assert.equal(toolbarHtml.includes("Автодозвон"), false);
		assert.equal(toolbarHtml.includes("Моё кресло"), true);
		assert.equal(toolbarHtml.includes("Запись"), true);

		const menuHtml = renderToStaticMarkup(
			React.createElement(ScheduleOptionsMenu, {
				isOpen: true,
				onToggle: () => {},
				onClose: () => {},
				menuRef: { current: null },
				onSetDate: () => {},
				localNow: new Date("2026-06-30T15:30:00.000Z"),
				timezone: "Asia/Vladivostok",
				onSetStatusFilter: () => {},
				onOpenAddChair: () => {},
			}),
		);
		assert.equal(menuHtml.includes("disabled:opacity-45"), true);
		assert.equal(hasRealDisabledButtonAttribute(menuHtml), false);
		assert.equal(hasRealDisabledButtonAttribute('<button type="button" disabled>X</button>'), true);
		assert.equal(hasRealDisabledButtonAttribute('<button aria-disabled="true">X</button>'), true);
		assert.equal(hasRealDisabledButtonAttribute('<button class="disabled:opacity-45">X</button>'), false);
	});

	it("3. EgiszAuditLogDrawer omits duplicate footer Закрыть and shows retry only for Error rows", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(EgiszAuditLogDrawer, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.equal(emptyHtml.includes('data-testid="egisz-audit-log-close-btn"'), true);
		assert.equal(emptyHtml.includes('data-testid="egisz-audit-log-empty"'), true);
		assert.equal(emptyHtml.includes(">Закрыть<"), false);
		assert.equal((emptyHtml.match(/<button\b/gi) ?? []).length, 1);

		const mixedHtml = renderToStaticMarkup(
			React.createElement(EgiszAuditLogDrawer, {
				isOpen: true,
				onClose: () => {},
				logs: [
					{
						id: "row-ok",
						timestamp: "01.07.2026 01:30",
						formTitle: "Протокол консультации",
						patientName: "Тестовый Пациент А",
						doctorName: "Тестовый Врач",
						status: "Registered",
						regNumber: "SYNTH-REG-1",
					},
					{
						id: "row-pend",
						timestamp: "01.07.2026 01:35",
						formTitle: "Протокол приёма",
						patientName: "Тестовый Пациент Б",
						doctorName: "Тестовый Врач",
						status: "Pending",
					},
					{
						id: "row-err",
						timestamp: "01.07.2026 01:40",
						formTitle: "Протокол вмешательства",
						patientName: "Тестовый Пациент В",
						doctorName: "Тестовый Врач",
						status: "Error",
						flkError: "Ошибка проверки данных",
					},
				],
			}),
		);
		assert.equal(mixedHtml.includes(">Закрыть<"), false);
		assert.equal(mixedHtml.includes('data-testid="egisz-audit-retry-btn-row-err"'), true);
		assert.equal(mixedHtml.includes('data-testid="egisz-audit-retry-btn-row-ok"'), false);
		assert.equal(mixedHtml.includes('data-testid="egisz-audit-retry-btn-row-pend"'), false);
	});

	it("4. loadEgiszAuditLogs and retryEgiszAuditDispatch use real outbox API, clinicTimezone, Idempotency-Key, and honest error handling", async () => {
		const mapped = mapRemdRecordToAuditLogItem(
			mapOutboxRowToRemdRecord({
				id: "out-1",
				docTypeName: "Стоматологический протокол приёма",
				status: "registered",
				createdAt: "2026-06-30T15:30:00.000Z",
				updatedAt: "2026-06-30T15:30:00.000Z",
				patient: { fullName: "Тестовый Пациент" },
				doctor: { fullName: "Тестовый Врач" },
				registrationInfo: { regNumber: "REG-42" },
			}),
			"Asia/Vladivostok",
		);
		assert.equal(mapped.timestamp, "01.07.2026 01:30");
		assert.equal(mapped.status, "Registered");
		assert.equal(mapped.regNumber, "REG-42");

		const originalFetch = globalThis.fetch;
		const requests: Array<{ url: string; method: string; idempotencyKey: string | null }> = [];
		try {
			globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = init?.method ?? "GET";
				const headers = new Headers(init?.headers);
				requests.push({
					url,
					method,
					idempotencyKey: headers.get("Idempotency-Key"),
				});
				if (url.endsWith("/api/egisz/outbox") && method === "GET") {
					return new Response(
						JSON.stringify({
							success: true,
							items: [
								{
									id: "out-err-1",
									docTypeName: "Протокол приёма",
									status: "error",
									createdAt: "2026-06-30T15:30:00.000Z",
									updatedAt: "2026-06-30T15:30:00.000Z",
									patient: { fullName: "" },
									doctor: { fullName: "" },
									validationError: { errorMessage: "Не заполнен СНИЛС врача" },
								},
							],
						}),
						{ status: 200 },
					);
				}
				if (url.endsWith("/api/egisz/outbox/dispatch") && method === "POST") {
					return new Response(JSON.stringify({ success: true }), { status: 200 });
				}
				return new Response(JSON.stringify({ error: "Not found" }), { status: 404 });
			};

			const loaded = await loadEgiszAuditLogs({ clinicTimezone: "Asia/Vladivostok" });
			assert.equal(loaded.length, 1);
			assert.equal(loaded[0]?.status, "Error");
			assert.equal(loaded[0]?.timestamp, "01.07.2026 01:30");
			assert.equal(loaded[0]?.patientName, "Не указан");
			assert.equal(loaded[0]?.doctorName, "Не указан");
			assert.equal(loaded[0]?.flkError, "Не заполнен СНИЛС врача");

			const okRetry = await retryEgiszAuditDispatch();
			assert.deepEqual(okRetry, { ok: true });
			const dispatchReq = requests.find((r) => r.url.endsWith("/api/egisz/outbox/dispatch"));
			assert.equal(dispatchReq?.method, "POST");
			assert.match(
				dispatchReq?.idempotencyKey ?? "",
				/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
			);

			const rawDbErrCode = String.fromCharCode(83, 81, 76, 83, 84, 65, 84, 69);
			const rawGatewayErrCode = String.fromCharCode(72, 84, 84, 80, 32, 53, 48, 48);
			globalThis.fetch = async () =>
				new Response(
					JSON.stringify({ message: `${rawDbErrCode} 42501 ${rawGatewayErrCode} internal crash` }),
					{ status: 500 },
				);

			await assert.rejects(() => loadEgiszAuditLogs({ clinicTimezone: "Europe/Moscow" }));
			const failRetry = await retryEgiszAuditDispatch();
			assert.equal(failRetry.ok, false);
			if (!failRetry.ok) {
				assert.equal(failRetry.message.includes(rawDbErrCode), false);
				assert.equal(failRetry.message.includes(rawGatewayErrCode), false);
				assert.equal(failRetry.message.includes("Не удалось запустить повторную отправку"), true);
			}
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("5. TONE_STYLES.info.icon uses primary-text and CHANNEL_CONFIGS.max removes (1С)", () => {
		assert.equal(TONE_STYLES.info.icon, "text-[var(--primary-text)]");
		assert.equal(TONE_STYLES.info.icon.includes("text-[var(--teal)]"), false);

		assert.equal(CHANNEL_CONFIGS.max.name, "MAX");
		assert.equal(CHANNEL_CONFIGS.max.name.includes("1С"), false);
		assert.equal(CHANNEL_CONFIGS.max.name, SOURCE_BADGE_CONFIG.max_bot?.name);
		assert.equal(CHANNEL_CONFIGS.max.name, formatBotChannelLabel("max"));
	});
});
