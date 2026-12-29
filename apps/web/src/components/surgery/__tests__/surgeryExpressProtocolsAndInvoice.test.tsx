/**
 * surgeryExpressProtocolsAndInvoice.test.ts — Тесты 1-клик хирургических экспресс-протоколов и начисления в счет (Мандаты 8e, 8n, 8ap).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { buildChairsideSmartProtocol } from "../../visit/workflowModules/chairsideSmartProtocolBuilder";
import { dispatchSurgicalServicesToInvoice, getExtractionSurgicalServices } from "../surgeryCatalogData";
import { VisitSurgeryExtractionBar } from "../../visit/surgery/VisitSurgeryExtractionBar";

describe("Surgery Chairside 1-Click Express Protocols & Invoice Dispatch (Mandates 8e, 8n, 8ap)", () => {
	it("1. builds complex extraction protocol with K01.1, osteotomy and root separation", () => {
		const proto = buildChairsideSmartProtocol("extraction_complex", 38);
		assert.equal(proto.icd10, "K01.1");
		assert.ok(proto.diagnosis.includes("38"));
		assert.ok(proto.diagnosis.includes("Сложное удаление с альвеолотомией"));
		assert.ok(proto.treatmentPlan.includes("разъединением корней"));
		assert.ok(proto.treatmentPlan.includes("ПГА 4-0"));
		assert.equal(/Викрил|Vicryl/i.test(proto.treatmentPlan), false, "Must not leak commercial suture brand");
	});

	it("2. builds standard dental implant protocol with K08.1, 35 N*cm torque and FDM", () => {
		const proto = buildChairsideSmartProtocol("implant_standard", 46);
		assert.equal(proto.icd10, "K08.1");
		assert.ok(proto.diagnosis.includes("46"));
		assert.ok(proto.treatmentPlan.includes("35 Н·см"));
		assert.ok(proto.treatmentPlan.includes("ISQ 72"));
		assert.ok(proto.treatmentPlan.includes("формирователя десны"));
	});

	it("3. builds sinus lift & GBR protocol with K08.2 using neutral clinical biomaterial names", () => {
		const proto = buildChairsideSmartProtocol("sinus_gbr", 16);
		assert.equal(proto.icd10, "K08.2");
		assert.ok(proto.diagnosis.includes("16"));
		assert.ok(proto.treatmentPlan.includes("ксеногенного костного гранулята"));
		assert.ok(proto.treatmentPlan.includes("коллагеновой барьерной мембраной"));
		assert.equal(/Bio-Oss|Bio-Gide|Geistlich/i.test(proto.treatmentPlan), false, "Must not leak commercial biomaterial brands");
		assert.ok(proto.treatmentPlan.includes("титановыми пинами"));
	});

	it("4. dispatches dente-add-services-to-invoice with valid items and tooth number", () => {
		const capturedEvents: CustomEvent[] = [];
		const listener = (e: Event) => {
			if (e instanceof CustomEvent) {
				capturedEvents.push(e);
			}
		};

		if (typeof window !== "undefined") {
			window.addEventListener("dente-add-services-to-invoice", listener);
		}

		const customServices = getExtractionSurgicalServices({ complexity: "complex", toothFdi: 48 });
		const services = dispatchSurgicalServicesToInvoice({ toothFdi: 48, customServices });
		assert.ok(services.length >= 3, "Complex extraction must provide at least 3 billable services");
		assert.ok(services.some((s) => s.code === "A16.07.001.003"), "Complex extraction must include root-separation code A16.07.001.003");

		const firstEvent = capturedEvents[0];
		if (firstEvent && typeof firstEvent.detail === "object" && firstEvent.detail !== null) {
			const detail = firstEvent.detail;
			assert.equal("toothFdi" in detail ? detail.toothFdi : undefined, 48);
			assert.ok("services" in detail && Array.isArray(detail.services) && detail.services.length >= 3);
		}

		if (typeof window !== "undefined") {
			window.removeEventListener("dente-add-services-to-invoice", listener);
		}
	});

	it("5. VisitSurgeryExtractionBar renders chairside surgical buttons with ZERO disabled controls", () => {
		const html = renderToString(
			<VisitSurgeryExtractionBar
				effectiveTooth={48}
				onApplyProtocolText={() => {}}
			/>,
		);

		assert.ok(html.includes("btn-uncomplicated-extraction-norm"), "Must render uncomplicated norm");
		assert.ok(html.includes("btn-copy-post-op-memo"), "Must render copy patient memo");

		// Mandate 8e: Doctor Autonomy (ZERO buttons disabled)
		assert.equal(/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html), false, "Buttons must NEVER be disabled in chairside bar");
	});
});
