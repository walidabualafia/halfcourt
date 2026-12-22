# Setup and operations

## Create the GitHub project

Unzip the distribution. The archive has a clean source tree, including the hidden `.github` directory. Run these commands on your Mac from the extracted directory. If you cloned an existing repository, skip the initialization and creation commands.

```bash
make test
git init -b main
git add .
git status --short
git commit -m "Build the Halfcourt waiver planner and Jetson deployment"
gh auth status
```

If necessary, run `gh auth login` and confirm the account. For an existing classic OAuth login, pushing workflow files may require `gh auth refresh -h github.com -s workflow`. Review the staged source before publication. This next command creates a **public** repository on the active account. Choose `--private` instead if desired.

```bash
gh repo create halfcourt --public --source=. --remote=origin --push \
  --description "Fantasy basketball waiver planner with a shared scoring engine and a reproducible Jetson deployment"
```

If the remote already exists, inspect it first. For an empty remote, use `git remote add origin <url>` and `git push -u origin main`. Never force-push over an existing project.

### Make the demo visible

1. In the repository, open **Settings → Pages → Deploy from a branch**. Select **main** and **/docs**. Save, then check the URL GitHub shows. For an account with a custom Pages domain, use that URL.
2. Add the demo URL to the repository's **About** section. Pin the repository from **Your profile → Customize your pins**.
3. Enable Actions. Consider a main-branch ruleset requiring the Check workflow and a tag ruleset restricting creation and updates of `v*` tags. Review automated dependency updates before merging.

Only the static demo belongs on Pages. Never add private configuration there. Keep the Jetson off the list of GitHub Actions runners and store SSH keys on the operator's computer.

## Develop

```bash
git switch -c feature/league-import
make dev
# In a second terminal, after editing
make test
git add -p
# Explicitly stage any new files as well.
git commit -m "Import a sample league roster"
git push -u origin HEAD
gh pr create --fill
```

Use Node.js 26. A checkout runs without an install step. The development server binds to loopback on port 8080. For a local container smoke test use `make image` and `docker run --rm -p 127.0.0.1:18080:8080 halfcourt:dev` on a trusted machine with Docker Engine 28 or newer.

## Publish a release

After merging and verifying main, choose an unused semantic version.

```bash
git switch main
git pull --ff-only
git tag -a v0.1.0 -m "First waiver planner"
git push origin v0.1.0
```

The Release workflow reuses Check, verifies the commit belongs to main, and uses the job token to publish `ghcr.io/<owner>/halfcourt` for linux/amd64 and linux/arm64. It verifies the platform index and writes a ready-to-copy `make pin IMAGE=...` command to the publish job summary. No production credentials are involved.

The image contains only the app and sample data. GHCR package visibility is separate from repository visibility. For anonymous pulls you may deliberately make the package public in its settings after inspecting its contents. Otherwise authenticate with `docker login ghcr.io` as the SSH user on the Jetson, using a classic PAT with read:packages and access to this package. Prefer a credential helper. Keep credentials out of command arguments, Git, and inventory.

## Deploy from the Mac

### Host contract

- Existing ARM64 Jetson running Linux, Python 3.9–3.15, SSH and a working Docker daemon with Compose plugin 2.20+. This project leaves JetPack, drivers, SSH, Docker installation and firewall policy under your control.
- Use Docker Engine 28+ for the loopback publishing fix. If your JetPack release uses an older engine, review NVIDIA compatibility first. The playbook fails closed on an old version. Avoid an unplanned Docker upgrade on a GPU host.
- Set the SSH alias `jetson` in the Mac's SSH config with the correct hostname, user and key. Verify the host key. Ensure the remote user can run Docker. Standard Docker daemon access carries host-level privileges.
- Check that the Compose project name `halfcourt` and port 18080 are available. Use one deployment at a time. No port forwarding on the internet gateway is needed.
- Install Node 26, Make and uv locally. Run `make tools` after upgrading. It creates an isolated Python 3.13 environment in `.ansible/venv-3.13` on your laptop and leaves existing environments untouched. Both Make and CI read the controller version from `.python-version`. No Ansible agent is installed on the Jetson.

```bash
ssh jetson 'uname -m && python3 --version && docker version && docker compose version'
make tools
make syntax
# Paste the make pin command from your own successful Release summary.
# Its argument ends in @sha256 followed by a colon and 64 hex digits.
make plan
make deploy
make tunnel
```

The tunnel uses local port 18080. While it is open, visit [the deployed planner](http://127.0.0.1:18080) or query [its health endpoint](http://127.0.0.1:18080/healthz). Closing the tunnel leaves the service running. The API has no authentication, so keep the loopback binding and do not expose it to the internet.

`make pin` writes a non-secret release reference to `infra/release.yml`. Commit this file on a deployment branch and merge it through review to preserve the desired release in Git. The release workflow runs only for version tags, so updating the pin does not cause a release loop. A Git push alone never modifies the Jetson.

### What changes

Ansible checks versions and daemon access. It stages the image, validates the rendered manifest, writes it under `~/.local/share/halfcourt/compose.yaml` on the target, runs Compose and verifies local HTTP health. The service runs as an unprivileged container user with a read-only filesystem and dropped capabilities. Compose restarts it after a reboot if the Docker daemon starts at boot. For [optional ESPN sync](ESPN.md), the deploy user creates a private configuration on the host. Ansible checks the file metadata and mounts its dedicated directory read-only. The service keeps the latest league snapshot in memory and writes forecast history to `~/.local/share/halfcourt/data`, its only writable host path. Redeployments and rollbacks leave that directory alone. The health endpoint checks HTTP availability only. Verify the sync timestamp separately.

The check-mode plan previews configuration drift. It cannot prove registry access, a free host port or working container health. A failed image pull leaves the old service untouched. During an ordinary failed rollout, Ansible attempts to restore the previous manifest and service. A failed first install has no prior version to restore. Power loss and SSH disconnection can interrupt recovery. Inspect the running project after any interruption.

### Back up forecast history

Past forecasts cannot be rebuilt, so copy the database off the Jetson from time to time. The first command takes a consistent copy while the service runs. It fails if a previous copy is still there.

```bash
ssh jetson 'cd ~/.local/share/halfcourt && docker compose exec -T app node -e "new (require(\"node:sqlite\").DatabaseSync)(\"/data/history.sqlite\").exec(\"VACUUM INTO \x27/data/backup.sqlite\x27\")"'
scp jetson:.local/share/halfcourt/data/backup.sqlite "$HOME/halfcourt-history-$(date +%F).sqlite"
ssh jetson 'rm ~/.local/share/halfcourt/data/backup.sqlite'
```

### Roll back and inspect

```bash
git log --oneline -- infra/release.yml
# Replace GOOD_COMMIT with a known working deployment revision.
git restore --source=GOOD_COMMIT -- infra/release.yml
make plan
make deploy
ssh jetson 'cd ~/.local/share/halfcourt && docker compose ps && docker compose logs --tail 50'
```

If the Compose template changed incompatibly, deploy the entire known-good revision from a clean checkout instead. Keep earlier images in GHCR for rollback. Pinning the index digest identifies the exact released image. New builds may differ because the Node base tag and transitive tooling dependencies can change.

## References

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [Container registry](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) · [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/) · [Compose health waits](https://docs.docker.com/reference/cli/docker/compose/up/) · [Ansible versions](https://docs.ansible.com/projects/ansible/latest/reference_appendices/release_and_maintenance.html)
