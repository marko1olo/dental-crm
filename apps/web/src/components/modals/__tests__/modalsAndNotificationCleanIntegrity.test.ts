import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientNotificationCenter } from "../../notifications/PatientNotificationCenter";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("Modals & Notifications Integrity — Wave 106 Verification", async (t) => {
	const clinicalModalsPath = path.resolve(__dirname, "../ClinicalModalsHost.tsx");
	const backofficeModalsPath = path.resolve(__dirname, "../BackofficeModalsHost.tsx");
	const offlineFiscalPath = path.resolve(
		__dirname,
		"../../finance/fiscal/OfflineFiscalBatchModal.tsx",
	);

	await t.test("ClinicalModalsHost — eradicated per Mandate 8s (Wave 200)", () => {
		assert.ok(!fs.existsSync(clinicalModalsPath), "ClinicalModalsHost.tsx must be eradicated as a shirm facade host");
	});

	await t.test("BackofficeModalsHost — eradicated per Mandate 8s (Wave 200)", () => {
		assert.ok(!fs.existsSync(backofficeModalsPath), "BackofficeModalsHost.tsx must be eradicated as a shirm facade host");
	});

	await t.test("PatientNotificationCenter — zero hardcoded mock patients & clean empty state", () => {
		const html = renderToStaticMarkup(React.createElement(PatientNotificationCenter));
		assert.equal(html.includes("Иванов Иван Иванович"), false, "Mock Ivanov must be eliminated");
		assert.equal(html.includes("Смирнова Елена Васильевна"), false, "Mock Smirnova must be eliminated");
		assert.equal(html.includes("+7 (916) 123-45-67"), false, "Fake phone must be eliminated");
		assert.equal(html.includes("+7 (926) 987-65-43"), false, "Fake phone must be eliminated");
		assert.ok(html.includes("Нет новых уведомлений"), "Must render clean empty state message");
	});

	await t.test("OfflineFiscalBatchModal — eradicated legacy duplicate modal", () => {
		assert.ok(!fs.existsSync(offlineFiscalPath), "OfflineFiscalBatchModal.tsx must remain removed as superseded duplicate");
	});
});
