import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, desc, eq } from "drizzle-orm";
import {
	auditEvents,
	clinics,
	communicationOutbox,
	communicationTemplates,
	generatedDocuments,
	organizations,
	patientCommunicationConsents,
	patients,
	portalBudgetTokens,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { communicationCampaigns } from "../../db/communicationsSchema.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { register as registerDocumentIssueRoute } from "../../routes/documents/issue.js";
import { register as registerDocumentSignatureRoute } from "../../routes/documents/signature.js";
import { registerSigningAndEvidenceRoutes } from "../../routes/medlegal/signingAndEvidenceRoutes.js";
import { registerOutboxAndCampaignRoutes } from "../../routes/outbox/outboxAndCampaignRoutes.js";
import { publicBudgetRoutes } from "../../routes/publicBudgetRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	BudgetExpiredError,
	PortalBudgetService,
	assertBudgetNotExpiredInTx,
} from "../../services/budget/budgetSigningService.js";
import {
	createCampaign,
	effectiveCampaignScope,
	launchCampaign,
} from "../../services/communications/campaigns.js";
import { resolveEffectiveOutboxScope } from "../../services/communications/deliveryPolicy.js";
import { enqueueMessage } from "../../services/communications/dispatcher.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `top5SecurityPorts815822820-${crypto.randomUUID().slice(0, 8)}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const ADMIN_ID = fixtureUuid(NS, 3);
const PATIENT_NO_CONSENT = fixtureUuid(NS, 11);
const PATIENT_GRANTED = fixtureUuid(NS, 12);
const PATIENT_ANON_BUDGET = fixtureUuid(NS, 13);
const PLAN_ID = fixtureUuid(NS, 21);
const DOC_DRAFT_ID = fixtureUuid(NS, 22);
const TPL_MARKETING_GENERAL = fixtureUuid(NS, 31);
const TPL_SERVICE_APPT = fixtureUuid(NS, 32);

const FAKE_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("PR #822 + #820 + #815 live PG18 security regression suite", () => {
	let staffToken = "";
	let app: Awaited<ReturnType<typeof createIdempotentTenantTestApp>>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Тест Безопасности",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Тест",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: ADMIN_ID,
				organizationId: ORG_ID,
				fullName: "Владелец Тестовый",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_NO_CONSENT,
					organizationId: ORG_ID,
					fullName: "Без Согласия",
					phone: "+79990008201",
				},
				{
					id: PATIENT_GRANTED,
					organizationId: ORG_ID,
					fullName: "С Согласием",
					phone: "+79990008202",
				},
				{
					id: PATIENT_ANON_BUDGET,
					organizationId: ORG_ID,
					fullName: "Елена Орлова",
				},
			]);
			await tx.insert(patientCommunicationConsents).values({
				organizationId: ORG_ID,
				patientId: PATIENT_GRANTED,
				channel: "sms",
				scope: "marketing",
				state: "granted",
				source: "paper_form",
				evidence: "Заявление №12",
			});
			await tx.insert(communicationTemplates).values([
				{
					id: TPL_MARKETING_GENERAL,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					title: "Скидка на отбеливание",
					channel: "sms",
					intent: "general",
					audienceRole: "administrator",
					body: "Специальное предложение от клиники: скидка 20%.",
					variablesJson: "[]",
					isActive: true,
				},
				{
					id: TPL_SERVICE_APPT,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					title: "Подтверждение записи",
					channel: "sms",
					intent: "appointment_confirmation",
					audienceRole: "administrator",
					body: "Напоминаем о записи на приём.",
					variablesJson: "[]",
					isActive: true,
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ANON_BUDGET,
				name: "План №820",
				title: "План №820",
				status: "Draft",
				totalPrice: "10000.00",
				totalPriceKopecks: 1_000_000n,
			});
			await tx.insert(generatedDocuments).values({
				id: DOC_DRAFT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ANON_BUDGET,
				kind: "informed_consent",
				status: "draft",
				title: "Согласие №815",
			});
		});

		staffToken = signToken(
			{ organizationId: ORG_ID, userId: ADMIN_ID, role: "owner" },
			authTokenSecret(),
		);
		app = await createIdempotentTenantTestApp();
		await registerConsentRoutes(app);
		await registerDocumentIssueRoute(app);
		await registerDocumentSignatureRoute(app);
		await registerSigningAndEvidenceRoutes(app);
		await registerOutboxAndCampaignRoutes(app);
		await app.register(publicBudgetRoutes);
		await app.ready();
	});

	after(async () => {
		await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("PR #822: чистая логика scope переводит service+general/recall/undefined в marketing", () => {
		assert.equal(resolveEffectiveOutboxScope("service", "general"), "marketing");
		assert.equal(resolveEffectiveOutboxScope("service", "recall"), "marketing");
		assert.equal(resolveEffectiveOutboxScope("service", undefined), "marketing");
		assert.equal(resolveEffectiveOutboxScope(undefined, "appointment_confirmation"), "marketing");
		assert.equal(effectiveCampaignScope("service", "general"), "marketing");
		assert.equal(resolveEffectiveOutboxScope("service", "appointment_confirmation"), "service");
		assert.equal(resolveEffectiveOutboxScope("service", "transactional_reply"), "service");
	});

	it("PR #822: POST /api/communications/outbox отвергает подменённый scope=service на general и маркетинговый шаблон без согласия (422)", async () => {
		// 1) Подмена scope: "service" + intent: "general" без согласия → 422 ДО попадания в очередь
		const spoofedDirect = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				channel: "sms",
				intent: "general",
				scope: "service",
				body: "Только сегодня скидка 20%!",
				dedupeKey: "sec822:spoofed-direct",
			},
		});
		assert.equal(spoofedDirect.statusCode, 422, spoofedDirect.body);
		assert.equal(JSON.parse(spoofedDirect.body).error, "MarketingConsentRequired");

		// 2) Подмена scope: "service" + intent: "appointment_confirmation" с маркетинговым шаблоном (intent=general) → 422
		const spoofedTemplate = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				channel: "sms",
				intent: "appointment_confirmation",
				scope: "service",
				templateId: TPL_MARKETING_GENERAL,
				dedupeKey: "sec822:spoofed-template",
			},
		});
		assert.equal(spoofedTemplate.statusCode, 422, spoofedTemplate.body);
		assert.equal(JSON.parse(spoofedTemplate.body).error, "MarketingConsentRequired");

		// 3) Ручная попытка выставить transactional_reply → 400
		const forgedReply = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				channel: "sms",
				intent: "transactional_reply",
				scope: "service",
				body: "Подмена системного ответа",
				dedupeKey: "sec822:forged-reply",
			},
		});
		assert.equal(forgedReply.statusCode, 400, forgedReply.body);

		// В очереди не должно быть ни одного из заблокированных сообщений
		const queuedRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ dedupeKey: communicationOutbox.dedupeKey })
				.from(communicationOutbox)
				.where(eq(communicationOutbox.organizationId, ORG_ID)),
		);
		assert.equal(queuedRows.length, 0, "Blocked messages must not enter outbox");

		// В audit_events зафиксирован отказ MARKETING_ENQUEUE_BLOCKED
		const auditRows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, PATIENT_NO_CONSENT),
						eq(auditEvents.action, "MARKETING_ENQUEUE_BLOCKED"),
					),
				),
		);
		assert.ok(auditRows.length >= 2, "MARKETING_ENQUEUE_BLOCKED must be audited");

		// 4) Позитив: маркетинг пациенту с согласием проходит (201) и сохраняет scope=marketing
		const grantedRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_GRANTED,
				channel: "sms",
				intent: "general",
				scope: "service",
				body: "Акция для согласившихся пациентов",
				dedupeKey: "sec822:granted-escalated",
			},
		});
		assert.equal(grantedRes.statusCode, 201, grantedRes.body);
		assert.equal(JSON.parse(grantedRes.body).scope, "marketing");

		// 5) Позитив: служебное подтверждение записи без маркетингового согласия проходит
		const serviceRes = await app.inject({
			method: "POST",
			url: "/api/communications/outbox",
			headers: {
				authorization: `Bearer ${staffToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_NO_CONSENT,
				channel: "sms",
				templateId: TPL_SERVICE_APPT,
				intent: "appointment_confirmation",
				scope: "service",
				dedupeKey: "sec822:service-appt-ok",
			},
		});
		assert.equal(serviceRes.statusCode, 201, serviceRes.body);
		assert.equal(JSON.parse(serviceRes.body).scope, "service");

		// 6) Кампания с service на шаблоне general принудительно повышается до marketing
		const createdCampaign = await createCampaign({
			organizationId: ORG_ID,
			clinicId: CLINIC_ID,
			title: "Кампания с подменённым scope",
			templateId: TPL_MARKETING_GENERAL,
			scope: "service",
			criteria: { patientIds: [PATIENT_NO_CONSENT, PATIENT_GRANTED] },
		});
		assert.equal(createdCampaign.ok, true);
		if (createdCampaign.ok) {
			assert.equal(createdCampaign.campaign.scope, "marketing");
			const launched = await launchCampaign({
				organizationId: ORG_ID,
				campaignId: createdCampaign.campaign.id,
				intent: "appointment_confirmation",
			});
			assert.equal(launched.ok, true);
			if (launched.ok) {
				assert.equal(launched.queued, 1, "Only consented patient may receive general campaign");
			}
		}

		// Прямой вызов enqueueMessage без scope по умолчанию трактуется как marketing
		const directDefaultMarketing = await enqueueMessage({
			organizationId: ORG_ID,
			patientId: PATIENT_NO_CONSENT,
			channel: "sms",
			intent: "general",
			body: "Прямой вызов без scope",
			dedupeKey: "sec822:direct-default-marketing",
		});
		assert.equal(directDefaultMarketing.ok, false);
		if (!directDefaultMarketing.ok) {
			assert.equal(directDefaultMarketing.code, "CONSENT_REQUIRED");
		}
	});

	it("PR #820: граница validUntil (+1с → 410) и честное isVerified=false при authMethod=none", async () => {
		const validUntilEpoch = Date.now() - 1000;
		// Проверка границы assertBudgetNotExpiredInTx: validUntil + 1s → BudgetExpiredError
		await assert.rejects(
			() =>
				assertBudgetNotExpiredInTx(
					{
						organizationId: ORG_ID,
						validUntil: new Date(validUntilEpoch),
					},
					new Date(validUntilEpoch + 1000),
				),
			(err: unknown) => err instanceof BudgetExpiredError,
		);
		// Ровно 1ms ДО истечения — разрешено
		await assert.doesNotReject(() =>
			assertBudgetNotExpiredInTx(
				{
					organizationId: ORG_ID,
					validUntil: new Date(validUntilEpoch),
				},
				new Date(validUntilEpoch - 1),
			),
		);

		// Просроченная смета (даже всего на 2 секунды) не подписывается (410)
		const expiredToken = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ANON_BUDGET,
			patientFirstName: "Елена",
			doctorName: "Врач",
			clinicName: "Клиника Тест",
			authMethod: "none",
			validUntil: new Date(Date.now() - 2_000).toISOString(),
			items: [{ title: "Осмотр", priceRub: 1000 }],
			totalPriceRub: 1000,
		});
		const expiredSign = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${expiredToken.token}/sign`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: { signaturePng: FAKE_PNG, signerName: "Елена Орлова" },
		});
		assert.equal(expiredSign.statusCode, 410, expiredSign.body);
		assert.equal(JSON.parse(expiredSign.body).error, "BudgetLinkExpired");

		// Действующая анонимная ссылка (authMethod: "none"): isVerified ОБЯЗАН быть false
		const anonToken = await PortalBudgetService.generateBudgetPortalToken({
			planId: PLAN_ID,
			organizationId: ORG_ID,
			patientId: PATIENT_ANON_BUDGET,
			patientFirstName: "Елена",
			doctorName: "Врач",
			clinicName: "Клиника Тест",
			authMethod: "none",
			validUntil: new Date(Date.now() + 3600_000).toISOString(),
			items: [{ title: "Консультация", priceRub: 1500 }],
			totalPriceRub: 1500,
		});

		const anonGet = await app.inject({
			method: "GET",
			url: `/api/v1/public/budgets/${anonToken.token}`,
		});
		assert.equal(anonGet.statusCode, 200, anonGet.body);
		const anonGetBody = JSON.parse(anonGet.body);
		assert.equal(anonGetBody.isVerified, false, "authMethod=none MUST NOT return isVerified=true");
		assert.equal(anonGetBody.trustLevel, "anonymous_consent");
		assert.equal(anonGetBody.legalSignatureClass, "anonymous_click_consent");

		// verify на анонимной ссылке не выдаёт фейковый verified sessionToken
		const anonVerify = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${anonToken.token}/verify`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: { phoneDigits: "0000" },
		});
		assert.equal(anonVerify.statusCode, 400, anonVerify.body);
		assert.equal(JSON.parse(anonVerify.body).isVerified, false);

		// XSS в signatureSvg при подписании сметы → 400 (режется уже на signBodySchema -> sanitizeConsentSignatureSvg)
		const xssSign = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${anonToken.token}/sign`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: {
				signaturePng: FAKE_PNG,
				signatureSvg: `<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" values="javascript:alert(1)"/></svg>`,
			},
		});
		assert.equal(xssSign.statusCode, 400, xssSign.body);
		assert.equal(JSON.parse(xssSign.body).error, "InvalidSignatureData");

		// Валидная анонимная подпись фиксирует trustLevel=anonymous_consent, НЕ ПЭП и signerNameMismatch
		const anonSign = await app.inject({
			method: "POST",
			url: `/api/v1/public/budgets/${anonToken.token}/sign`,
			headers: { "idempotency-key": generateUuidV7() },
			payload: { signaturePng: FAKE_PNG, signerName: "Посторонний Человек" },
		});
		assert.equal(anonSign.statusCode, 200, anonSign.body);
		const signBody = JSON.parse(anonSign.body);
		assert.equal(signBody.trustLevel, "anonymous_consent");
		assert.equal(signBody.legalSignatureClass, "anonymous_click_consent");

		const [row] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, anonToken.token))
				.limit(1),
		);
		const sigObj = row?.signature as Record<string, unknown> | null;
		assert.equal(sigObj?.trustLevel, "anonymous_consent");
		assert.equal(sigObj?.legalSignatureClass, "anonymous_click_consent");
		assert.equal(sigObj?.signerNameMismatch, true);

		const [audit] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "BUDGET_SIGNED_REMOTE"),
					),
				)
				.orderBy(desc(auditEvents.createdAt))
				.limit(1),
		);
		assert.ok(audit?.reason?.includes("НЕ ПЭП"), `Audit must deny PEP: ${audit?.reason}`);
	});

	it("PR #815: все HTTP-входы signatureSvg (consents, documents/issue, documents/signature, signing-packets/sign) отклоняют XSS (400)", async () => {
		const xssPayloads = [
			`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
			`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><path d="M0 0"/></svg>`,
			`<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>xss</div></foreignObject></svg>`,
			`<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" values="javascript:alert(1)"/></svg>`,
			`<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="javascript:alert(1)"/></svg>`,
			`<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" style="background:url(javascript:alert(1))"/></svg>`,
		];

		const validAttestation = {
			mode: "simple_electronic_signature",
			signedAt: new Date().toISOString(),
			recipientFullName: "Елена Орлова",
			recipientRole: "пациент",
			staffFullName: "Владелец Тестовый",
			staffRole: "владелец",
			identityChecked: true,
			documentOpenedAndChecked: true,
			recipientSigned: true,
			clinicRepresentativeSigned: true,
		};
		const shareToken = signToken(
			{ scope: "cs", oid: ORG_ID, pid: PATIENT_ANON_BUDGET, k: "informed_consent", title: "Согласие XSS" },
			authTokenSecret(),
		);

		for (const svg of xssPayloads) {
			const consentRes = await app.inject({
				method: "POST",
				url: `/api/patients/${PATIENT_ANON_BUDGET}/consents`,
				headers: {
					authorization: `Bearer ${staffToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					kind: "informed_consent",
					title: "Согласие XSS",
					signatureSvg: svg,
					verificationMethod: "tablet_stylus",
				},
			});
			assert.equal(consentRes.statusCode, 400, `consents must reject XSS: ${svg}`);
			assert.match(consentRes.body, /SVG/i, `consents 400 must cite SVG sanitizer: ${consentRes.body}`);

			const publicConsentRes = await app.inject({
				method: "POST",
				url: `/api/public/consents/sign`,
				headers: { "idempotency-key": generateUuidV7() },
				payload: {
					token: shareToken,
					signatureSvg: svg,
				},
			});
			assert.equal(publicConsentRes.statusCode, 400, `public consents/sign must reject XSS: ${svg}`);
			assert.match(publicConsentRes.body, /SVG/i, `public consents/sign 400 must cite SVG sanitizer: ${publicConsentRes.body}`);

			const issueRes = await app.inject({
				method: "POST",
				url: `/api/documents/${DOC_DRAFT_ID}/issue`,
				headers: {
					authorization: `Bearer ${staffToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					signatureAttestation: validAttestation,
					signatureSvg: svg,
				},
			});
			assert.equal(issueRes.statusCode, 400, `documents/issue must reject XSS: ${svg}`);
			assert.match(issueRes.body, /SVG/i, `documents/issue 400 must cite SVG sanitizer: ${issueRes.body}`);

			const signRes = await app.inject({
				method: "POST",
				url: `/api/documents/${DOC_DRAFT_ID}/signature`,
				headers: {
					authorization: `Bearer ${staffToken}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					mode: "tablet_canvas",
					signatureSvg: svg,
				},
			});
			assert.equal(signRes.statusCode, 400, `documents/signature must reject XSS: ${svg}`);
			assert.match(signRes.body, /SVG/i, `documents/signature 400 must cite SVG sanitizer: ${signRes.body}`);

			const packetRes = await app.inject({
				method: "POST",
				url: `/api/public/signing-packets/dummy-token-12345678/sign`,
				headers: { "idempotency-key": generateUuidV7() },
				payload: {
					signatureSvg: svg,
				},
			});
			assert.equal(packetRes.statusCode, 400, `signing-packets/sign must reject XSS: ${svg}`);
			assert.match(packetRes.body, /InvalidSignatureSvg/i, `signing-packets 400 must cite InvalidSignatureSvg: ${packetRes.body}`);
		}

		// Документ не должен быть подписан или изменён ни одной XSS-попыткой
		const [docAfter] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ status: generatedDocuments.status, signatureSvg: generatedDocuments.signatureSvg })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, DOC_DRAFT_ID))
				.limit(1),
		);
		assert.equal(docAfter?.status, "draft");
		assert.equal(docAfter?.signatureSvg, null);
	});
});
