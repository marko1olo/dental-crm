import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	isOrder804nCode,
	isValidInnRu,
	isValidPassportRu,
	isValidSnils,
	profileTable,
} from "../columnProfile.js";
import { inferFkGraphFromTables } from "../fkGraphInference.js";
import {
	VENDOR_PROFILES,
	matchBundleVendorProfile,
	matchVendorProfile,
} from "../vendorProfiles.js";

describe("Wave M2 — 16 CRM Vendor Profiles & Zero-LLM FK Graph Inference (D-07 / D-05)", () => {
	it("registers all 16 CRM vendor profiles and fingerprints multi-table bundles accurately", () => {
		const expectedCodes = [
			"ident",
			"dentalpro",
			"infodent",
			"stomx",
			"onec",
			"d4w",
			"renovatio",
			"medlok",
			"archimed",
			"istom",
			"medialog",
			"klinika_online",
			"sqns",
			"universe_denta",
			"macdent",
			"yclients",
			"altegio",
		];
		const registeredCodes = new Set(VENDOR_PROFILES.map((p) => p.code));
		for (const code of expectedCodes) {
			assert.equal(
				registeredCodes.has(code),
				true,
				`Missing vendor profile in VENDOR_PROFILES: ${code}`,
			);
		}

		const infodentMatch = matchBundleVendorProfile([
			{
				sourceKey: "CLIENTS",
				tableName: "CLIENTS",
				columns: ["PCODE", "FAM", "IM", "OTCH", "BDATE", "TEL", "FILIAL_ID"],
				encoding: "windows-1251",
			},
			{
				sourceKey: "TREAT",
				tableName: "TREAT",
				columns: ["TREATCODE", "PCODE", "DCODE", "SMONEY", "TFORMULA"],
				encoding: "windows-1251",
			},
		]);
		assert.equal(infodentMatch?.profile.code, "infodent");

		const dentalproMatch = matchBundleVendorProfile([
			{
				sourceKey: "toothsmap",
				tableName: "toothsmap",
				columns: ["patient_id", "toothsmap", "tooth_id", "manuallyCost"],
			},
		]);
		assert.equal(dentalproMatch?.profile.code, "dentalpro");

		const d4wMatch = matchVendorProfile(
			["PatNo", "Surname", "FirstName", "Mobile", "DOB", "MedicalAlerts"],
			"PATIENTS",
		);
		assert.equal(d4wMatch.profile?.code, "d4w");

		const medialogMatch = matchBundleVendorProfile([
			{
				sourceKey: "MEDECINS",
				tableName: "MEDECINS",
				columns: ["MEDECINS_ID", "NOM_COMPLET", "SPECIALITE"],
			},
			{
				sourceKey: "PATIENTS",
				tableName: "PATIENTS",
				columns: ["PATIENTS_ID", "NOM", "PRENOM", "NE_LE", "TEL_PORT"],
			},
		]);
		assert.equal(medialogMatch?.profile.code, "medialog");

		const onecMatch = matchBundleVendorProfile([
			{
				sourceKey: "Catalog_Пациенты",
				tableName: "Catalog_Пациенты",
				columns: ["Ref_Key", "DeletionMark", "Наименование", "ДатаРождения", "Телефон"],
				sampleIds: ["9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d"],
			},
		]);
		assert.equal(onecMatch?.profile.code, "onec");

		const yclientsMatch = matchBundleVendorProfile([
			{
				sourceKey: "records",
				tableName: "records",
				columns: ["record_id", "client_id", "staff_id", "seance_length", "visit_attendance"],
			},
		]);
		assert.equal(yclientsMatch?.profile.code, "yclients");
	});

	it("recovers patients <- visits <- payments FK graph at 100% precision with allowLlm=false", () => {
		// Notice intentionally reversed input order + non-standard custom column names
		const graph = inferFkGraphFromTables([
			{
				tableName: "payments_tbl",
				inferredRole: "payments",
				columns: ["pay_uid", "visit_ref", "client_ref", "amount"],
				rows: [
					["PAY-1", "VIS-10", "CL-100", "4500"],
					["PAY-2", "VIS-11", "CL-101", "8900"],
					["PAY-3", "VIS-12", "CL-100", "1200"],
					["PAY-4", "VIS-13", "CL-102", "5000"],
				],
			},
			{
				tableName: "visits_tbl",
				inferredRole: "visits",
				columns: ["visit_uid", "patient_uid", "diag_code"],
				rows: [
					["VIS-10", "CL-100", "K02.1"],
					["VIS-11", "CL-101", "K04.0"],
					["VIS-12", "CL-100", "K02.0"],
					["VIS-13", "CL-102", "K05.1"],
				],
			},
			{
				tableName: "clients_tbl",
				inferredRole: "patients",
				columns: ["client_uid", "fio", "phone"],
				rows: [
					["CL-100", "Иванов И.И.", "+79991112233"],
					["CL-101", "Петрова А.С.", "+79992223344"],
					["CL-102", "Сидоров В.А.", "+79993334455"],
					["CL-103", "Кузнецов Д.М.", "+79994445566"],
				],
			},
		]);

		assert.deepEqual(graph.loadOrder, [
			"clients_tbl",
			"visits_tbl",
			"payments_tbl",
		]);
		assert.equal(graph.brokenCycles.length, 0);

		const visitToClient = graph.edges.find(
			(e) => e.childTable === "visits_tbl" && e.parentTable === "clients_tbl",
		);
		const payToVisit = graph.edges.find(
			(e) => e.childTable === "payments_tbl" && e.parentTable === "visits_tbl",
		);
		const payToClient = graph.edges.find(
			(e) => e.childTable === "payments_tbl" && e.parentTable === "clients_tbl",
		);

		assert.ok(visitToClient);
		assert.equal(visitToClient.childColumn, "patient_uid");
		assert.equal(visitToClient.parentColumn, "client_uid");
		assert.equal(visitToClient.inclusionRatio, 1);

		assert.ok(payToVisit);
		assert.equal(payToVisit.childColumn, "visit_ref");
		assert.equal(payToVisit.parentColumn, "visit_uid");

		assert.ok(payToClient);
		assert.equal(payToClient.childColumn, "client_ref");
		assert.equal(payToClient.parentColumn, "client_uid");
		assert.equal(graph.edges.length, 3); // 100% precision: zero spurious edges

		// Pure Zero-Vendor inference WITHOUT any inferredRole hints
		const zeroHintGraph = inferFkGraphFromTables([
			{
				tableName: "payments",
				columns: ["id", "visit_id", "patient_id", "amount"],
				rows: [
					["10", "100", "1", "2500"],
					["11", "101", "2", "4900"],
					["12", "102", "1", "1100"],
					["13", "103", "3", "7000"],
				],
			},
			{
				tableName: "patients",
				columns: ["id", "fio", "phone"],
				rows: [
					["1", "Иванов И.", "+79991112233"],
					["2", "Петров П.", "+79992223344"],
					["3", "Сидоров С.", "+79993334455"],
					["4", "Волков В.", "+79994445566"],
				],
			},
			{
				tableName: "visits",
				columns: ["id", "patient_id", "diagnosis"],
				rows: [
					["100", "1", "K02.1"],
					["101", "2", "K04.0"],
					["102", "1", "K02.0"],
					["103", "3", "K05.1"],
				],
			},
		]);
		assert.deepEqual(zeroHintGraph.loadOrder, ["patients", "visits", "payments"]);
		assert.equal(zeroHintGraph.brokenCycles.length, 0);
	});

	it("validates Stage 2 extended Russian clinical & identity signatures (SNILS, INN, Passport, 804n, ICD-10)", () => {
		assert.equal(isValidSnils("112-233-445 95"), true);
		assert.equal(isValidSnils("112-233-445 00"), false);
		assert.equal(isValidInnRu("7707083893"), true);
		assert.equal(isValidInnRu("7707083899"), false);
		assert.equal(isValidPassportRu("4508 123456"), true);
		assert.equal(isOrder804nCode("A16.07.002.001"), true);
		assert.equal(isOrder804nCode("B01.065.001"), true);
		assert.equal(isOrder804nCode("B04.065.001"), true);
		assert.equal(isOrder804nCode("А16.07.002"), true);
		assert.equal(isOrder804nCode("Z99.99.999"), false);
		assert.equal(isOrder804nCode("K02.1"), false);
		assert.equal(isOrder804nCode("12.34.567"), false);

		const profiled = profileTable(
			["SNILS", "CODE_804N", "ICD10", "SUMMA", "TOOTH"],
			[
				["112-233-445 95", "A16.07.002", "K02.1", "-1500.50", "16"],
				["112-233-445 95", "B01.065.001", "K04.0", "3200.00", "28"],
			],
		);

		assert.equal(profiled[0]?.inferredKind, "snils_ru");
		assert.equal(profiled[1]?.inferredKind, "order_804n");
		assert.equal(profiled[2]?.inferredKind, "icd10");
		assert.equal(profiled[3]?.negativeMoneyCount, 1);
	});
});
