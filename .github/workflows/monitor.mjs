/*
 * Copyright © 2026 Metreeca srl
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Files a Task when an external dependency publishes a release outside a range an organisation package declares.
 *
 * Run it as `node monitor.mjs [--dry-run]`, with the `npm` CLI on the path and `GH_TOKEN` set to a token that can
 * read contents and write issues in every organisation repository. A dry run previews the Tasks without creating them.
 *
 * @module
 */


/** @typedef {{ shared: string[], pinned: string[] }} Settings */
/** @typedef {{ repo: string, path: string, name?: string, dependencies: Record<string, string> }} Manifest */
/** @typedef {{ dependency: string, range: string, repo: string, package: string }} Use */
/** @typedef {{ latest: string, accepted: Record<string, string[]>, repository?: string }} Release */
/** @typedef {{ repo: string, label: string, title: string, body: string, labels: string[] }} Task */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";


const Owner = "grafctory";
const Root = ".root";

const API = "https://api.github.com";
const LabelLimit = 50;


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

if ( process.argv[1] === fileURLToPath(import.meta.url) ) {
	await monitor(process.argv.includes("--dry-run"));
}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

/**
 * Tells whether a specifier is a range the monitor checks: a caret or tilde range over a version.
 *
 * @param {string} specifier
 *
 * @returns {boolean}
 */
export function isChecked(specifier) {
	return /^[\^~]\d+(\.\d+){0,2}(-[\w.]+)?$/.test(specifier);
}

/**
 * Computes the range an upgrade targets: `~N.m` for a tilde range, `^0.m` on major zero, `^N` otherwise.
 *
 * @param {string} range
 * @param {string} latest
 *
 * @returns {string}
 */
export function target(range, latest) {

	const [major, minor] = latest.split(".");

	return range.startsWith("~") ? `~${major}.${minor}`
		: major === "0" ? `^0.${minor}`
			: `^${major}`;

}

/**
 * Names the label tracking the upgrades of a dependency.
 *
 * @param {string} dependency
 *
 * @returns {string}
 *
 * @throws {Error} If the label would exceed the length GitHub accepts
 */
export function label(dependency) {

	const name = `dep:${dependency}`;

	if ( name.length > LabelLimit ) {
		throw new Error(`exceeded label length <${LabelLimit}> in <${name}>`);
	} else {
		return name;
	}

}

/**
 * Names the label of a package: its name without the scope and the `<repo>-` prefix.
 *
 * @param {string} repo
 * @param {string} name
 *
 * @returns {string}
 */
export function pkgLabel(repo, name) {

	const local = name.replace(/^@[^/]+\//, "");

	return `pkg:${local.startsWith(`${repo}-`) ? local.slice(repo.length+1) : local}`;

}

/**
 * Links the changelog of a dependency: the releases of its GitHub repository, or its npm page.
 *
 * @param {string} dependency
 * @param {string} [repository]
 *
 * @returns {string}
 */
export function changelog(dependency, repository) {

	const github = repository?.match(/(?:^|[/@])github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:[/#].*)?$/);

	return github ? `https://github.com/${github[1]}/${github[2]}/releases`
		: `https://www.npmjs.com/package/${dependency}`;

}


/**
 * Lists the checked uses of external dependencies that are not pinned.
 *
 * A dependency is external when no organisation manifest declares it as its package name.
 *
 * @param {Manifest[]} manifests
 * @param {Settings} settings
 *
 * @returns {Use[]}
 */
export function uses(manifests, { pinned }) {

	const skipped = new Set([...manifests.flatMap(({ name }) => name ? [name] : []), ...pinned]);

	return manifests.flatMap(({ repo, path, name, dependencies }) => Object.entries(dependencies)
		.filter(([dependency, range]) => !skipped.has(dependency) && isChecked(range))
		.map(([dependency, range]) => ({ dependency, range, repo, package: name ?? path }))
	);

}

/**
 * Lists the Tasks the registry state calls for, sorted by repository and dependency.
 *
 * Uses whose range accepts the latest release need none. The others yield one Task per dependency and repository:
 * the root one for a shared dependency, the declaring one otherwise.
 *
 * @param {Use[]} uses
 * @param {Record<string, Release>} releases
 * @param {Settings} settings
 *
 * @returns {Task[]}
 *
 * @throws {Error} If the registry state of a use is missing
 */
export function tasks(uses, releases, { shared }) {

	const outdated = uses.filter(use => !accepted(use, releases).includes(releases[use.dependency].latest));

	const groups = Object.groupBy(outdated, ({ dependency, repo }) =>
		`${shared.includes(dependency) ? Root : repo} ${dependency}`
	);

	return Object.entries(groups)
		.toSorted(([x], [y]) => x.localeCompare(y))
		.map(([key, group]) => task(key.split(" ")[0], group, releases[group[0].dependency]));

}

/**
 * Drops the Tasks whose label an open issue carries in their repository or in the root one.
 *
 * @param {Task[]} tasks
 * @param {Record<string, string[]>} tracked The labels of the open issues of each repository
 *
 * @returns {Task[]}
 */
export function pending(tasks, tracked) {
	return tasks.filter(({ repo, label }) => ![repo, Root].some(scope => tracked[scope]?.includes(label)));
}


////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

async function monitor(dryRun) {

	const settings = JSON.parse(await readFile(new URL("monitor.json", import.meta.url), "utf8"));

	const repos = (await pages(`/orgs/${Owner}/repos?type=all`)).filter(({ archived }) => !archived);
	const found = uses((await Promise.all(repos.map(manifests))).flat(), settings);
	const releases = await collect([...new Set(found.map(({ dependency }) => dependency))], release(found));
	const due = tasks(found, releases, settings);
	const tracked = await collect([...new Set([Root, ...due.map(({ repo }) => repo)])], openLabels);

	// one at a time, as GitHub throttles bursts of content creation

	await pending(due, tracked).reduce(async (previous, task) => {

		await previous;

		console.log(dryRun
			? `would create <${task.title}> in <${task.repo}>`
			: `created <${await create(task)}>`
		);

	}, Promise.resolve());

}


function accepted({ dependency, range }, releases) {

	const versions = releases[dependency]?.accepted[range];

	if ( !versions ) {
		throw new Error(`missing registry state of <${dependency}@${range}>`);
	} else {
		return versions;
	}

}

function task(repo, group, { latest, repository }) {

	const [{ dependency }] = group;
	const usages = group.toSorted((x, y) => x.repo.localeCompare(y.repo) || x.package.localeCompare(y.package));
	const range = target((usages.find(({ range }) => range.startsWith("^")) ?? usages[0]).range, latest);

	return {

		repo,
		label: label(dependency),

		title: `Upgrade the \`${dependency}\` dependency to \`${range}\``,

		body: [
			"**goal**",
			"",
			`Keep the packages below on the current release of \`${dependency}\`,`
			+" which their declared ranges no longer accept.",
			"",
			"**scope**",
			"",
			...usages.map(use => `- Raise \`${use.package}\`${repo === Root ? ` in \`${use.repo}\`` : ""}`
				+` from \`${use.range}\` to \`${range}\`, as \`${latest}\` is out of range`
			),
			`- Review the [release notes](${changelog(dependency, repository)}) up to \`${latest}\``
			+" against the calls the packages make",
			"",
			"**acceptance criteria**",
			"",
			"- [ ] `npm run build` and `npm run check` pass"
		].join("\n"),

		labels: [...new Set([label(dependency), ...usages.map(use => pkgLabel(use.repo, use.package))])]

	};

}


async function manifests({ name: repo, default_branch: branch }) {

	const { tree, truncated } = await github(`/repos/${Owner}/${repo}/git/trees/${branch}?recursive=1`);
	const paths = tree.map(({ path }) => path);

	if ( truncated ) {

		throw new Error(`exceeded tree size of <${repo}>`);

	} else if ( paths.includes("package.json") ) {

		const root = await read("package.json");
		const members = paths.filter(path => workspaces(repo, root).some(pattern => pattern.test(path))).toSorted();

		return [manifest("package.json", root), ...await Promise.all(members.map(async path =>
			manifest(path, await read(path))
		))];

	} else {

		return [];

	}

	function read(path) {
		return github(`/repos/${Owner}/${repo}/contents/${path}?ref=${branch}`, {
			headers: { accept: "application/vnd.github.raw+json" }
		});
	}

	function manifest(path, { name, dependencies, devDependencies, peerDependencies, optionalDependencies }) {
		return {
			repo,
			path,
			...(name ? { name } : {}),
			dependencies: { ...optionalDependencies, ...peerDependencies, ...dependencies, ...devDependencies }
		};
	}

}

function workspaces(repo, { workspaces = [] }) {
	return workspaces.map(pattern => {

		if ( !/^[\w.-]+(\/([\w.-]+|\*))*$/.test(pattern) ) {
			throw new Error(`unsupported workspace pattern <${pattern}> in <${repo}>`);
		}

		return new RegExp(`^${pattern.replaceAll(".", "\\.").replaceAll("*", "[^/]+")}/package\\.json$`);

	});
}


function release(found) {
	return async dependency => {

		const { "dist-tags": { latest }, repository } = await npm(dependency);
		const url = typeof repository === "string" ? repository : repository?.url;
		const ranges = [...new Set(found.filter(use => use.dependency === dependency).map(({ range }) => range))];

		return {
			latest,
			accepted: await collect(ranges, range => versions(dependency, range)),
			...(url ? { repository: url } : {})
		};

	};
}

async function versions(dependency, range) {
	try {

		const matching = await npm(`${dependency}@${range}`, "version");

		return Array.isArray(matching) ? matching : [matching];

	} catch ( error ) {

		// npm fails with E404 when no published version satisfies the range

		if ( /\bE404\b/.test(error.message) ) {
			return [];
		} else {
			throw error;
		}

	}
}

async function npm(...args) {

	const { stdout } = await promisify(execFile)("npm", ["view", ...args, "--json"], { maxBuffer: 64*1024*1024 });

	return JSON.parse(stdout);

}


async function openLabels(repo) {
	return (await pages(`/repos/${Owner}/${repo}/issues?state=open`)).flatMap(({ labels }) =>
		labels.map(({ name }) => name)
	);
}

async function create({ repo, label, title, body, labels }) {

	// the dependency label is created where missing, package labels are applied only where already defined

	const defined = (await pages(`/repos/${Owner}/${repo}/labels`)).map(({ name }) => name);
	const dependency = label.slice("dep:".length);

	await (defined.includes(label) ? Promise.resolve() : github(`/repos/${Owner}/${repo}/labels`, {
		method: "POST",
		body: JSON.stringify({ name: label, color: "ededed", description: `Upgrades of the ${dependency} dependency` })
	}));

	const { html_url } = await github(`/repos/${Owner}/${repo}/issues`, {
		method: "POST",
		body: JSON.stringify({
			title, body, type: "Task", labels: labels.filter(name => name === label || defined.includes(name))
		})
	});

	return html_url;

}


async function collect(keys, value) {
	return Object.fromEntries(await Promise.all(keys.map(async key => [key, await value(key)])));
}

async function github(path, init = {}) {
	return (await request(`${API}${path}`, init)).json();
}

async function pages(path, url = `${API}${path}${path.includes("?") ? "&" : "?"}per_page=100`) {

	const response = await request(url);
	const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1];

	return [...await response.json(), ...next ? await pages(path, next) : []];

}

async function request(url, init = {}) {

	const response = await fetch(url, {
		...init,
		headers: {
			"accept": "application/vnd.github+json",
			"authorization": `Bearer ${process.env.GH_TOKEN}`,
			"x-github-api-version": "2022-11-28",
			...init.headers
		}
	});

	if ( !response.ok ) {
		throw new Error(`unexpected <${response.status}> response to <${init.method ?? "GET"} ${url}>`);
	} else {
		return response;
	}

}
