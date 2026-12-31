import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffPinPad } from "../../components/auth/StaffPinPad";
import { StaffPinPadInput } from "../../components/auth/staffPinPad/StaffPinPadInput";
import { DEMO_CHIEF_DOCTOR } from "../../components/auth/staffUnlockState";
import { BUTTON_CLASSES, getButtonClassName } from "../buttonTokens";

describe("Unified Button Design Token Matrix (Section 17 frontend.md)", () => {
	it("1. exports all 5 core tiers in BUTTON_CLASSES with valid geometry", () => {
		// 1. Primary CTA: h-10 px-4 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)]
		assert.ok(BUTTON_CLASSES.primary.includes("h-10"), "primary must have h-10");
		assert.ok(BUTTON_CLASSES.primary.includes("rounded-xl"), "primary must have rounded-xl");
		assert.ok(BUTTON_CLASSES.primary.includes("px-4"), "primary must have px-4");
		assert.ok(BUTTON_CLASSES.primary.includes("bg-[var(--primary)]"), "primary must use var(--primary) background");
		assert.ok(BUTTON_CLASSES.primary.includes("text-[var(--primary-fg)]"), "primary must use var(--primary-fg) foreground");
		assert.equal(BUTTON_CLASSES.primary.includes("text-white"), false, "primary must not hardcode text-white");
		assert.equal(BUTTON_CLASSES.primary.includes("#0d9488"), false, "primary must not fall back to #0d9488");

		// 2. Secondary: h-10 px-4 rounded-xl border
		assert.ok(BUTTON_CLASSES.secondary.includes("h-10"), "secondary must have h-10");
		assert.ok(BUTTON_CLASSES.secondary.includes("rounded-xl"), "secondary must have rounded-xl");
		assert.ok(BUTTON_CLASSES.secondary.includes("border"), "secondary must have border");
		assert.ok(BUTTON_CLASSES.secondary.includes("text-[var(--ink)]"), "secondary must use var(--ink)");
		assert.equal(BUTTON_CLASSES.secondary.includes("--foreground"), false, "secondary must not use ghost --foreground");
		assert.equal(BUTTON_CLASSES.secondary.includes("--line-dark"), false, "secondary must not use ghost --line-dark");
		assert.equal(BUTTON_CLASSES.secondary.includes("--paper-dark"), false, "secondary must not use ghost --paper-dark");
		assert.equal(BUTTON_CLASSES.pill.includes("--line-dark"), false, "pill must not use ghost --line-dark");
		assert.equal(BUTTON_CLASSES.icon.includes("--line-dark"), false, "icon must not use ghost --line-dark");
		assert.equal(BUTTON_CLASSES.icon.includes("--paper-dark"), false, "icon must not use ghost --paper-dark");

		// 3. Ghost: h-9 px-3 rounded-lg
		assert.ok(BUTTON_CLASSES.ghost.includes("h-9"), "ghost must have h-9");
		assert.ok(BUTTON_CLASSES.ghost.includes("rounded-lg"), "ghost must have rounded-lg");

		// 4. Pill: h-8 px-3 rounded-lg
		assert.ok(BUTTON_CLASSES.pill.includes("h-8"), "pill must have h-8");
		assert.ok(BUTTON_CLASSES.pill.includes("rounded-lg"), "pill must have rounded-lg");
		assert.ok(BUTTON_CLASSES.pillActive.includes("h-8"), "active pill must have h-8");

		// 5. Icon: 36x36 with 44x44 touch target
		assert.ok(BUTTON_CLASSES.icon.includes("w-9"), "icon must be w-9 (36px)");
		assert.ok(BUTTON_CLASSES.icon.includes("touch:w-11"), "icon must expand to touch 44px");
	});

	it("2. getButtonClassName correctly merges extra classnames", () => {
		const className = getButtonClassName("primary", "custom-trigger");
		assert.ok(className.includes("custom-trigger"));
		assert.ok(className.includes("h-10"));
	});

	it("3. getButtonClassName resolves all 6 variants cleanly without collisions", () => {
		const primary = getButtonClassName("primary");
		const secondary = getButtonClassName("secondary");
		const ghost = getButtonClassName("ghost");
		const pill = getButtonClassName("pill");
		const pillActive = getButtonClassName("pillActive");
		const icon = getButtonClassName("icon");

		assert.ok(primary.includes("bg-[var(--primary)]") && primary.includes("text-[var(--primary-fg)]"));
		assert.equal(primary.includes("text-white"), false);
		assert.ok(secondary.includes("border") && !secondary.includes("bg-[var(--primary)]"));
		assert.ok(ghost.includes("h-9") && !ghost.includes("h-10"));
		assert.notEqual(pill, pillActive);
		assert.ok(pillActive.includes("shadow-xs"));
		assert.ok(icon.includes("touch:w-11") && icon.includes("touch:h-11"));
	});

	it("4. StaffPinPad renders PIN grid without cartoon emojis or dashed borders", () => {
		const html = renderToStaticMarkup(
			React.createElement(StaffPinPad, {
				staffMembers: [DEMO_CHIEF_DOCTOR],
				staffListLoading: false,
				staffListStatus: 200,
				onUnlockSuccess: () => {},
				onClinicLogout: () => {},
				onRetryStaffList: () => {},
			}),
		);

		assert.ok(!html.includes("⚡"), "StaffPinPad must NOT render ⚡ emoji");
		assert.ok(!html.includes("border-dashed"), "StaffPinPad must NOT render border-dashed");
		assert.ok(html.includes("auth-pin-grid"), "StaffPinPad must render PIN keypad grid");
		assert.ok(html.includes("Сброс"), "StaffPinPad must render reset action");
	});

	it("5. StaffPinPadInput handles loading, selected doctor, and error banner states safely", () => {
		const errorHtml = renderToStaticMarkup(
			React.createElement(StaffPinPadInput, {
				selectedUser: DEMO_CHIEF_DOCTOR,
				pin: "12",
				loading: false,
				errorShake: true,
				errorText: "Неверный PIN-код",
				listPhase: "ready",
				onKeyPress: () => {},
				onBackspace: () => {},
				onReset: () => {},
				onDemoLogin: () => {},
			}),
		);

		assert.ok(errorHtml.includes("Неверный PIN-код"));
		assert.ok(errorHtml.includes("animate-shake"));
		assert.ok(errorHtml.includes("auth-pin-dot filled"));
		assert.ok(!errorHtml.includes("border-dashed"));

		const loadingHtml = renderToStaticMarkup(
			React.createElement(StaffPinPadInput, {
				selectedUser: null,
				pin: "",
				loading: true,
				errorShake: false,
				errorText: null,
				listPhase: "loading",
				onKeyPress: () => {},
				onBackspace: () => {},
				onReset: () => {},
				onDemoLogin: () => {},
			}),
		);

		assert.ok(loadingHtml.includes("Проверяем PIN…"));
		assert.equal(loadingHtml.includes("Проверяем PIN..."), false);
		assert.ok(loadingHtml.includes("Выберите профиль"));
	});
});
