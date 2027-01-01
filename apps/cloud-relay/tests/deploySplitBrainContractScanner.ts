import { readFile } from "node:fs/promises";
import path from "node:path";

export interface DeployManifestContractReport {
	readonly legacyReferences: readonly string[];
	readonly cloudCompose: string;
	readonly cloudComposeBlock: string;
	readonly cloudCaddyfile: string;
	readonly telegramCaddyfile: string;
	readonly telegramCompose: string;
	readonly legacyDeploySh: string;
	readonly rfControlComposeBlock: string;
	readonly rfWebsiteComposeBlock: string;
	readonly rfCpBackupComposeBlock: string;
	readonly rfProdCompose: string;
	readonly rfControlCompose: string;
	readonly sealedCompose: string;
	readonly rfCaddyfile: string;
	readonly rfWebsiteCaddyfile: string;
	readonly rfCpPgDumpScript: string;
	readonly rfAlertsYml: string;
	readonly relayDockerfile: string;
	readonly coreDnsCorefile: string;
	readonly coreDnsZonefile: string;
	readonly pgWalgDockerfile: string;
}

export function extractComposeServiceBlock(composeYaml: string, serviceName: string): string {
	const lines = composeYaml.split(/\r?\n/);
	const headerPattern = new RegExp(`^  ${serviceName}:\\s*$`);
	const startIdx = lines.findIndex((line) => headerPattern.test(line));
	if (startIdx === -1) {
		throw new Error(`Service '${serviceName}' must exist in docker-compose`);
	}
	const block: string[] = [];
	for (let i = startIdx; i < lines.length; i++) {
		const line = lines[i] ?? "";
		if (i > startIdx && (/^  [a-zA-Z0-9_-]+:\s*$/.test(line) || /^[a-zA-Z0-9_-]+:\s*$/.test(line))) {
			break;
		}
		block.push(line);
	}
	return block.join("\n");
}

export async function inspectDeploySplitBrainContract(
	repoRoot: string,
): Promise<DeployManifestContractReport> {
	const composeFiles = [
		"deploy/docker-compose.prod.yml",
		"deploy/rf-prod/docker-compose.prod.yml",
		"deploy/rf-prod/docker-compose.control-plane.yml",
	];
	const legacyReferences: string[] = [];
	for (const relPath of composeFiles) {
		const content = await readFile(path.join(repoRoot, relPath), "utf8");
		if (/services\/cloud-relay/.test(content)) {
			legacyReferences.push(relPath);
		}
	}

	const [
		cloudCompose,
		cloudCaddyfile,
		telegramCaddyfile,
		telegramCompose,
		legacyDeploySh,
		rfProdCompose,
		rfControlCompose,
		sealedCompose,
		rfCaddyfile,
		rfWebsiteCaddyfile,
		rfCpPgDumpScript,
		rfAlertsYml,
		relayDockerfile,
		coreDnsCorefile,
		coreDnsZonefile,
		pgWalgDockerfile,
	] = await Promise.all([
		readFile(path.join(repoRoot, "deploy/docker-compose.prod.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/Caddyfile"), "utf8"),
		readFile(path.join(repoRoot, "deploy/Caddyfile.telegram-bot"), "utf8"),
		readFile(path.join(repoRoot, "deploy/docker-compose.telegram-bot.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/deploy.sh"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/docker-compose.prod.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/docker-compose.control-plane.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/sealed-vps/docker-compose.yml"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/Caddyfile"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/caddy/Caddyfile.website"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/backup/control-plane-pgdump.sh"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/monitoring/alerts.yml"), "utf8"),
		readFile(path.join(repoRoot, "apps/cloud-relay/Dockerfile"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/coredns/Corefile"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/coredns/db.lan.dentecrm.ru"), "utf8"),
		readFile(path.join(repoRoot, "deploy/rf-prod/postgres/Dockerfile.pg18-walg"), "utf8"),
	]);

	return {
		legacyReferences,
		cloudCompose,
		cloudComposeBlock: extractComposeServiceBlock(cloudCompose, "cloud-relay"),
		cloudCaddyfile,
		telegramCaddyfile,
		telegramCompose,
		legacyDeploySh,
		rfControlComposeBlock: extractComposeServiceBlock(rfControlCompose, "cloud-relay"),
		rfWebsiteComposeBlock: extractComposeServiceBlock(rfControlCompose, "dente-website"),
		rfCpBackupComposeBlock: extractComposeServiceBlock(rfControlCompose, "pg18-control-plane-backup"),
		rfProdCompose,
		rfControlCompose,
		sealedCompose,
		rfCaddyfile,
		rfWebsiteCaddyfile,
		rfCpPgDumpScript,
		rfAlertsYml,
		relayDockerfile,
		coreDnsCorefile,
		coreDnsZonefile,
		pgWalgDockerfile,
	};
}
