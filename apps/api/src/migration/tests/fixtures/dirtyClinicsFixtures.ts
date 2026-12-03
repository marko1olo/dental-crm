/**
 * Детерминированный генератор 13 синтетических «грязных» клиник F-01..F-13 (Волна M6).
 *
 * 100% синтетические персональные данные (Мандат 8af):
 * - Никаких реальных ФИО, телефонов, СНИЛС, паспортов или адресов.
 * - Включает битые кодировки (CP1251, двойной UTF8->CP1251, RTF), формулы 100/101/102 и #16->28,
 *   89 дефектов StomX, 1C OData с DeletionMark/0000-GUID, YCLIENTS 429, SQLite/DBF, Excel/ODS/HTML,
 *   Zip-bomb/Zip-Slip/5-уровневый архив, Delta Cutover, F-12 100K-потоковый генератор и F-13 откат.
 */

import yazl from "yazl";
import { buildDbfFile, buildXlsxFile, encodeSingleByte } from "../../lib/binaryFixtures.js";

export interface SyntheticDicomOptions {
	patientName?: string | undefined;
	patientId?: string | undefined;
	birthDate?: string | undefined;
	modality: "CT" | "IO" | "PX" | "DX";
	studyUid: string;
	seriesUid?: string | undefined;
	sopUid: string;
	instanceNumber?: number | undefined;
	payloadPaddingBytes?: number | undefined;
}

/** Минимальный валидный Part 10 DICOM с опциональным заполнением пиксельной области для стриминга. */
export function buildSyntheticDicomSlice(input: SyntheticDicomOptions): Buffer {
	const parts: Buffer[] = [Buffer.alloc(128, 0), Buffer.from("DICM", "ascii")];
	const pushTag = (group: number, element: number, vr: string, val: string) => {
		const normalized = val.length % 2 === 1 ? `${val} ` : val;
		const valBuf = Buffer.from(normalized, "utf8");
		const header = Buffer.alloc(8);
		header.writeUInt16LE(group, 0);
		header.writeUInt16LE(element, 2);
		header.write(vr, 4, 2, "ascii");
		header.writeUInt16LE(valBuf.length, 6);
		parts.push(header, valBuf);
	};

	const tsUid = "1.2.840.10008.1.2.1";
	const tsBuf = Buffer.from(`${tsUid}\0`, "ascii");
	const tsMeta = Buffer.alloc(8);
	tsMeta.writeUInt16LE(0x0002, 0);
	tsMeta.writeUInt16LE(0x0010, 2);
	tsMeta.write("UI", 4, 2, "ascii");
	tsMeta.writeUInt16LE(tsBuf.length, 6);
	const tsEntry = Buffer.concat([tsMeta, tsBuf]);

	const grpLenBuf = Buffer.alloc(4);
	grpLenBuf.writeUInt32LE(tsEntry.length, 0);
	const grpLenHdr = Buffer.alloc(8);
	grpLenHdr.writeUInt16LE(0x0002, 0);
	grpLenHdr.writeUInt16LE(0x0000, 2);
	grpLenHdr.write("UL", 4, 2, "ascii");
	grpLenHdr.writeUInt16LE(4, 6);
	parts.push(grpLenHdr, grpLenBuf, tsEntry);

	pushTag(0x0008, 0x0005, "CS", "ISO_IR 192");
	pushTag(0x0008, 0x0018, "UI", input.sopUid);
	pushTag(0x0008, 0x0020, "DA", "20251110");
	pushTag(0x0008, 0x0060, "CS", input.modality);
	if (input.patientName) pushTag(0x0010, 0x0010, "PN", input.patientName);
	if (input.patientId) pushTag(0x0010, 0x0020, "LO", input.patientId);
	if (input.birthDate) pushTag(0x0010, 0x0030, "DA", input.birthDate);
	pushTag(0x0020, 0x000d, "UI", input.studyUid);
	pushTag(0x0020, 0x000e, "UI", input.seriesUid ?? `${input.studyUid}.1`);
	pushTag(0x0020, 0x0013, "IS", String(input.instanceNumber ?? 1));

	if (input.payloadPaddingBytes && input.payloadPaddingBytes > 0) {
		const pad = Buffer.allocUnsafe(input.payloadPaddingBytes);
		let rng = 0x9e3779b9;
		for (let i = 0; i < pad.length; i += 1) {
			rng = (rng * 1664525 + 1013904223) >>> 0;
			pad[i] = (rng >>> 24) & 0xff;
		}
		const pixHdr = Buffer.alloc(12);
		pixHdr.writeUInt16LE(0x7fe0, 0);
		pixHdr.writeUInt16LE(0x0010, 2);
		pixHdr.write("OB", 4, 2, "ascii");
		pixHdr.writeUInt16LE(0, 6);
		pixHdr.writeUInt32LE(pad.length, 8);
		parts.push(pixHdr, pad);
	}

	return Buffer.concat(parts);
}

/** Минимальный валидный JPEG-буфер для проверки сигнатуры и потокового фотопротокола. */
export function buildMinimalJpegBuffer(seed = 1): Buffer {
	return Buffer.from([
		0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
		0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
		0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
		0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
		0x13, 0x0f, seed & 0xff, 0xff, 0xd9,
	]);
}

export async function buildYazlZip(
	entries: ReadonlyArray<{
		readonly name: string;
		readonly content: Buffer | string;
		readonly compress?: boolean;
	}>,
): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		zip.outputStream.on("error", reject);
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
		for (const entry of entries) {
			const buf = Buffer.isBuffer(entry.content)
				? entry.content
				: Buffer.from(entry.content, "utf8");
			zip.addBuffer(buf, entry.name, { compress: entry.compress ?? true });
		}
		zip.end();
	});
}

/** F-01: Грязный IDENT с историческим овербукингом 23P01, авансами, долгами и возвратами в копейках. */
export function buildFixtureF01IdentDirty() {
	return {
		patients: [
			["ID-PAT-01", "Тестов Артем Олегович", "+79001010101", "1985-03-14"],
			["ID-PAT-02", "Образцова Елена Игоревна", "8 (900) 101-01-02", "1992-07-21"],
		],
		appointments: [
			["ID-APPT-01", "ID-PAT-01", "2024-09-10 10:00", "2024-09-10 10:30", "completed"],
			["ID-APPT-02", "ID-PAT-02", "2024-09-10 10:15", "2024-09-10 10:45", "completed"],
			["ID-APPT-03", "ID-PAT-02", "2024-09-12 11:00", "2024-09-12 11:30", "no_show"],
		],
		payments: [
			{ id: "ID-PAY-1", patientRef: "ID-PAT-01", amountKopecks: 1250033, kind: "payment", method: "card", paidAt: "2024-09-10" },
			{ id: "ID-PAY-2", patientRef: "ID-PAT-01", amountKopecks: -250033, kind: "refund", method: "card", paidAt: "2024-09-11" },
			{ id: "ID-PAY-3", patientRef: "ID-PAT-02", amountKopecks: 300001, kind: "opening_advance", method: "cash", paidAt: "2024-09-12" },
			{ id: "ID-PAY-4", patientRef: "ID-PAT-02", amountKopecks: 50099, kind: "opening_debt", method: "cash", paidAt: "2024-09-13" },
		],
		expectedNetPaymentsKopecks: 1300001n,
	};
}

/** F-02: DentalPRO — зубы 100/101/102, блок услуг, сплит-оплата и план лечения. */
export function buildFixtureF02DentalPro() {
	return {
		teethCodes: ["100", "101", "102", "36"],
		services: [
			{ externalId: "DP-SRV-1", code: "DP-CAR-01", title: "Лечение кариеса (композит)", priceRub: "4500.50" },
			{ externalId: "DP-SRV-2", code: "DP-ENDO-02", title: "Эндодонтия канала", priceRub: "7200.00" },
		],
		treatmentPlans: [
			{ externalId: "DP-PLAN-1", patientRef: "DP-PAT-1", title: "Комплексная санация полости рта", status: "active" },
		],
	};
}

/** F-03: Инфодент WIN1251 + двойная кракозябра (UTF-8 как CP1251) + RTF-дневник + \IMAGES\<PCODE>\... */
export function buildFixtureF03InfodentCp1251Rtf() {
	const cleanPatient = "Абрамов Антон Сергеевич";
	const cp1251Buffer = encodeSingleByte(
		[
			"PCODE;FIO;NOTE",
			`INF-001;${cleanPatient};Первичная консультация, осмотр полости рта без жалоб`,
			"INF-002;Борисова Анна Николаевна;Профессиональная гигиена и реминерализация эмали",
			"INF-003;Волкова Елена Викторовна;Лечение среднего кариеса, пломба светового отверждения",
			"INF-004;Громов Дмитрий Олегович;Плановый профилактический осмотр, санация проведена",
		].join("\r\n") + "\r\n",
		"windows-1251",
	);
	// Двойной mojibake: UTF-8 байты кириллицы, ошибочно прочитанные как Latin1/CP1251
	const utf8Bytes = Buffer.from("Тестовый Двойной Пациент", "utf8");
	const doubleMojibake = Buffer.from(utf8Bytes).toString("latin1");
	const rtfNote = "{\\rtf1\\ansi\\ansicpg1251\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs20 Жалобы: боли при накусывании на зуб 36.\\par Диагноз: K04.0\\par}";
	return {
		cleanPatient,
		cp1251Buffer,
		doubleMojibake,
		rtfNote,
		imageEntryPath: "IMAGES/INF-001/2025-10-15/intraoral_tooth_36.jpg",
	};
}

/** F-04: StomX — 89 дефектов, маркеры JU/JL/C, инкассация и rg_klkt. */
export function buildFixtureF04StomxDefects() {
	return {
		dirtyAmounts: ["12 345,67 ₽", "0.01", "-1 500,50", "invalid_sum"],
		archMarkers: [
			{ tooth: "JU", expectedNormalized: "upper_jaw" },
			{ tooth: "JL", expectedNormalized: "lower_jaw" },
			{ tooth: "C", expectedNormalized: "both_jaws" },
		],
		incassationRow: { id: "STX-INC-1", kind: "cashout_incassation", patientRef: "", amountRub: "-45000.00", comment: "Инкассация в банк" },
		ktPath: "rg_klkt/STX-PAT-77/2025-11-01/cbct_slice_01.dcm",
	};
}

/** F-05: 1С:Медицина OData — $metadata, DeletionMark=true, нулевой GUID, коды 804н. */
export function buildFixtureF05OData1c() {
	const metadataXml = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="StandardODATA" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="Catalog_ФизическиеЛица">
        <Key><PropertyRef Name="Ref_Key"/></Key>
        <Property Name="Ref_Key" Type="Edm.Guid" Nullable="false"/>
        <Property Name="Description" Type="Edm.String"/>
        <Property Name="DeletionMark" Type="Edm.Boolean"/>
      </EntityType>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;
	const odataRecords = [
		{
			Ref_Key: "11111111-1111-4111-8111-111111111111",
			Description: "Синтетический Пациент Один-С",
			DeletionMark: false,
			MainDoctor_Key: "00000000-0000-0000-0000-000000000000",
			ServiceCode804n: "A16.07.002",
		},
		{
			Ref_Key: "22222222-2222-4222-8222-222222222222",
			Description: "Удалённый Черновик Один-С",
			DeletionMark: true,
			MainDoctor_Key: "00000000-0000-0000-0000-000000000000",
			ServiceCode804n: "A16.07.001",
		},
	];
	return { metadataXml, odataRecords };
}

/** F-06: YCLIENTS — свободный текст зубов в комментариях + 429 Retry-After. */
export function buildFixtureF06Yclients() {
	return {
		commentsWithTeeth: [
			{ comment: "Проведено лечение глубокого кариеса 36 и замена пломбы 47", expectedFdi: ["36", "47"] },
			{ comment: "Удаление ретинированного 48 без осложнений", expectedFdi: ["48"] },
		],
		pages: [
			[{ id: 101, name: "Юклиентс Пациент Первый", phone: "+79005550101" }],
			[{ id: 102, name: "Юклиентс Пациент Второй", phone: "+79005550102" }],
		],
	};
}

/** F-07: Universal 1..32 (#16 -> FDI 28) vs FDI (16 -> 16), Palmer и молочные римские. */
export function buildFixtureF07ToothNumbering() {
	return {
		universalCohort: ["1", "16", "17", "32"], // #1->18, #16->28, #17->38, #32->48
		fdiCohort: ["11", "16", "26", "48"],
		palmerCases: ["UL6", "UR1", "┘6", "└V"],
	};
}

/** F-08: Неизвестная SQLite + DBF CP866 с выключенным ИИ (`allowLlm: false`). */
export function buildFixtureF08SqliteAndDbf() {
	const dbfBuffer = buildDbfFile(
		[
			{ name: "PAT_ID", type: "C", length: 10 },
			{ name: "FIO", type: "C", length: 36 },
			{ name: "PHONE", type: "C", length: 16 },
			{ name: "BIRTH", type: "D", length: 8 },
		],
		[
			["DBF-1", "Дбф Пациент Первый", "+79002223344", "19881120"],
			["DBF-2", "Дбф Пациент Удалён", "+79002223399", "19900101"],
		],
		{
			languageDriver: 0x65, // CP866 Russian MS-DOS
			encoding: "cp866",
			deletedIndexes: [1],
		},
	);
	return { dbfBuffer };
}

/** F-09: Excel serial dates (45678), научная запись телефона, ИТОГО, ODS repeated="1024", HTML-.xls. */
export async function buildFixtureF09ExcelOdsHtml() {
	const xlsxBuffer = buildXlsxFile("Пациенты_Оплаты", [
		{ ref: "A1", value: "ФИО" },
		{ ref: "B1", value: "Телефон" },
		{ ref: "C1", value: "Дата" },
		{ ref: "D1", value: "Сумма" },
		{ ref: "A2", value: "Эксель Тестов Первый" },
		{ ref: "B2", value: "7.9161234567E+10" },
		{ ref: "C2", value: "45678", type: "date" },
		{ ref: "D2", value: "1500.25", type: "n" },
		{ ref: "A3", value: "ИТОГО" },
		{ ref: "D3", value: "1500.25", type: "n" },
	]);

	const odsContentXml = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Лист1">
      <table:table-row>
        <table:table-cell><text:p>ФИО</text:p></table:table-cell>
        <table:table-cell><text:p>Телефон</text:p></table:table-cell>
        <table:table-cell table:number-columns-repeated="1024"/>
      </table:table-row>
      <table:table-row>
        <table:table-cell><text:p>ОДС Тестов Второй</text:p></table:table-cell>
        <table:table-cell><text:p>+79003334455</text:p></table:table-cell>
        <table:table-cell table:number-columns-repeated="1024"/>
      </table:table-row>
    </table:table>
  </office:spreadsheet></office:body>
</office:document-content>`;
	const odsBuffer = await buildYazlZip([{ name: "content.xml", content: odsContentXml }]);

	const htmlXlsBuffer = Buffer.from(
		"<html><body><table><tr><th>ФИО</th><th>Сумма</th></tr><tr><td>Хтмл Табличный Тест</td><td>2400.50</td></tr></table></body></html>",
		"utf8",
	);

	return { xlsxBuffer, odsBuffer, htmlXlsBuffer };
}

/** Собирает бинарный Zip-Slip архив: подменяет "safe/" на "../x/" в заголовках ZIP. */
export async function buildZipSlipArchive(content: Buffer | string): Promise<Buffer> {
	const raw = await buildYazlZip([{ name: "safe/evil.dcm", content, compress: false }]);
	const patched = Buffer.from(raw);
	const fromBytes = Buffer.from("safe/", "utf8");
	const toBytes = Buffer.from("../x/", "utf8");
	let offset = 0;
	while (offset < patched.length) {
		const idx = patched.indexOf(fromBytes, offset);
		if (idx === -1) break;
		toBytes.copy(patched, idx);
		offset = idx + fromBytes.length;
	}
	return patched;
}

/** F-10: Zip-Bomb (>100:1), Zip-Slip (`../../`), 5-уровневая матрёшка и ПДн-ловушка для LLM. */
export async function buildFixtureF10Adversarial() {
	const zipSlipBuffer = await buildZipSlipArchive("id;fio\n1;Hack\n");

	const zeros = Buffer.alloc(1024 * 1024, 0x30); // 1 MB сжимается в ~1 KB (>100:1)
	const zipBombBuffer = await buildYazlZip([{ name: "bomb.csv", content: zeros, compress: true }]);

	// 5 уровней вложенности: inner -> L4 -> L3 -> L2 -> L1
	let nested = await buildYazlZip([{ name: "deep.csv", content: "id;fio\n1;Матрешка\n" }]);
	for (let lvl = 4; lvl >= 1; lvl -= 1) {
		nested = await buildYazlZip([{ name: `level_${lvl}.zip`, content: nested }]);
	}

	const piiCanaryTokens = [
		"Секретов Федор Акакиевич",
		"+79169998877",
		"123-456-789 01",
		"1981-04-19",
		"ул. Синтетическая, д. 42, кв. 13",
	];

	return { zipSlipBuffer, zipBombBuffer, nestedZipLevel5: nested, piiCanaryTokens };
}

/** F-11: Delta Cutover выходного дня (без изменений / обновление источника / конфликт с ручной правкой). */
export function buildFixtureF11DeltaWeekend() {
	return {
		initial: [
			{ id: "DLT-1", fullName: "Дельта Неизменный Тест", phone: "+79120000001" },
			{ id: "DLT-2", fullName: "Дельта Обновляемый Тест", phone: "+79120000002" },
			{ id: "DLT-3", fullName: "Дельта Конфликтный Тест", phone: "+79120000003" },
		],
		weekend: [
			{ id: "DLT-1", fullName: "Дельта Неизменный Тест", phone: "+79120000001" },
			{ id: "DLT-2", fullName: "Дельта Обновляемый Тест (Новый)", phone: "+79120000002" },
			{ id: "DLT-3", fullName: "Дельта Конфликтный (Из источника)", phone: "+79120000003" },
			{ id: "DLT-4", fullName: "Дельта Добавленный Выходной", phone: "+79120000004" },
		],
	};
}

export {
	deterministicPaymentKopecks,
	type Scale100kBatchYield,
	type Scale100kPlanSummary,
	streamScale100kFixtureChunks,
} from "../../benchmarks/scale100kGenerator.js";

/** F-13: Квиз человека, Zero-Loss EXTRA_7 в legacyMetadata и частичный откат. */
export function buildFixtureF13QuizAndExtraColumns() {
	return {
		columns: [
			"id_card",
			"fio",
			"phone_main",
			"custom_color_code",
			"vip_curator_note",
			"parking_pass",
			"legacy_branch_code",
			"internal_tag_5",
			"promo_campaign",
			"referrer_card",
		],
		rows: [
			[
				"EX-1",
				"Экстра Тестовый Пациент",
				"+79007778899",
				"GOLD",
				"Куратор #3",
				"P-19",
				"BR-02",
				"TAG-5",
				"AUTUMN-25",
				"CARD-001",
			],
		],
		extraKeys: [
			"custom_color_code",
			"vip_curator_note",
			"parking_pass",
			"legacy_branch_code",
			"internal_tag_5",
			"promo_campaign",
			"referrer_card",
		],
	};
}
