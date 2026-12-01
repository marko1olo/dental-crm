import type { VendorProfile } from "../types.js";

export const infodentProfile: VendorProfile = {
	code: "infodent",
	title: "Инфодент / Инфоклиника",
	note: "Российская МИС на Firebird / InterBase (.fdb/.gdb/.fbk) в кодировке WIN1251 (таблицы CLIENTS, TREAT, CLHIST, JPRICE, SCHET, KASSA) либо выгрузки отчётов FastReport в XLSX/CSV (CP1251).",
	tableHints: {
		patient: ["clients", "pacient", "patient", "kart", "karta", "klient"],
		doctor: ["doctor", "doctors", "врачи"],
		appointment: ["schedule", "sched", "wlist", "raspisanie"],
		visit: ["treat", "clhist", "priem", "lechenie", "visit"],
		payment: ["schet", "kassa", "payments", "oplata"],
		service: ["jprice", "usl", "uslugi", "price", "cen", "nomenkl"],
		tooth_state: ["tformula", "dformula", "formula"],
	},
	rules: {
		patient: [
			{
				columns: [
					"pcode",
					"nkart",
					"nomkart",
					"nomerkarty",
					"kod",
					"id",
					"idpac",
					"npac",
					"kodpacienta",
				],
				targetField: "patient.externalId",
			},
			{
				columns: ["fio", "fam_io", "pacient", "nazvanie", "fullname"],
				targetField: "patient.fullName",
			},
			{
				columns: ["fam", "familia", "familiya", "lastname", "surname"],
				targetField: "patient.lastName",
			},
			{ columns: ["im", "imya", "firstname"], targetField: "patient.firstName" },
			{
				columns: ["ot", "otch", "otchestvo", "midname", "middlename"],
				targetField: "patient.middleName",
			},
			{
				columns: ["bdate", "drojd", "ddr", "datar", "datarojd", "datarojdeniya", "birth", "birthdate"],
				targetField: "patient.birthDate",
			},
			{
				columns: ["tel", "telef", "telefon", "mobil", "mobtel", "phone1", "phone"],
				targetField: "patient.phone",
			},
			{
				columns: ["tel2", "teldom", "telrab", "phone2", "domtel", "rabtel"],
				targetField: "patient.secondaryPhone",
			},
			{ columns: ["email", "epochta"], targetField: "patient.email" },
			{ columns: ["pol", "sex", "gender"], targetField: "patient.gender" },
			{ columns: ["adres", "adr", "address"], targetField: "patient.address" },
			{ columns: ["prim", "primech", "primechanie", "zamet", "comment"], targetField: "patient.notes" },
		],
		doctor: [
			{
				columns: ["dcode", "kodvracha", "idvrach", "vrachid", "id", "kod"],
				targetField: "doctor.externalId",
			},
			{
				columns: ["fio", "vrach", "doctor", "fiovracha", "fullname"],
				targetField: "doctor.fullName",
			},
			{
				columns: ["spec", "specialty", "специальность", "должность"],
				targetField: "doctor.specialty",
			},
		],
		service: [
			{
				columns: ["schid", "jpriceid", "kod", "id", "nom", "artikul"],
				targetField: "service.externalId",
			},
			{
				columns: [
					"kod804",
					"kod804n",
					"код804н",
					"кодпономенклатуре",
					"nomenkl",
					"номенклатура",
					"shifr",
					"шифр",
					"kod",
					"код",
					"code",
					"artikul",
				],
				targetField: "service.code",
			},
			{
				columns: ["nazv", "nazvanie", "naim", "naimenovanie", "usluga", "name"],
				targetField: "service.name",
			},
			{
				columns: ["cena", "stoim", "stoimost", "summa", "price", "tarif"],
				targetField: "service.priceRub",
			},
		],
		appointment: [
			{
				columns: ["shedid", "schedid", "id", "kod"],
				targetField: "appointment.externalId",
			},
			{
				columns: ["pcode", "nkart", "idpac", "kodpac"],
				targetField: "appointment.patientRef",
			},
			{
				columns: ["dcode", "kodvracha", "idvrach", "vrach"],
				targetField: "appointment.doctorRef",
			},
			{
				columns: ["workdate", "startdatetime", "datapriema", "data"],
				targetField: "appointment.startsAt",
			},
			{
				columns: ["enddatetime", "konec"],
				targetField: "appointment.endsAt",
			},
			{
				columns: ["dlit", "duration"],
				targetField: "appointment.durationMinutes",
			},
			{
				columns: ["status", "sostoyanie"],
				targetField: "appointment.status",
			},
			{
				columns: ["prim", "comment"],
				targetField: "appointment.comment",
			},
		],
		visit: [
			{ columns: ["treatcode", "idpriem", "id", "kod", "nom", "npriem"], targetField: "visit.externalId" },
			{ columns: ["pcode", "nkart", "npac", "idpac", "kodpac"], targetField: "visit.patientRef" },
			{ columns: ["treatdate", "data", "datpriem", "datapriema", "dat"], targetField: "visit.date" },
			{ columns: ["zhalob", "zhaloby", "complaint"], targetField: "visit.complaint" },
			{ columns: ["anamn", "anamnez", "anamnesis"], targetField: "visit.anamnesis" },
			{ columns: ["status", "stat", "osmotr"], targetField: "visit.objectiveStatus" },
			{
				columns: [
					"diagnoz",
					"diag",
					"mkb",
					"mkb10",
					"мкб",
					"мкб10",
					"koddiag",
					"icd",
					"icd10",
				],
				targetField: "visit.diagnosis",
			},
			{ columns: ["lech", "lechenie", "plan", "clhist"], targetField: "visit.treatmentPlan" },
			{ columns: ["rekom", "rekomend", "itog"], targetField: "visit.doctorSummary" },
		],
		payment: [
			{ columns: ["schetid", "kassaid", "kod", "id", "nom"], targetField: "payment.externalId" },
			{
				columns: ["pcode", "nkart", "npac", "idpac", "kodpac"],
				targetField: "payment.patientRef",
			},
			{
				columns: ["treatcode", "idpriem"],
				targetField: "payment.visitRef",
			},
			{
				columns: ["summa", "sum", "cena", "itogo", "amount"],
				targetField: "payment.amountRub",
			},
			{
				columns: ["data", "datopl", "dataopl", "dataoplaty", "paydate"],
				targetField: "payment.paidAt",
			},
			{ columns: ["vid", "vidopl", "sposob", "kassa"], targetField: "payment.method" },
			{ columns: ["prim", "primech", "comment"], targetField: "payment.note" },
		],
		tooth_state: [
			{ columns: ["pcode", "nkart", "idpac"], targetField: "toothState.patientRef" },
			{ columns: ["toothnum", "tooth_num", "zub", "tooth"], targetField: "toothState.toothCode" },
			{ columns: ["statecode", "state_code", "sostoyanie", "diagnoz"], targetField: "toothState.condition" },
		],
	},
};
