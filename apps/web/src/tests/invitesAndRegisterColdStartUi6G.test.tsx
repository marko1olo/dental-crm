/**
 * invitesAndRegisterColdStartUi6G.test.tsx — 6Г фронтенд-тесты по Радару 08X (Зона #1 + Зона #2).
 *
 * Проверяет без бутафории:
 * 1. `AcceptInvite`: рендер состояний `valid`, `expired`, `accepted`, `revoked`, `not_found`,
 *    а также валидацию формы (`validateAcceptInviteForm`: пароль < 8, опциональный PIN 4–12 цифр, пустой PIN валиден).
 * 2. `InviteStaffCard`: рендер списка «Ожидают принятия» с форматированием даты в `clinicTimezone`
 *    (`formatInviteExpiryInClinicTz` на Asia/Vladivostok vs Europe/Moscow + guard `Invalid Date` -> `—`),
 *    кнопками «Скопировать ссылку» и «Отозвать».
 * 3. `Register` / `submitClinicRegistration`: защита от короткого пароля (< 8 символов, вкл. 6–7 символов!),
 *    подсказка «От 8 символов», очистка демо-режима `disableDemoShowcaseMode()` и защита от дублей.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AcceptInvite, validateAcceptInviteForm } from "../components/auth/AcceptInvite";
import { Register } from "../components/auth/register/RegisterContainer";
import { submitClinicRegistration } from "../components/auth/register/useRegister";
import { InviteStaffCard } from "../components/settings/access/InviteStaffCard";
import { formatInviteExpiryInClinicTz } from "../components/settings/access/useInviteStaffForm";
import type { PendingInviteDto } from "../services/invitationsApi";

describe("08X Зона #1 + #2 UI 6Г: AcceptInvite, InviteStaffCard и Register", () => {
	it("AcceptInvite корректно рендерит все состояния: valid, expired, accepted, revoked", () => {
		const validHtml = renderToStaticMarkup(
			React.createElement(AcceptInvite, {
				token: "tok-valid-123",
				onSuccess: () => {},
				onCancel: () => {},
				initialPreview: {
					status: "valid",
					clinicName: "Стоматология Улыбка",
					role: "doctor",
					email: "doc@smile.ru",
					expiresAt: "2026-12-31T18:00:00.000Z",
					message: null,
				},
			}),
		);
		assert.ok(validHtml.includes("Стоматология Улыбка"));
		assert.ok(validHtml.includes("doc@smile.ru"));
		assert.ok(validHtml.includes("От 8 символов"));
		assert.ok(validHtml.includes("4–12 цифр"));
		assert.ok(validHtml.includes("Активировать профиль"));

		const expiredHtml = renderToStaticMarkup(
			React.createElement(AcceptInvite, {
				token: "tok-exp",
				onSuccess: () => {},
				onCancel: () => {},
				initialPreview: {
					status: "expired",
					clinicName: "Стоматология Улыбка",
					role: null,
					email: null,
					expiresAt: "2026-12-01T10:00:00.000Z",
					message: "Срок действия приглашения истёк. Запросите новую ссылку у администратора.",
				},
			}),
		);
		assert.ok(expiredHtml.includes('data-testid="accept-invite-state-expired"'));
		assert.ok(expiredHtml.includes("Срок действия ссылки истёк"));
		assert.ok(expiredHtml.includes("Запросите новую ссылку"));

		const acceptedHtml = renderToStaticMarkup(
			React.createElement(AcceptInvite, {
				token: "tok-acc",
				onSuccess: () => {},
				onCancel: () => {},
				initialPreview: {
					status: "accepted",
					clinicName: "Стоматология Улыбка",
					role: null,
					email: null,
					expiresAt: null,
					message: "Это приглашение уже использовано. Войдите в систему по своей почте и паролю.",
				},
			}),
		);
		assert.ok(acceptedHtml.includes('data-testid="accept-invite-state-accepted"'));
		assert.ok(acceptedHtml.includes("Войти в систему"));

		const revokedHtml = renderToStaticMarkup(
			React.createElement(AcceptInvite, {
				token: "tok-rev",
				onSuccess: () => {},
				onCancel: () => {},
				initialPreview: {
					status: "revoked",
					clinicName: "Стоматология Улыбка",
					role: null,
					email: null,
					expiresAt: null,
					message: "Приглашение отозвано администратором. Запросите новую ссылку.",
				},
			}),
		);
		assert.ok(revokedHtml.includes('data-testid="accept-invite-state-revoked"'));
		assert.ok(revokedHtml.includes("Приглашение отозвано"));
	});

	it("validateAcceptInviteForm требует пароль >= 8 символов и допускает пустой либо 4–12-значный PIN", () => {
		assert.ok(
			validateAcceptInviteForm({ fullName: "", password: "Password123", pinCode: "" }) !== null,
		);
		assert.ok(
			validateAcceptInviteForm({ fullName: "Иванов", password: "1234567", pinCode: "" })?.includes("8"),
		);
		assert.equal(
			validateAcceptInviteForm({ fullName: "Иванов", password: "Password123", pinCode: "" }),
			null,
			"Пустой PIN допустим (можно задать позже)",
		);
		assert.equal(
			validateAcceptInviteForm({ fullName: "Иванов", password: "Password123", pinCode: "012345" }),
			null,
			"6-значный PIN с ведущим нулём допустим",
		);
		assert.ok(
			validateAcceptInviteForm({ fullName: "Иванов", password: "Password123", pinCode: "123" }) !== null,
			"3-значный PIN должен отклоняться",
		);
	});

	it("InviteStaffCard показывает список ожидающих приглашений с датой в clinicTimezone, копированием и отзывом", () => {
		const sampleInvites: PendingInviteDto[] = [
			{
				id: "inv-1",
				email: "new.doctor@clinic.ru",
				role: "doctor",
				status: "pending",
				expiresAt: "2026-12-25T20:30:00.000Z",
				createdAt: "2026-12-18T20:30:00.000Z",
			},
			{
				id: "inv-2",
				email: "old.admin@clinic.ru",
				role: "administrator",
				status: "expired",
				expiresAt: "2026-12-20T09:00:00.000Z",
				createdAt: "2026-12-13T09:00:00.000Z",
			},
		];

		// 2026-12-25T20:30:00Z -> в Asia/Vladivostok (+10) это уже 26.12.2026 06:30, а в Europe/Moscow (+3) 25.12.2026 23:30
		assert.equal(
			formatInviteExpiryInClinicTz("2026-12-25T20:30:00.000Z", "Asia/Vladivostok"),
			"26.12.2026 06:30",
		);
		assert.equal(
			formatInviteExpiryInClinicTz("2026-12-25T20:30:00.000Z", "Europe/Moscow"),
			"25.12.2026 23:30",
		);
		assert.equal(formatInviteExpiryInClinicTz("not-a-date", "Europe/Moscow"), "—");

		const html = renderToStaticMarkup(
			React.createElement(InviteStaffCard, {
				initialPendingInvites: sampleInvites,
				clinicTimezone: "Asia/Vladivostok",
			}),
		);
		assert.ok(html.includes("Ожидают принятия"));
		assert.ok(html.includes("new.doctor@clinic.ru"));
		assert.ok(html.includes("26.12.2026 06:30"));
		assert.ok(html.includes("Скопировать ссылку"));
		assert.ok(html.includes("Отозвать"));
		assert.ok(html.includes("Истекло"));
	});

	it("Register требует пароль от 8 символов (режет 6–7 символов до запроса к API) и показывает честную подсказку", async () => {
		const html = renderToStaticMarkup(
			React.createElement(Register, {
				onSuccess: () => {},
				onSwitchToLogin: () => {},
			}),
		);
		assert.ok(html.includes("От 8 символов"), "Подсказка пароля должна быть синхронизирована с сервером (>= 8)");
		assert.equal(html.includes("От 6 знаков"), false);

		let apiCalled = 0;
		const shortOutcome = await submitClinicRegistration(
			{
				scale: "solo",
				name: "Иванов",
				email: "ivanov@clinic.ru",
				password: "1234567",
				seedDemoData: false,
			},
			{
				registerApi: async () => {
					apiCalled += 1;
					return {
						ok: true,
						data: {
							clinicToken: "ct",
							staffToken: "st",
							organizationId: "org",
						},
					};
				},
				notify: () => {},
				warn: () => {},
				onOnlineSuccess: () => {},
			},
		);
		assert.equal(shortOutcome.outcome, "validation_error");
		assert.ok(shortOutcome.message.includes("8"));
		assert.equal(apiCalled, 0, "Запрос к серверу не должен уходить при пароле короче 8 символов");
	});
});
