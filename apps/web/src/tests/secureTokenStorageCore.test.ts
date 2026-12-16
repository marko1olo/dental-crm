/**
 * secureTokenStorageCore.test.ts — юнит-тесты чистого ядра хранилища
 * auth-токенов Android (S10).
 *
 * Ключевые инварианты:
 *  - запись предпочитает EncryptedSharedPreferences (secureStore);
 *  - plaintext-хранилище (@capacitor/preferences) НИКОГДА не получает запись;
 *  - чтение находит токен в plaintext ровно один раз — для миграции в
 *    зашифрованное хранилище, после чего plaintext удаляется;
 *  - сбой зашифрованного хранилища деградирует в session, но не в plaintext;
 *  - удаление вычищает все хранилища.
 *
 * Стиль — node:test, как в остальном проекте.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	deleteSecureToken,
	readSecureToken,
	writeSecureToken,
	type SecureTokenStore,
} from "../native/mobile/secureTokenStorageCore";

function memoryStore(initial: Record<string, string> = {}): SecureTokenStore & {
	data: Map<string, string>;
	setCalls: string[];
} {
	const data = new Map<string, string>(Object.entries(initial));
	const setCalls: string[] = [];
	return {
		data,
		setCalls,
		get: async (key) => data.get(key) ?? null,
		set: async (key, value) => {
			setCalls.push(key);
			data.set(key, value);
		},
		remove: async (key) => {
			data.delete(key);
		},
	};
}

describe("writeSecureToken (S10: токены не в plaintext)", () => {
	it("пишет в зашифрованное хранилище и не трогает plaintext", async () => {
		const secure = memoryStore();
		const plaintext = memoryStore({ old: "legacy" });

		const target = await writeSecureToken(
			{ secureStore: secure, legacyPlaintextStore: plaintext },
			"clinic_jwt",
			"token-1",
		);

		assert.equal(target, "secure");
		assert.equal(secure.data.get("clinic_jwt"), "token-1");
		// plaintext не получил НИКАКИХ записей
		assert.deepEqual(plaintext.setCalls, []);
		assert.equal(plaintext.data.get("old"), "legacy");
	});

	it("при сбое зашифрованного хранилища деградирует в session, но не в plaintext", async () => {
		const secure: SecureTokenStore = {
			get: async () => null,
			set: async () => {
				throw new Error("keystore corrupted");
			},
			remove: async () => {},
		};
		const plaintext = memoryStore();
		const session = memoryStore();

		const target = await writeSecureToken(
			{
				secureStore: secure,
				legacyPlaintextStore: plaintext,
				sessionStore: session,
			},
			"clinic_jwt",
			"token-2",
		);

		assert.equal(target, "session");
		assert.equal(session.data.get("clinic_jwt"), "token-2");
		assert.deepEqual(plaintext.setCalls, []);
	});

	it("без зашифрованного и session-хранилища возвращает failed (не пишем в plaintext)", async () => {
		const plaintext = memoryStore();

		const target = await writeSecureToken(
			{ legacyPlaintextStore: plaintext },
			"clinic_jwt",
			"token-3",
		);

		assert.equal(target, "failed");
		assert.deepEqual(plaintext.setCalls, []);
	});
});

describe("readSecureToken (миграция plaintext → encrypted)", () => {
	it("читает из зашифрованного хранилища", async () => {
		const secure = memoryStore({ clinic_jwt: "token-a" });

		const result = await readSecureToken(
			{ secureStore: secure, sessionStore: memoryStore() },
			"clinic_jwt",
		);

		assert.deepEqual(result, { value: "token-a", source: "secure" });
	});

	it("мигрирует legacy plaintext: перекладывает в encrypted и удаляет plaintext", async () => {
		const secure = memoryStore();
		const plaintext = memoryStore({ clinic_jwt: "token-b" });

		const result = await readSecureToken(
			{
				secureStore: secure,
				legacyPlaintextStore: plaintext,
				sessionStore: memoryStore(),
			},
			"clinic_jwt",
		);

		assert.deepEqual(result, { value: "token-b", source: "migrated-from-plaintext" });
		assert.equal(secure.data.get("clinic_jwt"), "token-b");
		assert.ok(
			!plaintext.data.has("clinic_jwt"),
			"plaintext должен быть вычищен после миграции",
		);
	});

	it("fallback в session, когда encrypted и plaintext пусты", async () => {
		const result = await readSecureToken(
			{
				secureStore: memoryStore(),
				legacyPlaintextStore: memoryStore(),
				sessionStore: memoryStore({ clinic_jwt: "token-c" }),
			},
			"clinic_jwt",
		);

		assert.deepEqual(result, { value: "token-c", source: "session" });
	});

	it("сбой зашифрованного хранилища не обрывает цепочку чтения", async () => {
		const broken: SecureTokenStore = {
			get: async () => {
				throw new Error("keystore corrupted");
			},
			set: async () => {},
			remove: async () => {},
		};

		const result = await readSecureToken(
			{ secureStore: broken, sessionStore: memoryStore({ clinic_jwt: "token-d" }) },
			"clinic_jwt",
		);

		assert.deepEqual(result, { value: "token-d", source: "session" });
	});

	it("возвращает none, когда токена нет нигде", async () => {
		const result = await readSecureToken(
			{
				secureStore: memoryStore(),
				legacyPlaintextStore: memoryStore(),
				sessionStore: memoryStore(),
			},
			"clinic_jwt",
		);

		assert.deepEqual(result, { value: null, source: "none" });
	});
});

describe("deleteSecureToken", () => {
	it("вычищает токен из всех хранилищ", async () => {
		const secure = memoryStore({ clinic_jwt: "t" });
		const plaintext = memoryStore({ clinic_jwt: "t" });
		const session = memoryStore({ clinic_jwt: "t" });

		await deleteSecureToken(
			{ secureStore: secure, legacyPlaintextStore: plaintext, sessionStore: session },
			"clinic_jwt",
		);

		assert.ok(!secure.data.has("clinic_jwt"));
		assert.ok(!plaintext.data.has("clinic_jwt"));
		assert.ok(!session.data.has("clinic_jwt"));
	});

	it("не падает, когда часть хранилищ недоступна", async () => {
		const broken: SecureTokenStore = {
			get: async () => null,
			set: async () => {},
			remove: async () => {
				throw new Error("boom");
			},
		};
		const session = memoryStore({ clinic_jwt: "t" });

		await deleteSecureToken({ secureStore: broken, sessionStore: session }, "clinic_jwt");
		assert.ok(!session.data.has("clinic_jwt"));
	});
});
