/**
 * Batch140 — Paid contract double demo-lock & non-colliding Day-1 contractNumber (6G).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { DEMO_SHOWCASE_ORG_ID } from "../utils/demo/demoConstants.js";
import { setRuntimeDemoMode } from "../utils/demoModeEngine.js";
import { createDefaultPaidContract } from "../components/documents/paidContract/contractDefaultFactory.js";
import { generatePaidContractHtml } from "../components/documents/paidContract/contractHtmlGenerator.js";
import { generatePaidContractText } from "../components/documents/paidContract/contractTextGenerator.js";
import {
	isPaidContractDemoAllowed,
	resolveDefaultClinic,
	resolveDefaultCustomer,
	resolveDefaultPatient,
} from "../components/documents/paidContract/contractDefaultParties.js";

const REAL_ORG_ID = "01950000-0000-7000-8000-00000000b140";

describe("Batch140 — Paid contract double demo-lock & Day-1 contract number", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	it("returns empty strings and zero colliding ДПМУ-YYYY-001 outside demo mode", () => {
		setRuntimeDemoMode(false);
		const contract = createDefaultPaidContract({});
		assert.equal(contract.contractNumber, "");
		assert.equal(contract.city, "");
		assert.equal(contract.doctorFullName, "");
		assert.equal(contract.clinic.legalAddress, "");
		assert.equal(contract.clinic.directorFullName, "");
		assert.equal(contract.patient.fullName, "");
		assert.equal(contract.patient.registrationAddress, "");
		assert.equal(contract.patient.passportSeries, "");
		assert.equal(contract.patient.passportNumber, "");
		assert.equal(contract.customer.registrationAddress, "");

		// Blank contract number must render printable underline instead of bare "№ "
		const html = generatePaidContractHtml(contract);
		const text = generatePaidContractText(contract);
		assert.equal(html.includes("ДОГОВОР № </div>"), false);
		assert.ok(html.includes("ДОГОВОР № ____________"));
		assert.equal(text.includes("ДОГОВОР № \n"), false);
		assert.ok(text.includes("ДОГОВОР № ____________"));
	});

	it("blocks demo requisites for real organizationId even when global demo flag is true (double lock)", () => {
		setRuntimeDemoMode(true);
		assert.equal(isPaidContractDemoAllowed(REAL_ORG_ID), false);
		assert.equal(isPaidContractDemoAllowed(DEMO_SHOWCASE_ORG_ID), true);
		assert.equal(isPaidContractDemoAllowed(undefined), true);

		const realContract = createDefaultPaidContract({ organizationId: REAL_ORG_ID });
		const serialized = JSON.stringify(realContract);
		for (const forbidden of [
			"Арбат",
			"Усачева",
			"Смирнов Алексей Викторович",
			"Иванов Иван Иванович",
			"Петров Петр Петрович",
			"770401001",
			"1207700123456",
			"4510",
			"ДПМУ-",
		]) {
			assert.equal(
				serialized.includes(forbidden),
				false,
				`Real org must never receive demo token "${forbidden}" when localStorage demo flag leaks`,
			);
		}

		// Direct party resolvers also honor organizationId double lock
		const clinic = resolveDefaultClinic({ organizationId: REAL_ORG_ID });
		const patient = resolveDefaultPatient({ organizationId: REAL_ORG_ID }, { series: "", number: "" });
		const customer = resolveDefaultCustomer({ organizationId: REAL_ORG_ID }, { series: "", number: "" });
		assert.equal(clinic.legalAddress, "");
		assert.equal(patient.registrationAddress, "");
		assert.equal(customer.registrationAddress, "");
	});

	it("preserves explicit showcase demo behavior when DEMO_SHOWCASE_ORG_ID or legacy test call omits organizationId", () => {
		setRuntimeDemoMode(true);
		const demoContract = createDefaultPaidContract({ organizationId: DEMO_SHOWCASE_ORG_ID });
		assert.ok(demoContract.contractNumber.startsWith("ДПМУ-"));
		assert.equal(demoContract.clinic.directorFullName, "Смирнов Алексей Викторович");
		assert.equal(demoContract.totalAmountKopecks, 150000);
	});
});
