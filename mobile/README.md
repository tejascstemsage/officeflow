# OfficeFlow mobile app (Android + iPhone)

The app is the OfficeFlow website in a native shell built with [Capacitor](https://capacitorjs.com).
It opens `https://officeflow-jade.vercel.app`, so:

- **It is exactly the same as the website.** The screens, features and login are the same.
- **It updates itself.** Every time you push and Vercel deploys, the app shows the new version on its next launch. You only build a new app for native changes (icon, name, plugins).
- **It is in sync in real time.** The app, the website and every other device use the same server and database. Live updates push changes to every open screen within about a second.

Extras only the app has:
- launch screen and app icon
- status bar that follows light/dark mode
- Android back button
- downloads (reports, CSV, files) open the phone's share sheet (Save to Files, Drive, WhatsApp, email)
- Google Drive and other outside links open in the phone's browser
- a friendly "You're offline" screen with a retry button
- **attendance location in the background**: after punching in, location keeps updating with the phone locked. Android shows a small "OfficeFlow attendance" notification while this runs. It stops at punch out.

| | |
|---|---|
| App ID | `cc.stemsage.officeflow` |
| App name | OfficeFlow |
| Website it loads | set in `capacitor.config.ts` (`APP_URL`) |

---

## Android

### Easiest: let GitHub build it (no Android Studio needed)
1. Push the repository. The **Mobile – Android** workflow runs whenever `mobile/` changes. You can also start it from GitHub → **Actions** → *Mobile – Android* → **Run workflow**.
2. Open the finished run and download **OfficeFlow-android-debug-apk** under *Artifacts*.
3. Unzip it and send `app-debug.apk` to the phone. Open it and allow "Install unknown apps" when asked.

### Play Store release
1. Create a signing key once and keep it safe. Losing it means you can never update the app:
   ```
   keytool -genkey -v -keystore officeflow-release.keystore -alias officeflow -keyalg RSA -keysize 2048 -validity 10000
   ```
2. In GitHub → Settings → Secrets and variables → Actions, add:
   - `ANDROID_KEYSTORE_BASE64`: the keystore as base64. In PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("officeflow-release.keystore"))`
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`officeflow`), `ANDROID_KEY_PASSWORD`
3. Run the workflow. The **OfficeFlow-android-release** artifact has the signed `.apk` and the `.aab` to upload in Google Play Console. Play Console needs a one-time USD 25 developer account.

### With Android Studio (optional)
```
cd mobile
npm install
npm run android      # syncs and opens Android Studio → press Run with a phone connected
```

## iPhone

Apple only allows iPhone apps to be built on a **Mac with Xcode**. Installing them on phones needs an **Apple Developer account** (USD 99/year).

```
cd mobile
npm install
npx cap sync ios
cd ios/App && pod install && cd ../..     # first time (needs CocoaPods: sudo gem install cocoapods)
npm run ios                               # opens Xcode
```
In Xcode: select the **App** target → *Signing & Capabilities* → choose your team. Then:
- **Test on your iPhone:** plug it in and press Run.
- **Give it to your team:** Product → Archive → Distribute → *TestFlight*. Testers install it with the TestFlight app.
- **Publish:** submit the same archive in App Store Connect.

No Mac? Services like Codemagic or Ionic Appflow build iOS apps in the cloud from this folder using your Apple account.

> **App Store review note:** Apple sometimes rejects apps that "only wrap a website". The native extras listed above help. When you submit, describe it as the company's internal staff app. If it is only for your own staff, Apple Business Manager "Custom Apps" or TestFlight avoid public review entirely.

## Changing things

| Change | What to do |
|---|---|
| Anything in the website | Just push. The app picks it up automatically. |
| Native plugins (e.g. background location) | Rebuild the app and reinstall it. Older installed apps still work, but track location only while open. |
| Website address | Edit `APP_URL` in `capacitor.config.ts`, run `npx cap sync`, rebuild. |
| Icon or splash | Replace the images in `assets/`, run `npm run assets`, rebuild. |
| App name | `appName` in `capacitor.config.ts`; Android `android/app/src/main/res/values/strings.xml`; iOS: the Display Name in Xcode. |
| Version number | The Android build number comes from the GitHub run number automatically. On iOS, set it in Xcode before archiving. |

## Notifications
While the app is open, everything updates live. Task emails still go out as before. Phone push
notifications (alerts when the app is closed) need a Firebase project (Android) and an Apple push key (iOS).
They can be added later with `@capacitor/push-notifications`. The server already knows exactly when to notify.
