# Making the downloads

GitHub builds the apps for Mac, Windows and Linux when a version is tagged, and puts them into a draft. Nobody sees the draft, and no app updates to it, until you publish it.

## Once: sign the Mac app

Ten minutes. Without it everything still builds, but a Mac refuses to open the app at first and it cannot update itself. You need an Apple Developer account, as its account holder, and Xcode.

**1. The certificate**
1. Open Xcode, then **Xcode > Settings > Accounts**. Pick your account and your team, then **Manage Certificates**.
2. Click **+** at the bottom left and choose **Developer ID Application**.
3. Control-click the new line and choose **Export Certificate**. Save it on your Desktop as `homou.p12`, with a password you make up now.

No Xcode? [Apple's page](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) does the same in the browser.

**2. A password for Apple's check**
Go to [account.apple.com](https://account.apple.com), then **Sign-In and Security > App-Specific Passwords**. Make one and call it "Homou". It only lets GitHub send the app to Apple, and you can take it back there at any time.

**3. Your team ID**
Ten letters and digits on [developer.apple.com/account](https://developer.apple.com/account), under **Membership details**.

**4. Give them to GitHub**
In your repository: **Settings > Secrets and variables > Actions > New repository secret**. Five times, with exactly these names:

| Name | Value |
|---|---|
| `MAC_CERTIFICATE` | Open Terminal, run `base64 -i ~/Desktop/homou.p12 \| pbcopy`, then paste here |
| `MAC_CERTIFICATE_PASSWORD` | The password you made up in step 1 |
| `APPLE_ID` | The email address of your Apple account |
| `APPLE_APP_SPECIFIC_PASSWORD` | The password from step 2 |
| `APPLE_TEAM_ID` | The team ID from step 3 |

GitHub shows none of them again, not even to you. Put `homou.p12` and its password into your password manager, and delete the file from your Desktop. Whoever has both can sign programs in your name.

**5. See if it works**
**Actions > Release > Run workflow**. It builds and opens the app on all three systems and publishes nothing. All green? You are done.

Later: changing your Apple password ends the one from step 2, so make a new one and replace that secret. When the certificate runs out, repeat steps 1 and 4.

## Every version

1. In the folder, with everything committed: `npm version 1.1.0`, then `git push --follow-tags`. The first line writes the number into the project and makes the tag.
2. Wait for the green check under **Actions**. Apple's part can take a while.
3. Open the draft under **Releases**. Download your own system's file, open it, look around.
4. Click **Publish release**. Every app out there finds it within four hours and offers it.

Something wrong with a version that is out? Publish the next one with a higher number. Never change the files of a release, and never use a number twice: apps compare both.

The repository has to be public, or nobody can download anything. Do not give up its name either. Apps look for new versions at the address they were built from, so whoever gets that name could send them anything.

## What people see the first time

| | |
|---|---|
| **Mac, signed** | "Homou is an app downloaded from the internet. Are you sure you want to open it?" Then it opens |
| **Mac, not signed** | It is not opened. **System Settings > Privacy & Security > Open Anyway** helps. New versions have to be downloaded by hand |
| **Windows** | "Windows protected your PC". **More info**, then **Run anyway**. The app is not signed for Windows, because that certificate costs money every year |
| **Linux** | The file has to be allowed to run first: right-click it, **Properties**, **Executable as Program**. Some systems need `chmod +x` instead |

## How it is made

- `desktop/download.mjs` says what goes in. `.github/workflows/release.yml` builds it, opens it once on every system and makes the draft.
- On your own computer: `npm run app:build` puts it into `release`, unsigned. Then `node scripts/try-app.mjs` sees whether it opens.
- A Mac can also build the other two: add `-- --win --x64` or `-- --linux --x64`.
- `CRM_APP_DIR` makes an app keep everything in another folder, and `CRM_PORT` changes its port. Use both when you try one out, so it stays away from your real data.
- Claude Code is not inside, because it is Anthropic's to hand out. For the Claude sign-in the app uses the one on the computer.
