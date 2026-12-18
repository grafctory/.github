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

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { changelog, isChecked, label, pending, pkgLabel, target, tasks, uses } from "./monitor.mjs";


const settings = { shared: ["typescript"], pinned: ["@types/node"] };


describe("isChecked()", () => {

	it("should accept caret and tilde ranges", async () => {
		assert.equal(isChecked("^1.2.3"), true);
		assert.equal(isChecked("^0.4.0"), true);
		assert.equal(isChecked("~7.77.0"), true);
	});

	it("should accept ranges over partial and prerelease versions", async () => {
		assert.equal(isChecked("^5"), true);
		assert.equal(isChecked("~1.2"), true);
		assert.equal(isChecked("^1.0.0-beta.1"), true);
	});

	it("should skip every other specifier", async () => {
		assert.equal(isChecked("1.2.3"), false);
		assert.equal(isChecked("*"), false);
		assert.equal(isChecked("latest"), false);
		assert.equal(isChecked("file:../core"), false);
		assert.equal(isChecked("github:owner/repo"), false);
		assert.equal(isChecked(">=1.0.0"), false);
		assert.equal(isChecked("^1.0.0 || ^2.0.0"), false);
	});

});

describe("target()", () => {

	it("should target the latest major of a caret range", async () => {
		assert.equal(target("^4.1.3", "5.1.1"), "^5");
	});

	it("should target the latest minor of a caret range on major zero", async () => {
		assert.equal(target("^0.3.0", "0.4.2"), "^0.4");
	});

	it("should target the latest minor of a tilde range", async () => {
		assert.equal(target("~7.71.0", "7.77.0"), "~7.77");
		assert.equal(target("~0.3.0", "0.4.2"), "~0.4");
	});

});

describe("label()", () => {

	it("should name the dependency label", async () => {
		assert.equal(label("@google/genai"), "dep:@google/genai");
	});

	it("should accept a label at the GitHub limit", async () => {
		assert.equal(label(`@scope/${"x".repeat(39)}`).length, 50);
	});

	it("should fail on a label over the GitHub limit", async () => {
		assert.throws(() => label(`@scope/${"x".repeat(40)}`), Error);
	});

});

describe("pkgLabel()", () => {

	it("should strip the scope and the repository prefix", async () => {
		assert.equal(pkgLabel("llms", "@grafctory/llms-google"), "pkg:google");
	});

	it("should strip the repository prefix of an unscoped name", async () => {
		assert.equal(pkgLabel("llms", "llms-google"), "pkg:google");
	});

	it("should keep a name without the repository prefix", async () => {
		assert.equal(pkgLabel("keep", "@grafctory/sparql"), "pkg:sparql");
	});

});

describe("changelog()", () => {

	it("should link the releases of a GitHub repository", async () => {
		assert.equal(
			changelog("peggy", "git+https://github.com/peggyjs/peggy.git"),
			"https://github.com/peggyjs/peggy/releases"
		);
	});

	it("should link the releases of a GitHub repository named by an SSH or monorepo URL", async () => {
		assert.equal(
			changelog("peggy", "git+ssh://git@github.com/peggyjs/peggy.git"),
			"https://github.com/peggyjs/peggy/releases"
		);
		assert.equal(
			changelog("vitest", "https://github.com/vitest-dev/vitest/tree/HEAD/packages/vitest"),
			"https://github.com/vitest-dev/vitest/releases"
		);
	});

	it("should link the npm page otherwise", async () => {
		assert.equal(changelog("@google/genai"), "https://www.npmjs.com/package/@google/genai");
		assert.equal(changelog("lib", "https://gitlab.com/owner/lib"), "https://www.npmjs.com/package/lib");
		assert.equal(changelog("lib", "https://notgithub.com/owner/lib"), "https://www.npmjs.com/package/lib");
	});

});

describe("uses()", () => {

	const manifests = [
		{
			repo: "core", path: "package.json", name: "@grafctory/core",
			dependencies: { "peggy": "^4.1.3", "@types/node": "^22.20.8" }
		},
		{
			repo: "llms", path: "packages/google/package.json", name: "@grafctory/llms-google",
			dependencies: { "@grafctory/core": "^0.9.0", "@google/genai": "~3.8.0", "local": "file:../local" }
		},
		{
			repo: "llms", path: "package.json",
			dependencies: { "typescript": "^5.9.0" }
		}
	];

	const dependencies = uses(manifests, settings).map(({ dependency }) => dependency);

	it("should drop organisation packages", async () => {
		assert.equal(dependencies.includes("@grafctory/core"), false);
	});

	it("should drop pinned dependencies", async () => {
		assert.equal(dependencies.includes("@types/node"), false);
	});

	it("should drop unchecked specifiers", async () => {
		assert.equal(dependencies.includes("local"), false);
	});

	it("should keep third-party dependencies with their declaring packages", async () => {
		assert.deepEqual(uses(manifests, settings), [
			{ dependency: "peggy", range: "^4.1.3", repo: "core", package: "@grafctory/core" },
			{ dependency: "@google/genai", range: "~3.8.0", repo: "llms", package: "@grafctory/llms-google" },
			{ dependency: "typescript", range: "^5.9.0", repo: "llms", package: "package.json" }
		]);
	});

});

describe("tasks()", () => {

	const use = (dependency, range, repo, pkg = `@grafctory/${repo}`) => ({ dependency, range, repo, package: pkg });

	describe("detection", () => {

		it("should flag a new major against a caret range", async () => {
			assert.deepEqual(tasks(
				[use("peggy", "^4.1.3", "qest")],
				{ "peggy": { latest: "5.1.1", accepted: { "^4.1.3": ["4.1.3", "4.2.0"] } } },
				settings
			).map(({ repo, title }) => [repo, title]), [["qest", "Upgrade the `peggy` dependency to `^5`"]]);
		});

		it("should flag a new minor against a caret range on major zero", async () => {
			assert.deepEqual(tasks(
				[use("lib", "^0.3.0", "gear")],
				{ "lib": { latest: "0.4.0", accepted: { "^0.3.0": ["0.3.0", "0.3.5"] } } },
				settings
			).map(({ title }) => title), ["Upgrade the `lib` dependency to `^0.4`"]);
		});

		it("should flag a new minor against a tilde range", async () => {
			assert.deepEqual(tasks(
				[use("openai", "~7.71.0", "llms", "@grafctory/llms-openai")],
				{ "openai": { latest: "7.77.0", accepted: { "~7.71.0": ["7.71.0", "7.71.4"] } } },
				settings
			).map(({ title }) => title), ["Upgrade the `openai` dependency to `~7.77`"]);
		});

		it("should drop a release the declared range accepts", async () => {
			assert.deepEqual(tasks(
				[use("lib", "^1.0.0", "gear")],
				{ "lib": { latest: "1.4.0", accepted: { "^1.0.0": ["1.0.0", "1.4.0"] } } },
				settings
			), []);
		});

		it("should drop only the uses whose range accepts the release", async () => {

			const [{ body }] = tasks(
				[use("lib", "^2.0.0", "tile", "@grafctory/tile-a"), use("lib", "^1.0.0", "tile", "@grafctory/tile-b")],
				{ "lib": { latest: "2.0.0", accepted: { "^2.0.0": ["2.0.0"], "^1.0.0": ["1.0.0"] } } },
				settings
			);

			assert.doesNotMatch(body, /tile-a/);
			assert.match(body, /tile-b/);

		});

		it("should fail on a missing registry state of a dependency", async () => {
			assert.throws(() => tasks([use("lib", "^1.0.0", "tile")], {}, settings), Error);
		});

		it("should fail on a missing registry state of a range", async () => {
			assert.throws(() => tasks(
				[use("lib", "^1.0.0", "tile")],
				{ "lib": { latest: "2.0.0", accepted: {} } },
				settings
			), Error);
		});

	});

	describe("grouping", () => {

		it("should group the packages of one repository into one task", async () => {

			const found = tasks(
				[use("lib", "^1.0.0", "tile", "@grafctory/tile-b"), use("lib", "^1.2.0", "tile", "@grafctory/tile-a")],
				{ "lib": { latest: "2.0.0", accepted: { "^1.0.0": ["1.0.0", "1.2.0"], "^1.2.0": ["1.2.0"] } } },
				settings
			);

			assert.equal(found.length, 1);
			assert.match(found[0].body, /tile-a[^]*tile-b/);

		});

		it("should keep the repositories of a non-shared dependency apart", async () => {
			assert.deepEqual(tasks(
				[use("lib", "^1.0.0", "tile"), use("lib", "^1.0.0", "clay")],
				{ "lib": { latest: "2.0.0", accepted: { "^1.0.0": ["1.0.0"] } } },
				settings
			).map(({ repo }) => repo), ["clay", "tile"]);
		});

		it("should route a shared dependency to the root repository in one task", async () => {

			const found = tasks(
				[use("typescript", "^5.9.0", "tile"), use("typescript", "^5.9.0", "clay")],
				{ "typescript": { latest: "7.0.0", accepted: { "^5.9.0": ["5.9.0", "5.9.3"] } } },
				settings
			);

			assert.deepEqual(found.map(({ repo }) => repo), [".root"]);
			assert.match(found[0].body, /`clay`[^]*`tile`/);

		});

		it("should prefer the caret target over the tilde one", async () => {
			assert.deepEqual(tasks(
				[use("lib", "~1.2.0", "tile", "@grafctory/tile-a"), use("lib", "^1.2.0", "tile", "@grafctory/tile-b")],
				{ "lib": { latest: "2.0.0", accepted: { "~1.2.0": ["1.2.0"], "^1.2.0": ["1.2.0"] } } },
				settings
			).map(({ title }) => title), ["Upgrade the `lib` dependency to `^2`"]);
		});

		it("should sort the tasks by repository and dependency", async () => {
			assert.deepEqual(tasks(
				[use("zod", "^3.0.0", "tile"), use("lib", "^1.0.0", "tile"), use("lib", "^1.0.0", "clay")],
				{
					"zod": { latest: "4.0.0", accepted: { "^3.0.0": ["3.0.0"] } },
					"lib": { latest: "2.0.0", accepted: { "^1.0.0": ["1.0.0"] } }
				},
				settings
			).map(({ repo, label }) => [repo, label]), [["clay", "dep:lib"], ["tile", "dep:lib"], ["tile", "dep:zod"]]);
		});

	});

	describe("composition", () => {

		const [task] = tasks(
			[
				use("openai", "~7.71.0", "llms", "@grafctory/llms-openai"),
				use("openai", "~7.71.0", "llms", "@grafctory/llms-proxy")
			],
			{
				"openai": {
					latest: "7.77.0", accepted: { "~7.71.0": ["7.71.0"] },
					repository: "https://github.com/openai/openai-node"
				}
			},
			settings
		);

		it("should state the version jump of each package", async () => {
			assert.match(task.body, /`@grafctory\/llms-openai`.*`~7\.71\.0`.*`7\.77\.0`/);
			assert.match(task.body, /`@grafctory\/llms-proxy`.*`~7\.71\.0`.*`7\.77\.0`/);
		});

		it("should link the changelog", async () => {
			assert.match(task.body, /https:\/\/github\.com\/openai\/openai-node\/releases/);
		});

		it("should carry the dependency label and the package labels", async () => {
			assert.equal(task.label, "dep:openai");
			assert.deepEqual(task.labels, ["dep:openai", "pkg:openai", "pkg:proxy"]);
		});

	});

});

describe("pending()", () => {

	const task = { repo: "qest", label: "dep:peggy" };

	it("should drop a task tracked in its target repository", async () => {
		assert.deepEqual(pending([task], { "qest": ["dep:peggy"] }), []);
	});

	it("should drop a task tracked in the root repository", async () => {
		assert.deepEqual(pending([task], { ".root": ["dep:peggy"] }), []);
	});

	it("should keep a task tracked nowhere", async () => {
		assert.deepEqual(pending([task], { "qest": ["dep:other"], "tile": ["dep:peggy"] }), [task]);
	});

});
