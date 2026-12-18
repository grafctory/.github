# Monitor

Organisation-wide automation that opens a **Task** whenever an external npm dependency publishes a release outside the
range a repository declares. Each Task asks for one upgrade, in the repository where the work belongs.

Without it, new majors go unnoticed until someone checks by hand, and so do new minors under `^0.x` and `~` ranges. The
monitor files each such upgrade exactly once. It leaves in-range updates to release preparation.

## What gets filed

Every Monday the monitor reads the manifests of every non-archived organisation repository from its default branch,
workspace packages included. A dependency in any section of these manifests is checked when the following hold:

- it is external: no organisation manifest declares it as its package name
- its specifier is a `^` or `~` range
- it is not listed under `pinned` in [`monitor.json`](monitor.json)

The monitor skips every other specifier, such as `file:`, git references, dist-tags, `*` and exact pins. A release is
out of range when npm leaves it out of the versions that the declared range accepts.

An out-of-range release of a dependency listed under `shared` in `monitor.json` opens one Task in `.root`, listing every
affected repository and package. Any other dependency opens one Task per repository, listing its affected packages.

Each Task is titled ``Upgrade the `<dep>` dependency to `<range>` ``. The target range keeps the declared operator, as
`^N`, `^0.m` or `~N.m`, and becomes a caret range if the affected packages mix operators.

The Task carries the `dep:<dep>` label, which tracks the upgrade as described below. It also carries the `pkg:*` label
of each affected package, if the target repository already has that label. The [forward](forward.md) caller of the
target repository then adds the Task to the organisation project, like any other issue.

## Tracking by label

An upgrade counts as tracked while an open issue carrying its `dep:<dep>` label exists in the target repository or in
`.root`. A tracked upgrade is never filed again, whatever the title of the issue tracking it. If a newer release lands
meanwhile, the open issue absorbs it, and the monitor files no further Task for it.

An open pull request carrying the label counts as tracking too, since it is already doing the upgrade work.

> [!IMPORTANT]
> Give an upgrade issue opened by hand the `dep:<dep>` label, or the monitor files a duplicate. Labelling an
> organisation-wide issue in `.root` covers that upgrade in every repository at once.

GitHub caps label names at 50 characters. If the `dep:<dep>` label of an out-of-range dependency would exceed that cap,
the run fails before it files any Task, whether for that dependency or for any other.

## Configuration

| Setting           | Where              | Purpose                                                       |
|-------------------|--------------------|---------------------------------------------------------------|
| `shared`          | `monitor.json`     | Dependencies whose Tasks are filed in `.root`                 |
| `pinned`          | `monitor.json`     | Dependencies held on purpose, such as those following Node.js |
| `MONITOR_APP_ID`  | repo **variable**  | Client id of the `grafctory-monitor` GitHub App               |
| `MONITOR_APP_KEY` | repo **secret**    | Private key of the `grafctory-monitor` GitHub App             |

The monitor never flags a `pinned` dependency, whatever range it declares. Listing a dependency there is unrelated to an
exact version pin in a manifest, which the monitor skips anyway along with every non-range specifier.

The `grafctory-monitor` App holds `Contents: read` and `Issues: read and write` on every repository, and nothing else.
Its variable and secret are set on this repository alone, so no other workflow can mint its token.

> [!NOTE]
> Keep `shared` in step with the Foundational Tooling references in the `.claude/CLAUDE.md` of `.root`. Leave out any
> dependency already listed under `pinned`, since the monitor never flags those anyway.

## Running by hand

Dispatch **Monitor** from the Actions tab of this repository. The `dry-run` input is on by default, so a dispatched run
previews the upgrade issues without creating them. Scheduled runs always create them.

The script also runs from the root of a workstation checkout, with Node.js and npm on the path:

```shell
GH_TOKEN=$(gh auth token) node .github/workflows/monitor.mjs --dry-run
```

## Troubleshooting

| Symptom                                        | Likely cause                                                        |
|------------------------------------------------|---------------------------------------------------------------------|
| Run fails at "Generate app token"              | `MONITOR_APP_ID` / `MONITOR_APP_KEY` not set on this repository     |
| Run fails with `unexpected <403>`              | App lacks `Contents: read` or `Issues: read and write`              |
| Run fails with `exceeded label length`         | Dependency name too long for a `dep:*` label                        |
| Run fails with `unsupported workspace pattern` | A `workspaces` entry uses more than plain path segments and `*`     |
| Run fails with `exceeded tree size`            | Repository tree too large for a single GitHub API listing           |
| Duplicate Task for an upgrade in progress      | Hand-opened issue lacks its `dep:<dep>` label                       |
| Task filed but not on the board                | Target repository lacks its forward caller                          |
