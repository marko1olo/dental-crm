import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY } from "../../../../lib/safeLocalStorage";
import { Register } from "../RegisterContainer";
import { RegisterFormFields } from "../RegisterFormFields";
import {
	NETWORK_REGISTRATION_ERROR_MESSAGE,
	isNetworkUnavailableError,
	submitClinicRegistration,
} from "../useRegister";

describe("D-04 / Mine 4 useRegister: честные ошибки API, отключение дефолтного демо-сида и 0 фантомных localStorage-сессий", () => {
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

	it("при 400/409/422/500 от сервера не пишет токен в localStorage, не даёт success-тост и возвращает ошибку", async () => {
		const storageMap = new Map<string, string>();
		const prevStorage: unknown = Reflect.get(globalThis, "localStorage");
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => storageMap.get(k) ?? null,
				setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
				removeItem: (k: string) => { storageMap.delete(k); },
				clear: () => { storageMap.clear(); },
			},
		});
		try {
			for (const status of [400, 409, 422, 500]) {
				const toasts: Array<{ text: string; type: string }> = [];
				let onlineCalled = 0;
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
					},
				);

				assert.equal(outcome.outcome, "server_error");
				assert.equal(outcome.status, status);
				assert.equal(onlineCalled, 0);
				assert.equal(storageMap.get(DENTE_CLINIC_TOKEN_KEY), undefined);
				assert.equal(storageMap.get(DENTE_STAFF_TOKEN_KEY), undefined);
				assert.equal(toasts.some((t) => t.type === "success"), false);
				assert.equal(toasts.at(-1)?.type, "error");
				if (status === 409) {
					assert.equal(outcome.message, "Этот email уже зарегистрирован");
				} else {
					assert.equal(outcome.message.includes("HTTP"), false);
				}
			}
		} finally {
			if (prevStorage === undefined) {
				Reflect.deleteProperty(globalThis, "localStorage");
			} else {
				Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevStorage });
			}
		}
	});

	it("при HttpResponseError (битый/неполный ответ сервера) не создаёт фантомный локальный кабинет", async () => {
		let onlineCalled = 0;
		const toasts: Array<{ text: string; type: string }> = [];
		const err = new HttpResponseError("Сервер вернул неполные данные регистрации", 502);
		assert.equal(isNetworkUnavailableError(err), false);

		const outcome = await submitClinicRegistration(
			{ scale: "clinic", name: "Улыбка", email: "admin@smile.example", password: "password123", seedDemoData: false },
			{
				registerApi: async () => { throw err; },
				notify: (text, type) => { toasts.push({ text, type }); },
				warn: () => {},
				onOnlineSuccess: () => { onlineCalled += 1; },
			},
		);

		assert.equal(outcome.outcome, "server_error");
		assert.equal(outcome.status, 502);
		assert.equal(onlineCalled, 0);
		assert.equal(toasts.some((t) => t.type === "success"), false);
	});

	it("при обрыве сети (TypeError) НЕ фабрикует local-token и org-custom, а честно показывает ошибку с «Повторить»", async () => {
		const storageMap = new Map<string, string>();
		const prevStorage: unknown = Reflect.get(globalThis, "localStorage");
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: {
				getItem: (k: string) => storageMap.get(k) ?? null,
				setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
				removeItem: (k: string) => { storageMap.delete(k); },
				clear: () => { storageMap.clear(); },
			},
		});
		try {
			const toasts: Array<{ text: string; type: string }> = [];
			let onlineCalled = 0;
			const netErr = new TypeError("Failed to fetch");
			assert.equal(isNetworkUnavailableError(netErr), true);

			const outcome = await submitClinicRegistration(
				{ scale: "solo", name: "Иванов", email: "+7 (999) 123-45-67", password: "password123", seedDemoData: false },
				{
					registerApi: async () => { throw netErr; },
					notify: (text, type) => { toasts.push({ text, type }); },
					warn: () => {},
					onOnlineSuccess: () => { onlineCalled += 1; },
				},
			);

			assert.equal(outcome.outcome, "network_error");
			assert.equal(outcome.message, NETWORK_REGISTRATION_ERROR_MESSAGE);
			assert.equal(onlineCalled, 0);
			assert.equal(storageMap.size, 0, "При обрыве сети в localStorage не должно записываться ни одного фантомного токена");
			assert.equal(toasts.length, 1);
			assert.equal(toasts[0]?.type, "error");
			assert.equal(toasts[0]?.text, NETWORK_REGISTRATION_ERROR_MESSAGE);
		} finally {
			if (prevStorage === undefined) {
				Reflect.deleteProperty(globalThis, "localStorage");
			} else {
				Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevStorage });
			}
		}
	});

	it("при ошибке регистрации форма показывает баннер с текстом ошибки и кнопкой «Повторить»", () => {
		const html = renderToStaticMarkup(
			React.createElement(RegisterFormFields, {
				scale: "solo",
				name: "Иванов",
				setName: () => {},
				email: "doc@clinic.example",
				setEmail: () => {},
				password: "password123",
				setPassword: () => {},
				showPassword: false,
				setShowPassword: () => {},
				seedDemoData: false,
				setSeedDemoData: () => {},
				loading: false,
				errorMessage: NETWORK_REGISTRATION_ERROR_MESSAGE,
				onSubmit: () => {},
			}),
		);
		assert.ok(html.includes('data-testid="register-error-banner"'));
		assert.ok(html.includes('data-testid="register-retry-btn"'));
		assert.ok(html.includes("Повторить"));
		assert.ok(html.includes("Введённые данные остались в форме"));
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
			},
		);

		assert.equal(outcome.outcome, "online_success");
		assert.equal(receivedDemoFlag, false);
		assert.equal(onlineCalls, 1);
		assert.equal(toasts[0]?.type, "success");
	});
});
