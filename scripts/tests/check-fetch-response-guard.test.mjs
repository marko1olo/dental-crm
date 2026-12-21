#!/usr/bin/env node
/**
 * @file check-fetch-response-guard.test.mjs
 * @description Тесты для санитарного шлюза проверки HTTP-ответов fetch и DTO-конверта Fastify (Мандат 8bm).
 *
 * Запуск:
 *   node --test scripts/tests/check-fetch-response-guard.test.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

import {
	accessesDtoEnvelope,
	loadFetchEnvelopeAllowlist,
	runFetchResponseGuard,
} from "../check-fetch-response-guard.mjs";

test("loadFetchEnvelopeAllowlist: legacy_backlog полностью выжжен до 0 и не должен расти", () => {
	const allowlist = loadFetchEnvelopeAllowlist();
	assert.ok(allowlist);
	assert.ok(Array.isArray(allowlist.legacy_backlog));
	assert.equal(
		allowlist.legacy_backlog.length,
		0,
		`legacy_backlog должен оставаться пустым (0), а найдено: ${allowlist.legacy_backlog.join(", ")}`,
	);
});

test("runFetchResponseGuard: ловит globalThis.fetch и window.fetch без проверки res.ok и пропускает чистый код", () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-fetch-guard-"));
	try {
		const allowFile = path.join(dir, "allow.json");
		fs.writeFileSync(allowFile, JSON.stringify({ legacy_backlog: [] }), "utf8");

		const badFile = path.join(dir, "bad.ts");
		fs.writeFileSync(
			badFile,
			[
				'export async function loadGlobal() { const r = await globalThis.fetch("/api/x"); return await r.json(); }',
				'export async function loadWin() { const r = await window.fetch("/api/y"); return await r.json(); }',
			].join("\n"),
			"utf8",
		);
		assert.equal(runFetchResponseGuard({ roots: [dir], allowlistPath: allowFile }), 1);

		fs.unlinkSync(badFile);
		const cleanFile = path.join(dir, "clean.ts");
		fs.writeFileSync(
			cleanFile,
			'export async function loadOk() { const r = await globalThis.fetch("/api/x"); if (!r.ok) throw new Error("fail"); return unwrapApiEnvelope(await r.json()); }',
			"utf8",
		);
		assert.equal(runFetchResponseGuard({ roots: [dir], allowlistPath: allowFile }), 0);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test("accessesDtoEnvelope: распознаёт распаковку конверта через res.data или destructuring { data }", () => {
	function checkCode(code) {
		const sf = ts.createSourceFile("test.ts", code, ts.ScriptTarget.Latest, true);
		return accessesDtoEnvelope(sf);
	}

	assert.equal(checkCode("const result = payload.data;"), true);
	assert.equal(checkCode("const { data } = await res.json();"), true);
	assert.equal(checkCode("const data = json?.data ?? json;"), true);
	assert.equal(checkCode("const payload = unwrapApiEnvelope(await res.json());"), true);
	assert.equal(checkCode("const payload = await parseJsonEnvelope(res, guard);"), true);
	assert.equal(checkCode("const other = someHelper(await res.json());"), false);
	assert.equal(checkCode("const unshielded = await res.json();"), false);
});
