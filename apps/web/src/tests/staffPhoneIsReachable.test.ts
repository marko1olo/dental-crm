import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StaffListMember } from "../components/settings/SettingsStaffTab";
import { StaffAddForm } from "../components/settings/staff/StaffAddForm";
import { StaffMemberCard } from "../components/settings/staff/StaffMemberCard";
import { StaffMemberCredentialsForm } from "../components/settings/staff/StaffMemberCredentialsForm";
import {
	planStaffCredentialUpdate,
	requestStaffMutation,
} from "../components/settings/staffMutationRequest";
import { createStaffMemberApi } from "../services/settingsApi";
import { componentReachability, isMounted } from "./utils/componentReachability";

const NOOP = () => undefined;
const ASYNC_NOOP = async () => undefined;

const BASE_STAFF_MEMBER: StaffListMember = {
	id: "staff-107",
	organizationId: "org-107",
	fullName: "Петров Пётр Петрович",
	role: "doctor",
	specialties: [],
	phone: "+7 (999) 123-45-67",
	email: "petrov@clinic.example",
	active: true,
	color: "#0f766e",
	assignedBranches: [],
	assignedCabinetRooms: [],
	assignedChairIds: [],
	priceCategory: "standard",
	baseSalaryRub: 0,
	baseSalaryKopecks: 0,
	commissionPct: 0,
	materialCostDeductionPct: 0,
	labCostDeductionPct: 0,
	canSignMedicalRecords: true,
	canManageMoney: false,
	canManageImports: false,
	hasPinCode: false,
	hasPassword: false,
	passwordEntropyBits: 0,
	isSessionActive: false,
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

test("вкладка «Сотрудники» смонтирована в графе достижимости от main.tsx", () => {
	const census = componentReachability();
	const staffTabVerdict = census.verdicts.find((v) => v.name === "SettingsStaffTab");
	assert.ok(staffTabVerdict, "SettingsStaffTab должен присутствовать в переписи компонентов");
	assert.equal(
		isMounted(staffTabVerdict.state),
		true,
		`SettingsStaffTab недостижим: ${staffTabVerdict.state} (${staffTabVerdict.detail})`,
	);

	const teamSectionVerdict = census.verdicts.find((v) => v.name === "TeamAndRbacSection");
	assert.ok(teamSectionVerdict, "TeamAndRbacSection должен присутствовать в переписи компонентов");
	assert.equal(
		isMounted(teamSectionVerdict.state),
		true,
		`TeamAndRbacSection недостижим: ${teamSectionVerdict.state}`,
	);

	const teamSectionFacts = census.facts.get(
		"features/settings-onboarding/sections/team/TeamAndRbacSection.tsx",
	);
	assert.ok(
		teamSectionFacts?.jsxTags.has("SettingsStaffTab"),
		"TeamAndRbacSection должен напрямую рендерить <SettingsStaffTab>",
	);
});

test("форма добавления сотрудника рендерит доступное поле телефона type=tel и подпись «Телефон»", () => {
	const html = renderToStaticMarkup(React.createElement(StaffAddForm, {}));
	assert.ok(html.includes('data-testid="staff-add-form-card"'));
	assert.ok(
		/<input[^>]*type="tel"[^>]*>/i.test(html),
		'StaffAddForm обязан рендерить input type="tel"',
	);
	assert.ok(
		/inputMode="tel"/i.test(html),
		'Поле телефона в StaffAddForm должно задавать inputMode="tel"',
	);
	assert.ok(html.includes("Телефон"), "Поле телефона должно иметь видимую подпись «Телефон»");
	assert.ok(html.includes("Создать сотрудника"), "Должна рендериться кнопка отправки формы");
});

test("карточка сотрудника честно выводит телефон, санитизирует опасный href и подписывает пустой номер", () => {
	const withPhone = renderToStaticMarkup(
		React.createElement(StaffMemberCard, {
			member: BASE_STAFF_MEMBER,
			onOpenProfile: NOOP,
			onUpdatePhone: ASYNC_NOOP,
			onUpdateCredential: ASYNC_NOOP,
			loading: false,
		}),
	);
	assert.ok(withPhone.includes("+7 (999) 123-45-67"), "Карточка обязана выводить сам номер телефона");
	assert.ok(withPhone.includes('href="tel:'), "Валидный номер должен становиться безопасной ссылкой tel:");
	assert.equal(withPhone.includes("Телефон не указан"), false);

	const withUnsafePhone = renderToStaticMarkup(
		React.createElement(StaffMemberCard, {
			member: { ...BASE_STAFF_MEMBER, phone: "javascript:alert(1)" },
			onOpenProfile: NOOP,
			onUpdatePhone: ASYNC_NOOP,
			onUpdateCredential: ASYNC_NOOP,
			loading: false,
		}),
	);
	assert.equal(
		withUnsafePhone.includes("javascript:"),
		true,
		"Отображается как безопасный текст, но не как href",
	);
	assert.equal(
		/<a[^>]*href="javascript:/i.test(withUnsafePhone),
		false,
		"Небезопасная схема javascript: не должна попадать в href",
	);

	const withoutPhone = renderToStaticMarkup(
		React.createElement(StaffMemberCard, {
			member: { ...BASE_STAFF_MEMBER, phone: null },
			onOpenProfile: NOOP,
			onUpdatePhone: ASYNC_NOOP,
			onUpdateCredential: ASYNC_NOOP,
			loading: false,
		}),
	);
	assert.ok(withoutPhone.includes("Телефон не указан"));
	assert.equal(withoutPhone.includes('href="tel:'), false);
});

test("форма правки телефона StaffMemberCredentialsForm рендерит input type=tel и честные подписи кнопок", () => {
	const phoneHtml = renderToStaticMarkup(
		React.createElement(StaffMemberCredentialsForm, {
			mode: "phone",
			draftValue: "+7 999 555-44-33",
			onChangeDraft: NOOP,
			onSubmit: NOOP,
			onCancel: NOOP,
			loading: false,
			fullName: "Петров Пётр Петрович",
		}),
	);
	assert.ok(/<input[^>]*type="tel"[^>]*>/i.test(phoneHtml), 'mode="phone" обязан рендерить input type="tel"');
	assert.ok(/inputMode="tel"/i.test(phoneHtml));
	assert.ok(phoneHtml.includes('aria-label="Телефон сотрудника Петров Пётр Петрович"'));
	assert.ok(phoneHtml.includes('value="+7 999 555-44-33"'));
	assert.ok(phoneHtml.includes("Сохранить номер"));
	assert.ok(phoneHtml.includes("Отмена"));
	assert.equal(phoneHtml.includes(">ОК<"), false);

	const pinHtml = renderToStaticMarkup(
		React.createElement(StaffMemberCredentialsForm, {
			mode: "pin",
			draftValue: "1234",
			onChangeDraft: NOOP,
			onSubmit: NOOP,
			onCancel: NOOP,
			loading: false,
		}),
	);
	assert.ok(/<input[^>]*type="password"[^>]*>/i.test(pinHtml));
	assert.ok(pinHtml.includes("Сохранить PIN"));

	const pwdHtml = renderToStaticMarkup(
		React.createElement(StaffMemberCredentialsForm, {
			mode: "password",
			draftValue: "secret1",
			onChangeDraft: NOOP,
			onSubmit: NOOP,
			onCancel: NOOP,
			loading: false,
		}),
	);
	assert.ok(/<input[^>]*type="password"[^>]*>/i.test(pwdHtml));
	assert.ok(pwdHtml.includes("Сохранить пароль"));
});

test("клиенты создания и правки телефона отправляют POST/PUT с phone или null и проверяют доступы", async () => {
	const origFetch = globalThis.fetch;
	const calls: Array<{ url: string; method: string; body: unknown }> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
		const parsedBody: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
		calls.push({ url, method: init?.method ?? "GET", body: parsedBody });
		if (url.includes("forbidden")) {
			return new Response(JSON.stringify({ message: "Недостаточно прав" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});
		}
		return new Response(JSON.stringify({ ok: true, id: "staff-107" }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;

	try {
		await createStaffMemberApi({
			fullName: "Тестов Врач",
			role: "doctor",
			phone: "+7 999 123-45-67",
		});
		const putOk = await requestStaffMutation({
			url: "/api/settings/staff/staff-107",
			method: "PUT",
			logLabel: "телефон не сохранён",
			body: { phone: null },
		});
		assert.deepEqual(putOk, { ok: true });

		const putForbidden = await requestStaffMutation({
			url: "/api/settings/staff/forbidden",
			method: "PUT",
			logLabel: "телефон не сохранён",
			body: { phone: "+7 999 000-00-00" },
		});
		assert.equal(putForbidden.ok, false);
		if (!putForbidden.ok) {
			assert.equal(putForbidden.status, 403);
		}

		assert.equal(calls.length, 3);
		assert.equal(calls[0]?.method, "POST");
		assert.ok(calls[0]?.url.endsWith("/api/settings/staff"));
		assert.deepEqual(calls[0]?.body, {
			fullName: "Тестов Врач",
			role: "doctor",
			phone: "+7 999 123-45-67",
		});
		assert.equal(calls[1]?.method, "PUT");
		assert.ok(calls[1]?.url.endsWith("/api/settings/staff/staff-107"));
		assert.deepEqual(calls[1]?.body, { phone: null });
	} finally {
		globalThis.fetch = origFetch;
	}

	assert.equal(planStaffCredentialUpdate("pin", "12").ok, false);
	assert.deepEqual(planStaffCredentialUpdate("pin", "1234"), {
		ok: true,
		body: { pinCode: "1234" },
	});
	assert.equal(planStaffCredentialUpdate("password", "123").ok, false);
	assert.deepEqual(planStaffCredentialUpdate("password", "123456"), {
		ok: true,
		body: { password: "123456" },
	});
});
