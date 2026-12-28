# Updating NamiCut

Open **Settings → About** and click the refresh icon (**Check for updates**). Choose **Update to** followed by the new version number, then **Restart to update** after saving your work and finishing recordings and exports. Public builds need no GitHub account or GitHub CLI. The app checks after launch and every six hours unless you turn off **Check automatically** under **Settings → General → Updates**. You choose when to download and restart.

## Moving from a private build

Older installations, including 0.16.0, keep the feed settings they shipped with. Making the repository public cannot remove their GitHub login prompt.

* If you already have working GitHub CLI access, check for a newer signed full release under **Settings → About** (called **Version** in some older builds). Install the first version with public updates once through the old updater. If access fails, use the manual option below.
* Without a login, wait until the new release is public. Download the app once from [official NamiCut releases](https://github.com/dainami-ai/namicut/releases/latest). Use the version identified in the release notes as supporting public updates, or a newer version. Builds without an updater (including 0.3.0 and earlier) and unsigned Windows builds also need this step.
* On Apple Silicon, quit NamiCut, unzip the `arm64-mac.zip` file and replace NamiCut in Applications. On Windows x64, quit NamiCut and run the signed `windows-x64-setup.exe` installer under the same user account. If the latest release omits Windows, wait for a newer Windows release. Never install a test artifact or disable OS signature checks.
* Keep your workspace, projects and app data. Back up important projects first. Reopen a saved project, confirm the version in Settings and check for updates again. Future public builds use the same release page without a login.

## Preparing releases

The app reads the full release at `dainami-ai/namicut`. Leave the old `mrdainami/namicut` path vacant for redirects. The top-level npm `private` flag must stay enabled. The GitHub entry in `build.publish` and each shipped `app-update.yml` must omit tokens and private authentication. The Windows configuration must also pin the publisher.

1. Before opening the repository, review its history, release assets and notes, Actions logs and unexpired artifacts. Wait for old test installers to expire or remove them with authorization. Treat artifacts and logs as public. Restrict writes to trusted maintainers, protect main and review changes to workflows, dependencies and build scripts. Keep Actions read-only by default. Do not give PRs signing secrets, OIDC signing access or trusted runners. Never run contributor code on the signing Mac.
2. Verify Azure federation against GitHub's exact subject for this repository and `refs/heads/main`. Exclude pull requests, tags, forks and wildcard subjects. Limit the role to the signing profile. Only the owner's fresh manual dispatch on main may sign. A retry needs a new approved dispatch. Keep Apple credentials on the owner's Mac. See [signing and QA](development-notes.md#signed-cross-platform-qa).
3. For the first public-feed version, the owner can build and test on private main. With separate approvals, use a new stable version, the matching changelog and the same pushed commit for both platforms. Review the signed, notarized Mac ZIP and the signed Windows QA result. The release command requires owner authentication even though installed apps use anonymous checks. Its default is a dry run. Check the reported repository visibility, version, commit, notes and three files per platform before any approved upload.
4. A full release uploaded while private is visible to authorized users of the old feed. New builds cannot check anonymously until both repository and release are public. Coordinate the visibility change separately. For subsequent releases, keep the same workflow, repository and feed settings. A draft or prerelease will not serve updates.
5. After publication, test without credentials on clean Apple Silicon and Windows x64 profiles. Verify the latest tag, platform YAML, blockmap and artifact against the approved build. Install, open a sample project, check, download, restart and reopen the project. Confirm the new version and a second check. Track the old private-build upgrade separately. If there is no earlier public build, record that the public-to-public upgrade still needs the next release.

For offline testing run `npm run test:portable`. The provider tests use simulated GitHub responses and resolve both asset URLs. For controlled installed-app tests only, `NAMI_UPDATE_FEED=http://127.0.0.1:<port>/` selects a local feed. This does not test live GitHub access or waive signature checks.
