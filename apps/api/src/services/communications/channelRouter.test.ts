import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { communicationOutbox, organizations } from "../../db/schema.js";
import { clinicEncryptedSecrets } from "../../db/schema/settingsV2.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../tests/support/fixtureOrganizations.js";
import { upsertClinicSecret } from "../settings/clinicSecretVaultService.js";
import {
	ChannelSecretDecryptError,
	isMachineDeliverableChannel,
	MACHINE_DELIVERABLE_CHANNELS,
	resolveChannelCredentials,
	resolveSmsCredentialsSelection,
	sendThroughChannel,
} from "./channelRouter.js";
import { dispatchDueMessages } from "./dispatch/dispatcherCore.js";

describe("isMachineDeliverableChannel", () => {
  test("Returns true for all machine deliverable channels", () => {
    assert.equal(isMachineDeliverableChannel("sms"), true);
    assert.equal(isMachineDeliverableChannel("email"), true);
    assert.equal(isMachineDeliverableChannel("whatsapp"), true);
    assert.equal(isMachineDeliverableChannel("telegram"), true);
  });

  test("Returns true for every channel in MACHINE_DELIVERABLE_CHANNELS", () => {
    for (const channel of MACHINE_DELIVERABLE_CHANNELS) {
      assert.equal(isMachineDeliverableChannel(channel), true);
    }
  });

  test("Returns false for invalid, unknown, or incorrectly cased channels", () => {
    assert.equal(isMachineDeliverableChannel("push"), false);
    assert.equal(isMachineDeliverableChannel("phone"), false);
    assert.equal(isMachineDeliverableChannel(""), false);
    assert.equal(isMachineDeliverableChannel("SMS"), false); // Case sensitive
    assert.equal(isMachineDeliverableChannel("Email"), false);
  });
});

describe("resolveSmsCredentialsSelection (no silent smsru fallback)", () => {
  const baseEnv: NodeJS.ProcessEnv = {
    DENTE_SMS_PROVIDER: "smsru",
    DENTE_SMS_API_ID: "env-smsru-key",
  };

  test("supports 'sms_ru' and 'smsru' -> smsru", () => {
    for (const alias of ["sms_ru", "smsru", " SMS_RU "]) {
      const res = resolveSmsCredentialsSelection({
        organizationId: "00000000-0000-4000-8000-000000000001",
        rawProvider: alias,
        apiId: "vault-api-id",
        login: null,
        password: null,
        sender: "DENTE",
        baseUrl: null,
        env: {},
      });
      assert.equal(res.sms?.provider, "smsru");
      assert.equal(res.sms?.apiId, "vault-api-id");
      assert.equal(res.sms?.baseUrl, "https://sms.ru");
      assert.equal(res.smsErrorCode, undefined);
    }
  });

  test("supports 'smsc' and rejects apiId-only mismatch", () => {
    const ok = resolveSmsCredentialsSelection({
      organizationId: "00000000-0000-4000-8000-000000000001",
      rawProvider: "smsc",
      apiId: null,
      login: "clinic_login",
      password: "clinic_password",
      sender: null,
      baseUrl: "https://smsc.ru/",
      env: {},
    });
    assert.equal(ok.sms?.provider, "smsc");
    assert.equal(ok.sms?.login, "clinic_login");
    assert.equal(ok.sms?.baseUrl, "https://smsc.ru");

    const mismatch = resolveSmsCredentialsSelection({
      organizationId: "00000000-0000-4000-8000-000000000001",
      rawProvider: "smsc",
      apiId: "smsru-only-key",
      login: null,
      password: null,
      sender: null,
      baseUrl: null,
      env: baseEnv,
    });
    assert.equal(mismatch.sms, null);
  });

  test("refuses 'none' with SMS_PROVIDER_DISABLED even when env keys exist", async () => {
    const res = resolveSmsCredentialsSelection({
      organizationId: "00000000-0000-4000-8000-000000000001",
      rawProvider: "none",
      apiId: "vault-api-id",
      login: null,
      password: null,
      sender: null,
      baseUrl: null,
      env: baseEnv,
    });
    assert.equal(res.sms, null);
    assert.equal(res.smsErrorCode, "SMS_PROVIDER_DISABLED");
    assert.ok(res.smsErrorMessage?.includes("выключен"));

    const sendRes = await sendThroughChannel(
      {
        channel: "sms",
        recipientAddress: "79991234567",
        subject: null,
        body: "Напоминание о визите",
        idempotencyKey: "k-sms-disabled",
      },
      {
        sms: res.sms,
        smsErrorCode: res.smsErrorCode,
        smsErrorMessage: res.smsErrorMessage,
        smtp: null,
        whatsapp: null,
        telegramBotToken: null,
        maxBotToken: null,
        vkGroupToken: null,
      },
    );
    assert.equal(sendRes.ok, false);
    if (!sendRes.ok) {
      assert.equal(sendRes.errorClass, "not_configured");
      assert.ok(sendRes.errorMessage.includes("выключен"));
    }
  });

  test("refuses unknown vendor with SMS_PROVIDER_UNSUPPORTED without falling back to smsru or env", async () => {
    const res = resolveSmsCredentialsSelection({
      organizationId: "00000000-0000-4000-8000-000000000001",
      rawProvider: "unknown_vendor",
      apiId: "vault-api-id",
      login: null,
      password: null,
      sender: null,
      baseUrl: null,
      env: baseEnv,
    });
    assert.equal(res.sms, null);
    assert.equal(res.smsErrorCode, "SMS_PROVIDER_UNSUPPORTED");
    assert.ok(res.smsErrorMessage?.includes("неподдерживаемый"));

    const sendRes = await sendThroughChannel(
      {
        channel: "sms",
        recipientAddress: "79991234567",
        subject: null,
        body: "Напоминание о визите",
        idempotencyKey: "k-sms-unknown",
      },
      {
        sms: res.sms,
        smsErrorCode: res.smsErrorCode,
        smsErrorMessage: res.smsErrorMessage,
        smtp: null,
        whatsapp: null,
        telegramBotToken: null,
        maxBotToken: null,
        vkGroupToken: null,
      },
    );
    assert.equal(sendRes.ok, false);
    if (!sendRes.ok) {
      assert.equal(sendRes.errorClass, "not_configured");
      assert.ok(sendRes.errorMessage.includes("неподдерживаемый"));
    }
  });
});

describe("Wave 4 fail-closed Vault: channelRouter & dispatcherCore multi-org isolation", () => {
  test("throws ChannelSecretDecryptError on corrupt canonical key (refusing legacy/env fallback) and isolates corrupt org in dispatchDueMessages", async () => {
    const orgCorrupt = fixtureUuid("channelRouterVaultFailClosedW4", 1);
    const orgHealthy = fixtureUuid("channelRouterVaultFailClosedW4", 2);
    const prevEnv = process.env.DENTE_SMS_API_ID;
    const legacyKey = "legacy-sms-api-id-must-not-fallback";
    process.env.DENTE_SMS_API_ID = "global-env-sms-must-not-fallback";

    await purgeFixtureOrganizations([orgCorrupt, orgHealthy]);
    try {
      await withTenantWriteCtx(orgCorrupt, async (tx) => {
        await tx.insert(organizations).values({
          id: orgCorrupt,
          name: "Клиника битого ключа SMS",
        });
        await upsertClinicSecret({
          organizationId: orgCorrupt,
          scopeType: "org",
          scopeId: orgCorrupt,
          secretKey: "sms.api_id",
          providerGroup: "messengers",
          plaintextValue: legacyKey,
          changeSource: "api",
          tx,
        });
        await tx.insert(clinicEncryptedSecrets).values({
          organizationId: orgCorrupt,
          scopeType: "org",
          scopeId: orgCorrupt,
          secretKey: "integrations.sms.api_id",
          providerGroup: "messengers",
          encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
          encryptionKid: "corrupt-kid",
          maskedHint: "***bad",
        });
        await tx.insert(communicationOutbox).values({
          organizationId: orgCorrupt,
          channel: "sms",
          intent: "general",
          scope: "service",
          recipientAddress: "+79990001122",
          body: "Проверка изоляции",
          status: "queued",
          dedupeKey: `w4-corrupt-${orgCorrupt}`,
        });
      });

      await withTenantWriteCtx(orgHealthy, async (tx) => {
        await tx.insert(organizations).values({
          id: orgHealthy,
          name: "Здоровая клиника SMS",
        });
        await tx.insert(communicationOutbox).values({
          organizationId: orgHealthy,
          channel: "phone",
          intent: "general",
          scope: "service",
          recipientAddress: "+79990003344",
          body: "Задача сотруднику",
          status: "queued",
          dedupeKey: `w4-healthy-${orgHealthy}`,
        });
      });

      await assert.rejects(
        () => resolveChannelCredentials(orgCorrupt, process.env),
        (err: unknown) => {
          assert.ok(err instanceof ChannelSecretDecryptError);
          assert.equal(err.code, "CHANNEL_SECRET_DECRYPT_FAILED");
          assert.equal(err.statusCode, 500);
          assert.equal(err.retryable, false);
          assert.equal(err.message.includes("integrations.sms.api_id"), false);
          assert.equal(err.message.includes(legacyKey), false);
          return true;
        },
      );

      // Run batch for orgCorrupt: marks failed/auth without throwing
      const corruptReport = await dispatchDueMessages({
        organizationId: orgCorrupt,
        batchSize: 10,
      });
      assert.equal(corruptReport.failed, 1);

      const [corruptRow] = await withTenantReadCtx(orgCorrupt, (tx) =>
        tx
          .select()
          .from(communicationOutbox)
          .where(eq(communicationOutbox.organizationId, orgCorrupt))
          .limit(1),
      );
      assert.equal(corruptRow?.status, "failed");
      assert.equal(corruptRow?.lastErrorClass, "auth");

      // Healthy org still dispatches cleanly (missing vault secret -> honest not_configured, not 500)
      const healthyReport = await dispatchDueMessages({
        organizationId: orgHealthy,
        batchSize: 10,
      });
      assert.equal(healthyReport.failed, 0);
      assert.equal(healthyReport.claimed, 1);

      // Valid vaulted secret resolves cleanly
      await withTenantWriteCtx(orgHealthy, async (tx) => {
        await upsertClinicSecret({
          organizationId: orgHealthy,
          scopeType: "org",
          scopeId: orgHealthy,
          secretKey: "integrations.sms.api_id",
          providerGroup: "messengers",
          plaintextValue: "valid-sms-api-id-2026",
          changeSource: "api",
          tx,
        });
      });
      const healthyCreds = await resolveChannelCredentials(orgHealthy, process.env);
      assert.equal(healthyCreds.sms?.apiId, "valid-sms-api-id-2026");
    } finally {
      if (prevEnv === undefined) delete process.env.DENTE_SMS_API_ID;
      else process.env.DENTE_SMS_API_ID = prevEnv;
      await purgeFixtureOrganizations([orgCorrupt, orgHealthy]);
    }
  });
});
