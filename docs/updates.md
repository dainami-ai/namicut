# Updating NamiCut

NamiCut checks for a new version after launch and every six hours, and downloads it in the background. When it is ready, click **Restart to update** on Home or **Update** in the top bar. NamiCut never restarts by itself. If you don't click, the update installs when you close NamiCut. Finish recordings and exports first. The next start shows what changed.

To choose each update yourself, turn off **Update automatically** under **Settings → General → Updates**. Then open **Settings → About**, click the refresh icon (**Check for updates**) and choose **Update to** followed by the new version number. Public builds need no GitHub account or GitHub CLI.

## Moving from a private build

If NamiCut asks you to sign in to GitHub, you may be using a private build from v0.16.0 or earlier. Install the current public version once to switch to public updates. The same steps work for older builds without an updater and unsigned Windows builds.

1. Back up important projects and quit NamiCut. Keep your workspace and app data.
2. On [Mac](https://namicut.tech/download?os=mac), unzip the download and replace NamiCut in Applications. On [Windows](https://namicut.tech/download?os=win), run the signed installer under the same user account. Keep operating system signature checks enabled.
3. Reopen a saved project and check the version in **Settings → About**. Click **Check for updates** to confirm you can check without a GitHub login.

## Preparing releases

The app reads the full release at `dainami-ai/namicut`. Leave the old `mrdainami/namicut` path vacant for redirects. The top-level npm `private` flag must stay enabled. The GitHub entry in `build.publish` and each shipped `app-update.yml` must omit tokens and private authentication. The Windows configuration must also pin the publisher.

1. Before opening the repository, review its history, release assets and notes, Actions logs and unexpired artifacts. Wait for old test installers to expire or remove them with authorization. Treat artifacts and logs as public. Restrict writes to trusted maintainers, protect main and review changes to workflows, dependencies and build scripts. Keep Actions read-only by default. Do not give PRs signing secrets, OIDC signing access or trusted runners. Never run contributor code on the signing Mac.
2. Verify Azure federation against GitHub's exact subject for this repository and `refs/heads/main`. Exclude pull requests, tags, forks and wildcard subjects. Limit the role to the signing profile. Only the owner's fresh manual dispatch on main may sign. A retry needs a new approved dispatch. Keep Apple credentials on the owner's Mac. See [signing and QA](development-notes.md#signed-cross-platform-qa).
3. For the first public-feed version, the owner can build and test on private main. With separate approvals, use a new stable version, the matching changelog and the same pushed commit for both platforms. Run `npm run pack:signed -- --notarize` from a clean checkout. The signed Mac app records the full Git commit in its Info.plist. Rebuild after any commit change, even at the same version. Review the signed, notarized Mac ZIP and the signed Windows QA result. The release command requires owner authentication even though installed apps use anonymous checks. Its default is a dry run. Check the reported repository visibility, version, commit, notes and three files per platform before any approved upload.
4. A full release uploaded while private is visible to authorized users of the old feed. New builds cannot check anonymously until both repository and release are public. Coordinate the visibility change separately. For subsequent releases, keep the same workflow, repository and feed settings. A draft or prerelease will not serve updates.
5. After publication, test without credentials on clean Apple Silicon and Windows x64 profiles. Verify the latest tag, platform YAML, blockmap and artifact against the approved build. Install, open a sample project, check, download, restart and reopen the project. Confirm the new version and a second check. Track the old private-build upgrade separately. If there is no earlier public build, record that the public-to-public upgrade still needs the next release.

For offline testing run `npm run test:portable`. The provider tests use simulated GitHub responses and resolve both asset URLs. For controlled installed-app tests only, `NAMI_UPDATE_FEED=http://127.0.0.1:<port>/` selects a local feed. This does not test live GitHub access or waive signature checks.
