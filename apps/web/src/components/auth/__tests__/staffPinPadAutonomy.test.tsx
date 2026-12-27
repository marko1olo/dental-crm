import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaffPinPad } from "../StaffPinPad";
import { StaffPinPadInput } from "../staffPinPad/StaffPinPadInput";
import {
	DEMO_CHIEF_DOCTOR,
	resolveInitialSelectedStaff,
	resolveStaffPinKeyPress,
	resolveStaffUnlockListState,
	resolveStaffUnlockPhase,
} from "../staffUnlockState";
import { showToast } from "../../GlobalToast";
import { onClinicEvent } from "../../../lib/clinicEventBus";

const CARTOON_EMOJI_RE = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

const hasDisabledAttr = (tag: string): boolean =>
	/\sdisabled(?:\s|=|>|\/)/i.test(tag.replace(/\sclass="[^"]*"/gi, ""));

describe("Staff PIN Pad Autonomy & Solo Doctor Sovereignty (Live 6G SUT)", () => {
	const singleStaffList = [
		{
			id: "doc-solo-1",
			fullName: "Доктор Айболит",
			role: "Врач-стоматолог",
			active: true,
		},
	];

	const multiStaffList = [
		{
			id: "doc-1",
			fullName: "Иванов Иван Иванович",
			role: "Терапевт",
			active: true,
		},
		{
			id: "doc-2",
			fullName: "Петров Петр Петрович",
			role: "Хирург",
			active: true,
		},
	];

	it("1. renders markup with all numpad digits (0-9, Сброс, Backspace) not disabled (Mandate 8e)", () => {
		const html = renderToStaticMarkup(
			<StaffPinPad
				staffMembers={multiStaffList}
				staffListLoading={false}
				staffListStatus={200}
				onUnlockSuccess={() => {}}
				onClinicLogout={() => {}}
				onRetryStaffList={() => {}}
			/>,
		);

		assert.ok(html.includes("auth-pin-btn"));
		assert.ok(html.includes("Сброс"));
		assert.equal(CARTOON_EMOJI_RE.test(html), false);

		const disabledPinButtons = (html.match(/<button\b[^>]*class="[^"]*auth-pin-btn[^"]*"[^>]*>/gi) ?? []).filter(hasDisabledAttr);
		assert.equal(disabledPinButtons.length, 0);
	});

	it("2. renders doctor card in staff list and resolves solo doctor phase cleanly (Mandate 8n)", () => {
		const html = renderToStaticMarkup(
			<StaffPinPad
				staffMembers={singleStaffList}
				staffListLoading={false}
				staffListStatus={200}
				onUnlockSuccess={() => {}}
				onClinicLogout={() => {}}
				onRetryStaffList={() => {}}
			/>,
		);

		assert.ok(html.includes("Доктор Айболит"));
		assert.ok(html.includes("auth-staff-card"));
		const state = resolveStaffUnlockListState(singleStaffList);
		assert.equal(state.phase, "ready");
		assert.equal(state.activeStaff.length, 1);
		assert.equal(resolveStaffUnlockPhase({ isLoading: false, list: state }), "ready");
	});

	it("3. clicking PIN digit without selected multi-staff member triggers toast guidance and keeps buttons unlocked", () => {
		const multiHtml = renderToStaticMarkup(
			<StaffPinPad
				staffMembers={multiStaffList}
				staffListLoading={false}
				staffListStatus={200}
				onUnlockSuccess={() => {}}
				onClinicLogout={() => {}}
				onRetryStaffList={() => {}}
			/>,
		);
		assert.equal(
			(multiHtml.match(/<button\b[^>]*class="[^"]*auth-pin-btn[^"]*"[^>]*>/gi) ?? []).some(hasDisabledAttr),
			false,
		);

		const state = resolveStaffUnlockListState(multiStaffList);
		assert.equal(state.phase, "ready");
		if (state.phase !== "ready") throw new Error("Expected ready state");

		const resolution = resolveStaffPinKeyPress({
			digit: "1",
			loading: false,
			currentPin: "",
			selectedUser: null,
			activeStaff: state.activeStaff,
			listPhase: "ready",
			isDemoMode: false,
			demoFallbackUser: DEMO_CHIEF_DOCTOR,
		});
		assert.equal(resolution.kind, "require_staff_selection");
		if (resolution.kind !== "require_staff_selection") {
			throw new Error("Expected require_staff_selection");
		}
		assert.ok(resolution.toastMessage.includes("Сначала выберите сотрудника из списка"));

		const toasts: Array<{ text?: string; type?: string }> = [];
		const unsubscribeToast = onClinicEvent("toast:show", (detail) => {
			if (detail) toasts.push(detail);
		});
		try {
			showToast(resolution.toastMessage, "info");
			assert.ok(
				toasts.some((t) => (t.text ?? "").includes("Сначала выберите сотрудника из списка")),
				"Expected toast guidance when clicking PIN digit without selecting a staff member",
			);
		} finally {
			unsubscribeToast();
		}

		const alertHtml = renderToStaticMarkup(
			<StaffPinPadInput
				selectedUser={null}
				pin=""
				loading={false}
				errorShake={true}
				errorText={resolution.errorText}
				listPhase="ready"
				onKeyPress={() => {}}
				onBackspace={() => {}}
				onReset={() => {}}
				onDemoLogin={() => {}}
			/>,
		);
		assert.ok(alertHtml.includes('role="alert"'));
		assert.ok(alertHtml.includes("Сначала выберите сотрудника"));
	});

	it("4. solo doctor list auto-selects the only active staff member upon initial render", () => {
		const html = renderToStaticMarkup(
			<StaffPinPad
				staffMembers={singleStaffList}
				staffListLoading={false}
				staffListStatus={200}
				onUnlockSuccess={() => {}}
				onClinicLogout={() => {}}
				onRetryStaffList={() => {}}
			/>,
		);
		assert.ok(
			/<h4>[^<]*Доктор Айболит[^<]*<\/h4>/.test(html),
			"Solo doctor must be auto-selected in PIN header",
		);
		assert.ok(html.includes("Введите PIN-код"));

		const initial = resolveInitialSelectedStaff({
			activeStaff: singleStaffList,
			listPhase: "ready",
			isDemoMode: false,
			demoFallbackUser: DEMO_CHIEF_DOCTOR,
		});
		assert.equal(initial?.id, "doc-solo-1");

		const keyRes = resolveStaffPinKeyPress({
			digit: "5",
			loading: false,
			currentPin: "123",
			selectedUser: null,
			activeStaff: singleStaffList,
			listPhase: "ready",
			isDemoMode: false,
			demoFallbackUser: DEMO_CHIEF_DOCTOR,
		});
		assert.equal(keyRes.kind, "append_digit");
		if (keyRes.kind !== "append_digit") throw new Error("Expected append_digit");
		assert.equal(keyRes.nextPin, "1235");
		assert.equal(keyRes.shouldSubmit, true);
		assert.equal(keyRes.targetUser.id, "doc-solo-1");
	});

	it("5. backspace DenteButton renders icon-only modifier class and aria-label", () => {
		const html = renderToStaticMarkup(
			<StaffPinPadInput
				selectedUser={singleStaffList[0]}
				pin="1"
				loading={false}
				errorShake={false}
				errorText={null}
				listPhase="ready"
				onKeyPress={() => {}}
				onBackspace={() => {}}
				onReset={() => {}}
				onDemoLogin={() => {}}
			/>,
		);
		const backspaceTag = html.match(/<button[^>]*aria-label="Удалить цифру"[^>]*>/);
		assert.ok(backspaceTag, "Backspace button must keep aria-label");
		assert.ok(backspaceTag[0].includes("dente-ui-btn--icon-only"), "Backspace button must use leftIcon icon-only mode");
	});
});
