# Docket

Docket is a personal task list that runs in a browser on a phone and on a computer. Every task carries three traits: a tier (Prio, Active, Archived), a domain (Work, Health, Studies, Admin, Personal) and a where (Phone, Desk, Home, Out). Capture takes a title only. The app guesses the traits from the title, marks each guess with a question mark, and keeps a correction as a rule for next time.

The data lives in a Google Sheet that you own. The app keeps a full copy on each device, works without signal, and syncs when it can.

## Domains

A task's domain is the first of these tests that fits it:

1. A venture or an outside counterparty owns the outcome: **Work**.
2. It is about the owner's body or care (gym, checkups, medicine, labs, health insurance): **Health**.
3. It is structured learning: **Studies**.
4. It restores or keeps a baseline and recurs (chores, bills, finance upkeep, household restocking, pet supplies, barber visits): **Admin**.
5. Anything else that moves something forward: **Personal**.

The guesser follows the same order: when a title holds words for two domains, the one earlier in this list wins. A title with no domain word is guessed as Personal.

## What it does

- **Home** is a recommendation for the day, in sections. On a phone it opens with an Up next panel for the first task of the day, with Done and Later (Later only hides it for the session); the Core progress and a due routine sit on one line under it, and the header and tab bar fold away as you scroll down. On Home, one row of picker chips sets where you are (automatic by default, and following a calendar event that has a location), whether a laptop is at hand, and a domain; on Today, one sideways-scrolling row holds four chips for the days shown (Today, Tomorrow, 3 days, Week) and, for the Today range, the same context chips after a thin divider; Refresh sits beside Select in the header, and on a phone dragging down from the top of a list syncs too. Below come a "Due today" section, an optional daily core (ordered items, then any-time items) as a strip with a progress ring, whose title folds it down, the day's fixed events and timed tasks, then the top few tasks that fit, a pool of everything else that fits, and one collapsed row for what does not fit now. Buy items on the Buy list are ranked with the tasks and follow the same rules, and carry a small bag mark beside their title; wish-list and archived Buy items stay off the day unless picked. The order comes from the sheet, where an assistant saves a ranking with a short reason for each task; without one, the app orders by tier, due date and creation. A pin on a row picks the task for today. Tomorrow, three days and a week keep the plain timeline.
- **Today** puts everything for today in one ordered list: what is due, the core, the day's events and timed tasks, Next up, then what else fits below a fixed Also fits label, and anything done at the end. When the assistant has written the day's sequence (an `Outline` row in the Order tab), its open tasks and core items lead the list, numbered, and Home shows them first under Do next; each one leaves the list when it is ticked or done. It starts in order of time, and the owner drags rows into his own sequence (hold a row on a phone, drag it with the mouse on a computer); the order is kept for the day and reaches his other devices at their next sync (once the sheet runs script 1.13.0 or later; before that it stays on the device).
- **Buy** holds three lists, chosen with chips that show their counts: To buy (a tick-off list grouped by shop, with online orders in their own group), the Wish list (things saved up for, never planned) and Archived. Opening a shop from the Buy row on Home shows a slim strip at the top with the shop's name, the items left and a Show all button. A task's details turn it into a Buy item and back, and a Buy item's details move it between Prio, To buy, Wish list and Archived.
- **All** groups open tasks by tier, domain or where (one chip each), with a search field above and a Filter chip that reads "Filter · 3" when three filters are on. The filter opens as a sheet on a phone (a popover on a computer) that stays open while you choose, shows how many tasks match, and closes with Done. The search covers everything, including tasks that are done or dropped. Grouping by where puts errands in the order of their places, so one trip covers them.
- **The details card.** Tapping a task opens a card: its title and note as plain text you can edit, one quiet line that lists only what is set (date, domain and where, calendar block, waiting, week), each fact kept whole, and four buttons: When, What, Waits for and More. Each opens a focused editor, so nothing is crowded on the card. Tapping the title or the note on a phone opens the card to full height with the note as large as the screen allows and a Done button that stays at the top while a long note scrolls beneath it; a long note shows a Show all action under its fade at rest. On a computer the card opens in place under the row. Changes save as you make them.
- A task can wait for one other task. A chain of such steps shows only its first unfinished step as actionable.
- **Select** ticks several tasks so one choice changes all of them: tier, domain, where, date, done or dropped, with Undo. The header reads Select, and a bar with the count and the actions (one button, Mark done, and a quiet Drop) replaces the tab bar.
- **On a computer**, a side bar (full or icons only) holds the three tabs, Add task and the sync status; the main area has two columns that scroll on their own, with the Up next panel once at the top of the first; All and Buy use the width in two balanced columns from 1100 px. Phone and computer share one look, which Ledger also uses.
- **Show from** holds a task back until a date: before it the task shows only under Later in All, and on the date it returns by itself. A task due by then shows anyway.
- **Target week** names the Monday of the week a task should be finished in. During that week it sits in a This week section on Home, apart from the day's lists; a dated goal shows on its day. A goal still open after its week carries over into Next up every day, marked Carried over, until it is done. The details set it with one tap: This week, Next week or No week.
- Routines come due as suggestions to accept or skip. They never add tasks by themselves.
- A task with a date and a time can block that time on Google Calendar. Moving the event moves the task. Blocks can take a colour by where and domain, set in the Settings tab (Block colours).
- A calendar event can stand for tasks: a line `Docket: <ID>, <ID>` in its description links them. Ticking an event with one task closes that task; an event with several opens them under it to tick one by one. The tasks keep their own rows too.
- Every row lines up on one title edge; the time or date sits at the right, ahead of the muted details, in red when overdue. Every control has a 44 by 40 px tap area on a phone, and the details card, Settings and the add sheet keep the keyboard focus inside and give it back when they close. From 900 px the side rail minimises itself under 1100 px.
- Rows swipe on a phone, and drag with the mouse on a computer. Right means done; left takes a task off today, or adds one to today when it is not in the day's plan. A short swipe opens the action button so its label can be read and tapped; a long swipe past the point where the button pops does it on release. Tasks read Mark done, and Not today or Add to today (Also fits, Everything else, All and Buy; it picks the task, as the pin does); events read Mark task done, Show n tasks or Details, and Hide from today. A done block and a hidden event leave the Timeline, and its last row shows them again. Sheets slide up and can be dragged down to close. Add a task opens a sheet above the keyboard with the title field ready. A phone turned on its side keeps the phone layout; the header, tab bar and capsule are solid, and a right swipe that starts at the very left edge is left to the system. None of this changes the sheet or the calendar, apart from ticking a task.
- The plan can be read for today, tomorrow, three days or a week. A calendar event opens its details in the app, where its title, day and times can be changed; the change goes to Google Calendar at the next sync. A repeating event offers **This event** or **All events**. Moving the times of all events needs one extra step in the script editor: **Services > Google Calendar API > Add**, then a new deployment version.

## Set up

1. Create a Google Sheet. Open **Extensions > Apps Script**, replace the editor's contents with `apps-script/Code.gs`, and save.
2. In the Apps Script editor, open **Project Settings** and set the time zone you live in.
3. Reload the sheet. Choose **Docket > Set up or upgrade this sheet** and approve the permissions it asks for (the sheet, your calendar, and a timer that runs every 10 minutes).
4. In the Apps Script editor choose **Deploy > New deployment > Web app**, with **Execute as: Me** and **Who has access: Anyone**. The key from step 6 is what protects the data.
5. Copy the **Web app URL** that the deployment shows (also under Deploy > Manage deployments). It ends in `/exec`.
6. Back in the sheet choose **Docket > Show connection code** to get the key. The connection code is the Web app URL, then `#`, then the key.
7. Open the app, tap the status button at the top right (on a computer, at the bottom of the side bar), paste the code, and choose **Save and sync**. Repeat on each device.

On an iPhone, open the app in Safari and choose **Share > Add to Home Screen** so it opens like an app.

To host your own copy, fork this repository and turn on GitHub Pages for the `main` branch.

## Updating

The app opens from the copy on the device and updates itself in the background, so a new version shows the launch after it was fetched (a second launch with signal). An app that stays open in memory (an installed app on a phone often does) is told when a newer copy is on the device, and again each time it comes back to the front: a quiet message, **Update ready**, offers **Reload**. It never reloads by itself, and nothing waiting to sync is lost by reloading. When `apps-script/Code.gs` changes, paste the new file over the old one, run **Docket > Set up or upgrade this sheet**, then choose **Deploy > Manage deployments > Edit > Version: New version** so the web address stays the same.

## The sheet

| Tab | Purpose |
| --- | --- |
| Tasks | One row per task. The app is the usual way to change it. Seven columns (Position, Reason, Pairs with, Soft date, Lead days, Assessed at, Picked on) hold the saved order and the day's pick; only Picked on comes from the app. The last two, Show from and Target week (a Monday), come from the app, the Inbox or Edits. |
| Routines | One row per routine: title, optional steps separated by `>`, traits, cadence (`Fixed` or `After`), and every (a number of days, or weekday names for `Fixed`). |
| Rules | Keyword, trait, value, origin and match. With Match blank, the keyword counts anywhere in a title and the longest one found wins; corrections made in the app land here. Rows with a Match are the words the app guesses from: `word` (a whole word, with an ending such as -s, -ed or -ing), `start` (the same, as the title's first word only) or `buy` (a whole word in a Buy item, where Phone means order online). A blank-Match row outranks any word. |
| Settings | Calendars to show, the calendar that receives blocks, the day counts the app uses, the two Reminders list names, and Block colours (such as `Out=1, Work=2`: Where or Domain names with a Google Calendar colour ID, first fit wins). The Today rows are Core (items separated by commas; `Name @ Place` is an outing), Core divider, Any time today, Core days (`Daily`, or names such as `Mon-Sat`) and Top section (tasks). |
| Inbox | Rows added here become tasks at the next sync or within 10 minutes. An assistant or a script can write here without touching the Tasks tab. A row can switch on a calendar block and its length, and set Show from and Target week (YYYY-MM-DD; a Target week on any day is stored as its Monday); the new task's ID is written back next to the row. |
| Edits | Task ID, field and new value (Show from and Target week included; a blank value clears them). Each row is applied once and marked Done or Refused with a reason. A row with Task ID `Core`, Field `Tick` or `Untick` and the item's name ticks the day's core from outside the app. |
| Browse | A readable copy of the open tasks, rewritten after each change. |
| Order | Rows an assistant appends to rank tasks: Task ID, Position, Reason, Pairs with, Soft date, Lead days. A blank cell keeps the stored value, a single hyphen clears it. A row with Task ID `Outline` names the day's sequence in its Reason cell: an optional date first (YYYY-MM-DD, today when left out), then task IDs and core codes (`c0` for the first core item, `a0` for the first Any time today item) in the order to do them. Words it does not know are skipped. Each row is applied once and marked Done or Refused with a note. |
| Index | A copy of the open tasks with their saved order, Show from and Target week, rewritten after each change, for the assistant to read. |
| Changes | What is new or different since the assistant last ranked: new, edited and unblocked tasks (a task whose Show from date has come counts as unblocked), closed tasks, and calendar events added, moved or cancelled. Rewritten at each sync. |
| Events | The script's snapshot of the next seven days of calendar events, with a note when one was added, moved or cancelled. |
| Day | One row per date: the core ticks from the app, the tasks picked and finished that day, and the day's sequence the assistant named (tasks and core codes, in order). |
| Method | Free-form lines the assistant keeps about how it ranks (date, line, approved). The script never reads it. |

## Privacy

The repository holds code and invented sample data only. Task titles, the names of people and places, calendar IDs, the sheet ID and the connection key exist only in your sheet and on your devices. The code holds no word lists and no colour scheme: the words the app guesses from, names, saved corrections and block colours all live in your sheet.

## Development

```
node test/run.js            # the quick tests, about 20 seconds: files, the sheet script, and saving, syncing and offline
node test/run.js all        # the same and every screen, about 5 minutes more; run it before a release
node test/policy.js         # after any edit to the script in index.html: writes its new hash into the security policy
```

They need Node, Playwright, Chrome and openssl, and never contact a real sheet. `.claude/skills/verify/SKILL.md` says how to use them on a change.

`ARCHITECTURE.md` describes how the parts fit together.

Fonts: Inter and Space Grotesk, SIL Open Font License 1.1 (see `fonts/README.md`).
