import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	getPatientInitials,
	isValidLanProbeOrigin,
	signPhotoBridgeLanOrigin,
	verifyPhotoBridgeLanOrigin,
} from "../photoBridgeCrypto.js";

describe("W23-B / H-17: Photo Bridge Crypto & Helpers Pure 6G", () => {
	it("isValidLanProbeOrigin allows private LAN RFC1918 and clinic mDNS hosts, rejects loopback/public/SSRF", () => {
		assert.equal(isValidLanProbeOrigin("https://192.168.1.45:4100"), true);
		assert.equal(isValidLanProbeOrigin("https://10.0.12.8:8443"), true);
		assert.equal(isValidLanProbeOrigin("https://172.16.0.5:4100"), true);
		assert.equal(isValidLanProbeOrigin("https://172.31.255.1:4100"), true);
		assert.equal(isValidLanProbeOrigin("https://clinic1.lan.dentecrm.ru"), true);
		assert.equal(isValidLanProbeOrigin("http://dente.local:4100"), true);

		assert.equal(isValidLanProbeOrigin("http://127.0.0.1:4100"), false);
		assert.equal(isValidLanProbeOrigin("http://localhost:4100"), false);
		assert.equal(isValidLanProbeOrigin("http://169.254.169.254/latest/meta-data"), false);
		assert.equal(isValidLanProbeOrigin("https://172.15.0.1"), false);
		assert.equal(isValidLanProbeOrigin("https://172.32.0.1"), false);
		assert.equal(isValidLanProbeOrigin("https://8.8.8.8"), false);
		assert.equal(isValidLanProbeOrigin("javascript:alert(1)"), false);
		assert.equal(isValidLanProbeOrigin(""), false);
		assert.equal(isValidLanProbeOrigin(null), false);
	});

	it("signPhotoBridgeLanOrigin & verifyPhotoBridgeLanOrigin validate HMAC signatures securely", () => {
		const origin = "https://192.168.10.22:4100";
		const token = "abcd1234abcd1234abcd1234abcd1234";
		const sig = signPhotoBridgeLanOrigin(origin, token);

		assert.equal(sig.length, 64);
		assert.equal(verifyPhotoBridgeLanOrigin(origin, token, sig), true);
		assert.equal(verifyPhotoBridgeLanOrigin(origin, "other-token", sig), false);
		assert.equal(verifyPhotoBridgeLanOrigin("https://192.168.10.23:4100", token, sig), false);
		const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith("0") ? "1" : "0"}`;
		assert.equal(verifyPhotoBridgeLanOrigin(origin, token, tamperedSig), false);
		assert.equal(verifyPhotoBridgeLanOrigin("https://127.0.0.1:4100", token, sig), false);
	});

	it("getPatientInitials formats surname and initials without leaking full middle/first names", () => {
		assert.equal(getPatientInitials("Иванов Сергей Петрович"), "Иванов С. П.");
		assert.equal(getPatientInitials("Петрова Анна"), "Петрова А.");
		assert.equal(getPatientInitials("Сидоров"), "Сидоров");
		assert.equal(getPatientInitials("   "), "");
		assert.equal(getPatientInitials(null), "");
	});
});
