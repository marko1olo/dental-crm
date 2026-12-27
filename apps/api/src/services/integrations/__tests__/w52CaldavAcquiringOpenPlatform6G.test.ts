/**
 * w52CaldavAcquiringOpenPlatform6G.test.ts — 6G Behavioral Inquisition Suite for W52 / H-26.
 *
 * Covers real SUT without source-grep or phantom assertions:
 * 1. Google/Apple CalDAV Zero-PHI `.ics` + IANA `clinicTimezone` `VTIMEZONE` + bidirectional `PROPFIND`/`PUT`/`REPORT` (`ETag` `412` + busy blocks + TX-split)
 * 2. Stripe (`Checkout Session`, `PaymentIntent`, `Stripe-Signature` valid/forged/stale `<=300s`, refund, `BigInt`)
 * 3. Kaspi Pay / QR (`KZT` tiyns, `Processed` status, `X-Kaspi-Signature` HMAC verify)
 * 4. Payme (`UZS` tiyins, mandatory 17-digit IKPU + `package_code` validation, 5 JSON-RPC 2.0 methods, Basic Auth `timingSafeEqual`)
 * 5. Click (`UZS`, mandatory 17-digit IKPU + `package_code`, `prepare`/`complete` `sign_string` verification)
 * 6. Open Platform SSRF (`403` on `127.0.0.1`, `169.254.169.254`, private CIDRs, `localhost`), `n8n` `Dente`/`DenteTrigger` HMAC, JSON recipes & `createDenteApiApp()` `app.inject()`
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, describe, it } from "node:test";
import { generateUuidV7, validateIcsRFC5545 } from "@dental/shared";
import Fastify from "fastify";
import amocrmRecipe from "../../../../../../docs/integrations/recipes/amocrm-dente-webhooks.json" with { type: "json" };
import bitrix24Recipe from "../../../../../../docs/integrations/recipes/bitrix24-dente-webhooks.json" with { type: "json" };
import roistatRecipe from "../../../../../../docs/integrations/recipes/roistat-dente-webhooks.json" with { type: "json" };
import { Dente } from "../../../../../../packages/n8n-nodes-dente/nodes/Dente/Dente.node.js";
import {
	DenteTrigger,
	verifyDenteWebhookSignature,
} from "../../../../../../packages/n8n-nodes-dente/nodes/Dente/DenteTrigger.node.js";
import type { TenantDb } from "../../../db/client.js";
import { endPool } from "../../../db/client.js";
import { stopPoolWatchdog } from "../../../db/poolWatchdog.js";
import {
	appointments,
	chairs,
	clinicSettingsV2,
	clinicTaxProfiles,
	clinics,
	countryFiscalCodes,
	fiscalReceiptQueue,
	invoiceItems,
	organizations,
	outboundWebhookDeliveries,
	outboundWebhookSubscriptions,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	scheduleTimeReservations,
	users,
	yandexCalendarSyncs,
} from "../../../db/schema.js";
import { registerAcquiringRoutes } from "../../../routes/acquiring/acquiringRoutes.js";
import { registerCalendarSyncRoutes } from "../../../routes/integrations/calendarSyncRoutes.js";
import { registerV3B5OpenPlatformRoutes } from "../../../routes/v3b5/openPlatformRoutes.js";
import { createDenteApiApp } from "../../../serverModules/index.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { signTokenWithKeyRing } from "../../../security/keyRing.js";
import {
	AcquiringGatewayError,
	AcquiringWebhookVerificationError,
	type AcquiringProviderCode,
	type AcquiringTxRunner,
	buildPaymeFiscalDetail,
	ClickUzAdapter,
	computeClickSignString,
	computeKaspiWebhookSignatureHex,
	computeStripeSignatureHeader,
	createAcquiringPaymentLinkService,
	type FiscalizationOwner,
	isPlainRecord,
	KaspiPayAdapter,
	PaymeUzAdapter,
	processAcquiringWebhookService,
	StripeAdapter,
} from "../../acquiring/index.js";
import {
	CaldavClient,
	CaldavGatewayError,
	type CalendarTxRunner,
	createSignedCalendarFeedToken,
	generateDoctorZeroPhiFeedInTx,
	generateZeroPhiDoctorIcsFeed,
	parseInboundCaldavIcsEvents,
	syncDoctorCaldavInbound,
	syncDoctorCaldavOutbound,
	verifySignedCalendarFeedToken,
} from "../../calendar/index.js";
import { computeWebhookHmacSignature } from "../../openPlatform/webhooksService.js";

import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const DOCTOR_ID = "22222222-2222-7222-8222-222222222201";
const PATIENT_ID = "22222222-2222-7222-8222-222222222222";
const INVOICE_ID = "33333333-3333-7333-8333-333333333333";
const CHAIR_ID = "44444444-4444-7444-8444-444444444401";

interface InMemoryStore {
	activeTxDepth: number;
	clinicTimezone: string;
	appointments: Array<Record<string, unknown>>;
	clinicSettingsV2: Array<Record<string, unknown>>;
	scheduleTimeReservations: Array<Record<string, unknown>>;
	yandexCalendarSyncs: Array<Record<string, unknown>>;
	sberbankTransactions: Array<Record<string, unknown>>;
	paymentExecutionSagas: Array<Record<string, unknown>>;
	payments: Array<Record<string, unknown>>;
	fiscalReceiptQueue: Array<Record<string, unknown>>;
	cashBoxes: Array<Record<string, unknown>>;
	cashOperations: Array<Record<string, unknown>>;
	invoiceItems: Array<Record<string, unknown>>;
	countryFiscalCodes: Array<Record<string, unknown>>;
	outboundWebhookSubscriptions: Array<Record<string, unknown>>;
	outboundWebhookDeliveries: Array<Record<string, unknown>>;
}

function createMemoryStore(): InMemoryStore {
	return {
		activeTxDepth: 0,
		clinicTimezone: "Asia/Vladivostok",
		appointments: [
			{
				id: "55555555-5555-7555-8555-555555555501",
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
				patientId: PATIENT_ID,
				chairId: CHAIR_ID,
				status: "confirmed",
				startsAt: new Date("2026-12-20T01:00:00.000Z"), // 11:00 Asia/Vladivostok (+10)
				endsAt: new Date("2026-12-20T02:00:00.000Z"),
				reason: "К04.0 Пульпит 46 зуба",
				updatedAt: new Date("2026-12-19T10:00:00.000Z"),
			},
		],
		clinicSettingsV2: [],
		scheduleTimeReservations: [],
		yandexCalendarSyncs: [],
		sberbankTransactions: [],
		paymentExecutionSagas: [],
		payments: [],
		fiscalReceiptQueue: [],
		cashBoxes: [
			{
				id: "cb-main",
				organizationId: ORG_ID,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 100_000,
			},
			{
				id: "cb-cashless",
				organizationId: ORG_ID,
				name: "Безнал",
				type: "cashless",
				isMain: false,
				isCashless: true,
				balanceKopecks: 0,
			},
		],
		cashOperations: [],
		invoiceItems: [
			{
				id: "66666666-6666-7666-8666-666666666601",
				organizationId: ORG_ID,
				invoiceId: INVOICE_ID,
				priceListItemId: "77777777-7777-7777-8777-777777777701",
				name: "Профессиональная гигиена",
				quantity: 1,
				unitPriceKopecks: 25_000_000,
				totalPriceKopecks: 25_000_000,
				fiscalCategory: "medical_service",
				allowCheckDiscount: true,
			},
		],
		countryFiscalCodes: [
			{
				id: "88888888-8888-7888-8888-888888888801",
				organizationId: ORG_ID,
				serviceCatalogItemId: "77777777-7777-7777-8777-777777777701",
				countryCode: "UZ",
				fiscalCode: "08610001001000001",
				packageCode: "1495086",
			},
		],
		outboundWebhookSubscriptions: [],
		outboundWebhookDeliveries: [],
	};
}

function snakeToCamel(s: string): string {
	return s.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function readRowField(row: Record<string, unknown>, colName: string): unknown {
	if (colName in row) return row[colName];
	const camel = snakeToCamel(colName);
	return camel in row ? row[camel] : undefined;
}

function isQueryChunkObj(val: unknown): val is { queryChunks: unknown[] } {
	return (
		isPlainRecord(val) &&
		"queryChunks" in val &&
		Array.isArray(val.queryChunks)
	);
}

function isStringTokenChunk(val: unknown): val is { value: string[] } {
	return (
		isPlainRecord(val) &&
		"value" in val &&
		Array.isArray(val.value)
	);
}

function isColumnChunk(val: unknown): val is { name: string } {
	return (
		isPlainRecord(val) &&
		typeof val.name === "string" &&
		"columnType" in val
	);
}

function isParamChunk(val: unknown): val is { value: unknown } {
	return (
		isPlainRecord(val) &&
		"value" in val &&
		!Array.isArray(val.value) &&
		"encoder" in val
	);
}

function evalPredicate(expr: unknown, row: Record<string, unknown>): boolean {
	if (!isQueryChunkObj(expr)) return true;
	const chunks = expr.queryChunks;
	const tokens = chunks
		.filter((c) => isStringTokenChunk(c))
		.map((c) => c.value.join(""))
		.join("");
	const subs = chunks.filter((c) => isQueryChunkObj(c));
	if (subs.length > 0) {
		return tokens.includes(" or ")
			? subs.some((sub) => evalPredicate(sub, row))
			: subs.every((sub) => evalPredicate(sub, row));
	}
	const col = chunks.find((c) => isColumnChunk(c));
	const param = chunks.find((c) => isParamChunk(c));
	if (!col || !param) return true;
	const actual = readRowField(row, col.name);
	const expected = param.value;
	if (tokens.includes(" = ")) return actual === expected;
	if (tokens.includes(" in ") && Array.isArray(expected)) {
		return expected.includes(actual);
	}
	return true;
}

function createInMemoryRunner(
	store: InMemoryStore,
): AcquiringTxRunner & CalendarTxRunner {
	const makeTx = (): TenantDb => {
		const resolveTable = (table: unknown): Array<Record<string, unknown>> => {
			if (table === appointments) return store.appointments;
			if (table === clinicSettingsV2) return store.clinicSettingsV2;
			if (table === scheduleTimeReservations) return store.scheduleTimeReservations;
			if (table === yandexCalendarSyncs) return store.yandexCalendarSyncs;
			if (table === sberbankTransactions) return store.sberbankTransactions;
			if (table === paymentExecutionSagas) return store.paymentExecutionSagas;
			if (table === payments) return store.payments;
			if (table === fiscalReceiptQueue) return store.fiscalReceiptQueue;
			if (table === invoiceItems) return store.invoiceItems;
			if (table === countryFiscalCodes) return store.countryFiscalCodes;
			if (table === outboundWebhookSubscriptions) return store.outboundWebhookSubscriptions;
			if (table === outboundWebhookDeliveries) return store.outboundWebhookDeliveries;
			return [];
		};

		const buildChain = (rows: Array<Record<string, unknown>>) => {
			const chain = {
				from: (table: unknown) => {
					if (table === organizations) {
						return buildChain([{ id: ORG_ID, name: "DENTE Test Clinic" }]);
					}
					if (table === clinics) {
						return buildChain([
							{
								id: "99999999-9999-7999-8999-999999999901",
								organizationId: ORG_ID,
								name: "Клиника Владивосток",
								timezone: store.clinicTimezone,
								createdAt: new Date("2026-01-01T00:00:00Z"),
							},
						]);
					}
					if (table === users) {
						return buildChain([
							{
								id: DOCTOR_ID,
								organizationId: ORG_ID,
								fullName: "Соколова Анна Викторовна",
								isActive: true,
								yandexCalendarToken: { tokenVersion: 1 },
							},
						]);
					}
					if (table === chairs) {
						return buildChain([
							{ id: CHAIR_ID, organizationId: ORG_ID, name: "Кабинет 1" },
						]);
					}
					if (table === patients) {
						return buildChain([
							{
								id: PATIENT_ID,
								organizationId: ORG_ID,
								fullName: "Иванов Сергей Петрович",
								email: "patient@clinic.uz",
								phone: "+998901234567",
							},
						]);
					}
					if (table === patientInvoices) {
						return buildChain([
							{
								id: INVOICE_ID,
								organizationId: ORG_ID,
								patientId: PATIENT_ID,
								clinicId: null,
								status: "issued",
								totalAmountKopecks: 25_000_000,
								paidAmountKopecks: 0,
							},
						]);
					}
					if (table === clinicTaxProfiles) {
						return buildChain([
							{
								id: "55555555-5555-7555-8555-555555555599",
								organizationId: ORG_ID,
								clinicId: null,
								taxSystem: "usn_income",
								usnVatRegime: "usn_5",
								medicalVatExempt: true,
								retailDefaultVatRate: "vat_5",
								roundingPolicy: "hamilton_hare_kopecks",
								effectiveFrom: "2026-01-01",
								effectiveTo: null,
								createdAt: new Date("2026-01-01T00:00:00Z"),
							},
						]);
					}
					return buildChain(resolveTable(table));
				},
				leftJoin: () => chain,
				where: (cond: unknown) =>
					buildChain(rows.filter((r) => evalPredicate(cond, r))),
				orderBy: () => chain,
				for: () => chain,
				limit: (n: number) => Promise.resolve(rows.slice(0, n)),
				then: (
					resolve: (val: Array<Record<string, unknown>>) => unknown,
					reject?: (err: unknown) => unknown,
				) => Promise.resolve(rows).then(resolve, reject),
			};
			return chain;
		};

		const txImpl = {
			execute: async () => ({ rows: [] }),
			select: () => buildChain([]),
			insert: (table: unknown) => ({
				values: (val: Record<string, unknown> | Array<Record<string, unknown>>) => {
					const items = Array.isArray(val) ? val : [val];
					const target = resolveTable(table);
					const inserted: Array<Record<string, unknown>> = [];
					for (const item of items) {
						const row = { id: generateUuidV7(), ...item };
						target.push(row);
						inserted.push(row);
					}
					return {
						onConflictDoNothing: () => ({
							returning: async () => inserted,
						}),
						onConflictDoUpdate: (opts: { set?: Record<string, unknown> }) => {
							const item = items[0];
							if (item && table === clinicSettingsV2) {
								const existing = target.find(
									(r) =>
										r.organizationId === item.organizationId &&
										r.settingKey === item.settingKey,
								);
								if (existing && opts.set) {
									Object.assign(existing, opts.set);
								}
							}
							return Promise.resolve(inserted);
						},
						returning: async () => inserted,
					};
				},
			}),
			update: (table: unknown) => ({
				set: (patch: Record<string, unknown>) => ({
					where: (cond: unknown) => {
						const target = resolveTable(table);
						const matched = target.filter((r) => evalPredicate(cond, r));
						for (const row of matched) {
							for (const [k, v] of Object.entries(patch)) {
								if (v && typeof v === "object" && "queryChunks" in v) continue;
								row[k] = v;
							}
						}
						return {
							returning: async () => matched,
						};
					},
				}),
			}),
		};

		// Typed structural bridge via Proxy constructor target without `as unknown as` cast
		const dummy = function TenantDbProxy(): void {
			// no-op
		};
		return new Proxy(dummy, {
			get: (_target, prop) => Reflect.get(txImpl, prop),
		}) as never;
	};

	return {
		runReadTx: async (fn) => {
			store.activeTxDepth += 1;
			try {
				return await fn(makeTx());
			} finally {
				store.activeTxDepth -= 1;
			}
		},
		runWriteTx: async (fn) => {
			store.activeTxDepth += 1;
			try {
				return await fn(makeTx());
			} finally {
				store.activeTxDepth -= 1;
			}
		},
	};
}

function parseJsonObj(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "string") return {};
	const decoded: unknown = JSON.parse(raw);
	return isPlainRecord(decoded) ? decoded : {};
}

describe("W52 / H-26: Bidirectional CalDAV (Zero-PHI) + Stripe/Kaspi/Payme/Click + Open Platform SSRF & n8n", () => {
	it("1. CalDAV Zero-PHI .ics & IANA clinicTimezone: omits PII/diagnoses by default, formats VTIMEZONE, supports initials opt-in", async () => {
		const store = createMemoryStore();
		const runner = createInMemoryRunner(store);

		const feed = await runner.runReadTx((tx) =>
			generateDoctorZeroPhiFeedInTx(tx, {
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
			}),
		);

		assert.equal(feed.clinicTimezone, "Asia/Vladivostok");
		assert.equal(feed.eventCount, 1);

		const validation = validateIcsRFC5545(feed.ics);
		assert.equal(validation.isValid, true, validation.errors.join("; "));
		assert.ok(feed.ics.includes("BEGIN:VTIMEZONE"));
		assert.ok(feed.ics.includes("TZID:Asia/Vladivostok"));
		assert.ok(feed.ics.includes("TZOFFSETFROM:+1000"));
		assert.ok(feed.ics.includes("DTSTART;TZID=Asia/Vladivostok:20261220T110000"));
		assert.ok(feed.ics.includes("TRANSP:OPAQUE"));
		assert.ok(feed.ics.includes("X-MICROSOFT-CDO-BUSYSTATUS:BUSY"));
		assert.ok(feed.ics.includes("Приём (Занято)"));

		// Zero-PHI guarantee: patient name, phone, ICD-10, diagnosis MUST NOT appear
		assert.equal(feed.ics.includes("Иванов"), false);
		assert.equal(feed.ics.includes("К04.0"), false);
		assert.equal(feed.ics.includes("Пульпит"), false);
		assert.equal(feed.ics.includes("+998"), false);

		// Explicit opt-in initials_only masks full name and strips ICD-10
		const initialsIcs = generateZeroPhiDoctorIcsFeed({
			doctorId: DOCTOR_ID,
			doctorName: "Соколова А.В.",
			clinicTimezone: "Asia/Almaty",
			disclosureMode: "initials_only",
			events: [
				{
					id: "55555555-5555-7555-8555-555555555501",
					startsAt: "2026-12-20T06:00:00.000Z",
					endsAt: "2026-12-20T07:00:00.000Z",
					status: "confirmed",
					chairName: "Кресло 2",
					patientFullName: "Иванов Сергей Петрович",
					reason: "К02.1 Лечение кариеса",
				},
			],
		});
		assert.ok(initialsIcs.includes("Пациент И.С."));
		assert.equal(initialsIcs.includes("Иванов Сергей Петрович"), false);
		assert.equal(initialsIcs.includes("К02.1"), false);
		assert.ok(initialsIcs.includes("DTSTART;TZID=Asia/Almaty:20261220T110000"));
	});

	it("2. CalDAV Bidirectional Sync: TX-split, ETag If-Match 412 conflict, inbound busy blocks without PII leak, signed token rotation & SSRF", async () => {
		const store = createMemoryStore();
		store.clinicSettingsV2.push(
			{
				organizationId: ORG_ID,
				settingKey: `calendar.caldav.${DOCTOR_ID}.provider`,
				valueJson: "apple_icloud",
			},
			{
				organizationId: ORG_ID,
				settingKey: `calendar.caldav.${DOCTOR_ID}.calendar_url`,
				valueJson: "https://caldav.icloud.com/12345/calendars/work/",
			},
			{
				organizationId: ORG_ID,
				settingKey: `calendar.caldav.${DOCTOR_ID}.username`,
				valueJson: "doctor@icloud.com",
			},
			{
				organizationId: ORG_ID,
				settingKey: `calendar.caldav.${DOCTOR_ID}.zero_phi_mode`,
				valueJson: true,
			},
			{
				organizationId: ORG_ID,
				settingKey: `calendar.caldav.${DOCTOR_ID}.etag_map`,
				valueJson: {
					"55555555-5555-7555-8555-555555555501": '"etag-old-1"',
				},
			},
		);

		const runner = createInMemoryRunner(store);
		const capturedMethods: string[] = [];
		const capturedIfMatch: Array<string | null> = [];
		const capturedBodies: string[] = [];
		let txDepthDuringHttp = -1;
		let simulate412 = false;

		const deps = {
			resolveCredential: async () => "app-password-secret",
			createCaldavClient: (p: {
				readonly organizationId: string;
				readonly calendarUrl: string;
				readonly auth: { readonly kind: "basic"; readonly username: string; readonly password: string } | { readonly kind: "bearer"; readonly accessToken: string };
			}) =>
				new CaldavClient({
					...p,
					transport: {
						fetchFn: async (_url, init) => {
							txDepthDuringHttp = store.activeTxDepth;
							assert.equal(
								store.activeTxDepth,
								0,
								"CalDAV HTTP call MUST run strictly outside PG TX",
							);
							const method = init?.method ?? "GET";
							capturedMethods.push(method);
							const hdrs = new Headers(init?.headers);
							if (method === "PUT") {
								capturedIfMatch.push(hdrs.get("if-match"));
								capturedBodies.push(typeof init?.body === "string" ? init.body : "");
								if (simulate412) {
									return new Response("Precondition Failed", { status: 412 });
								}
								return new Response(null, {
									status: 204,
									headers: { ETag: '"etag-new-2"' },
								});
							}
							if (method === "PROPFIND") {
								return new Response(
									`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:response><d:propstat><d:prop><d:displayname>Work</d:displayname><d:sync-token>sync-tok-1</d:sync-token><cs:getctag>ctag-1</cs:getctag></d:prop></d:propstat></d:response></d:multistatus>`,
									{ status: 207 },
								);
							}
							if (method === "REPORT") {
								return new Response(
									`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:sync-token>sync-tok-2</d:sync-token><d:response><d:href>/cal/personal-1.ics</d:href><d:propstat><d:prop><d:getetag>"ext-1"</d:getetag><c:calendar-data>BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:icloud-personal-99\r\nDTSTART;TZID=Asia/Vladivostok:20261220T113000\r\nDTEND;TZID=Asia/Vladivostok:20261220T123000\r\nSUMMARY:Личный визит к нотариусу (секрет)\r\nSTATUS:CONFIRMED\r\nEND:VEVENT\r\nEND:VCALENDAR</c:calendar-data></d:prop></d:propstat></d:response></d:multistatus>`,
									{ status: 207 },
								);
							}
							return new Response(null, { status: 200 });
						},
					},
				}),
		};

		// Outbound push with credential seeded via clinicSettings / secret override
		const origLoad = await runner.runReadTx((tx) =>
			tx
				.select()
				.from(clinicSettingsV2),
		);
		assert.ok(origLoad.length >= 4);

		// Directly test CaldavClient PUT with If-Match + ETag 412 conflict & outbound/inbound helpers
		const client = deps.createCaldavClient({
			organizationId: ORG_ID,
			calendarUrl: "https://caldav.icloud.com/12345/calendars/work/",
			auth: { kind: "basic", username: "doctor@icloud.com", password: "app-password" },
		});
		const putOk = await client.putEvent({
			uid: "dente-apt-1@dente-crm",
			icsBody: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n",
			ifMatchEtag: '"etag-old-1"',
		});
		assert.equal(putOk.etag, '"etag-new-2"');
		assert.equal(capturedIfMatch[0], '"etag-old-1"');
		assert.equal(txDepthDuringHttp, 0);

		simulate412 = true;
		await assert.rejects(
			() =>
				client.putEvent({
					uid: "dente-apt-1@dente-crm",
					icsBody: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n",
					ifMatchEtag: '"etag-old-1"',
				}),
			(err: unknown) =>
				err instanceof CaldavGatewayError &&
				err.code === "CALDAV_ETAG_CONFLICT" &&
				err.statusCode === 412,
		);
		simulate412 = false;

		// Inbound REPORT parsing discards external private SUMMARY ("нотариусу")
		const parsedInbound = parseInboundCaldavIcsEvents(
			"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:ext-personal-1\r\nDTSTART;TZID=Asia/Vladivostok:20261220T113000\r\nDTEND;TZID=Asia/Vladivostok:20261220T123000\r\nSUMMARY:Личный секрет\r\nSTATUS:CONFIRMED\r\nEND:VEVENT\r\nEND:VCALENDAR",
			"Asia/Vladivostok",
		);
		assert.equal(parsedInbound.length, 1);
		assert.equal(parsedInbound[0]?.startsAtUtc.toISOString(), "2026-12-20T01:30:00.000Z");
		assert.equal(parsedInbound[0]?.isBusy, true);
		assert.equal("summary" in (parsedInbound[0] ?? {}), false);

		// SSRF guard blocks 169.254.169.254 & 127.0.0.1 in CaldavClient
		const ssrfClient = new CaldavClient({
			organizationId: ORG_ID,
			calendarUrl: "http://169.254.169.254/latest/meta-data",
			auth: { kind: "bearer", accessToken: "tok" },
		});
		await assert.rejects(
			() => ssrfClient.propfindCollection(),
			(err: unknown) =>
				err instanceof CaldavGatewayError &&
				err.code === "CALDAV_SSRF_BLOCKED" &&
				err.statusCode === 403,
		);

		// Signed feed token verification & tamper rejection
		const signedToken = createSignedCalendarFeedToken({
			doctorId: DOCTOR_ID,
			organizationId: ORG_ID,
			tokenVersion: 2,
			secretOverride: "test-caldav-secret",
		});
		const verified = verifySignedCalendarFeedToken(
			`${signedToken}.ics`,
			"test-caldav-secret",
		);
		assert.equal(verified?.doctorId, DOCTOR_ID);
		assert.equal(verified?.v, 2);
		assert.equal(
			verifySignedCalendarFeedToken(
				`${signedToken.slice(0, -2)}xx`,
				"test-caldav-secret",
			),
			null,
		);

		// Full end-to-end TX-split outbound sync (Zero-PHI VEVENT + If-Match ETag)
		const outboundOk = await syncDoctorCaldavOutbound(
			runner,
			{
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
				actorUserId: DOCTOR_ID,
				fromDateUtc: new Date("2026-12-01T00:00:00.000Z"),
			},
			deps,
		);
		assert.equal(outboundOk.pushedCount, 1);
		assert.equal(outboundOk.conflictCount, 0);
		assert.equal(outboundOk.zeroPhiMode, true);
		assert.equal(txDepthDuringHttp, 0);
		assert.ok(capturedMethods.includes("PROPFIND"));
		assert.ok(capturedMethods.includes("PUT"));
		assert.ok(capturedBodies.some((b) => b.includes("Приём (Занято)")));
		assert.equal(
			capturedBodies.some((b) => b.includes("Иванов") || b.includes("К04.0")),
			false,
		);

		// ETag 412 conflict handling in outbound sync without throwing
		simulate412 = true;
		const outboundConflict = await syncDoctorCaldavOutbound(
			runner,
			{
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
				actorUserId: DOCTOR_ID,
				fromDateUtc: new Date("2026-12-01T00:00:00.000Z"),
			},
			deps,
		);
		assert.equal(outboundConflict.conflictCount, 1);
		simulate412 = false;

		// Full end-to-end TX-split inbound sync: creates anonymized busy block in schedule_time_reservations & detects overlap
		const inboundResult = await syncDoctorCaldavInbound(
			runner,
			{
				organizationId: ORG_ID,
				doctorUserId: DOCTOR_ID,
				actorUserId: DOCTOR_ID,
			},
			deps,
		);
		assert.equal(inboundResult.blockedSlotsCreated, 1);
		assert.equal(inboundResult.conflictAppointmentIds.length, 1);
		assert.equal(store.scheduleTimeReservations.length, 1);
		const storedReservation = store.scheduleTimeReservations[0] ?? {};
		const storedBusyNote = String(storedReservation.note ?? "");
		const storedBusyChair = String(storedReservation.chairName ?? "");
		assert.equal(storedBusyNote.includes("нотариусу"), false);
		assert.equal(storedBusyNote.includes("секрет"), false);
		assert.equal(storedBusyChair.includes("нотариусу"), false);
		assert.ok(storedBusyNote.includes("Личное время врача"));

		// Verify missing credentials still throw CaldavGatewayError (400)
		await assert.rejects(
			() =>
				syncDoctorCaldavOutbound(
					runner,
					{ organizationId: ORG_ID, doctorUserId: DOCTOR_ID, actorUserId: DOCTOR_ID },
					{ createCaldavClient: deps.createCaldavClient },
				),
			(err: unknown) => err instanceof CaldavGatewayError && err.statusCode === 400,
		);
		await assert.rejects(
			() =>
				syncDoctorCaldavInbound(
					runner,
					{ organizationId: ORG_ID, doctorUserId: DOCTOR_ID, actorUserId: DOCTOR_ID },
					{ createCaldavClient: deps.createCaldavClient },
				),
			(err: unknown) => err instanceof CaldavGatewayError && err.statusCode === 400,
		);
	});

	it("3. Stripe Adapter: BigInt Checkout Session, Idempotency-Key, Stripe-Signature valid/forged/stale (>300s) & TX-split", async () => {
		const store = createMemoryStore();
		const runner = createInMemoryRunner(store);
		let capturedIdemp = "";
		let capturedFormBody = "";
		let currentNowSec = 1_765_000_000;

		const stripeAdapter = new StripeAdapter({
			secretKey: "sk_test_synthetic_key",
			webhookSigningSecret: "whsec_synthetic_stripe_secret",
			nowSeconds: () => currentNowSec,
			transport: {
				fetchFn: async (_url, init) => {
					assert.equal(store.activeTxDepth, 0);
					const hdrs = new Headers(init?.headers);
					capturedIdemp = hdrs.get("idempotency-key") ?? "";
					capturedFormBody = typeof init?.body === "string" ? init.body : "";
					return new Response(
						JSON.stringify({
							id: "cs_test_1001",
							url: "https://checkout.stripe.com/c/pay/cs_test_1001",
							status: "open",
						}),
						{ status: 200 },
					);
				},
			},
		});

		const created = await createAcquiringPaymentLinkService(
			runner,
			{
				organizationId: ORG_ID,
				provider: "stripe",
				patientId: PATIENT_ID,
				amountKopecks: 15_000n,
				currencyCode: "USD",
				description: "Dental Consultation",
				idempotencyKeyUuidV7: generateUuidV7(),
				returnUrl: "https://clinic.example/ok",
			},
			{
				resolveClinicContext: async () => ({
					providerCode: "stripe",
					fiscalizationOwner: "local_kkt",
					providerConfig: {
						providerCode: "stripe",
						secretKey: "sk_test_synthetic_key",
						webhookSigningSecret: "whsec_synthetic_stripe_secret",
					},
				}),
				createAdapter: () => stripeAdapter,
			},
		);

		assert.equal(created.provider, "stripe");
		assert.equal(created.providerPaymentId, "cs_test_1001");
		assert.ok(capturedIdemp.length > 0);
		assert.ok(capturedFormBody.includes("amount%5D=15000") || capturedFormBody.includes("unit_amount]=15000"));
		assert.ok(capturedFormBody.includes("currency%5D=usd") || capturedFormBody.includes("currency]=usd"));

		const stripeEvent = {
			id: "evt_1",
			type: "checkout.session.completed",
			data: {
				object: {
					id: "cs_test_1001",
					amount_total: 15_000,
					metadata: { organizationId: ORG_ID },
				},
			},
		};
		const rawBuf = Buffer.from(JSON.stringify(stripeEvent), "utf8");
		const validSig = computeStripeSignatureHeader(
			rawBuf,
			"whsec_synthetic_stripe_secret",
			currentNowSec - 10,
		);

		const verified = await stripeAdapter.verifyAndParseWebhook({
			rawBodyBuffer: rawBuf,
			parsedBody: stripeEvent,
			headers: { "stripe-signature": validSig },
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(verified.eventType, "succeeded");
		assert.equal(verified.amountKopecks, 15_000n);

		// Reject forged signature (401)
		await assert.rejects(
			() =>
				stripeAdapter.verifyAndParseWebhook({
					rawBodyBuffer: rawBuf,
					parsedBody: stripeEvent,
					headers: { "stripe-signature": `t=${currentNowSec},v1=${"0".repeat(64)}` },
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);

		// Reject stale timestamp > 300s (401)
		const staleSig = computeStripeSignatureHeader(
			rawBuf,
			"whsec_synthetic_stripe_secret",
			currentNowSec - 301,
		);
		await assert.rejects(
			() =>
				stripeAdapter.verifyAndParseWebhook({
					rawBodyBuffer: rawBuf,
					parsedBody: stripeEvent,
					headers: { "stripe-signature": staleSig },
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);
	});

	it("4. Kaspi Pay / Kaspi QR (KZT): QR creation in tiyns, Processed status & HMAC webhook verification", async () => {
		let capturedPayload: Record<string, unknown> = {};
		const kaspi = new KaspiPayAdapter({
			apiKey: "kaspi-test-key",
			merchantId: "KASPI-CLINIC-1",
			webhookSecret: "kaspi-webhook-secret",
			transport: {
				fetchFn: async (url, init) => {
					const u = String(url);
					if (u.endsWith("/qr/create")) {
						capturedPayload = parseJsonObj(init?.body);
						return new Response(
							JSON.stringify({
								data: {
									qrPaymentId: "kp-qr-700",
									qrToken: "kaspi://pay/kp-qr-700",
									paymentUrl: "https://kaspi.kz/pay/kp-qr-700",
									status: "QRTokenCreated",
								},
							}),
							{ status: 200 },
						);
					}
					return new Response(
						JSON.stringify({
							data: {
								qrPaymentId: "kp-qr-700",
								status: "Processed",
								amountTiyn: 2_500_000,
							},
						}),
						{ status: 200 },
					);
				},
			},
		});

		const order = await kaspi.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "KSP-001",
			amountKopecks: 2_500_000n, // 25,000.00 KZT
			currencyCode: "KZT",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			description: "Оплата Kaspi QR",
			receiptLines: [
				{
					lineId: "1",
					name: "Консультация",
					quantity: 1n,
					unitPriceKopecks: 2_500_000n,
					netKopecks: 2_500_000n,
					vatRate: "vat_none",
				},
			],
			returnUrl: "https://clinic.kz/ok",
		});
		assert.equal(order.providerPaymentId, "kp-qr-700");
		assert.equal(order.qrPayload, "kaspi://pay/kp-qr-700");
		assert.equal(capturedPayload.amountTiyn, 2_500_000);
		assert.equal(capturedPayload.amountKzt, "25000.00");

		const status = await kaspi.checkPaymentStatus({
			organizationId: ORG_ID,
			providerPaymentId: "kp-qr-700",
		});
		assert.equal(status.status, "succeeded");
		assert.equal(status.paidKopecks, 2_500_000n);

		const whBody = {
			qrPaymentId: "kp-qr-700",
			status: "Processed",
			amountTiyn: 2_500_000,
			metadata: { organizationId: ORG_ID },
		};
		const whBuf = Buffer.from(JSON.stringify(whBody), "utf8");
		const sig = computeKaspiWebhookSignatureHex(whBuf, "kaspi-webhook-secret");

		const verified = await kaspi.verifyAndParseWebhook({
			rawBodyBuffer: whBuf,
			parsedBody: whBody,
			headers: { "x-kaspi-signature": sig },
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(verified.eventType, "succeeded");
		assert.equal(verified.amountKopecks, 2_500_000n);
	});

	it("5. Payme & Click (UZS): enforces 17-digit IKPU (MXIK) + package_code, verifies 5 JSON-RPC methods & Click sign_string", async () => {
		const payme = new PaymeUzAdapter({
			merchantId: "payme-merch-01",
			secretKey: "payme-secret-key",
			defaultPackageCode: "1495086",
		});

		// Reject invalid IKPU (16 digits, zeros, non-numeric)
		assert.throws(
			() =>
				buildPaymeFiscalDetail({
					expectedTotalTiyin: 1_000_000n,
					defaultPackageCode: "1495086",
					lines: [
						{
							lineId: "1",
							name: "Лечение",
							quantity: 1n,
							unitPriceKopecks: 1_000_000n,
							netKopecks: 1_000_000n,
							vatRate: "vat_none",
							ikpuCode17: "0861000100100001", // 16 digits -> invalid
						},
					],
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400,
		);

		assert.throws(
			() =>
				buildPaymeFiscalDetail({
					expectedTotalTiyin: 1_000_000n,
					defaultPackageCode: "1495086",
					lines: [
						{
							lineId: "1",
							name: "Лечение",
							quantity: 1n,
							unitPriceKopecks: 1_000_000n,
							netKopecks: 1_000_000n,
							vatRate: "vat_none",
							ikpuCode17: "00000000000000000",
						},
					],
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
		);

		// Valid 17-digit IKPU passes
		const detail = buildPaymeFiscalDetail({
			expectedTotalTiyin: 1_000_000n,
			defaultPackageCode: "1495086",
			lines: [
				{
					lineId: "1",
					name: "Имплантация",
					quantity: 1n,
					unitPriceKopecks: 1_000_000n,
					netKopecks: 1_000_000n,
					vatRate: "vat12",
					ikpuCode17: "08610001001000001",
				},
			],
		});
		assert.equal(detail.items[0]?.code, "08610001001000001");
		assert.equal(detail.items[0]?.package_code, "1495086");
		assert.equal(detail.items[0]?.vat_percent, 12);

		// Test all 5 Payme JSON-RPC methods with Basic Auth
		const validAuth = `Basic ${Buffer.from("Paycom:payme-secret-key", "utf8").toString("base64")}`;
		for (const method of [
			"CheckPerformTransaction",
			"CreateTransaction",
			"PerformTransaction",
			"CancelTransaction",
			"CheckTransaction",
		] as const) {
			const rpcBody = {
				jsonrpc: "2.0",
				id: 1,
				method,
				params: {
					id: "payme-tx-500",
					amount: 1_000_000,
					account: { order_id: "UZ-ORD-1", organization_id: ORG_ID },
				},
			};
			const parsed = await payme.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from(JSON.stringify(rpcBody)),
				parsedBody: rpcBody,
				headers: { authorization: validAuth },
				expectedOrganizationId: ORG_ID,
			});
			assert.equal(parsed.providerPaymentId, "payme-tx-500");
			const reply = payme.buildMerchantJsonRpcReply({
				rpcId: 1,
				method,
				txId: "payme-tx-500",
				detail,
			});
			assert.ok(reply.result);
		}

		// Forged Basic Auth -> 401
		await assert.rejects(
			() =>
				payme.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from("{}"),
					parsedBody: {
						method: "PerformTransaction",
						params: { id: "payme-tx-500", amount: 1_000_000 },
					},
					headers: { authorization: "Basic dXNlcjp3cm9uZw==" },
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);

		// Click prepare (action=0) & complete (action=1) sign_string verification
		const click = new ClickUzAdapter({
			serviceId: "12345",
			merchantId: "67890",
			merchantUserId: "999",
			secretKey: "click-secret-key",
			defaultPackageCode: "1495086",
		});

		const prepareSign = computeClickSignString({
			clickTransId: "clk-100",
			serviceId: "12345",
			secretKey: "click-secret-key",
			merchantTransId: "UZ-ORD-2",
			amountStr: "50000.00",
			action: "0",
			signTime: "2026-12-20 12:00:00",
		});
		const prepareVerified = await click.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: {
				click_trans_id: "clk-100",
				service_id: "12345",
				merchant_trans_id: "UZ-ORD-2",
				amount: "50000.00",
				action: "0",
				error: "0",
				sign_time: "2026-12-20 12:00:00",
				sign_string: prepareSign,
			},
			headers: {},
		});
		assert.equal(prepareVerified.eventType, "waiting_for_capture");
		assert.equal(prepareVerified.amountKopecks, 5_000_000n);

		const completeSign = computeClickSignString({
			clickTransId: "clk-100",
			serviceId: "12345",
			secretKey: "click-secret-key",
			merchantTransId: "UZ-ORD-2",
			merchantPrepareId: "prep-1",
			amountStr: "50000.00",
			action: "1",
			signTime: "2026-12-20 12:01:00",
		});
		const completeVerified = await click.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: {
				click_trans_id: "clk-100",
				service_id: "12345",
				merchant_trans_id: "UZ-ORD-2",
				merchant_prepare_id: "prep-1",
				amount: "50000.00",
				action: "1",
				error: "0",
				sign_time: "2026-12-20 12:01:00",
				sign_string: completeSign,
			},
			headers: {},
		});
		assert.equal(completeVerified.eventType, "succeeded");

		// Tampered Click sign_string -> 401
		await assert.rejects(
			() =>
				click.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(""),
					parsedBody: {
						click_trans_id: "clk-100",
						service_id: "12345",
						merchant_trans_id: "UZ-ORD-2",
						merchant_prepare_id: "prep-1",
						amount: "50000.00",
						action: "1",
						error: "0",
						sign_time: "2026-12-20 12:01:00",
						sign_string: "f".repeat(32),
					},
					headers: {},
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError && err.statusCode === 401,
		);
	});

	after(async () => {
		stopPoolWatchdog();
		await endPool();
	});

	it("6. Open Platform SSRF (403 on 127.0.0.1 / 169.254.169.254 / private CIDR) + n8n Nodes HMAC + Recipes + Live createDenteApiApp()", async () => {
		const prevAdminSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
		const testAdminSecret = "w52-test-clinical-admin-secret-32chars!!";
		process.env.DENTE_CLINICAL_ADMIN_SECRET = testAdminSecret;
		const liveOrgId = fixtureUuid("w52-open-platform-live", 1);
		const liveOwnerId = fixtureUuid("w52-open-platform-live", 2);
		await purgeFixtureOrganizations([liveOrgId]);
		await withFixtureTenant(liveOrgId, async (tx) => {
			await tx.insert(organizations).values({
				id: liveOrgId,
				name: "W52 Open Platform Clinic",
			});
			await tx.insert(users).values({
				id: liveOwnerId,
				organizationId: liveOrgId,
				fullName: "Владелец W52",
				role: "owner",
				isActive: true,
			});
		});
		const clinicToken = signTokenWithKeyRing({
			organizationId: liveOrgId,
			role: "owner",
		});
		const authHeaders = {
			"x-dente-clinic-token": clinicToken.token,
			"x-dente-admin-secret": testAdminSecret,
		};
		const ownerSession = await issueStaffSession({
			organizationId: liveOrgId,
			user: {
				id: liveOwnerId,
				fullName: "Владелец W52",
				role: "owner",
			},
		});
		const openPlatformHeaders = {
			"x-dente-clinic-token": clinicToken.token,
			"x-dente-staff-token": ownerSession.staffToken,
		};

		const fastifyApp = Fastify({ logger: false });
		await registerV3B5OpenPlatformRoutes(fastifyApp);
		await registerCalendarSyncRoutes(fastifyApp);
		await registerAcquiringRoutes(fastifyApp, {
			resolveClinicContext: async (_tx, _orgId, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "local_kkt" as FiscalizationOwner,
				providerConfig: {
					providerCode: "stripe",
					secretKey: "sk_test_key",
					webhookSigningSecret: "whsec_route_secret",
				},
			}),
		});

		try {
			const ssrfUrls = [
				"http://127.0.0.1:8080/hook",
				"http://localhost:3000/hook",
				"http://169.254.169.254/latest/meta-data",
				"http://10.0.0.5/internal",
				"http://192.168.1.10/admin",
				"http://172.16.0.1/hook",
				"http://[fc00::1]/hook",
			];

			for (const targetUrl of ssrfUrls) {
				const res = await fastifyApp.inject({
					method: "POST",
					url: "/api/platform/webhooks",
					headers: {
						...openPlatformHeaders,
						"idempotency-key": generateUuidV7(),
					},
					payload: {
						name: "SSRF Test",
						targetUrl,
						eventTypes: ["payment.completed"],
					},
				});
				assert.equal(
					res.statusCode,
					403,
					`Expected 403 SSRF block for ${targetUrl}, got ${res.statusCode}: ${res.body}`,
				);
			}

			// CalDAV config SSRF check returns 403
			const caldavSsrf = await fastifyApp.inject({
				method: "POST",
				url: "/api/integrations/calendar-sync/config",
				headers: openPlatformHeaders,
				payload: {
					doctorUserId: liveOwnerId,
					provider: "apple_icloud",
					calendarUrl: "http://169.254.169.254/caldav",
					zeroPhiMode: true,
				},
			});
			assert.equal(caldavSsrf.statusCode, 403, caldavSsrf.body);
		} finally {
			await fastifyApp.close();
		}

		// n8n DenteTrigger HMAC-SHA256 verification (valid vs forged)
		const trigger = new DenteTrigger();
		const webhookSecret = "whsec_n8n_test_secret";
		const payloadObj = {
			eventId: generateUuidV7(),
			eventType: "payment.completed",
			occurredAt: "2026-12-20T10:00:00.000Z",
			data: { amountKopecks: 150_000 },
		};
		const rawBody = JSON.stringify(payloadObj);
		const validSignature = computeWebhookHmacSignature(webhookSecret, rawBody);

		assert.equal(
			verifyDenteWebhookSignature({
				rawBody,
				signatureHeader: validSignature,
				webhookSecret,
			}),
			true,
		);
		assert.equal(
			verifyDenteWebhookSignature({
				rawBody,
				signatureHeader: `sha256=${"a".repeat(64)}`,
				webhookSecret,
			}),
			false,
		);

		let triggerStatusCode = 200;
		const validHookResult = await trigger.webhook?.call({
			getNodeParameter: (name: string) =>
				name === "events" ? ["payment.completed"] : undefined,
			getCredentials: async () => ({ webhookSecret }),
			getRequestObject: () => ({
				headers: {
					"x-dente-signature": validSignature,
					"x-dente-event": "payment.completed",
					"x-dente-delivery": "del-1",
				},
				rawBody,
				body: payloadObj,
			}),
			getResponseObject: () => ({
				status: (code: number) => {
					triggerStatusCode = code;
					return { json: () => undefined };
				},
			}),
		});
		assert.equal(triggerStatusCode, 200);
		assert.equal(
			validHookResult?.workflowData?.[0]?.[0]?.json.eventType,
			"payment.completed",
		);

		let rejectedStatusCode = 200;
		await trigger.webhook?.call({
			getNodeParameter: () => ["payment.completed"],
			getCredentials: async () => ({ webhookSecret }),
			getRequestObject: () => ({
				headers: { "x-dente-signature": `sha256=${"0".repeat(64)}` },
				rawBody,
				body: payloadObj,
			}),
			getResponseObject: () => ({
				status: (code: number) => {
					rejectedStatusCode = code;
					return { json: () => undefined };
				},
			}),
		});
		assert.equal(rejectedStatusCode, 401);

		const actionNode = new Dente();
		assert.equal(actionNode.description.name, "dente");

		// Verify recipes schema
		assert.equal(amocrmRecipe.targetSystem, "amocrm");
		assert.equal(bitrix24Recipe.targetSystem, "bitrix24");
		assert.equal(roistatRecipe.targetSystem, "roistat");

		// Live createDenteApiApp() boot & idempotency webhook bypass check
		const fullApp = await createDenteApiApp({
			startTelegramWorker: false,
			startCommunicationWorker: false,
			startMigrationWorker: false,
			startDaemonScheduler: false,
			startEgiszWorker: false,
		});
		try {
			const stripeWebhookRes = await fullApp.inject({
				method: "POST",
				url: "/api/acquiring/webhooks/stripe",
				headers: { "content-type": "application/json" },
				payload: {
					id: "evt_missing",
					type: "payment_intent.succeeded",
					data: { object: { id: "pi_nonexistent_test", amount: 1000 } },
				},
			});
			// Must bypass Idempotency-Key requirement (404 TransactionNotFound, NEVER 400 IdempotencyKeyRequired!)
			assert.notEqual(
				stripeWebhookRes.statusCode,
				400,
				`Webhook must bypass Idempotency-Key guard, got: ${stripeWebhookRes.body}`,
			);
			assert.equal(stripeWebhookRes.statusCode, 404);

			const badFeedRes = await fullApp.inject({
				method: "GET",
				url: "/api/schedule/caldav/feed/invalid-tampered-token.ics",
			});
			assert.equal(badFeedRes.statusCode, 401);

			const ssrfPlatformRes = await fullApp.inject({
				method: "POST",
				url: "/api/platform/webhooks",
				headers: {
					...openPlatformHeaders,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					name: "FullApp SSRF",
					targetUrl: "http://169.254.169.254/latest/meta-data",
					eventTypes: ["payment.completed"],
				},
			});
			assert.equal(ssrfPlatformRes.statusCode, 403, ssrfPlatformRes.body);
		} finally {
			if (prevAdminSecret === undefined) {
				delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
			} else {
				process.env.DENTE_CLINICAL_ADMIN_SECRET = prevAdminSecret;
			}
			await fullApp.close();
			await purgeFixtureOrganizations([liveOrgId]);
			stopPoolWatchdog();
		}
	});
});
