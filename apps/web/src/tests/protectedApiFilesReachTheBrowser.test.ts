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
	"/api/migration/runs/00000000-0000-4000-8000-000000000001/reconciliation.csv",
	"/api/patients/00000000-0000-4000-8000-000000000001/photo",
] as const;

import {
	fetchAuthedApiFileObjectUrl,
	downloadAuthedApiFile,
	type AuthedApiFileDeps,
} from "../lib/authedApiFile.js";

function makeFakeFetch(
	handler: (input: RequestInfo | URL) => { ok: boolean; status: number; bodyText?: string },
): typeof fetch {
	const impl = async (input: RequestInfo | URL): Promise<Response> => {
		const res = handler(input);
		return new Response(res.bodyText ?? "", { status: res.status });
	};
	return Object.assign(impl, { preconnect: () => {} });
}

function makeAnchorHost(onClick: (href: string, download: string) => void): Pick<Document, "createElement" | "body"> {
	const anchor = {
		href: "",
		download: "",
		click() {
			onClick(this.href, this.download);
		},
		remove() {},
	};
	const host = {
		createElement: () => anchor,
		body: { appendChild: () => {} },
	};
	return host as Pick<Document, "createElement" | "body">;
}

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
		const published = PUBLISHED_ATTACHMENT_URLS[0];
		const asked: string[] = [];
		const blobs: string[] = [];

		const deps: AuthedApiFileDeps = {
			fetchImpl: makeFakeFetch((input) => {
				asked.push(String(input));
				return { ok: true, status: 200, bodyText: "снимок-как-блоб" };
			}),
			createObjectUrl: (blob) => {
				const tag = `blob:proof/${blob.size}`;
				blobs.push(tag);
				return tag;
			},
			revokeObjectUrl: () => {},
		};
		const objectUrl = await fetchAuthedApiFileObjectUrl(published, deps);

		assert.deepEqual(asked, [published]);
		assert.equal(blobs.length, 1);
		assert.equal(objectUrl, blobs[0]);
	});

	it("отказ сервера превращается в русский текст, а не в тихую битую картинку", async () => {
		const { AUTHED_API_FILE_FAILURE } = await import("../lib/authedApiFile.js");

		await assert.rejects(
			() =>
				fetchAuthedApiFileObjectUrl(
					"/api/attachments/00000000-0000-4000-8000-000000000001/download",
					{
						fetchImpl: makeFakeFetch(() => ({ ok: false, status: 401 })),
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
		const asked: string[] = [];
		const clicked: Array<{ href: string; download: string }> = [];

		const objectUrl = await downloadAuthedApiFile(
			PUBLISHED_ATTACHMENT_URLS[1],
			"акт-сверки.csv",
			{
				fetchImpl: makeFakeFetch((input) => {
					asked.push(String(input));
					return { ok: true, status: 200, bodyText: "csv" };
				}),
				createObjectUrl: () => "blob:proof/csv",
				revokeObjectUrl: () => {},
			},
			makeAnchorHost((href, download) => clicked.push({ href, download })),
		);

		assert.deepEqual(asked, [PUBLISHED_ATTACHMENT_URLS[1]]);
		assert.deepEqual(clicked, [
			{ href: "blob:proof/csv", download: "акт-сверки.csv" },
		]);
		assert.equal(objectUrl, "blob:proof/csv");
	});

	it("повторная загрузка акта сверки при 500 отклоняется без клика по ссылке", async () => {
		let clicked = false;
		await assert.rejects(
			() =>
				downloadAuthedApiFile(
					PUBLISHED_ATTACHMENT_URLS[1],
					"акт-сверки.csv",
					{
						fetchImpl: makeFakeFetch(() => ({ ok: false, status: 500 })),
						createObjectUrl: () => "blob:fail",
						revokeObjectUrl: () => {},
					},
					makeAnchorHost(() => {
						clicked = true;
					}),
				),
		);
		assert.equal(clicked, false);
	});
});
