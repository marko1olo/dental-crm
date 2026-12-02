import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it } from "node:test";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget.js";
import {
	changeInputValue,
	clickNode,
	expect,
	findNodeByTestId,
	setupMockDom,
	vi,
} from "./bookingTestDomHarness.js";

describe("Booking Ergonomics: Step 4 Active Validation Feedback (Mandates 8e, 8n)", () => {
	it("Clicking Step 4 confirm button with empty name displays active validation feedback", async () => {
		const { doc } = setupMockDom();
		const rootContainer = doc.createElement("div");
		doc.body.appendChild(rootContainer);
		const root: Root = createRoot(rootContainer as unknown as HTMLElement);
		const toastSpy = vi.fn();

		await act(async () => {
			root.render(<PublicOnlineBookingWidget initialStep={4} showToast={toastSpy} />);
		});

		const confirmBtn = findNodeByTestId(rootContainer, "step4-confirm-btn");
		expect(confirmBtn).not.toBeNull();
		await clickNode(confirmBtn!);

		expect(toastSpy).toHaveBeenCalledWith("Пожалуйста, введите ваше имя", "warning");
		const errorAlert = findNodeByTestId(rootContainer, "step4-submit-error");
		expect(errorAlert).not.toBeNull();
	});

	it("Clicking Step 4 confirm button with empty or invalid phone displays active validation feedback", async () => {
		const { doc } = setupMockDom();
		const rootContainer = doc.createElement("div");
		doc.body.appendChild(rootContainer);
		const root: Root = createRoot(rootContainer as unknown as HTMLElement);
		const toastSpy = vi.fn();

		await act(async () => {
			root.render(<PublicOnlineBookingWidget initialStep={4} showToast={toastSpy} />);
		});

		const nameInput = findNodeByTestId(rootContainer, "patient-name-input");
		expect(nameInput).not.toBeNull();
		await changeInputValue(nameInput!, "Смирнова Анна Сергеевна");

		const confirmBtn = findNodeByTestId(rootContainer, "step4-confirm-btn");
		expect(confirmBtn).not.toBeNull();
		await clickNode(confirmBtn!);

		expect(toastSpy).toHaveBeenCalledWith("Введите корректный номер телефона (11 цифр)", "warning");
		const errorAlert = findNodeByTestId(rootContainer, "step4-submit-error");
		expect(errorAlert).not.toBeNull();
	});

	it("Step 4 defaults privacy policy to checked and warns if unchecked before submit", async () => {
		const { doc } = setupMockDom();
		const rootContainer = doc.createElement("div");
		doc.body.appendChild(rootContainer);
		const root: Root = createRoot(rootContainer as unknown as HTMLElement);
		const toastSpy = vi.fn();

		try {
			await act(async () => {
				root.render(<PublicOnlineBookingWidget initialStep={4} showToast={toastSpy} />);
			});

			const privacyCheckbox = findNodeByTestId(rootContainer, "privacy-checkbox");
			expect(privacyCheckbox).not.toBeNull();
			const reactKey = Object.keys(privacyCheckbox!).find((k) => k.startsWith("__reactProps$"));
			const initialChecked = Boolean(reactKey && (privacyCheckbox as Record<string, any>)[reactKey]?.checked);
			expect(initialChecked).toBe(true);

			const nameInput = findNodeByTestId(rootContainer, "patient-name-input");
			const phoneInput = findNodeByTestId(rootContainer, "patient-phone-input");
			expect(nameInput).not.toBeNull();
			expect(phoneInput).not.toBeNull();
			await changeInputValue(nameInput!, "Смирнова Анна Сергеевна");
			await changeInputValue(phoneInput!, "79991234567");

			// Uncheck privacy policy via React onChange and verify active validation feedback
			await act(async () => {
				if (reactKey && typeof (privacyCheckbox as Record<string, any>)[reactKey]?.onChange === "function") {
					(privacyCheckbox as Record<string, any>)[reactKey].onChange({ target: { checked: false } });
				}
			});
			const confirmBtn = findNodeByTestId(rootContainer, "step4-confirm-btn");
			expect(confirmBtn).not.toBeNull();
			await clickNode(confirmBtn!);

			expect(toastSpy).toHaveBeenCalledWith(
				"Пожалуйста, подтвердите согласие на обработку персональных данных",
				"warning",
			);
			const errorAlert = findNodeByTestId(rootContainer, "step4-submit-error");
			expect(errorAlert).not.toBeNull();
		} finally {
			await act(async () => {
				root.unmount();
			});
		}
	});
});
