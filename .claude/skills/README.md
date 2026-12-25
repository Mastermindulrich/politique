# App skills

Checklists Claude loads by itself when a task matches. They are not part of the website or the apps.

| Skill | Use it for | Source (pinned commit) | Licence |
|---|---|---|---|
| `capacitor-apple-review-preflight` | Checking the iPhone app against Apple's review rules before a submission | [Cap-go/capacitor-skills](https://github.com/Cap-go/capacitor-skills) `1adb2f1` | MIT |
| `capacitor-native-feel` | Removing what makes the app feel like a web page | [Cap-go/capacitor-skills](https://github.com/Cap-go/capacitor-skills) `1adb2f1` | MIT |
| `play-policy-insights` | Checking the Android app against Google Play policy | [android/skills](https://github.com/android/skills) `c3391a1` | Apache-2.0 |
| `android-intent-security` | Reviewing what other Android apps can open or send to ours | [android/skills](https://github.com/android/skills) `c3391a1` | Apache-2.0 |

The skill files are unmodified copies; only the licence files were added beside them.

POLITIQUE's own rules win over a skill:

- No app build is uploaded to TestFlight or Google Play without Ulrich's OK.
- Android must look like Android (Material 3), never the iOS glass bar.
- Do not add the Capgo packages a skill suggests just because it suggests them.
- `play-policy-insights` writes its working files to `.scratch/`, which git ignores. Use its sequential mode unless Ulrich asks for subagents.
