# Sterlings Works — User Guide

**For employees and company admins** · August 2026

Sterlings Works tracks presence and working time on company computers and shows it in a web dashboard. Tracking only runs while someone is signed in on that machine. Nothing is uploaded when nobody is signed in.

| | |
|---|---|
| **Product** | Sterlings Works |
| **Desktop app** | Sterlings Watch (menu bar) |
| **Web dashboard** | Your company’s Sterlings Works URL (ask your admin) |
| **Platforms** | macOS and Windows |

---

## Table of contents

1. [What Sterlings Works does](#1-what-sterlings-works-does)
2. [Privacy — what is and is not recorded](#2-privacy--what-is-and-is-not-recorded)
3. [Employee guide](#3-employee-guide)
4. [Admin guide](#4-admin-guide)
5. [Troubleshooting](#5-troubleshooting)
6. [FAQ](#6-faq)

---

## 1. What Sterlings Works does

On your computer, a small desktop app (Sterlings Watch) watches which application is in front, whether you are away from the keyboard, and (if the browser extension is installed) which website domain you are on. That data is attributed to **you** only after you sign in.

In the web dashboard you can see:

- Net working time for the day or a date range
- Applications and websites used
- A timeline of activity
- Breaks and confirmed idle periods

Admins see the same for the whole company, plus live status, devices, idle policy, and reports.

**Important:** Sitting still is not automatically “not working.” Reading, reviewing a document, or being in a meeting still counts as work. Only **confirmed** idle time and intentional breaks are deducted.

---

## 2. Privacy — what is and is not recorded

### Recorded

| What | Example |
|---|---|
| Application name | `Code`, `Slack`, `Zoom` |
| Window title | Document or chat title shown in the window |
| Active / away from keyboard | Time since last mouse or keyboard input |
| Website domain (optional) | `github.com`, `docs.google.com` |

### Not recorded

- Screenshots or screen recordings
- What you type (keystroke contents)
- Microphone or camera
- File contents
- Activity while nobody is signed in on that machine

Full browser URLs may be stored for classification, but the dashboard normally shows **domains only**. Seeing full URLs requires a permission your admin can grant.

---

## 3. Employee guide

### 3.1 Install the desktop app

Your admin will give you an installer (macOS DMG or Windows setup program).

#### macOS

1. Open the DMG your admin provided (for example **Sterlings Watch**).
2. Drag the app into **Applications**. Do not run it from the DMG window.
3. Open **Applications** and launch the app, or run the setup command in the DMG if one is included (for example **Setup Sterlings Watch.command**).
4. When macOS asks, allow **Accessibility** (and Screen Recording if prompted). Without Accessibility, window titles cannot be read.
5. Look for the menu-bar icon and sign in when the Sign In window appears.

If macOS blocks an unsigned internal build, your admin will tell you how to clear quarantine for that package. Production builds should be signed so employees do not need that step.

#### Windows

1. Run `sterlingsworks-agent-setup.exe` (or the installer your admin sent).
2. Follow the setup wizard. The app can start with Windows if you leave that option enabled.
3. Sign in when prompted.

Silent install (IT only): `sterlingsworks-agent-setup.exe /SILENT`

### 3.2 Sign in

1. Click the menu-bar icon (**SW** or the Sterlings logo).
2. Choose **Sign in…** if the window is not already open.
3. Enter the email and password your admin created for you.
4. Optional: leave **Remember Me** on so you stay signed in after reboot.

After a successful sign-in:

- Activity from this machine is attributed to you.
- Only one person can be signed in on a machine at a time.
- You can only have one active agent session at a time (signing in elsewhere ends the previous session).

If you close the Sign In window without signing in, the app keeps running but **does not upload** activity. Use **Sign in…** on the menu whenever you are ready.

### 3.3 Sign out

Use this when someone else needs the computer, or at the end of your day if your company requires it.

- Menu bar → **Sign out**
- Or ActivityWatch / Sterlings tray → **Sterlings Sign out** (classic tray builds)

Signing out stops uploads from this machine until someone signs in again.

### 3.4 Activity Check (“Are you still working?”)

If there is no keyboard or mouse input for a while (default about five minutes), and you are not in a recognized meeting or reading app, you may see an **Activity Check** popup with a countdown.

| Choice | Effect |
|---|---|
| **Continue Working** | You stay marked as working. No idle session is created. |
| **Start Break** | You enter a break. Break time is deducted from net working time. |
| **No answer** before the countdown ends | Confirmed idle starts. That idle time is deducted. |

Notes:

- Moving the mouse or typing while in confirmed idle brings you back to working immediately.
- A break does **not** end when you type or move the mouse. Click **Resume Work** when you are back.
- Sleeping the laptop or losing Wi‑Fi does **not** end a break. The break keeps counting until you **Resume Work**, hit the break time limit (default 1 hour), sign out, or the work day ends.
- Confirmed idle is different: if the device goes offline while idle, that idle session closes at the last heartbeat; time asleep is untracked.
- If the screen is locked or the monitor is off but the computer is still awake, the check may still run on the server even if you cannot see the popup.

### 3.5 Your web dashboard

Open the company dashboard URL in a browser and sign in with the same email and password.

| Page | What you see |
|---|---|
| Home / Dashboard | Net working time, presence, and summary cards |
| Activity | Timeline of what you were doing |
| Applications | Time per application |
| Websites | Time per domain |
| Reports | Export your own reports (formats your company enables) |
| Profile | Account details and whether full-URL viewing is allowed |

Change your password under **Settings** (or ask an admin to reset it).

### 3.6 Day-to-day checklist

1. Start your computer and launch Sterlings Watch if it does not start automatically.
2. Confirm the menu-bar icon shows you as signed in.
3. Work as usual. Answer Activity Checks when they appear.
4. Use **Start Break** for lunch or intentional pauses; **Resume Work** when you return.
5. Sign out if the company policy requires it, or when handing the machine to someone else.

---

## 4. Admin guide

### 4.1 Sign in to the admin dashboard

Open the company dashboard URL and sign in with an **admin** account. Admin pages live under `/admin`.

| Path | Purpose |
|---|---|
| `/admin` | Company overview and live activity feed |
| `/admin/employees` | Create and list users |
| `/admin/employees/:id` | One employee’s detail, permissions, password reset |
| `/admin/devices` | Machines that have checked in |
| `/admin/idle` | Idle / meeting / reading policy |
| `/reports` | Company or per-employee exports |
| `/settings` | Your own account password |

### 4.2 Create employees

1. Go to **Admin → Employees**.
2. Create a user with name, email, and a temporary password (minimum 8 characters).
3. Give the employee that password and the desktop installer.
4. Optionally open the employee detail page to:
   - Enable or disable the account
   - Grant **full URL** viewing (`canViewFullUrls`)
   - Reset their password (this signs them out of all sessions)

If agent self-registration is enabled on the server, employees may create their own account from the desktop Sign In window. New accounts may stay disabled until you activate them, depending on server settings.

### 4.3 Devices

Devices appear automatically when an employee signs in on a machine. You do not need to pre-assign hardware for normal use.

Use **Admin → Devices** to see hostnames, who is bound, and last-seen status. Emergency rebinding is available if a machine is stuck to the wrong person.

Shared machines: the current signed-in employee owns the activity. Ask people to **Sign out** before the next person signs in.

### 4.4 Idle policy

**Admin → Idle** controls how long someone can sit without input before an Activity Check, how long the popup waits, and which apps or sites count as meetings or reading.

Typical defaults (your org may differ):

| Setting | Meaning |
|---|---|
| Passive threshold | After this long with no input, status becomes “passive work” (still working) |
| Idle timeout | After this longer wait, the system decides meeting / reading / possible idle |
| Popup countdown | How long the Activity Check waits before confirming idle |
| Meeting matches | Apps or URLs that count as meetings (always working, no popup) |
| Reading matches | Apps or sites that count as reading (working, capped) |

Only **confirmed idle** and **breaks** reduce net working time. Passive work and meetings do not.

### 4.5 Live feed and reports

- **Admin dashboard** — who is online, working, on break, or idle right now.
- **Reports** — export JSON, CSV, XLSX, or PDF for the company or one employee over a date range.

### 4.6 Rolling out the desktop app

1. Build or obtain the macOS DMG and/or Windows setup with your live ingest URL configured.
2. Distribute the installer (IT portal, email, MDM).
3. Tell employees to install, allow Accessibility on macOS, and sign in.
4. Confirm devices appear under **Admin → Devices** and events show on the live feed.

Technical packaging steps for IT: [scripts/enterprise/README.md](./scripts/enterprise/README.md).

---

## 5. Troubleshooting

| Problem | What to try |
|---|---|
| No Sign In window | Click the menu-bar icon → **Sign in…** |
| Signed in but no activity in the dashboard | Confirm the desktop app is running, you are signed in, and the computer is online. Wait a minute and refresh. |
| macOS: no window titles / wrong app | System Settings → Privacy & Security → **Accessibility** — allow Sterlings Watch / ActivityWatch. |
| Activity Check never appears | You may be in a meeting or reading app, or idle timeout is longer than you expect. Ask admin to check Idle settings. |
| Stuck on break | Click **Resume Work** on the break dialog. Input alone does not end a break. |
| Wrong person on this Mac | **Sign out**, then the correct person signs in. |
| “Already signed in elsewhere” | Sign out on the other machine, or wait for that session to end; only one agent session is allowed per employee. |
| Computer was asleep | Offline gaps are untracked. Working time resumes after wake once heartbeats return. |

### Logs (if IT asks)

| OS | Agent log |
|---|---|
| macOS | `~/Library/Logs/sterlings-idle-agent.log` |
| Windows | `%APPDATA%\SterlingsWorks\idle-agent.log` |

---

## 6. FAQ

**Does Sterlings Works take screenshots?**  
No.

**Does it see what I type?**  
No. It only knows how long since the last key or mouse movement, not the content.

**Is activity uploaded when I am not signed in?**  
No. Uploads stop until someone signs in.

**Why did I get an Activity Check while I was reading?**  
Reading only skips the popup for apps and sites your admin listed. Everything else may prompt after the idle timeout.

**Why doesn’t moving the mouse end my break?**  
Breaks are intentional. Use **Resume Work** so accidental input does not cancel them.

**Can two people share one laptop?**  
Yes. Only one can be signed in at a time. Sign out between users.

**Where do I change my password?**  
Web dashboard → **Settings**, or ask an admin to reset it on your employee detail page.

---

## Related documents

| Document | Audience |
|---|---|
| [DOCUMENTATION.md](./DOCUMENTATION.md) | Architecture, API, deploy (engineering) |
| [enterprise-agent/README.md](./enterprise-agent/README.md) | Desktop agent internals and install scripts |
| [scripts/enterprise/README.md](./scripts/enterprise/README.md) | Building Mac/Windows employee packages |
| [activitywatch-dashboard/DEPLOY.md](./activitywatch-dashboard/DEPLOY.md) | Hosting the web dashboard |

---

*Sterlings Works user guide · August 2026*
