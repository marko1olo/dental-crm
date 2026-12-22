import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { Register } from "../RegisterContainer";
import {
	OFFLINE_LOCAL_REGISTRATION_WARNING,
	isNetworkUnavailableError,
	submitClinicRegistration,
} from "../useRegister";

describe("D-04 useRegister: честные ошибки API, отключение дефолтного демо-сида и офлайн-баннер", () => {
	it("чекбокс демо-данных выключен по умолчанию и подписан без эмодзи и сленга", () => {
		const html = renderToStaticMarkup(
			React.createElement(Register, {
				onSuccess: () => {},
				onSwitchToLogin: () => {},
			}),
		);
		assert.ok(html.includes("Добавить примеры пациентов и расписания"));
		assert.equal(html.includes("✨"), false);
		assert.equal(/<input[^>]*type="checkbox"[^>]*\schecked(?:=|[\s/>])/i.test(html), false);
	});

	it("при 409/422/500 от сервера не вызывает локальный fallback, не даёт success-тост и возвращает ошибку", async () => {
		for (const status of [400, 409, 422, 500]) {
			const toasts: Array<{ text: string; type: string }> = [];
			let onlineCalled = 0;
			let offlineCalled = 0;
			const outcome = await submitClinicRegistration(
				{
					scale: "solo",
					name: "Смирнов",
					email: "doc@clinic.example",
					password: "secretpassword",
					seedDemoData: false,
				},
				{
					registerApi: async () => ({
						ok: false,
						status,
						message: status === 409 ? "Этот email уже зарегистрирован" : `Ошибка сервера (HTTP ${status})`,
					}),
					notify: (text, type) => { toasts.push({ text, type }); },
					warn: () => {},
					onOnlineSuccess: () => { onlineCalled += 1; },
					onOfflineFallback: () => { offlineCalled += 1; return "org-custom-should-not-run"; },
				},
			);

			assert.equal(outcome.outcome, "server_error");
			assert.equal(outcome.status, status);
			assert.equal(onlineCalled, 0);
			assert.equal(offlineCalled, 0);
			assert.equal(toasts.some((t) => t.type === "success"), false);
			assert.equal(toasts.at(-1)?.type, "error");
			if (status === 409) {
				assert.equal(outcome.message, "Этот email уже зарегистрирован");
			} else {
				assert.equal(outcome.message.includes("HTTP"), false);
			}
		}
	});

	it("при HttpResponseError (битый/неполный ответ сервера) также не создаёт фантомный локальный кабинет", async () => {
		let offlineCalled = 0;
		const toasts: Array<{ text: string; type: string }> = [];
		const err = new HttpResponseError("Сервер вернул неполные данные регистрации", 502);
		assert.equal(isNetworkUnavailableError(err), false);

		const outcome = await submitClinicRegistration(
			{ scale: "clinic", name: "Улыбка", email: "admin@smile.example", password: "password123", seedDemoData: false },
			{
				registerApi: async () => { throw err; },
				notify: (text, type) => { toasts.push({ text, type }); },
				warn: () => {},
				onOnlineSuccess: () => {},
				onOfflineFallback: () => { offlineCalled += 1; return "org-custom-bad"; },
			},
		);

		assert.equal(outcome.outcome, "server_error");
		assert.equal(outcome.status, 502);
		assert.equal(offlineCalled, 0);
		assert.equal(toasts.some((t) => t.type === "success"), false);
	});

	it("при реальном обрыве сети (TypeError) открывает локальный режим с честным warning-тостом и без принудительных демо-данных", async () => {
		const toasts: Array<{ text: string; type: string }> = [];
		const fallbackCalls: Array<{ seedDemoData: boolean; scale: string }> = [];
		const netErr = new TypeError("Failed to fetch");
		assert.equal(isNetworkUnavailableError(netErr), true);

		const outcome = await submitClinicRegistration(
			{ scale: "solo", name: "Иванов", email: "+7 (999) 123-45-67", password: "password123", seedDemoData: false },
			{
				registerApi: async () => { throw netErr; },
				notify: (text, type) => { toasts.push({ text, type }); },
				warn: () => {},
				onOnlineSuccess: () => {},
				onOfflineFallback: (params) => {
					fallbackCalls.push({ seedDemoData: params.seedDemoData, scale: params.scale });
					return "org-offline-1";
				},
			},
		);

		assert.equal(outcome.outcome, "offline_local");
		assert.equal(fallbackCalls.length, 1);
		assert.equal(fallbackCalls[0]?.seedDemoData, false);
		assert.equal(toasts.length, 1);
		assert.equal(toasts[0]?.type, "warning");
		assert.equal(toasts[0]?.text, OFFLINE_LOCAL_REGISTRATION_WARNING);
	});

	it("при успешном ответе API передаёт withDemoData=false по выбору пользователя и вызывает onOnlineSuccess", async () => {
		let receivedDemoFlag: boolean | null = null;
		let onlineCalls = 0;
		const toasts: Array<{ text: string; type: string }> = [];

		const outcome = await submitClinicRegistration(
			{ scale: "solo", name: "Петров", email: "petrov@clinic.example", password: "password123", seedDemoData: false },
			{
				registerApi: async (payload) => {
					receivedDemoFlag = payload.withDemoData;
					return {
						ok: true,
						data: { clinicToken: "ct-1", staffToken: "st-1", organizationId: "org-1", userId: "u-1" },
					};
				},
				notify: (text, type) => { toasts.push({ text, type }); },
				warn: () => {},
				onOnlineSuccess: () => { onlineCalls += 1; },
				onOfflineFallback: () => "should-not-run",
			},
		);

		assert.equal(outcome.outcome, "online_success");
		assert.equal(receivedDemoFlag, false);
		assert.equal(onlineCalls, 1);
		assert.equal(toasts[0]?.type, "success");
	});
});
