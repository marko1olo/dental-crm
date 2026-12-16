import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveRateLimitRuleForUrl } from "../../security/rateLimit.js";
import { BUDGET_LINK_DEFAULT_TTL_MS, evaluateBudgetLinkLifecycle } from "../../services/budget/budgetLinkLifecycle.js";

/**
 * F41 / R21 (P1 + P2): храповик портальных ссылок.
 *
 * ДЕФЕКТ-1 (до): публичный поиск гарантийного сертификата `/api/public/warranty/*`
 * был покрыт только глобальными 30/мин при слабых фолбэк-номерах `ЛАБ-YYMM-XXXX`
 * (16 бит) — перебор ~1.5 суток на месяц-пространство выдаёт зуб/материал/бренд.
 * ПОСЛЕ: строгий лимит 5/мин + CSPRNG-суффикс номера наряда (32 бита).
 *
 * ДЕФЕКТ-2 (до): бюджетные ссылки создавались с validUntil = NULL — вечный доступ
 * к смете; /api/v1/public/budgets/* не матчил ^/api/public/ и работал на 600/мин.
 * ПОСЛЕ: TTL 14 дней, честный 410 при истечении, легаси-NULL получает срок при
 * первом использовании, регенерация гасит старую ссылку.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

describe("F41 rate-limit rules (warranty + budget brute force)", () => {
	it("AFTER: warranty cert lookup is capped at 5 req/min", () => {
		const rule = resolveRateLimitRuleForUrl("/api/public/warranty/check");
		assert.ok(rule, "warranty route must have an explicit rate-limit rule");
		assert.equal(rule.max, 5);
		const ruleByNumber = resolveRateLimitRuleForUrl("/api/public/warranty/WP-ABC123-%D0%9B%D0%90%D0%91");
		assert.ok(ruleByNumber);
		assert.equal(ruleByNumber.max, 5);
	});

	it("AFTER: budget token routes are capped at 10 req/min (was 600 fallback / 30 catch-all)", () => {
		for (const url of [
			"/api/v1/public/budgets/pbt_abc",
			"/api/v1/public/budgets/pbt_abc/view",
			"/api/v1/public/budgets/pbt_abc/verify",
			"/api/v1/public/budgets/pbt_abc/sign",
			"/api/portal/budget/pbt_abc",
			"/api/portal/budget/pbt_abc/view",
			"/api/portal/budget/pbt_abc/verify",
			"/api/portal/budget/pbt_abc/sign",
		]) {
			const rule = resolveRateLimitRuleForUrl(url);
			assert.ok(rule, `${url} must have an explicit rate-limit rule`);
			assert.equal(rule.max, 10, url);
		}
	});

	it("RATCHET: other public surfaces keep their previous limits (no over-tightening)", () => {
		assert.equal(resolveRateLimitRuleForUrl("/api/public/booking/doctors")?.max, 30);
		assert.equal(resolveRateLimitRuleForUrl("/api/portal/documents")?.max, 30);
	});
});

describe("F41 budget link lifecycle (TTL / legacy degradation)", () => {
	it("AFTER: expired link (validUntil in the past) is blocked — before the fix it opened forever", () => {
		const now = Date.now();
		const verdict = evaluateBudgetLinkLifecycle(
			{ status: "sent", validUntil: new Date(now - 3 * DAY_MS) },
			now,
		);
		assert.equal(verdict.expired, true);
	});

	it("AFTER: link within its TTL still works", () => {
		const now = Date.now();
		const verdict = evaluateBudgetLinkLifecycle(
			{ status: "sent", validUntil: new Date(now + 5 * DAY_MS) },
			now,
		);
		assert.equal(verdict.expired, false);
		assert.equal(verdict.isLegacyEternal, false);
	});

	it("AFTER: legacy eternal link (validUntil = NULL) is not silently broken — it is flagged for TTL grant", () => {
		const now = Date.now();
		const verdict = evaluateBudgetLinkLifecycle({ status: "sent", validUntil: null }, now);
		assert.equal(verdict.expired, false, "legacy link must keep working on first use");
		assert.equal(verdict.isLegacyEternal, true, "and must be flagged for a TTL grant");
	});

	it("AFTER: revoked link (superseded by regeneration) is blocked", () => {
		const now = Date.now();
		const verdict = evaluateBudgetLinkLifecycle(
			{ status: "revoked", validUntil: new Date(now + 5 * DAY_MS) },
			now,
		);
		assert.equal(verdict.expired, true);
	});

	it("RATCHET: default TTL for new budget links is 14 days, never infinite", () => {
		assert.equal(BUDGET_LINK_DEFAULT_TTL_MS, 14 * DAY_MS);
	});
});
