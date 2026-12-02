import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

/**
 * ДОСТИЖИМОСТЬ ФАЙЛОВ ЗАЩИЩЁННОГО API: ЗАПРОС ДОЛЖЕН НЕСТИ ТОКЕН.
 *
 * Запуск: из apps/web
 *   node --import tsx --test src/tests/protectedApiFilesReachTheBrowser.test.ts
 */

/** Модуль читает window.location.origin — в Node нужен минимальный стенд. */
before(() => {
	const globalWithWindow = globalThis as { window?: unknown };
	if (typeof globalWithWindow.window === "undefined") {
		globalWithWindow.window = {
			location: { origin: "https://crm.example.ru" },
			localStorage: { getItem: () => null, setItem: () => {} },
			addEventListener: () => {},
			removeEventListener: () => {},
		};
	}
});

const PUBLISHED_ATTACHMENT_URLS = [
	"/api/attachments/00000000-0000-4000-8000-000000000001/download",
	"/api/migration/00000000-0000-4000-8000-000000000001/reconciliation.csv",
	"/api/patients/00000000-0000-4000-8000-000000000001/photo",
] as const;

describe("файлы защищённого API доходят до экрана только через fetch с токеном", () => {
	it("адрес, который сервер публикует в поле url, требует токен кабинета", async () => {
		const { shouldAttachApiAuth } = await import("../lib/apiAuthFetch.js");
		for (const address of PUBLISHED_ATTACHMENT_URLS) {
			assert.equal(
				shouldAttachApiAuth(address),
				true,
				`${address}: адрес вложения должен требовать токен`,
			);
		}
		assert.equal(shouldAttachApiAuth("blob:https://crm.example.ru/123"), false);
		assert.equal(shouldAttachApiAuth("data:image/png;base64,iVBOR"), false);
		assert.equal(shouldAttachApiAuth("/assets/logo.svg"), false);
	});

	it("клиент просит у сервера ровно тот адрес и превращает ответ в объектный адрес", async () => {
		const { fetchAuthedApiFileObjectUrl } = await import(
			"../lib/authedApiFile.js"
		);
		const published = PUBLISHED_ATTACHMENT_URLS[0];
		const asked: string[] = [];

		const objectUrl = await fetchAuthedApiFileObjectUrl(published, {
			fetchImpl: (async (input: RequestInfo | URL) => {
				asked.push(String(input));
				return {
					ok: true,
					status: 200,
					blob: async () => "снимок-как-блоб",
				} as unknown as Response;
			}) as typeof fetch,
			createObjectUrl: (blob) => `blob:proof/${String(blob)}`,
			revokeObjectUrl: () => {},
		});

		assert.deepEqual(asked, [published]);
		assert.equal(objectUrl, "blob:proof/снимок-как-блоб");
	});

	it("отказ сервера превращается в русский текст, а не в тихую битую картинку", async () => {
		const { AUTHED_API_FILE_FAILURE, fetchAuthedApiFileObjectUrl } =
			await import("../lib/authedApiFile.js");

		await assert.rejects(
			() =>
				fetchAuthedApiFileObjectUrl(
					"/api/attachments/00000000-0000-4000-8000-000000000001/download",
					{
						fetchImpl: (async () =>
							({
								ok: false,
								status: 401,
							}) as unknown as Response) as typeof fetch,
						createObjectUrl: () => "blob:не-должно-случиться",
						revokeObjectUrl: () => {},
					},
				),
			(error: unknown) =>
				error instanceof Error &&
				error.message.startsWith(AUTHED_API_FILE_FAILURE) &&
				error.message.includes("401"),
		);
	});

	it("скачивание акта сверки идёт через fetch и клик по объектному адресу", async () => {
		const { downloadAuthedApiFile } = await import("../lib/authedApiFile.js");
		const asked: string[] = [];
		const clicked: Array<{ href: string; download: string }> = [];
		const anchor = {
			href: "",
			download: "",
			click() {
				clicked.push({ href: this.href, download: this.download });
			},
			remove() {},
		};

		const objectUrl = await downloadAuthedApiFile(
			PUBLISHED_ATTACHMENT_URLS[1],
			"акт-сверки.csv",
			{
				fetchImpl: (async (input: RequestInfo | URL) => {
					asked.push(String(input));
					return {
						ok: true,
						status: 200,
						blob: async () => "csv",
					} as unknown as Response;
				}) as typeof fetch,
				createObjectUrl: () => "blob:proof/csv",
				revokeObjectUrl: () => {},
			},
			{
				createElement: () => anchor as unknown as HTMLAnchorElement,
				body: { appendChild: () => {} },
			} as unknown as Pick<Document, "createElement" | "body">,
		);

		assert.deepEqual(asked, [PUBLISHED_ATTACHMENT_URLS[1]]);
		assert.deepEqual(clicked, [
			{ href: "blob:proof/csv", download: "акт-сверки.csv" },
		]);
		assert.equal(objectUrl, "blob:proof/csv");
	});

	it("повторная загрузка акта сверки при 500 отклоняется без клика по ссылке", async () => {
		const { downloadAuthedApiFile } = await import("../lib/authedApiFile.js");
		let clicked = false;
		await assert.rejects(
			() =>
				downloadAuthedApiFile(
					PUBLISHED_ATTACHMENT_URLS[1],
					"акт-сверки.csv",
					{
						fetchImpl: (async () =>
							({
								ok: false,
								status: 500,
							}) as unknown as Response) as typeof fetch,
						createObjectUrl: () => "blob:fail",
						revokeObjectUrl: () => {},
					},
					{
						createElement: () =>
							({
								href: "",
								download: "",
								click() {
									clicked = true;
								},
								remove() {},
							}) as unknown as HTMLAnchorElement,
						body: { appendChild: () => {} },
					} as unknown as Pick<Document, "createElement" | "body">,
				),
		);
		assert.equal(clicked, false);
	});
});
