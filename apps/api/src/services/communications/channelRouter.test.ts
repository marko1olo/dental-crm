import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
	isMachineDeliverableChannel,
	MACHINE_DELIVERABLE_CHANNELS,
	resolveSmsCredentialsSelection,
	sendThroughChannel,
} from "./channelRouter.js";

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
