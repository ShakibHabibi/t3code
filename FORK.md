# Shortcut page and God mode for T3 Code

This is an **unofficial fork**. It is not made, supported or endorsed by T3 Tools, Inc.

It adds two features to the web frontend and changes nothing in the engine or the desktop app:

- **Shortcut page** - read and handle Shortcut stories at `/shortcut`, from the ticket icon in the bottom row of the sidebar.
- **God mode** - a small program beside the engine that answers permission prompts while you are away, for the threads you choose.

## Build it

You need Node.js 20 or newer and the tools in the [development guide](docs/operations/00_development.md).

```sh
vp i
(cd godmode && npm ci && node build.mjs)
(cd apps/web && vp build)
```

Build God mode first. The frontend carries the program inside its own build, and **Install** needs it there.

## Switch it on and off

1. In the desktop app, open **View > Use Custom Frontend...**.
2. Paste the full path of `apps/web/dist` and choose **Trust and Use**.

**View > Restore Bundled Frontend** goes back to stock T3 Code. A God mode watcher that runs stops when it has nothing to do. Stop it by hand first if you do not want to wait.

A custom frontend runs with your desktop permissions. Use only code that you trust.

## Shortcut page

1. Create an API token in Shortcut, with read and write scope, and save it in 1Password.
2. Install the 1Password command-line tool and turn on **Integrate with 1Password CLI** in the 1Password app.
3. Open the Shortcut page and enter the reference, for example `op://Work/Shortcut/token`.

The page saves the reference and never the token. After a reload, choose **Read from 1Password** again. You can also paste a token for one session. **Change token** in the page header drops the current one.

Images in a story are read without the browser cache, so the token in their address is not kept on disk. If the media host refuses that, you get a link that opens the image in Shortcut.

## God mode

1. Open a thread and choose the lightning button in its header, then **God mode settings**.
2. Choose the machine, then **Install** and **Start**, or choose **All environments** to do it everywhere at once. This works for each Mac or Linux machine in the list, also one you reach over SSH. If the machine has no Node.js 20 or newer, **Install** downloads one for the watcher from nodejs.org into `~/.t3/godmode/`.
3. Go back to the thread and switch God mode on. You can do that before you send its first message. The thread then has a lightning icon in the sidebar too.

The watcher works only while the engine runs. When the app itself started an engine over SSH, T3 stops that engine when you disconnect or quit. For night runs, run `t3 service install` on the machine.

### All environments

**All environments** changes the settings on every machine that is connected now. It is not a default for later: a machine that is offline, or that you add later, keeps its own settings. A control shows **Mixed** where machines differ. A judge model is saved only on the machines that have it.

### When the watcher stops

The watcher stops by itself after 30 minutes with nothing to do:

- No thread with God mode on is working. A run, a subagent, a command that the agent waits for, and a resume after a usage limit all count as work. A prompt that was left for you does not.
- Or the engine is gone, for example because you closed the app on your Mac.

The app starts it again when you change a God mode setting, or when a thread with God mode on works. For that, the app must be open, be connected to the machine, and show a thread of it, in the sidebar or on screen. If you start a run from your phone while the app is closed and the watcher is stopped, nothing is approved. A watcher that you stopped by hand stays stopped.

A command that the agent leaves in the background without waiting for it does not count as work, because it can be a dev server.

| Criteria                                 | What happens to a permission prompt                             |
| ---------------------------------------- | --------------------------------------------------------------- |
| None                                     | It is approved                                                  |
| Some, and the judge says yes             | It is approved                                                  |
| Some, and the judge says no or is unsure | It waits for you, or it is declined. You choose in the settings |

The criteria in force are the general criteria and the thread's own criteria together. Each prompt is judged by itself: God mode never allows something "for the session" or "always".

When the watcher is stopped, loses its connection or meets an error, nothing is approved. It tries a failed answer or a failed judge three more times, then leaves the prompt for you.

### Limits you must know

- It cannot override an agent's own `deny` rules or hooks. Those block without a prompt.
- Criteria in plain words are a judgement, not a guarantee. A script can do things its command does not show. Put hard bans in real deny rules too.
- The judge sees the text of the prompt only. It cannot fully enforce a rule such as "only inside this folder".
- A prompt that the agent never asks cannot be judged. Some agents run commands they think are harmless without a prompt.
- It covers one thread. If the agent starts another thread, that thread has its own switch, which is off.
- Proposed plans, secret requests and sign-in prompts are never answered. A night run can still stop on one of them.
- Anyone who can edit `~/.t3/godmode/config.json` can change what is approved. That includes an agent that may write to the file.
- Each judged prompt starts a short thread in the scratch project. It takes about 10 seconds and uses some tokens.
- **Install**, **Start** and **Stop** do not work for a Windows machine.

### Without the desktop app

Copy `apps/web/public/godmode/t3-godmode.mjs` to the machine, write `~/.t3/godmode/config.json`, and run `node t3-godmode.mjs`. Add `--idle-minutes 0` if it must never stop by itself. The watcher reads changes to the file within 2 seconds.

```json
{
  "version": 1,
  "judge": { "instanceId": "codex", "model": "gpt-6-luna" },
  "onViolation": "wait",
  "answerQuestions": false,
  "generalCriteria": "Never push. Never delete files outside the project.",
  "threads": {
    "THREAD-ID": {
      "enabled": true,
      "criteria": "Only git commit and the test commands are allowed.",
      "answerQuestions": true
    }
  }
}
```

The thread id is the last part of the thread's address. `answerQuestions` in a thread is optional. A key that the watcher does not know makes the whole file invalid, and the last good settings stay in use.

| File in `~/.t3/godmode/`   | Holds                                                      |
| -------------------------- | ---------------------------------------------------------- |
| `config.json`              | Your settings                                              |
| `log.jsonl`, `log.1.jsonl` | One line for each decision, with the prompt and the reason |
| `status.json`              | Whether the watcher runs, and its last error               |
| `watcher.out`              | What it printed, when the app started it                   |

### Start it again after a reboot

The watcher does not start by itself after a reboot. A service like these keeps it on all the time, because of `--idle-minutes 0`. These are examples; change the paths.

On Linux, save this as `~/.config/systemd/user/t3-godmode.service` and run `systemctl --user enable --now t3-godmode`. Run `loginctl enable-linger` too, so that it runs while you are signed out. If the engine itself is a systemd service, always start the watcher this way: systemd stops everything that the engine started when the engine restarts.

```ini
[Unit]
Description=God mode watcher for T3 Code

[Service]
Environment=PATH=%h/.t3/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/bin/env node %h/.t3/godmode/t3-godmode.mjs --idle-minutes 0
Restart=on-failure
RestartSec=30

[Install]
WantedBy=default.target
```

On a Mac, save this as `~/Library/LaunchAgents/local.t3-godmode.plist` and run `launchctl load ~/Library/LaunchAgents/local.t3-godmode.plist`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.t3-godmode</string>
  <key>ProgramArguments</key>
  <array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/YOU/.t3/godmode/t3-godmode.mjs</string>
    <string>--idle-minutes</string>
    <string>0</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>/Users/YOU/.t3/bin:/opt/homebrew/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>30</integer>
</dict>
</plist>
```

## Update the fork

Do this when T3 Code updates. The general steps are in [Keep your fork up to date](docs/user/custom-frontends.md#keep-your-fork-up-to-date). The branch is `shortcut-page`.

```sh
git fetch upstream --tags
git rebase v<version from About T3 Code>
vp i
(cd godmode && npm ci && npx vitest run && node build.mjs)
vp run check apps/web/src/components/{shortcut,godmode,forkHost} \
  apps/web/src/components/sidebar/{SidebarChrome.tsx,mainAppLocation.ts} \
  apps/web/src/components/chat/ChatHeader.tsx \
  apps/web/src/routes/_chat.{shortcut,settings.god-mode}.tsx
(cd apps/web && vp build)
```

Check only these paths. The repository's Effect lint rules do not fit `godmode/`, which is plain Node.js and has its own tests.

The fork edits three files that upstream also edits. A conflict can only be there or in the generated route file:

| File in `apps/web/src/`                 | Change                                      |
| --------------------------------------- | ------------------------------------------- |
| `components/sidebar/SidebarChrome.tsx`  | The Shortcut icon                           |
| `components/sidebar/mainAppLocation.ts` | `/shortcut` counts as a main page           |
| `components/chat/ChatHeader.tsx`        | The God mode button                         |
| `routeTree.gen.ts`                      | Generated. Take either side and build again |

`components/sidebar/mainAppLocation.test.ts` is new and tests the second line.

After an update, check these by hand:

1. The Shortcut list loads.
2. In the God mode settings, choose **Install again**, so that the watcher matches the frontend.
3. A prompt is approved in a thread with God mode on and no criteria.
4. A prompt waits after you stop the watcher.

The engine's client protocol has no promise of stability. If it changes, the watcher stops with an error and approves nothing.

These steps were rehearsed on 29 December 2026 with `v0.1.19-nightly.20261229.6965`, in a separate checkout. The rehearsal used a merged tree, not `git rebase`. There were no conflicts, and the checks and the build passed.

## Share it

Read [TRADEMARK.md](TRADEMARK.md) first. Before you give a build to other people:

- [ ] Give the project its own name. Do not use "T3 Code" as the name.
- [ ] Replace the T3 wordmark, logos and icons.
- [ ] Say "unofficial, not affiliated with T3 Tools, Inc." at the top of the README and in the app's About text.
- [ ] Keep the MIT licence text.
