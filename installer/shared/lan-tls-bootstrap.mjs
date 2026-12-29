/**
 * DENTE Dental CRM — Cross-OS LAN HTTPS TLS & Local Root CA Generator (08V SSOT)
 *
 * Pure Node.js `crypto` X.509 v3 DER + ECDSA P-256 generator shared by macOS and Linux
 * installers/services (compatible with `installer/windows/lan-tls-bootstrap.mjs`,
 * `electron/src/lanTlsAndDiscovery.cjs`, and `apps/api/src/routes/lanNetworkModules/lanCaRoutes.ts`).
 * Requires zero external `openssl` binaries.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_LAN_HTTPS_PORT = 4443;
export const DEFAULT_LOOPBACK_API_PORT = 4100;
export const DEFAULT_UDP_DISCOVERY_PORT = 4101;
export const DEFAULT_MDNS_PORT = 5353;
export const DEFAULT_PG_PORT = 5432;
export const FALLBACK_PG_PORT = 5438;
export const CANONICAL_LAN_MDNS_HOST = "dente.local";
export const CANONICAL_LAN_DNS_SUFFIX = "lan.dentecrm.ru";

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

export function derInt(numOrBuf) {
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

export function generatePositiveSerialBuffer(byteLength = 12) {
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

function derUtcTime(date) {
	const yy = String(date.getUTCFullYear() % 100).padStart(2, "0");
	const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(date.getUTCDate()).padStart(2, "0");
	const hh = String(date.getUTCHours()).padStart(2, "0");
	const min = String(date.getUTCMinutes()).padStart(2, "0");
	const ss = String(date.getUTCSeconds()).padStart(2, "0");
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

function buildSanExtension(dnsNames, ipAddresses) {
	const generalNames = [];
	for (const dns of dnsNames) {
		generalNames.push(derWrap(0x82, Buffer.from(dns, "ascii")));
	}
	for (const ip of ipAddresses) {
		const octets = ip.split(".").map((n) => Number.parseInt(n, 10) & 0xff);
		if (octets.length === 4) {
			generalNames.push(derWrap(0x87, Buffer.from(octets)));
		}
	}
	return derSeq([
		derOid("2.5.29.17"),
		derOctetString(derSeq(generalNames)),
	]);
}

function pemFromDer(label, derBuf) {
	const b64 = derBuf.toString("base64");
	const lines = b64.match(/.{1,64}/g) || [];
	return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function parseCertificateDerFromPem(pem) {
	const b64 = String(pem || "")
		.replace(/-----BEGIN [^-]+-----/g, "")
		.replace(/-----END [^-]+-----/g, "")
		.replace(/\s+/g, "");
	return Buffer.from(b64, "base64");
}

export function computeCaFingerprintSha256(certPem) {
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
	const now = new Date(Date.now() - 60_000);
	const expires = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000);
	const ecdsaWithSha256Alg = derSeq([derOid("1.2.840.10045.4.3.2")]);

	const extensions = [
		derSeq([
			derOid("2.5.29.19"),
			derWrap(0x01, Buffer.from([0xff])),
			derOctetString(
				isCa ? derSeq([derWrap(0x01, Buffer.from([0xff]))]) : derSeq([]),
			),
		]),
	];
	if (dnsNames.length > 0 || ipAddresses.length > 0) {
		extensions.push(buildSanExtension(dnsNames, ipAddresses));
	}

	const tbsCert = derSeq([
		derExplicitTag(0, derInt(2)),
		derInt(serialBuf),
		ecdsaWithSha256Alg,
		derName(issuerCn),
		derSeq([derUtcTime(now), derUtcTime(expires)]),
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

export function isRfc1918Ipv4(ip) {
	if (/^10\./.test(ip)) return true;
	if (/^192\.168\./.test(ip)) return true;
	const m = ip.match(/^172\.(\d{1,3})\./);
	if (m) {
		const second = Number.parseInt(m[1], 10);
		return second >= 16 && second <= 31;
	}
	return false;
}

export function getActiveLanIpv4Addresses(netIfaces = os.networkInterfaces()) {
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

export function generateLocalClinicCa(commonName = "DENTE Clinic Local Root CA") {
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

export function issueLanLeafCertificate({
	caCertPem,
	caKeyPem,
	caCommonName = "DENTE Clinic Local Root CA",
	clinicHex = "clinic",
	lanIps,
	httpsPort = DEFAULT_LAN_HTTPS_PORT,
}) {
	const cleanHex =
		String(clinicHex || "clinic")
			.toLowerCase()
			.replace(/[^a-z0-9-]/g, "") || "clinic";
	const wildcardHost = `*.${cleanHex}.${CANONICAL_LAN_DNS_SUFFIX}`;
	const primaryHost = `server.${cleanHex}.${CANONICAL_LAN_DNS_SUFFIX}`;
	const ips = Array.from(new Set(["127.0.0.1", ...(lanIps || getActiveLanIpv4Addresses())]));
	const dnsNames = [wildcardHost, primaryHost, CANONICAL_LAN_MDNS_HOST, "localhost"];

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
	for (const ip of currentIps || []) {
		if (!prevSet.has(ip)) return true;
	}
	return false;
}

export function writeFileDurableSync(filePath, text, mode = 0o600) {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
	const fd = fs.openSync(tmpPath, "w", mode);
	try {
		fs.writeSync(fd, text, 0, "utf8");
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
	try {
		fs.chmodSync(tmpPath, mode);
	} catch (chmodErr) {
		if (process.platform !== "win32") {
			process.stderr.write(
				`[DENTE TLS] Warning: chmod failed on ${tmpPath}: ${chmodErr instanceof Error ? chmodErr.message : String(chmodErr)}\n`,
			);
		}
	}
	fs.renameSync(tmpPath, filePath);
}

function readOptionalJsonSync(filePath) {
	try {
		if (!fs.existsSync(filePath)) return null;
		const raw = fs.readFileSync(filePath, "utf8");
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch (err) {
		process.stderr.write(
			`[DENTE TLS] Failed to parse existing ${filePath}: ${err instanceof Error ? err.message : String(err)}\n`,
		);
		return null;
	}
}

/**
 * Ensures persistent Local Root CA and Auto-SAN Leaf TLS files exist in `<configDir>/lan-tls/`.
 * @param {{ configDir?: string, clinicHex?: string, httpsPort?: number | string, lanIps?: string[], caCommonName?: string }} [options]
 */
export function ensureClinicLanTlsFiles({
	configDir,
	clinicHex = "clinic",
	httpsPort = DEFAULT_LAN_HTTPS_PORT,
	lanIps,
	caCommonName = "DENTE Clinic Local Root CA",
} = {}) {
	if (!configDir || typeof configDir !== "string") {
		throw new Error("configDir is required for ensureClinicLanTlsFiles");
	}
	const rawPort = String(httpsPort).trim();
	const resolvedPort = /^\d+$/.test(rawPort) ? Number(rawPort) : Number.NaN;
	if (!Number.isInteger(resolvedPort) || resolvedPort < 1 || resolvedPort > 65535) {
		throw new Error(`Invalid httpsPort for LAN TLS: ${String(httpsPort)}`);
	}
	const tlsDir = path.join(path.resolve(configDir), "lan-tls");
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
		caFingerprintSha256 = computeCaFingerprintSha256(caCertPem);
	} else {
		const ca = generateLocalClinicCa(caCommonName);
		caCertPem = ca.caCertPem;
		caKeyPem = ca.caKeyPem;
		caFingerprintSha256 = ca.caFingerprintSha256;
		writeFileDurableSync(caCertPath, caCertPem, 0o644);
		writeFileDurableSync(caKeyPath, caKeyPem, 0o600);
		caCreated = true;
	}

	const cleanHex =
		String(clinicHex || "clinic")
			.toLowerCase()
			.replace(/[^a-z0-9-]/g, "") || "clinic";
	const activeIps = Array.from(new Set(["127.0.0.1", ...(lanIps || getActiveLanIpv4Addresses())]));
	const existingState = readOptionalJsonSync(tlsStatePath);

	const leafMissing = !fs.existsSync(leafCertPath) || !fs.existsSync(leafKeyPath);
	const sanChanged = !existingState || needsSanCertificateRefresh(existingState.ipAddresses, activeIps);
	const configChanged =
		!existingState ||
		existingState.clinicHex !== cleanHex ||
		Number(existingState.httpsPort) !== resolvedPort ||
		existingState.caFingerprintSha256 !== caFingerprintSha256;

	let leafRefreshed = false;
	let state = existingState;

	if (leafMissing || sanChanged || configChanged) {
		const leaf = issueLanLeafCertificate({
			caCertPem,
			caKeyPem,
			caCommonName,
			clinicHex: cleanHex,
			lanIps: activeIps,
			httpsPort: resolvedPort,
		});
		writeFileDurableSync(leafCertPath, leaf.certPem, 0o644);
		writeFileDurableSync(leafKeyPath, leaf.keyPem, 0o600);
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
		writeFileDurableSync(tlsStatePath, `${JSON.stringify(state, null, 2)}\n`, 0o644);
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
