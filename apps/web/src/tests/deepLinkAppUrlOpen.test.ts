import assert from "node:assert/strict";
import test from "node:test";

import { denteDeepLinkToHash } from "../native/mobile/deepLinkAppUrlOpen";
import { parseDenteDeepLink } from "../native/mobile/shareAndDeepLinkBridge";

test("denteDeepLinkToHash maps open-visit to the canonical #visit hash with ids", () => {
	const payload = parseDenteDeepLink("dente://open-visit?patientId=pat-100&visitId=vis-200");
	assert.ok(payload);
	assert.equal(payload.action, "open-visit");
	assert.equal(denteDeepLinkToHash(payload), "#visit?patientId=pat-100&visitId=vis-200");
});

test("denteDeepLinkToHash maps open-patient to the patient-card studio token", () => {
	const payload = parseDenteDeepLink("dente://open-patient?patientId=pat-42");
	assert.ok(payload);
	assert.equal(denteDeepLinkToHash(payload), "#patient-card?patientId=pat-42");
});

test("denteDeepLinkToHash maps open-invoice to the checkout studio token with invoiceId", () => {
	const payload = parseDenteDeepLink("dente://open-invoice?invoiceId=inv-7&patientId=pat-1");
	assert.ok(payload);
	assert.equal(denteDeepLinkToHash(payload), "#checkout?invoiceId=inv-7&patientId=pat-1");
});

test("denteDeepLinkToHash maps open-tax-cert to the documents tax_certificate route", () => {
	const payload = parseDenteDeepLink("dente://open-tax-cert?patientId=pat-9");
	assert.ok(payload);
	assert.equal(denteDeepLinkToHash(payload), "#tax-certificate?patientId=pat-9");
});

test("denteDeepLinkToHash maps open-sanpin to the sanpin studio token", () => {
	const payload = parseDenteDeepLink("dente://open-sanpin");
	assert.ok(payload);
	assert.equal(denteDeepLinkToHash(payload), "#sanpin");
});

test("denteDeepLinkToHash returns null for unknown action or patient link without id", () => {
	const unknown = parseDenteDeepLink("dente://what-is-this?x=1");
	assert.ok(unknown);
	assert.equal(denteDeepLinkToHash(unknown), null);

	const idless = parseDenteDeepLink("dente://open-patient");
	assert.ok(idless);
	assert.equal(denteDeepLinkToHash(idless), null);
});

test("mapped hashes resolve through the single routeResolver codec", async () => {
	const { resolveClinicRoute } = await import("../router/routeResolver");
	const { resolveModalSurfaceFromLocation } = await import("../store/modalOrchestratorStore");

	assert.equal(resolveClinicRoute("", "#visit?patientId=pat-100&visitId=vis-200").view, "visit");
	assert.equal(resolveClinicRoute("", "#patient-card?patientId=pat-42").studio?.kind, "patient_card");
	assert.equal(resolveClinicRoute("", "#checkout?invoiceId=inv-7").studio?.kind, "cashbox");
	assert.equal(resolveClinicRoute("", "#tax-certificate?patientId=pat-9").view, "documents");
	assert.equal(resolveModalSurfaceFromLocation("", "#sanpin")?.kind, "sanpin");
});
