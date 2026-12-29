import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

function command(binary, args) {
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `${binary} failed; publication stopped (${result.error?.code ?? result.status}).`);
  return result.stdout.trim();
}

function required(name) {
  const value = process.env[name];
  assert.ok(value, `Missing ${name}.`);
  return value;
}

async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function identity(directory = ".", source = command("git", ["rev-parse", "HEAD"])) {
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  assert.match(manifest.name, /^[a-z0-9][a-z0-9-]*$/);
  assert.match(manifest.publisher, /^[\w-]+$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/);
  const repository = required("GITHUB_REPOSITORY");
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  assert.match(source, /^[a-f0-9]{40}$/);
  const files = (await readdir(directory)).filter((file) => file.endsWith(".vsix"));
  assert.equal(files.length, 1, "Expected exactly one VSIX.");
  const vsix = files[0];
  assert.match(vsix, /^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.vsix$/);
  return { repository, source, name: manifest.name, publisher: manifest.publisher,
    version: manifest.version, title: manifest.displayName, tag: `v${manifest.version}`,
    vsix, sha256: await digest(join(directory, vsix)) };
}

async function record() {
  const metadata = await identity();
  assert.equal(metadata.source, required("GITHUB_SHA"), "Checkout differs from the workflow source.");
  assert.ok(typeof metadata.title === "string" && !/[\r\n]/.test(metadata.title));
  await writeFile(`${metadata.vsix}.sha256`, `${metadata.sha256}  ${metadata.vsix}\n`);
  await writeFile("release-artifact.json", `${JSON.stringify(metadata, null, 2)}\n`);
  await appendFile(required("GITHUB_OUTPUT"), Object.entries(metadata).map(([key, value]) => `${key}=${value}\n`).join(""));
}

async function verifyCandidate() {
  const actual = await identity();
  const recorded = JSON.parse(await readFile("release-artifact.json", "utf8"));
  assert.deepEqual(recorded, actual, "Artifact metadata differs from the checked-out source or bytes.");
  assert.equal(await readFile(`${actual.vsix}.sha256`, "utf8"), `${actual.sha256}  ${actual.vsix}\n`);
  return actual;
}

async function verify() {
  const actual = await verifyCandidate();
  assert.equal(actual.source, required("RELEASE_SOURCE"));
  assert.equal(actual.sha256, required("RELEASE_SHA256"), "Artifact hash differs from the prepare job.");
  assert.equal(actual.vsix, required("RELEASE_VSIX"));
  return actual;
}

function api(path, args = []) {
  return JSON.parse(command("gh", ["api", path, ...args]));
}

function checkTag(metadata) {
  assert.equal(required("GH_REPO"), metadata.repository);
  // The matching-refs endpoint returns an empty array for a missing tag. Any
  // authentication, permission, network or API error fails closed in command().
  const refs = api(`repos/${metadata.repository}/git/matching-refs/tags/${metadata.tag}`);
  assert.ok(Array.isArray(refs));
  const ref = refs.find((entry) => entry.ref === `refs/tags/${metadata.tag}`);
  if (!ref) return false;
  let object = ref.object;
  for (let depth = 0; object.type === "tag" && depth < 8; depth++) {
    assert.match(object.sha, /^[a-f0-9]{40}$/);
    object = api(`repos/${metadata.repository}/git/tags/${object.sha}`).object;
  }
  assert.equal(object.type, "commit", "Tag does not resolve to a commit.");
  assert.equal(object.sha, metadata.source, "Existing tag points to another commit; never rewrite it.");
  return true;
}

function releases(repository) {
  const pages = api(`repos/${repository}/releases?per_page=100`, ["--paginate", "--slurp"]);
  assert.ok(Array.isArray(pages) && pages.every(Array.isArray));
  return pages.flat();
}

async function target() {
  const manifest = JSON.parse(await readFile("package.json", "utf8"));
  const repository = required("GITHUB_REPOSITORY");
  assert.equal(repository, required("GH_REPO"));
  assert.equal(manifest.repository.url, `https://github.com/${repository}.git`);
  const tag = `v${manifest.version}`;
  assert.match(tag, /^v\d+\.\d+\.\d+$/);
  if (process.env.RELEASE_TAG) assert.equal(process.env.RELEASE_TAG, tag, "Release tag and package version differ.");
  return { repository, tag };
}

// Use the last reviewed artifact for this exact commit instead of building a second package.
async function reuseCandidate(repository) {
  const source = required("GITHUB_SHA");
  const { name } = JSON.parse(await readFile("package.json", "utf8"));
  const label = `${name}-candidate`;
  const { artifacts } = api(`repos/${repository}/actions/artifacts?name=${label}&per_page=100`);
  const candidate = artifacts.find((item) => item.workflow_run?.head_sha === source && item.workflow_run.head_branch === "main");
  if (!candidate) return false;

  const run = api(`repos/${repository}/actions/runs/${candidate.workflow_run.id}`);
  assert.equal(run.path, ".github/workflows/release.yml");
  assert.equal(run.conclusion, "success");
  assert.equal(run.event, "workflow_dispatch");
  assert.equal(run.head_repository.full_name, repository);
  assert.equal(run.head_sha, source);
  assert.ok(!candidate.expired, "Run artifact-only again to replace the expired candidate.");
  command("gh", ["run", "download", String(run.id), "--repo", repository, "--name", label]);
  await verifyCandidate();
  console.log(`Verified the candidate from run ${run.id} for ${source}.`);
  return true;
}


async function plan() {
  const mode = required("RELEASE_MODE");
  assert.ok(["artifact-only", "github-release", "sync-stores", "verify-stores", "verify-access"].includes(mode));
  let build = true;
  if (mode !== "artifact-only") {
    const { repository, tag } = await target();
    const release = releases(repository).find((item) => item.tag_name === tag);
    if (release) {
      assert.ok(!release.draft && !release.prerelease, "Expected a published stable GitHub release.");
      console.log(`Reusing ${tag} from GitHub. No build or tag changes.`);
      build = false;
    } else {
      assert.equal(mode, "github-release", `No published release for ${tag}.`);
      checkTag({ repository, tag, source: required("GITHUB_SHA") });
      if (await reuseCandidate(repository)) {
        build = false;
        await appendFile(required("GITHUB_OUTPUT"), "reuse=true\n");
      }
    }
  }
  await appendFile(required("GITHUB_OUTPUT"), `build=${build}\n`);
}

// A later workflow fix may have changed main. Pin the download to the original release commit.
async function download() {
  const { repository, tag } = await target();
  const directory = await mkdtemp(join(process.env.RUNNER_TEMP || tmpdir(), "release-"));
  command("gh", ["release", "download", tag, "--repo", repository, "--dir", directory,
    "--pattern", "*.vsix", "--pattern", "*.vsix.sha256", "--pattern", "release-artifact.json"]);
  const metadata = JSON.parse(await readFile(join(directory, "release-artifact.json"), "utf8"));
  const actual = await identity(directory, metadata.source);
  assert.deepEqual(metadata, actual, "GitHub release metadata, manifest or package checksum differs.");
  assert.equal(checkTag(actual), true, "The original release tag is missing.");
  const comparison = api(`repos/${repository}/compare/${actual.source}...main`, ["--jq", "{base: .merge_base_commit.sha}"]);
  assert.equal(comparison.base, actual.source, "The release commit is not in main.");
  const vsix = join(directory, actual.vsix);
  assert.equal(await readFile(`${vsix}.sha256`, "utf8"), `${actual.sha256}  ${actual.vsix}\n`);
  command(process.execPath, ["scripts/inspect-vsix.mjs", vsix]);
  console.log(`Verified ${repository} ${tag} at ${actual.source}, SHA-256 ${actual.sha256}.`);
  await appendFile(required("GITHUB_OUTPUT"), `package=${vsix}\nsha256=${actual.sha256}\n`);
}


async function publishGitHub() {
  const metadata = await verify();
  required("GH_TOKEN");
  const hasTag = checkTag(metadata);
  if (releases(metadata.repository).some((release) => release.tag_name === metadata.tag)) {
    assert.ok(hasTag, "The published tag is missing.");
    console.log("Release already exists. The next step will verify its published package.");
    return;
  }
  if (!hasTag) {
    api(`repos/${metadata.repository}/git/refs`, ["--method", "POST", "-f", `ref=refs/tags/${metadata.tag}`, "-f", `sha=${metadata.source}`]);
  }
  assert.equal(checkTag(metadata), true);
  command("gh", ["release", "create", metadata.tag, metadata.vsix, `${metadata.vsix}.sha256`, "release-artifact.json",
    "--repo", metadata.repository, "--verify-tag", "--target", metadata.source,
    "--title", `${metadata.title} ${metadata.version}`, "--generate-notes"]);
}

switch (process.argv[2]) {
  case "record": await record(); break;
  case "verify": await verify(); break;
  case "plan": await plan(); break;
  case "download": await download(); break;
  case "publish-github": await publishGitHub(); break;
  default: throw new Error("Expected plan, record, verify, publish-github or download.");
}
