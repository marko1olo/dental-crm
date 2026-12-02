import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import registerTemplateRoutes from "../../routes/templates.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { getRequestIdentity } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";

const ORG = "4a3420d1-6ffb-4459-bd8f-7f7087f5e191";
const MISSING_TEMPLATE = "0c9a1e77-1f4f-4a55-9f1d-6a2f0c3b7e11";
const LATIN = /[A-Za-z]/;
const NEXT_STEP =
	/Войдите|войдите|Откройте|откройте|Обновите|обновите|Впишите|впишите|Создайте|создайте/;

const errorBodySchema = z.object({
	error: z.string().optional(),
	message: z.string().optional(),
});

type Probe = {
	name: string;
	method: "GET" | "POST" | "DELETE";
	url: string;
	payload?: unknown;
	withClinicToken?: boolean;
	expectedStatus: number;
	expectedError: string;
};

const PROBES: Probe[] = [
	{
		name: "список протоколов приёма, кабинет не определён",
		method: "GET",
		url: "/api/templates",
		expectedStatus: 403,
		expectedError: "OrgRequired",
	},
	{
		name: "один протокол приёма, кабинет не определён",
		method: "GET",
		url: `/api/templates/${MISSING_TEMPLATE}`,
		expectedStatus: 403,
		expectedError: "OrgRequired",
	},
	{
		name: "создание протокола, кабинет не определён",
		method: "POST",
		url: "/api/templates",
		payload: { title: "Свой протокол" },
		expectedStatus: 403,
		expectedError: "OrgRequired",
	},
	{
		name: "удаление протокола, кабинет не определён",
		method: "DELETE",
		url: `/api/templates/${MISSING_TEMPLATE}`,
		expectedStatus: 403,
		expectedError: "OrgRequired",
	},
	{
		name: "переустановка встроенных протоколов, кабинет не определён",
		method: "POST",
		url: "/api/templates/seed",
		expectedStatus: 403,
		expectedError: "OrgRequired",
	},
	{
		name: "протокола с таким номером в клинике нет",
		method: "GET",
		url: `/api/templates/${MISSING_TEMPLATE}`,
		withClinicToken: true,
		expectedStatus: 404,
		expectedError: "NotFound",
	},
	{
		name: "удаление: протокола с таким номером в клинике нет",
		method: "DELETE",
		url: `/api/templates/${MISSING_TEMPLATE}`,
		withClinicToken: true,
		expectedStatus: 404,
		expectedError: "NotFound",
	},
	{
		name: "у нового протокола не заполнено название",
		method: "POST",
		url: "/api/templates",
		payload: { title: "   " },
		withClinicToken: true,
		expectedStatus: 400,
		expectedError: "Title required",
	},
];

describe("отказ протоколов приёма объяснён врачу", () => {
	let app: FastifyInstance;
	let adminSecret = "";

	before(async () => {
		adminSecret = "секрет-сторожа-текста-протоколов";
		process.env.DENTE_CLINICAL_ADMIN_SECRET = adminSecret;
		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerTemplateRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
	});

	async function refusal(
		probe: Probe,
	): Promise<{ statusCode: number; error: string; message: string }> {
		const headers: Record<string, string> = {
			"content-type": "application/json",
			"x-dente-admin-secret": adminSecret,
		};
		if (probe.withClinicToken) {
			headers["x-dente-clinic-token"] = signToken(
				{ organizationId: ORG },
				authTokenSecret(),
			);
		}
		const response = await app.inject({
			method: probe.method,
			url: probe.url,
			headers,
			payload: probe.payload ?? {},
		});
		const parsed = errorBodySchema.safeParse(response.json());
		const body = parsed.success ? parsed.data : {};
		return {
			statusCode: response.statusCode,
			error: body.error ?? "",
			message: body.message ?? "",
		};
	}

	test("каждый отказ протоколов называет причину и следующий шаг", async () => {
		for (const probe of PROBES) {
			const { statusCode, error, message } = await refusal(probe);
			assert.equal(
				statusCode,
				probe.expectedStatus,
				`${probe.name}: код ${statusCode}, тело ${message}`,
			);
			assert.equal(
				error,
				probe.expectedError,
				`${probe.name}: машинный код потерян, интерфейс по нему ветвится`,
			);
			assert.ok(
				message.length > 0,
				`${probe.name}: отказ ушёл без message — пустой список протоколов и непоставленный список с экрана неотличимы`,
			);
			assert.ok(
				!LATIN.test(message),
				`${probe.name}: в отказе латиница, фильтр клиента погасит фразу целиком: ${message}`,
			);
			assert.match(
				message,
				NEXT_STEP,
				`${probe.name}: в отказе нет следующего шага: ${message}`,
			);
		}
	});

	test("отказ по названию протокола называет поле подписью с экрана", async () => {
		const probe = PROBES.find((entry) => entry.expectedError === "Title required");
		assert.ok(probe);
		const { message } = await refusal(probe);
		assert.match(
			message,
			/названи/i,
			`отказ не называет поле, которое нужно заполнить: ${message}`,
		);
	});

	test("отказ «протокола нет» не выдаётся за отсутствие раздела", async () => {
		const probe = PROBES.find((entry) => entry.expectedError === "NotFound");
		assert.ok(probe);
		const { message } = await refusal(probe);
		assert.match(
			message,
			/не найден/i,
			`отказ не называет причину — что именно не найдено: ${message}`,
		);
		assert.doesNotMatch(
			message,
			/администратор/i,
			`отказ по несуществующему протоколу отправляет к администратору, хотя лечится обновлением списка: ${message}`,
		);
	});

	test("невалидный UUID и отклонённая схема тела возвращают понятное русское сообщение", async () => {
		const validationProbes: Probe[] = [
			{
				name: "чтение протокола с битым идентификатором",
				method: "GET",
				url: "/api/templates/not-a-uuid",
				withClinicToken: true,
				expectedStatus: 400,
				expectedError: "ValidationError",
			},
			{
				name: "удаление протокола с битым идентификатором",
				method: "DELETE",
				url: "/api/templates/not-a-uuid",
				withClinicToken: true,
				expectedStatus: 400,
				expectedError: "ValidationError",
			},
			{
				name: "отказ при лишнем поле в теле запроса",
				method: "POST",
				url: "/api/templates",
				payload: { title: "Свой протокол", unexpectedField: true },
				withClinicToken: true,
				expectedStatus: 400,
				expectedError: "Title required",
			},
		];

		for (const probe of validationProbes) {
			const res = await refusal(probe);
			assert.equal(res.statusCode, probe.expectedStatus, probe.name);
			assert.equal(res.error, probe.expectedError, probe.name);
			assert.ok(res.message.length > 0, `${probe.name}: пустое сообщение`);
			assert.ok(!LATIN.test(res.message), `${probe.name}: латиница в тексте: ${res.message}`);
			assert.match(res.message, NEXT_STEP, `${probe.name}: нет следующего шага: ${res.message}`);
		}
	});
});
