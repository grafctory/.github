# Forward

Organisation-wide automation that forwards newly opened **issues** and **pull requests** to a GitHub **project board**.

It replaces the built-in "Auto-add to project" workflows, which are capped at 5 repositories on Pro/Team plans, with a
single reusable workflow that any number of repositories can call.

> [!NOTE]
> This repository is the one exception. It hosts the reusable workflow as `forward.yml`, so it cannot carry a caller
> under that name. It joins the Facilities project through that project's built-in "Auto-add to project" workflow.

## How it works

```
issue/PR opened
   in repo X
        │
        ▼
.github/workflows/forward.yml   (caller, in repo X — on: issues / pull_request)
        │  uses: …@main + secrets: inherit
        ▼
grafctory/.github/.github/workflows/forward.yml   (reusable — on: workflow_call)
        │  1. mint a GitHub App installation token
        │  2. actions/add-to-project
        ▼
   organisation project board
```

- **Caller** (`.github/workflows/forward.yml`, one per repository): triggers on `issues` / `pull_request`, passes the
  target `project-url`, and delegates to the central workflow with `secrets: inherit`.
- **Reusable workflow** (`forward.yml` in this repository): mints a short-lived **GitHub App** installation token via
  [`actions/create-github-app-token`](https://github.com/actions/create-github-app-token), then adds the item with
  [`actions/add-to-project`](https://github.com/actions/add-to-project).

> [!NOTE]
> Event-triggered workflows run from the file on the repository's **default branch**. A caller only fires once
> `forward.yml` is present on that repo's default branch.

## Why a GitHub App

The automatic `GITHUB_TOKEN` cannot write to organisation-level Projects. A dedicated, org-owned **GitHub App**
(`grafctory-forward`) supplies the needed `Projects: read and write` permission, has no expiry, and survives staff
changes. The reusable workflow mints a fresh installation token per run; nothing long-lived is stored beyond the App's
private key.

The same App also acts for the [monitor](monitor.md) workflow. On top of the project permission, the monitor needs
`Contents: read` and `Issues: read and write` on every repository, as it reads manifests and files upgrade issues.

## Adding a repository

Add `.github/workflows/forward.yml`:

```yaml
name: Forward
on:
  issues: { types: [ opened, reopened ] }
  pull_request: { types: [ opened, reopened ] }
jobs:
  forward:
    uses: grafctory/.github/.github/workflows/forward.yml@main
    with:
      project-url: https://github.com/orgs/grafctory/projects/1
    secrets: inherit
```

> [!IMPORTANT]
> In repositories whose `main` is auto-synced from a `release/*` branch via `promote.yml` (`git merge --ff-only`),
> commit the caller on the **`release/*` branch**, never directly on `main`. A divergent commit on `main` breaks the
> fast-forward promote. The caller reaches `main` automatically on the next release.

New packages should include the caller in their scaffold so they self-cover with no change here.

## Configuration

| Setting           | Where                           | Purpose                                      |
|-------------------|---------------------------------|----------------------------------------------|
| `project-url`     | caller `with:` (required input) | Target project; each caller states its own   |
| `FORWARD_APP_ID`  | org **variable**                | GitHub App client id (passed to `client-id`) |
| `FORWARD_APP_KEY` | org **secret**                  | GitHub App private key (PEM)                 |

Both the variable and secret must have visibility covering the calling repositories; `secrets: inherit` forwards the
secret into the reusable workflow.

> [!IMPORTANT]
> On the GitHub Free plan, organisation variables and secrets reach public repositories only. A **private** repository
> needs its own copies, under the same names, before its caller can run:
>
> ```bash
> gh variable set FORWARD_APP_ID -R grafctory/<repo> --body <client-id>
> gh secret set FORWARD_APP_KEY -R grafctory/<repo> < new-key.pem
> ```
>
> There is no need to keep the PEM around for this: generate a fresh private key on the App, set it on the repository,
> then delete the local file. The App accepts several keys at once, so the organisation key keeps working.

## Maintenance

**Change the target project** — edit `project-url` in the relevant caller(s). No central change needed.

**Rotate the private key** — generate a new key on the App, then update the secret:

```bash
gh secret set FORWARD_APP_KEY --org grafctory --visibility all < new-key.pem
```

Delete the old key from the App afterwards, and remove the local `.pem`.

**Pause forwarding** — disable the caller workflow in a repo's Actions tab, or remove `forward.yml` from its default
branch.

**Grant the App access to more repositories** — the App is installed org-wide; new repositories are covered
automatically once they carry a caller.

## Troubleshooting

| Symptom                                     | Likely cause                                                                     |
|---------------------------------------------|----------------------------------------------------------------------------------|
| Run fails at "Generate app token"           | `FORWARD_APP_ID` / `FORWARD_APP_KEY` not visible (private repos need own copies) |
| Token minted but "Forward to project" fails | App lacks `Projects: read and write`, or isn't installed on the org              |
| No run at all on a new issue/PR             | Caller not on the repo's **default branch** yet (e.g. still only on `release/*`) |
| Item added to the wrong board               | Caller's `project-url` points at the wrong project                               |
| Dependabot PR not on the board, job skipped | By design: Dependabot runs receive no Actions secrets, so they are not forwarded |
| Transferred issue, job skipped in source    | By design: the destination repository forwards the issue as newly opened         |

Run logs are under each repository's **Actions** tab, workflow **Forward**.
