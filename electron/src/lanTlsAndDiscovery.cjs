/**
 * DENTE Dental CRM — Zero-IT LAN HTTPS TLS, Local CA & Auto-SAN Discovery (H6 / GAP-06)
 *
 * Pure Node.js `crypto` X.509 v3 DER + ECDSA P-256 generator (no external `openssl.exe` required):
 * - Generates Clinic Local Root CA (`BasicConstraints CA:TRUE`)
 * - Generates Leaf TLS Certificate signed by Local Root CA with SubjectAltName:
 *   - `*.${clinicHex}.lan.dentecrm.ru`
 *   - `dente.local`
 *   - All active RFC1918 IPv4 LAN addresses + `127.0.0.1`
 * - Automatically regenerates SAN certificate when DHCP assigns a new LAN IPv4.
 */

const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { readJsonDurableSync, writeBufferDurableSync, writeJsonDurableSync } = require("./zeroBrickFleetGuard.cjs");

const logger = createDesktopLogger("LanTlsAndDiscovery");

const DEFAULT_LAN_HTTPS_PORT = 4443;
const CANONICAL_LAN_MDNS_HOST = "dente.local";
const CANONICAL_LAN_DNS_SUFFIX = "lan.dentecrm.ru";

// Minimal ASN.1 DER encoder for RFC 5280 X.509 v3 certificates
function derLen(len) {
	if (len < 0x80) return Buffer.from([len]);
	const bytes = [];
	let v = len;
	while (v > 0) {
		bytes.unshift(v & 0xff);
		v >>= 8;
	}
	return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derWrap(tag, content) {
	const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
	return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSeq(items) {
	return derWrap(0x30, items);
}

function derSet(items) {
	return derWrap(0x31, items);
}

function derInt(numOrBuf) {
	let buf = Buffer.isBuffer(numOrBuf)
		? Buffer.from(numOrBuf)
		: Buffer.from(
				(() => {
					const hex = numOrBuf.toString(16);
					return hex.length % 2 === 0 ? hex : `0${hex}`;
				})(),
				"hex",
			);
	if (buf.length === 0) buf = Buffer.from([0]);
	// X.690 §8.3.2: minimal two's-complement INTEGER encoding — strip redundant leading 0x00
	// while preserving the single sign-pad 0x00 when the next byte has MSB set.
	let offset = 0;
	while (offset < buf.length - 1 && buf[offset] === 0x00 && (buf[offset + 1] & 0x80) === 0) {
		offset += 1;
	}
	if (offset > 0) buf = buf.subarray(offset);
	if ((buf[0] & 0x80) !== 0) {
		buf = Buffer.concat([Buffer.from([0x00]), buf]);
	}
	return derWrap(0x02, buf);
}

function generatePositiveSerialBuffer(byteLength = 12) {
	const serialBuf = crypto.randomBytes(byteLength);
	serialBuf[0] &= 0x7f;
	// RFC 5280 §4.1.2.2: certificate serialNumber MUST be a positive integer (> 0).
	if (serialBuf.every((b) => b === 0)) {
		serialBuf[serialBuf.length - 1] = 0x01;
	}
	return serialBuf;
}

function derOid(oidStr) {
	const parts = oidStr.split(".").map((n) => Number.parseInt(n, 10));
	const out = [parts[0] * 40 + parts[1]];
	for (let i = 2; i < parts.length; i += 1) {
		let val = parts[i];
		const enc = [val & 0x7f];
		val >>= 7;
		while (val > 0) {
			enc.unshift((val & 0x7f) | 0x80);
			val >>= 7;
		}
		out.push(...enc);
	}
	return derWrap(0x06, Buffer.from(out));
}

function derUtf8(str) {
	return derWrap(0x0c, Buffer.from(str, "utf8"));
}

function derBitString(buf) {
	return derWrap(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf) {
	return derWrap(0x04, buf);
}

function derAsn1Time(date) {
	const year = date.getUTCFullYear();
	const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(date.getUTCDate()).padStart(2, "0");
	const hh = String(date.getUTCHours()).padStart(2, "0");
	const min = String(date.getUTCMinutes()).padStart(2, "0");
	const ss = String(date.getUTCSeconds()).padStart(2, "0");
	// RFC 5280 §4.1.2.5: UTCTime (0x17) through 2049, GeneralizedTime (0x18) from 2050 onward.
	if (year >= 2050 || year < 1950) {
		const yyyy = String(year).padStart(4, "0");
		return derWrap(0x18, Buffer.from(`${yyyy}${mm}${dd}${hh}${min}${ss}Z`, "ascii"));
	}
	const yy = String(year % 100).padStart(2, "0");
	return derWrap(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${min}${ss}Z`, "ascii"));
}

function derExplicitTag(tagNum, inner) {
	return derWrap(0xa0 | tagNum, inner);
}

function derName(commonName, orgName = "DENTE Clinic Local") {
	return derSeq([
		derSet([derSeq([derOid("2.5.4.10"), derUtf8(orgName)])]),
		derSet([derSeq([derOid("2.5.4.3"), derUtf8(commonName)])]),
	]);
}

function isCertificateCurrentlyValid(x509, nowMs = Date.now()) {
	const validFrom = Date.parse(x509.validFrom);
	const validTo = Date.parse(x509.validTo);
	return Number.isFinite(validFrom) && Number.isFinite(validTo) && nowMs >= validFrom && nowMs <= validTo;
}

function resolveWindowsCurrentUserSid(runExecFileSync = execFileSync) {
	const raw = String(
		runExecFileSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], {
			encoding: "utf8",
			windowsHide: true,
			timeout: 3000,
			stdio: ["ignore", "pipe", "ignore"],
		}) || "",
	);
	const match = raw.match(/\b(S-1-\d+(?:-\d+)+)\b/);
	return match ? match[1] : null;
}

/**
 * Best-effort Windows NTFS ACL hardening for local TLS private keys (no shell).
 * Uses the current user's SID from `whoami.exe /user` so Cyrillic/Unicode Windows
 * account names are never skipped.
 * Note: full DPAPI / safeStorage wrapping of `ca-key.pem` requires a separate migration
 * so Fastify HTTPS startup and legacy installs remain backwards-compatible.
 */
function restrictWindowsPrivateKeyAcl(filePath, deps = {}) {
	const platform = deps.platform || process.platform;
	if (platform !== "win32" || !filePath) return { applied: false, reason: "non_win32_or_empty" };
	const runExecFileSync = typeof deps.execFileSyncFn === "function" ? deps.execFileSyncFn : execFileSync;
	try {
		const sid = resolveWindowsCurrentUserSid(runExecFileSync);
		if (!sid) {
			logger.warn("Skipped icacls hardening because current user SID could not be resolved", { filePath });
			return { applied: false, reason: "sid_unresolved" };
		}
		runExecFileSync(
			"icacls.exe",
			[filePath, "/inheritance:r", "/grant:r", `*${sid}:(F)`, "*S-1-5-18:(F)", "*S-1-5-32-544:(F)"],
			{ windowsHide: true, timeout: 5000, stdio: "ignore" },
		);
		return { applied: true, sid };
	} catch (err) {
		logger.warn("Best-effort Windows ACL restriction on TLS private key failed", {
			filePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return { applied: false, reason: "icacls_failed" };
	}
}

function parseIpv6ToBytes(rawIp) {
	const clean = String(rawIp || "").trim().replace(/^\[|\]$/g, "");
	if (!clean || net.isIPv6(clean) === 0) return null;
	// Drop optional zone index (e.g. %eth0) before binary SAN encoding
	const withoutZone = clean.split("%")[0];
	if (!withoutZone) return null;
	const halves = withoutZone.split("::");
	if (halves.length > 2) return null;

	const parsePart = (part) => {
		if (!part) return [];
		const tokens = part.split(":");
		const words = [];
		for (let i = 0; i < tokens.length; i += 1) {
			const tok = tokens[i];
			if (tok.includes(".")) {
				if (i !== tokens.length - 1 || !net.isIPv4(tok)) return null;
				const oct = tok.split(".").map((n) => Number.parseInt(n, 10));
				words.push((oct[0] << 8) | oct[1], (oct[2] << 8) | oct[3]);
			} else {
				const parsed = Number.parseInt(tok, 16);
				if (!Number.isInteger(parsed) || parsed < 0 || parsed > 0xffff) return null;
				words.push(parsed);
			}
		}
		return words;
	};

	const left = parsePart(halves[0]);
	if (!left) return null;
	let words;
	if (halves.length === 2) {
		const right = parsePart(halves[1]);
		if (!right) return null;
		const missing = 8 - (left.length + right.length);
		if (missing < 1) return null;
		words = [...left, ...new Array(missing).fill(0), ...right];
	} else {
		if (left.length !== 8) return null;
		words = left;
	}

	const bytes = Buffer.alloc(16);
	for (let i = 0; i < 8; i += 1) {
		bytes.writeUInt16BE(words[i], i * 2);
	}
	return bytes;
}

function buildSanExtension(dnsNames, ipAddresses) {
	const generalNames = [];
	for (const dns of dnsNames) {
		// dNSName [2] IMPLICIT IA5String
		generalNames.push(derWrap(0x82, Buffer.from(dns, "ascii")));
	}
	for (const ip of ipAddresses) {
		const cleanIp = typeof ip === "string" ? ip.trim().replace(/^\[|\]$/g, "") : "";
		if (net.isIPv4(cleanIp)) {
			const octets = cleanIp.split(".").map((n) => Number.parseInt(n, 10));
			// iPAddress [7] IMPLICIT OCTET STRING (4 bytes)
			generalNames.push(derWrap(0x87, Buffer.from(octets)));
			continue;
		}
		const ipv6Bytes = parseIpv6ToBytes(cleanIp);
		if (ipv6Bytes) {
			// iPAddress [7] IMPLICIT OCTET STRING (16 bytes)
			generalNames.push(derWrap(0x87, ipv6Bytes));
			continue;
		}
		throw new Error(`INVALID_SAN_IPV4_OR_IPV6:${String(ip)}`);
	}
	return derSeq([
		derOid("2.5.29.17"), // subjectAltName
		derOctetString(derSeq(generalNames)),
	]);
}

function pemFromDer(label, derBuf) {
	const b64 = derBuf.toString("base64");
	const lines = b64.match(/.{1,64}/g) || [];
	return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

function parseCertificateDerFromPem(pem) {
	const text = String(pem || "");
	const match = text.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/);
	if (!match) return Buffer.alloc(0);
	const b64 = match[2].replace(/\s+/g, "");
	return Buffer.from(b64, "base64");
}

function computeCaFingerprintSha256(certPem) {
	const der = parseCertificateDerFromPem(certPem);
	return crypto.createHash("sha256").update(der).digest("hex");
}

function buildSignedX509Cert({
	subjectCn,
	issuerCn,
	publicKeySpkiDer,
	signingPrivateKeyPem,
	isCa,
	dnsNames = [],
	ipAddresses = [],
	validDays = 365,
}) {
	const serialBuf = generatePositiveSerialBuffer(12);
	const nowMs = Date.now();
	// 24h backdate buffer protects clinic PCs with drifted CMOS clocks against ERR_CERT_DATE_INVALID.
	const notBefore = new Date(nowMs - 24 * 60 * 60 * 1000);
	const expires = new Date(nowMs + validDays * 24 * 60 * 60 * 1000);
	const ecdsaWithSha256Alg = derSeq([derOid("1.2.840.10045.4.3.2")]); // ecdsa-with-SHA256

	const extensions = [
		derSeq([
			derOid("2.5.29.19"), // basicConstraints
			derWrap(0x01, Buffer.from([0xff])), // critical: TRUE
			derOctetString(
				isCa ? derSeq([derWrap(0x01, Buffer.from([0xff]))]) : derSeq([]),
			),
		]),
		derSeq([
			derOid("2.5.29.15"), // keyUsage (RFC 5280 §4.2.1.3)
			derWrap(0x01, Buffer.from([0xff])), // critical: TRUE
			derOctetString(
				isCa
					? derWrap(0x03, Buffer.from([0x01, 0x06])) // keyCertSign (bit 5) + cRLSign (bit 6), 1 unused bit
					: derWrap(0x03, Buffer.from([0x05, 0xa0])), // digitalSignature (bit 0) + keyEncipherment (bit 2), 5 unused bits
			),
		]),
	];
	if (!isCa) {
		extensions.push(
			derSeq([
				derOid("2.5.29.37"), // extKeyUsage
				derOctetString(derSeq([derOid("1.3.6.1.5.5.7.3.1")])), // id-kp-serverAuth
			]),
		);
	}
	if (dnsNames.length > 0 || ipAddresses.length > 0) {
		extensions.push(buildSanExtension(dnsNames, ipAddresses));
	}

	const tbsCert = derSeq([
		derExplicitTag(0, derInt(2)), // v3
		derInt(serialBuf),
		ecdsaWithSha256Alg,
		derName(issuerCn),
		derSeq([derAsn1Time(notBefore), derAsn1Time(expires)]),
		derName(subjectCn),
		publicKeySpkiDer,
		derExplicitTag(3, derSeq(extensions)),
	]);

	const signature = crypto.sign("sha256", tbsCert, signingPrivateKeyPem);
	const fullCertDer = derSeq([
		tbsCert,
		ecdsaWithSha256Alg,
		derBitString(signature),
	]);
	return pemFromDer("CERTIFICATE", fullCertDer);
}

function isRfc1918Ipv4(ip) {
	if (/^10\./.test(ip)) return true;
	if (/^192\.168\./.test(ip)) return true;
	const m = ip.match(/^172\.(\d{1,3})\./);
	if (m) {
		const second = Number.parseInt(m[1], 10);
		return second >= 16 && second <= 31;
	}
	return false;
}

function getActiveLanIpv4Addresses(netIfaces = os.networkInterfaces()) {
	const ips = new Set();
	for (const ifaceList of Object.values(netIfaces || {})) {
		if (!Array.isArray(ifaceList)) continue;
		for (const item of ifaceList) {
			if (!item || item.internal) continue;
			if ((item.family === "IPv4" || item.family === 4) && isRfc1918Ipv4(item.address)) {
				ips.add(item.address);
			}
		}
	}
	return [...ips];
}

function generateLocalClinicCa(commonName = "DENTE Clinic Local Root CA") {
	const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
		namedCurve: "prime256v1",
	});
	const keyPem = privateKey.export({ type: "pkcs8", format: "pem" });
	const spkiDer = publicKey.export({ type: "spki", format: "der" });
	const certPem = buildSignedX509Cert({
		subjectCn: commonName,
		issuerCn: commonName,
		publicKeySpkiDer: spkiDer,
		signingPrivateKeyPem: keyPem,
		isCa: true,
		validDays: 3650,
	});
	return {
		caCommonName: commonName,
		caKeyPem: keyPem,
		caCertPem: certPem,
		caFingerprintSha256: computeCaFingerprintSha256(certPem),
	};
}

function issueLanLeafCertificate({
	caCertPem,
	caKeyPem,
	caCommonName = "DENTE Clinic Local Root CA",
	clinicHex = "clinic",
	lanIps,
	httpsPort = 4443,
}) {
	const cleanHex = String(clinicHex || "clinic")
		.toLowerCase()
		.replace(/[^a-z0-9-]/g, "");
	const wildcardHost = `*.${cleanHex}.lan.dentecrm.ru`;
	const primaryHost = `server.${cleanHex}.lan.dentecrm.ru`;
	const ips = Array.from(new Set(["127.0.0.1", ...(lanIps || getActiveLanIpv4Addresses())]));
	const dnsNames = [wildcardHost, primaryHost, "dente.local", "localhost"];

	const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
		namedCurve: "prime256v1",
	});
	const keyPem = privateKey.export({ type: "pkcs8", format: "pem" });
	const spkiDer = publicKey.export({ type: "spki", format: "der" });
	const certPem = buildSignedX509Cert({
		subjectCn: primaryHost,
		issuerCn: caCommonName,
		publicKeySpkiDer: spkiDer,
		signingPrivateKeyPem: caKeyPem,
		isCa: false,
		dnsNames,
		ipAddresses: ips,
		validDays: 397,
	});

	return {
		keyPem,
		certPem,
		caCertPem,
		dnsNames,
		ipAddresses: ips,
		httpsPort,
		lanOrigin: `https://${primaryHost}:${httpsPort}`,
	};
}

function needsSanCertificateRefresh(prevIps, currentIps) {
	const prevSet = new Set(prevIps || []);
	const currentSet = new Set(currentIps || []);
	if (prevSet.size !== currentSet.size) return true;
	for (const ip of currentSet) {
		if (!prevSet.has(ip)) return true;
	}
	return false;
}

function validateCaKeyPairAndValidity(caCertPem, caKeyPem, nowMs = Date.now()) {
	let x509;
	try {
		x509 = new crypto.X509Certificate(caCertPem);
	} catch (err) {
		return { ok: false, reason: "ca_cert_parse_error", error: err instanceof Error ? err.message : String(err) };
	}
	if (!x509.ca) {
		return { ok: false, reason: "not_a_ca_certificate", error: "Local CA certificate lacks CA:TRUE" };
	}
	if (!isCertificateCurrentlyValid(x509, nowMs)) {
		return { ok: false, reason: "ca_certificate_expired_or_not_yet_valid", error: "Local CA certificate is expired or not yet valid" };
	}
	try {
		const privateKey = crypto.createPrivateKey(caKeyPem);
		const derivedPublicSpki = crypto.createPublicKey(privateKey).export({ type: "spki", format: "der" });
		const certPublicSpki = x509.publicKey.export({ type: "spki", format: "der" });
		if (!derivedPublicSpki.equals(certPublicSpki)) {
			return { ok: false, reason: "ca_key_cert_mismatch", error: "Local CA private key does not match ca-cert.pem public key" };
		}
	} catch (err) {
		return { ok: false, reason: "ca_key_parse_error", error: err instanceof Error ? err.message : String(err) };
	}
	return { ok: true, fingerprint: crypto.createHash("sha256").update(x509.raw).digest("hex") };
}

function isLeafCertificateExpiringSoon(leafCertPath, minRemainingDays = 30, nowMs = Date.now()) {
	try {
		const pem = fs.readFileSync(leafCertPath, "utf8");
		const x509 = new crypto.X509Certificate(pem);
		const validToMs = Date.parse(x509.validTo);
		if (!Number.isFinite(validToMs)) return true;
		const remainingMs = validToMs - nowMs;
		return remainingMs < minRemainingDays * 24 * 60 * 60 * 1000;
	} catch (err) {
		logger.warn("Leaf TLS certificate unreadable or corrupt; scheduling automatic reissue", {
			leafCertPath,
			error: err instanceof Error ? err.message : String(err),
		});
		return true;
	}
}

/**
 * Ensures persistent Local Root CA and Auto-SAN Leaf TLS files exist in `<userDataDir>/lan-tls/`.
 * Re-issues the leaf certificate in < 50ms whenever active RFC1918 LAN IPs change (DHCP refresh)
 * while preserving the clinic's Local Root CA so paired clients stay trusted.
 */
function ensureClinicLanTlsFiles({
	userDataDir,
	clinicHex = "clinic",
	httpsPort = DEFAULT_LAN_HTTPS_PORT,
	lanIps,
	caCommonName = "DENTE Clinic Local Root CA",
} = {}) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for ensureClinicLanTlsFiles");
	}
	const tlsDir = path.join(path.resolve(userDataDir), "lan-tls");
	const caCertPath = path.join(tlsDir, "ca-cert.pem");
	const caKeyPath = path.join(tlsDir, "ca-key.pem");
	const leafCertPath = path.join(tlsDir, "leaf-cert.pem");
	const leafKeyPath = path.join(tlsDir, "leaf-key.pem");
	const tlsStatePath = path.join(tlsDir, "tls-state.json");

	let caCertPem;
	let caKeyPem;
	let caFingerprintSha256;
	let caCreated = false;

	if (fs.existsSync(caCertPath) && fs.existsSync(caKeyPath)) {
		caCertPem = fs.readFileSync(caCertPath, "utf8");
		caKeyPem = fs.readFileSync(caKeyPath, "utf8");
		const caCheck = validateCaKeyPairAndValidity(caCertPem, caKeyPem);
		if (!caCheck.ok) {
			logger.error("Existing clinic Local Root CA failed validation; refusing silent overwrite", {
				caCertPath,
				reason: caCheck.reason,
			});
			throw new Error(`LOCAL_ROOT_CA_INVALID:${caCheck.reason}:${caCheck.error}`);
		}
		caFingerprintSha256 = caCheck.fingerprint;
	} else {
		const ca = generateLocalClinicCa(caCommonName);
		caCertPem = ca.caCertPem;
		caKeyPem = ca.caKeyPem;
		caFingerprintSha256 = ca.caFingerprintSha256;
		writeBufferDurableSync(caCertPath, caCertPem, { mode: 0o644, encoding: "utf8" });
		writeBufferDurableSync(caKeyPath, caKeyPem, { mode: 0o600, encoding: "utf8" });
		restrictWindowsPrivateKeyAcl(caKeyPath);
		caCreated = true;
	}

	const cleanHex = String(clinicHex || "clinic")
		.toLowerCase()
		.replace(/[^a-z0-9-]/g, "") || "clinic";
	const resolvedPort = Number(httpsPort) || DEFAULT_LAN_HTTPS_PORT;
	const rawActiveIps = Array.from(new Set(["127.0.0.1", ...(lanIps || getActiveLanIpv4Addresses())]));
	for (const ip of rawActiveIps) {
		const cleanIp = typeof ip === "string" ? ip.trim().replace(/^\[|\]$/g, "") : "";
		if (!cleanIp || net.isIP(cleanIp) === 0) {
			throw new Error(`INVALID_SAN_IPV4_OR_IPV6:${String(ip)}`);
		}
	}
	const activeIps = rawActiveIps.map((ip) => ip.trim().replace(/^\[|\]$/g, ""));
	const existingState = readJsonDurableSync(tlsStatePath);

	const leafMissing = !fs.existsSync(leafCertPath) || !fs.existsSync(leafKeyPath);
	const leafExpiringSoon = !leafMissing && isLeafCertificateExpiringSoon(leafCertPath, 30);
	const sanChanged = !existingState || needsSanCertificateRefresh(existingState.ipAddresses, activeIps);
	const configChanged =
		!existingState ||
		existingState.clinicHex !== cleanHex ||
		Number(existingState.httpsPort) !== resolvedPort ||
		existingState.caFingerprintSha256 !== caFingerprintSha256;

	let leafRefreshed = false;
	let state = existingState;

	if (leafMissing || leafExpiringSoon || sanChanged || configChanged) {
		const leaf = issueLanLeafCertificate({
			caCertPem,
			caKeyPem,
			caCommonName,
			clinicHex: cleanHex,
			lanIps: activeIps,
			httpsPort: resolvedPort,
		});
		writeBufferDurableSync(leafCertPath, leaf.certPem, { mode: 0o644, encoding: "utf8" });
		writeBufferDurableSync(leafKeyPath, leaf.keyPem, { mode: 0o600, encoding: "utf8" });
		restrictWindowsPrivateKeyAcl(leafKeyPath);
		state = {
			clinicHex: cleanHex,
			httpsPort: resolvedPort,
			caCommonName,
			caFingerprintSha256,
			dnsNames: leaf.dnsNames,
			ipAddresses: leaf.ipAddresses,
			lanOrigin: leaf.lanOrigin,
			mdnsOrigin: `https://${CANONICAL_LAN_MDNS_HOST}:${resolvedPort}`,
			issuedAtIso: new Date().toISOString(),
		};
		writeJsonDurableSync(tlsStatePath, state);
		leafRefreshed = true;
	}

	return {
		tlsDir,
		caCertPath,
		caKeyPath,
		leafCertPath,
		leafKeyPath,
		tlsStatePath,
		caCertPem,
		caFingerprintSha256,
		clinicHex: state.clinicHex,
		httpsPort: state.httpsPort,
		dnsNames: state.dnsNames,
		ipAddresses: state.ipAddresses,
		lanOrigin: state.lanOrigin,
		mdnsOrigin: state.mdnsOrigin,
		caCreated,
		leafRefreshed,
	};
}

function escapeXml(str) {
	return String(str || "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

/**
 * Generates an Apple iOS/iPadOS `.mobileconfig` XML profile embedding the clinic's Local Root CA
 * so Safari PWA trusts `https://dente.local:4443` and enables microphone dictation (`getUserMedia`).
 */
function generateIosMobileConfigProfile({
	caCertPem,
	clinicName = "DENTE Clinic",
	clinicHex = "clinic",
} = {}) {
	const derBuf = parseCertificateDerFromPem(caCertPem);
	const derBase64 = derBuf.toString("base64");
	const cleanHex = String(clinicHex || "clinic").toLowerCase().replace(/[^a-z0-9-]/g, "") || "clinic";
	const rootUuid = crypto.randomUUID().toUpperCase();
	const certUuid = crypto.randomUUID().toUpperCase();
	const safeName = escapeXml(clinicName);

	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
		'<plist version="1.0">',
		"<dict>",
		"  <key>PayloadContent</key>",
		"  <array>",
		"    <dict>",
		"      <key>PayloadCertificateFileName</key>",
		`      <string>dente-${cleanHex}-root-ca.cer</string>`,
		"      <key>PayloadContent</key>",
		`      <data>${derBase64}</data>`,
		"      <key>PayloadDescription</key>",
		`      <string>Корневой сертификат локальной сети клиники ${safeName}</string>`,
		"      <key>PayloadDisplayName</key>",
		`      <string>${safeName} — Локальный сертификат</string>`,
		"      <key>PayloadIdentifier</key>",
		`      <string>ru.dentecrm.lan.${cleanHex}.ca</string>`,
		"      <key>PayloadType</key>",
		"      <string>com.apple.security.root</string>",
		"      <key>PayloadUUID</key>",
		`      <string>${certUuid}</string>`,
		"      <key>PayloadVersion</key>",
		"      <integer>1</integer>",
		"    </dict>",
		"  </array>",
		"  <key>PayloadDescription</key>",
		`  <string>Доверие защищённому локальному соединению клиники ${safeName} (HTTPS :4443)</string>`,
		"  <key>PayloadDisplayName</key>",
		`  <string>DENTE Сеть клиники (${safeName})</string>`,
		"  <key>PayloadIdentifier</key>",
		`  <string>ru.dentecrm.lan.${cleanHex}.profile</string>`,
		"  <key>PayloadRemovalDisallowed</key>",
		"  <false/>",
		"  <key>PayloadType</key>",
		"  <string>Configuration</string>",
		"  <key>PayloadUUID</key>",
		`  <string>${rootUuid}</string>`,
		"  <key>PayloadVersion</key>",
		"  <integer>1</integer>",
		"</dict>",
		"</plist>",
	].join("\n");
}

const TRUSTED_LAN_CA_FILE_NAME = "trusted-lan-ca.pem";

function resolveTrustedLanCaPath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for trusted LAN CA storage");
	}
	return path.join(path.resolve(userDataDir), "lan-tls", TRUSTED_LAN_CA_FILE_NAME);
}

/**
 * Validates and durably persists a clinic Local Root CA certificate on a client workstation.
 * Rejects malformed PEMs and fingerprint mismatches so a MITM cannot inject a rogue CA.
 */
function saveTrustedLanCaCert({ userDataDir, caCertPem, expectedFingerprintSha256 = null, nowMs = Date.now() } = {}) {
	const rawPem = typeof caCertPem === "string" ? caCertPem.trim() : "";
	if (!rawPem.includes("-----BEGIN CERTIFICATE-----")) {
		return { ok: false, code: "INVALID_CA_PEM", error: "Передан некорректный сертификат локальной сети." };
	}
	let x509;
	try {
		x509 = new crypto.X509Certificate(rawPem);
	} catch (err) {
		return {
			ok: false,
			code: "INVALID_CA_X509",
			error: err instanceof Error ? err.message : String(err),
		};
	}
	if (!x509.ca) {
		return { ok: false, code: "NOT_A_CA_CERTIFICATE", error: "Сертификат не является корневым центром сертификации (CA)." };
	}
	if (!isCertificateCurrentlyValid(x509, nowMs)) {
		return { ok: false, code: "CA_CERTIFICATE_EXPIRED", error: "Срок действия корневого сертификата истёк или ещё не наступил." };
	}
	const actualFingerprint = crypto.createHash("sha256").update(x509.raw).digest("hex");
	const expectedClean =
		typeof expectedFingerprintSha256 === "string" && expectedFingerprintSha256.trim()
			? expectedFingerprintSha256.trim().toLowerCase().replace(/:/g, "")
			: "";
	if (!/^[a-f0-9]{64}$/.test(expectedClean)) {
		return {
			ok: false,
			code: "CA_FINGERPRINT_REQUIRED",
			error: "Для сохранения сертификата локальной сети требуется 64-символьный SHA-256 отпечаток (pin).",
		};
	}
	if (expectedClean !== actualFingerprint) {
		return {
			ok: false,
			code: "CA_FINGERPRINT_MISMATCH",
			error: `Отпечаток сертификата не совпадает (ожидался ${expectedClean.slice(0, 12)}..., получен ${actualFingerprint.slice(0, 12)}...).`,
		};
	}
	const normalizedPem = pemFromDer("CERTIFICATE", x509.raw);
	const caPath = resolveTrustedLanCaPath(userDataDir);
	writeBufferDurableSync(caPath, normalizedPem, { mode: 0o644, encoding: "utf8" });
	return {
		ok: true,
		caPath,
		caCertPem: normalizedPem,
		caFingerprintSha256: actualFingerprint,
		subject: x509.subject,
	};
}

function loadTrustedLanCaCert(userDataDir, options = {}) {
	if (!userDataDir || typeof userDataDir !== "string") return null;
	const nowMs = options && Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
	const tlsDir = path.join(path.resolve(userDataDir), "lan-tls");
	const candidates = [
		path.join(tlsDir, TRUSTED_LAN_CA_FILE_NAME),
		path.join(tlsDir, "ca-cert.pem"),
	];
	for (const candidatePath of candidates) {
		if (!fs.existsSync(candidatePath)) continue;
		try {
			const pem = fs.readFileSync(candidatePath, "utf8");
			const x509 = new crypto.X509Certificate(pem);
			if (!x509.ca) continue;
			if (!isCertificateCurrentlyValid(x509, nowMs)) {
				logger.warn("Skipped expired or not-yet-valid trusted LAN CA candidate", {
					candidatePath,
					validFrom: x509.validFrom,
					validTo: x509.validTo,
				});
				continue;
			}
			return {
				caPath: candidatePath,
				caCertPem: pem,
				caFingerprintSha256: crypto.createHash("sha256").update(x509.raw).digest("hex"),
			};
		} catch (err) {
			logger.warn("Skipped invalid trusted LAN CA candidate", {
				candidatePath,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return null;
}

/**
 * Cryptographically verifies whether a presented leaf certificate was issued by the pinned
 * clinic Local Root CA and matches the target hostname/IP. Strictly rejects foreign self-signed certs.
 */
function verifyCertificateAgainstTrustedCa({
	leafCertPem,
	trustedCaCertPem,
	hostname = "",
	nowMs = Date.now(),
} = {}) {
	if (!leafCertPem || !trustedCaCertPem) {
		return { trusted: false, reason: "missing_certificate_material" };
	}
	try {
		const leaf = new crypto.X509Certificate(leafCertPem);
		const ca = new crypto.X509Certificate(trustedCaCertPem);
		if (!ca.ca) {
			return { trusted: false, reason: "trusted_root_not_ca" };
		}
		if (!isCertificateCurrentlyValid(leaf, nowMs)) {
			return { trusted: false, reason: "leaf_certificate_expired_or_not_yet_valid" };
		}
		if (!isCertificateCurrentlyValid(ca, nowMs)) {
			return { trusted: false, reason: "ca_certificate_expired" };
		}
		if (!leaf.verify(ca.publicKey)) {
			return { trusted: false, reason: "signature_not_signed_by_clinic_ca" };
		}
		const cleanHost = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
		if (cleanHost) {
			const isIp = net.isIP(cleanHost) !== 0;
			const matched = isIp ? Boolean(leaf.checkIP(cleanHost)) : Boolean(leaf.checkHost(cleanHost));
			if (!matched) {
				return { trusted: false, reason: "hostname_or_ip_san_mismatch" };
			}
		}
		return { trusted: true, reason: "verified_by_clinic_local_ca" };
	} catch (err) {
		return {
			trusted: false,
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

module.exports = {
	DEFAULT_LAN_HTTPS_PORT,
	CANONICAL_LAN_MDNS_HOST,
	CANONICAL_LAN_DNS_SUFFIX,
	TRUSTED_LAN_CA_FILE_NAME,
	isRfc1918Ipv4,
	getActiveLanIpv4Addresses,
	parseCertificateDerFromPem,
	computeCaFingerprintSha256,
	isCertificateCurrentlyValid,
	derInt,
	derAsn1Time,
	parseIpv6ToBytes,
	restrictWindowsPrivateKeyAcl,
	generatePositiveSerialBuffer,
	generateLocalClinicCa,
	issueLanLeafCertificate,
	validateCaKeyPairAndValidity,
	needsSanCertificateRefresh,
	ensureClinicLanTlsFiles,
	isLeafCertificateExpiringSoon,
	generateIosMobileConfigProfile,
	resolveTrustedLanCaPath,
	saveTrustedLanCaCert,
	loadTrustedLanCaCert,
	verifyCertificateAgainstTrustedCa,
};
