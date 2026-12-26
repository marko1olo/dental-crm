import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBSITE_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(WEBSITE_ROOT, "..", "..");
const SHOWCASE_SRC_DIR = path.join(REPO_ROOT, "docs", "screenshots", "showcase");
const SHOWCASE_OUT_DIR = path.join(WEBSITE_ROOT, "public", "showcase");
const OG_OUT_PATH = path.join(WEBSITE_ROOT, "public", "og-preview.png");

const TARGET_WIDTH = 1280;
const TARGET_HEIGHT = 800;
const MAX_WEBP_BYTES = 148 * 1024;

const SHOWCASE_ASSETS = [
	{ src: "chairside-odontogram.png", out: "chairside-odontogram.webp" },
	{ src: "chairside-odontogram-dark.png", out: "chairside-odontogram-dark.webp" },
	{ src: "cbct-mpr-studio.png", out: "cbct-mpr-studio.webp" },
	{ src: "cbct-panoramic.png", out: "cbct-panoramic.webp" },
	{ src: "treatment-plans.png", out: "treatment-plans.webp" },
	{ src: "cashbox-checkout.png", out: "cashbox-checkout.webp" },
	{ src: "schedule-grid.png", out: "schedule-grid.webp" },
	{ src: "patient-portal-dark.png", out: "patient-portal-dark.webp" },
];

async function encodeShowcaseWebp(srcPath, outPath) {
	const qualities = [82, 76, 70, 64, 58];
	let finalBuffer = null;
	let usedQuality = qualities[0];

	for (const quality of qualities) {
		const buf = await sharp(srcPath)
			.resize(TARGET_WIDTH, TARGET_HEIGHT, {
				fit: "cover",
				position: "north",
				kernel: sharp.kernel.lanczos3,
			})
			.webp({ quality, effort: 6, smartSubsample: true })
			.toBuffer();
		finalBuffer = buf;
		usedQuality = quality;
		if (buf.byteLength <= MAX_WEBP_BYTES) {
			break;
		}
	}

	if (!finalBuffer) {
		throw new Error(`Не удалось сжать ${srcPath}`);
	}
	if (finalBuffer.byteLength > MAX_WEBP_BYTES) {
		throw new Error(
			`${path.basename(outPath)} превысил бюджет ${MAX_WEBP_BYTES} байт (${finalBuffer.byteLength} байт)`,
		);
	}
	fs.writeFileSync(outPath, finalBuffer);
	return { bytes: finalBuffer.byteLength, quality: usedQuality };
}

async function makeRoundedFrameBuffer(srcPath, width, height, radius, borderColor) {
	const resized = await sharp(srcPath)
		.resize(width, height, { fit: "cover", position: "north", kernel: sharp.kernel.lanczos3 })
		.png()
		.toBuffer();

	const maskSvg = Buffer.from(
		`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" ry="${radius}" fill="#ffffff"/></svg>`,
	);

	const borderSvg = Buffer.from(
		`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="${radius}" ry="${radius}" fill="none" stroke="${borderColor}" stroke-width="2"/></svg>`,
	);

	return sharp(resized)
		.composite([
			{ input: maskSvg, blend: "dest-in" },
			{ input: borderSvg, blend: "over" },
		])
		.png()
		.toBuffer();
}

async function generateOgPreviewPng() {
	const bgSvg = Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#071214"/>
      <stop offset="55%" stop-color="#0b1d20"/>
      <stop offset="100%" stop-color="#092120"/>
    </linearGradient>
    <radialGradient id="glow" cx="76%" cy="30%" r="52%">
      <stop offset="0%" stop-color="#0d9488" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#0d9488" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="28" y="28" width="1144" height="574" rx="24" fill="none" stroke="#1c3837" stroke-width="1.5"/>

  <g transform="translate(64, 68)">
    <rect width="58" height="58" rx="15" fill="#0d9488"/>
    <text x="29" y="40" text-anchor="middle" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="33" font-weight="800">D</text>
    <text x="76" y="34" fill="#f0fdfa" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="800">DENTE CRM</text>
    <text x="76" y="54" fill="#89aba5" font-family="Segoe UI, Arial, sans-serif" font-size="16" font-weight="600">dentecrm.ru</text>
  </g>

  <text x="64" y="206" fill="#ffffff" font-family="Segoe UI, Arial, sans-serif" font-size="44" font-weight="800">Стоматологическая CRM:</text>
  <text x="64" y="258" fill="#5eead4" font-family="Segoe UI, Arial, sans-serif" font-size="42" font-weight="700">карта, КЛКТ и касса</text>
  <text x="64" y="310" fill="#5eead4" font-family="Segoe UI, Arial, sans-serif" font-size="42" font-weight="700">без доплат за модули</text>

  <text x="64" y="366" fill="#c3d8d4" font-family="Segoe UI, Arial, sans-serif" font-size="20">Норма уже в карте. Работает без интернета.</text>
  <text x="64" y="396" fill="#9fbdb8" font-family="Segoe UI, Arial, sans-serif" font-size="18">От 1 кресла до сети · 2.5D-формула · 3D КЛКТ</text>

  <g transform="translate(64, 456)" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700">
    <rect x="0" y="0" width="180" height="48" rx="12" fill="#0d9488"/>
    <text x="90" y="30" fill="#ffffff" text-anchor="middle">Старт 0 ₽</text>

    <rect x="196" y="0" width="234" height="48" rx="12" fill="#10292c" stroke="#245353" stroke-width="1.5"/>
    <text x="313" y="30" fill="#ccfbf1" text-anchor="middle">Демо без звонка</text>
  </g>

  <text x="64" y="556" fill="#7c9f99" font-family="Segoe UI, Arial, sans-serif" font-size="15.5" font-weight="600">Серверы в РФ · 152-ФЗ · Переезд с IDENT, DentalPRO, 1С и Excel</text>
</svg>`);

	const mainCard = await makeRoundedFrameBuffer(
		path.join(SHOWCASE_SRC_DIR, "chairside-odontogram-dark.png"),
		492,
		308,
		14,
		"#295855",
	);
	const cbctInset = await makeRoundedFrameBuffer(
		path.join(SHOWCASE_SRC_DIR, "cbct-mpr-studio.png"),
		342,
		214,
		12,
		"#0d9488",
	);

	const captionSvg = Buffer.from(`
<svg xmlns="http://www.w3.org/2000/svg" width="520" height="40" viewBox="0 0 520 40">
  <rect x="0" y="0" width="224" height="32" rx="8" fill="#0c2426" stroke="#224c4a" stroke-width="1"/>
  <text x="112" y="21" text-anchor="middle" fill="#99f6e4" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600">Живой интерфейс программы</text>
</svg>`);

	const ogBuffer = await sharp(bgSvg)
		.composite([
			{ input: captionSvg, left: 650, top: 64 },
			{ input: mainCard, left: 650, top: 108 },
			{ input: cbctInset, left: 796, top: 356 },
		])
		.png({ compressionLevel: 9, palette: true, quality: 88 })
		.toBuffer();

	fs.writeFileSync(OG_OUT_PATH, ogBuffer);
	return { bytes: ogBuffer.byteLength };
}

async function main() {
	fs.mkdirSync(SHOWCASE_OUT_DIR, { recursive: true });

	for (const asset of SHOWCASE_ASSETS) {
		const srcPath = path.join(SHOWCASE_SRC_DIR, asset.src);
		const outPath = path.join(SHOWCASE_OUT_DIR, asset.out);
		if (!fs.existsSync(srcPath)) {
			throw new Error(`Исходный скриншот не найден: ${srcPath}`);
		}
		const res = await encodeShowcaseWebp(srcPath, outPath);
		process.stdout.write(
			`[website-media] ${asset.out}: ${(res.bytes / 1024).toFixed(1)} KB (q=${res.quality})\n`,
		);
	}

	const ogRes = await generateOgPreviewPng();
	const ogMeta = await sharp(OG_OUT_PATH).metadata();
	process.stdout.write(
		`[website-media] og-preview.png: ${ogMeta.width}x${ogMeta.height}, ${(ogRes.bytes / 1024).toFixed(1)} KB\n`,
	);
	if (ogMeta.width !== 1200 || ogMeta.height !== 630) {
		throw new Error(`Неверные размеры og-preview.png: ${ogMeta.width}x${ogMeta.height}`);
	}
}

main().catch((err) => {
	process.stderr.write(`[website-media] Failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	process.exitCode = 1;
});
