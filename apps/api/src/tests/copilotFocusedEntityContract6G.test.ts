import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentChatBodySchema } from "../routes/agent/agentChatRoutes.js";
import { buildSplitAgentSystemPrompt } from "../ai/harness/systemPromptBuilder.js";

describe("Copilot focusedEntity UI <-> API Zod .strict() <-> SystemPrompt Contract (6G)", () => {
	it("1. agentChatBodySchema accepts valid uiContext.focusedEntity and null, while rejecting unknown keys under .strict()", () => {
		const validWithEntity = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Проверь наряды лаборатории" }],
			uiContext: {
				view: "Lab",
				viewLabel: "Лаборатория",
				focusedEntity: {
					kind: "lab_order",
					id: "overdue",
					label: "Наряды лаборатории",
					summary: "Всего: 8, просрочено: 2",
				},
			},
		});
		assert.equal(validWithEntity.success, true);
		if (validWithEntity.success) {
			assert.equal(validWithEntity.data.uiContext?.focusedEntity?.kind, "lab_order");
			assert.equal(validWithEntity.data.uiContext?.focusedEntity?.id, "overdue");
			assert.equal(validWithEntity.data.uiContext?.focusedEntity?.label, "Наряды лаборатории");
		}

		const validWithNull = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Сводка" }],
			uiContext: {
				view: "Schedule",
				focusedEntity: null,
			},
		});
		assert.equal(validWithNull.success, true);

		const invalidExtraFocusedField = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Сводка" }],
			uiContext: {
				view: "Lab",
				focusedEntity: {
					kind: "lab_order",
					label: "Наряды",
					unexpectedInjection: "boom",
				},
			},
		});
		assert.equal(invalidExtraFocusedField.success, false);

		const invalidSourceViewOnWire = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Сводка" }],
			uiContext: {
				view: "Inventory",
				focusedEntity: {
					kind: "inventory",
					label: "Склад материалов",
					sourceView: "inventory",
				},
			},
		});
		assert.equal(invalidSourceViewOnWire.success, false);

		const invalidExtraUiContextField = agentChatBodySchema.safeParse({
			messages: [{ role: "user", content: "Сводка" }],
			uiContext: {
				view: "Lab",
				sneakyUnknownKey: true,
			},
		});
		assert.equal(invalidExtraUiContextField.success, false);
	});

	it("2. buildSplitAgentSystemPrompt injects focusedEntity into dynamicContext so LLM sees screen focus immediately", () => {
		const split = buildSplitAgentSystemPrompt("web_browser", {
			organizationId: "01945000-0000-7000-8000-000000000001",
			uiContext: {
				view: "Inventory",
				viewLabel: "Склад",
				focusedEntity: {
					kind: "inventory",
					id: "cat-composites",
					label: "Склад материалов",
					summary: "Позиций: 58, критический остаток: 7",
				},
			},
		});

		assert.ok(
			split.dynamicContext.includes("Фокус пользователя на экране: inventory (id=cat-composites)"),
		);
		assert.ok(split.dynamicContext.includes("Склад материалов"));
		assert.ok(split.dynamicContext.includes("Позиций: 58, критический остаток: 7"));
	});
});
