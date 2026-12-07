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

const crypto = require("node:crypto");
const os = require("node:os");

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
		? numOrBuf
		: Buffer.from(numOrBuf.toString(16).padStart(2, "0"), "hex");
	if (buf.length === 0) buf = Buffer.from([0]);
	if ((buf[0] & 0x80) !== 0) {
		buf = Buffer.concat([Buffer.from([0x00]), buf]);
	}
	return derWrap(0x02, buf);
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
		// dNSName [2] IMPLICIT IA5String
		generalNames.push(derWrap(0x82, Buffer.from(dns, "ascii")));
	}
	for (const ip of ipAddresses) {
		const octets = ip.split(".").map((n) => Number.parseInt(n, 10) & 0xff);
		if (octets.length === 4) {
			// iPAddress [7] IMPLICIT OCTET STRING
			generalNames.push(derWrap(0x87, Buffer.from(octets)));
		}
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
	const b64 = String(pem || "")
		.replace(/-----BEGIN [^-]+-----/g, "")
		.replace(/-----END [^-]+-----/g, "")
		.replace(/\s+/g, "");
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
	const serialBuf = crypto.randomBytes(12);
	serialBuf[0] &= 0x7f;
	const now = new Date(Date.now() - 60_000);
	const expires = new Date(now.getTime() + validDays * 24 * 60 * 60 * 1000);
	const ecdsaWithSha256Alg = derSeq([derOid("1.2.840.10045.4.3.2")]); // ecdsa-with-SHA256

	const extensions = [
		derSeq([
			derOid("2.5.29.19"), // basicConstraints
			derWrap(0x01, Buffer.from([0xff])), // critical: TRUE
			derOctetString(
				isCa ? derSeq([derWrap(0x01, Buffer.from([0xff]))]) : derSeq([]),
			),
		]),
	];
	if (dnsNames.length > 0 || ipAddresses.length > 0) {
		extensions.push(buildSanExtension(dnsNames, ipAddresses));
	}

	const tbsCert = derSeq([
		derExplicitTag(0, derInt(2)), // v3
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
	for (const ip of currentIps || []) {
		if (!prevSet.has(ip)) return true;
	}
	return false;
}

module.exports = {
	isRfc1918Ipv4,
	getActiveLanIpv4Addresses,
	computeCaFingerprintSha256,
	generateLocalClinicCa,
	issueLanLeafCertificate,
	needsSanCertificateRefresh,
};
