import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, readFile } from "node:fs/promises";

const { name, publisher, version } = JSON.parse(await readFile("package.json", "utf8"));
const { RELEASE_MODE: mode, RELEASE_SHA256: expected, GITHUB_OUTPUT: output } = process.env;
const store = process.argv[2];
const id = `${publisher}.${name}`;
assert.ok(["github-release", "sync-stores", "verify-stores", "verify-access"].includes(mode));
assert.match(expected, /^[0-9a-f]{64}$/);
assert.match(version, /^\d+\.\d+\.\d+$/);

async function request(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(30_000) });
  assert.equal(response.status, 200, `${store} returned HTTP ${response.status} for ${id}.`);
  return response;
}

async function marketplace() {
  const response = await request("https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery", {
    method: "POST",
    headers: { Accept: "application/json;api-version=7.2-preview.1", "Content-Type": "application/json" },
    body: JSON.stringify({
      filters: [{ criteria: [{ filterType: 7, value: id }] }],
      flags: 131, // Include all versions, files and asset URLs.
    }),
  });
  const { extensions } = (await response.json()).results[0];
  assert.equal(extensions.length, 1, `Expected an existing listing for ${id}.`);
  const [entry] = extensions;
  assert.equal(entry.publisher.publisherName.toLowerCase(), publisher);
  assert.equal(entry.extensionName, name);
  const match = entry.versions.find((v) => v.version === version);
  if (!match) return missing(entry.versions[0].version);
  const file = match.files.find((f) => f.assetType === "Microsoft.VisualStudio.Services.VSIXPackage");
  assert.ok(file?.source, "Missing Marketplace VSIX.");
  return file.source;
}

async function openVSX() {
  const base = `https://open-vsx.org/api/${publisher}/${name}`;
  const latest = await (await request(`${base}/latest`)).json();
  assert.equal(latest.namespace, publisher);
  assert.equal(latest.name, name);
  if (!Object.hasOwn(latest.allVersions, version)) return missing(latest.version);
  const entry = latest.version === version ? latest : await (await request(`${base}/${version}`)).json();
  assert.equal(entry.namespace, publisher);
  assert.equal(entry.name, name);
  assert.equal(entry.version, version);
  assert.ok(entry.files?.download, "Missing Open VSX package.");
  return entry.files.download;
}

function missing(current) {
  assert.match(current, /^\d+\.\d+\.\d+$/);
  const parts = current.split(".").map(Number);
  const next = version.split(".").map(Number);
  const first = next.findIndex((n, i) => n !== parts[i]);
  assert.ok(first >= 0 && next[first] > parts[first], `Refusing to backfill ${version} over ${current}.`);
  assert.ok(mode === "github-release" || mode === "sync-stores", `${id} ${version} is missing on ${store}.`);
  console.log(`${store}: ready to publish ${id} ${version} (current ${current}).`);
}

// Test the actual GitHub identity without calling an upload endpoint or exposing the credential.
async function verifyAccess() {
  try {
    if (store === "marketplace") {
      const { getOIDCCredential } = await import("@vscode/vsce/out/oidc.js");
      assert.ok(await getOIDCCredential(publisher));
    } else {
      const { Registry, getTrustedPublishingToken } = await import("ovsx");
      assert.ok(await getTrustedPublishingToken(new Registry(), publisher, name, { trustedPublishing: true }));
    }
  } catch {
    throw new Error(`${store}: trusted publishing failed for ${id}. Check the owner, repo, release.yml and github-release environment.`);
  }
  console.log(`${store}: trusted publishing verified. No upload requested.`);
}

assert.ok(store === "marketplace" || store === "open-vsx");
const url = store === "marketplace" ? await marketplace() : await openVSX();
if (url) {
  assert.equal(new URL(url).protocol, "https:");
  const bytes = await (await request(url)).arrayBuffer();
  assert.equal(createHash("sha256").update(new Uint8Array(bytes)).digest("hex"), expected,
    `${store}: ${id} ${version} differs from the GitHub release. Never replace a published file.`);
  console.log(`${store}: ${id} ${version} already published and identical. No upload needed.`);
}
if (mode === "verify-access") await verifyAccess();
await appendFile(output, `publish=${!url}\n`);
