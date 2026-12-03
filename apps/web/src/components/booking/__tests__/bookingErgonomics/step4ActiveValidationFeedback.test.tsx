import assert from "node:assert/strict";
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, it } from "node:test";
import { BookingContactsSection } from "../../BookingContactsSection.js";
import { PublicOnlineBookingWidget } from "../../PublicBookingWidget.js";
import { validatePublicBookingForm } from "../../engine/bookingWorkflowHelpers.js";

function renderContactsWithValidation(params: {
	patientName: string;
	patientPhone: string;
	hasAgreedToPrivacy: boolean;
}) {
	const validation = validatePublicBookingForm(params);
	const submitError = validation.ok ? null : validation.message;
	const html = renderToString(
		<BookingContactsSection
			isTelegramContext={false}
			patientName={params.patientName}
			setPatientName={() => {}}
			patientPhone={params.patientPhone}
			handlePhoneChange={() => {}}
			patientComment=""
			setPatientComment={() => {}}
			hasAgreedToPrivacy={params.hasAgreedToPrivacy}
			setHasAgreedToPrivacy={() => {}}
			showSmsVerification={false}
			smsCodeSent={false}
			enteredSmsCode=""
			setEnteredSmsCode={() => {}}
			isSmsVerified={false}
			isSmsFallbackActive={false}
			onEnableSmsFallback={() => {}}
			smsResendCountdown={0}
			smsError={null}
			handleSendSmsCode={() => {}}
			handleVerifySmsCode={() => {}}
			handleTelegramShareContact={() => {}}
			submitError={submitError}
			setSubmitError={() => {}}
			isSubmitting={false}
			onSubmit={() => {}}
		/>,
	);
	return { validation, html };
}

describe("Booking Ergonomics: Step 4 Active Validation Feedback (Mandates 8e, 8n)", () => {
	it("Empty patient name produces active validation message and renders step4-submit-error alert", () => {
		const { validation, html } = renderContactsWithValidation({
			patientName: "",
			patientPhone: "+7 (999) 123-45-67",
			hasAgreedToPrivacy: true,
		});
		assert.equal(validation.ok, false);
		if (validation.ok) throw new Error("Expected validation failure");
		assert.equal(validation.message, "Пожалуйста, введите ваше имя");
		assert.ok(html.includes('data-testid="step4-submit-error"'));
		assert.ok(html.includes("Пожалуйста, введите ваше имя"));
	});

	it("Empty or invalid phone produces active validation message and renders step4-submit-error alert", () => {
		const { validation, html } = renderContactsWithValidation({
			patientName: "Смирнова Анна Сергеевна",
			patientPhone: "123",
			hasAgreedToPrivacy: true,
		});
		assert.equal(validation.ok, false);
		if (validation.ok) throw new Error("Expected validation failure");
		assert.equal(validation.message, "Введите корректный номер телефона (11 цифр)");
		assert.ok(html.includes('data-testid="step4-submit-error"'));
		assert.ok(html.includes("Введите корректный номер телефона (11 цифр)"));
	});

	it("Step 4 defaults privacy policy to checked in widget SSR and warns if unchecked before submit", () => {
		const defaultHtml = renderToString(<PublicOnlineBookingWidget initialStep={4} />);
		assert.ok(
			/<input[^>]*data-testid="privacy-checkbox"[^>]*checked/.test(defaultHtml),
			"Privacy checkbox must default to checked",
		);

		const { validation, html } = renderContactsWithValidation({
			patientName: "Смирнова Анна Сергеевна",
			patientPhone: "79991234567",
			hasAgreedToPrivacy: false,
		});
		assert.equal(validation.ok, false);
		if (validation.ok) throw new Error("Expected validation failure");
		assert.equal(
			validation.message,
			"Пожалуйста, подтвердите согласие на обработку персональных данных",
		);
		assert.ok(html.includes('data-testid="step4-submit-error"'));
		assert.ok(html.includes("Пожалуйста, подтвердите согласие на обработку персональных данных"));
	});
});
