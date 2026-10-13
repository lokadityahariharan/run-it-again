# Run It Again — Spec

Status: draft v1 (2026-09-28)

## 1. Goal and users

Run It Again turns a team's Synergy scouting film into short, auto-generated quizzes, so players learn an opponent's personnel and tendencies before they play them. A typical use is **5–10 minutes during or right after a film session**.

Built for Carnegie Mellon first, but designed so other programs can use it later: "our team" is a per-program setting, never hard-coded.

| User | What they do |
|---|---|
| **Player (solo)** | Takes a quiz on their own phone or laptop, at their own pace. |
| **Player (live)** | Answers on their phone while the coach runs a Kahoot-style session on the projector. |
| **Coach** | Picks the opponent, runs live sessions, and reviews results: per-player scores, team weak spots, and trends over the season. |

## 2. Core experience

### Quiz scope
- The default quiz scope is the **upcoming opponent**, drawing on every game against that team (e.g. both Emory games).
- Coaches can pick **any team** in the data.
- **Self-scout:** the home team is hidden from team pickers by default. A coach can turn on self-scout to quiz on the home team's own possessions.

### Question mix
Each quiz mixes video questions (§5.1) and stat/tendency questions (§5.2). After a stat question is answered, one or more supporting clips are shown as evidence.

### Home screen
Every player sees two paths side by side:
- **Watch on your own** (Edpuzzle-style solo quiz).
- **Join live** (Kahoot-style): type the 4-digit session number shown on the projector, or tap a running session. This path is always shown. Guests are asked to sign in first, because live results are tracked by name.

Coaches also see a strip with **Host a live session** and **Results**.

### Solo quiz
1. Pick a team (defaults to the upcoming opponent) → Start.
2. For each question: the clip plays (or pauses at a set point for prediction questions), the answer choices appear, and the timer runs.
3. After answering, show the correct answer and replay the clip, or the rest of the clip for prediction questions.
4. The end screen shows the score and lists missed questions with their clips.

### Live session (Kahoot-style, with a live leaderboard)
1. The coach starts a session from the host screen (projector) and players join from their phones.
2. **The projector** shows the clip and question. **Phones** show only the answer buttons and timer.
3. **After each question, the projector shows** the correct answer, a replay of the clip, and an **anonymous answer split** (e.g. "60% P&R BH · 40% Handoff"). No names.
4. **Live leaderboard** (changed 2026-10-01; this was originally private scores):
   - After each answer reveal, the next press shows the scoreboard: the top 5 by name with points, what each just earned, and streaks.
   - The end of the session shows a podium (top 3) and full standings.
   - Phones show "+850 · 3rd of 12 · 4,250 points" and the player's final place.
   - **Points follow Kahoot's formula:** a correct answer earns 1,000 × (1 − time ÷ 20 s ÷ 2), so 1,000 instantly and 500 at the buzzer. Answer streaks add +100 per consecutive correct answer after the first, up to +500. Logic is in `web/lib/kahoot.ts`.
   - Points only drive the live leaderboard. Coach dashboards still measure questions right.
   - Players reach the session from the home page or at `<site>/live`. Opening it joins them automatically.
   - The projector drives the pace. Answers open when the clip freezes or ends, and the answer is revealed when the 20 s timer ends or everyone has answered. Enter, space, →, or a presentation clicker advances.
   - The session state lives in the database. Supabase Realtime only tells phones "something changed" and they re-fetch, with polling every 3–4 s as a backup. A spoofed realtime message can't change anything.
5. The coach sees named results in the dashboard afterward.

### Timing and scoring
- **Default length: 10 questions**, which fits the 5–10 minute target. Coaches can choose 5, 10, or 15.
- **Timer: 20 s per question** (configurable). It starts when the answer choices appear, after the clip ends or pauses, so playback time doesn't count against the player.
- **Score = number correct.** There is no speed bonus. An unanswered question counts as wrong.

## 3. Data source and ingest

### Input
Synergy clip exports, one folder per game, dropped in unchanged:

```
<Away>@<Home> - <Mon D, YYYY>/
  Export.csv    one row per clip
  Edit.asx      playlist (redundant: row # N ↔ video/N.mp4)
  video/N.mp4   the clips
```

### Ingest rules
`ingest/ingest.py` reads every game folder and writes `data/clips.json`. `ingest/publish.py` then loads that file into Supabase and uploads clips to R2. Both are idempotent: re-running them on the same folders gives the same result.

1. **Game identity:** the game is identified by the `Game` code and `Date` from the CSV (e.g. `NYU@CMT` on 2/8/2026). Game id format: `2026-02-08-nyu-at-cmt`. Duplicate folders for the same game are ignored.
2. **Clip ↔ video:** the Nth **row position** in `Export.csv` is `Edit.asx` entry N and `video/N.mp4`.
   - Don't use the `#` column: Synergy renumbers it when an export contains duplicated clips (as in the WashJefferson export).
   - Ingest checks each row's duration against the playlist entry at the same position, and fails if they don't match.
   - Rows with identical media in/out points, clock, and Synergy String are duplicates (their video files are byte-identical). Only the first is kept. *Found:* 13 in WashJefferson, 1 in RochesterNY.
3. **Offense team:** the `Team` column is the team on offense for the clip.
4. **Player ↔ play type:** these are parsed from **`Synergy String`**, not the `Player` column, because `Player` also lists defenders.
   - Split the string on ` > `. Each token matching `^<jersey> <Name>` starts a new action. The next token is the Synergy play-type label, and the tokens after it are details. The final token is the result.
   - Pair the actions, in order, with the comma-separated `Play Type` column (the short labels, e.g. `P&R BH`).
   - *Verified:* in all 3,898 tagged clips, the number of player tokens equals the number of play types.
   - Example: `4 Darren Rubin > P&R Ball Handler > … > 1 Carnegie Johnson > Spot-Up > … > Make 3 Pts` gives Rubin → `P&R BH` (1st action) and Johnson → `Spot Up` (2nd action).
   - The **primary player** is the first action's player.
5. **Clips with a blank `Play Type`:**
   - `Non Possession` (≈1,280) and `No Play Type` (≈310) are stored but excluded from quizzes.
   - The ≈12 blank-type clips whose Synergy String shows a real play type are recovered from the string.
6. **Result buckets**, stored for future stats. Quizzes do **not** ask how possessions end (§5.1):

   | Bucket | Raw `Result` values |
   |---|---|
   | Make | `Make 2 Pts`, `Make 3 Pts` |
   | Miss | `Miss 2 Pts`, `Miss 3 Pts` |
   | Turnover | `Turnover`, `Shot Clock Violation` |
   | Fouled | `Free Throw`, `Foul`, `Non Shooting Foul` |
   | *(not used)* | `Run Offense`, `No Violation`, `1 Pts`, `0 Pts`, `Kicked Ball`, blank |

7. **Home team:** each program sets which `Team` value is its own (CMU: `Carnegie Mellon Tartans`). In every game, the other team is the opponent.

### Current data (CMU, 2025–26)
- 24 games, about 5,300 clips, 21 teams.
- 10 play types: Spot Up, P&R BH, Transition, Off Reb, Post Up, Cut, Handoff, P&R Roll Man, Iso, Off Screen.
- About 65 GB of video. Clips are 2–40 MB each, with a median of 12 MB.

## 4. Data model (Supabase Postgres)

The full SQL, including access rules, is in `supabase/schema.sql`. Below is a summary; the SQL is authoritative where they differ. For example, codes live in a separate `org_codes` table so the public site can't read them.

Every row belongs to an `org` (one program), so multiple schools can share one deployment. Access is limited per org using Supabase row-level security.

```
orgs            id, name, home_team_name, player_code, coach_code, self_scout_enabled
games           id, org_id, game_code, date, home_team, away_team, folder_name
clips           id, game_id, clip_no, offense_team, period, clock, duration_s,
                result_raw, result_bucket, synergy_string, video_path, quizzable
clip_actions    clip_id, seq, player_name, jersey, play_type        -- seq 1 = primary
team_players    org_id, team, player_name, jersey                   -- derived roster
members         id, org_id, display_name, role (player|coach)       -- app users
quiz_attempts   id, org_id, member_id, team, mode (solo|live), live_session_id,
                started_at, finished_at, score, total
answers         attempt_id, question_idx, question_type, fact_key, clip_id,
                chosen, correct_answer, is_correct, answered_ms
live_sessions   id, org_id, host_member_id, team, status, current_question, join_code
```

`fact_key` identifies the tendency a question tests (e.g. `player:Darren Rubin:top_action`). The coach "weak spots" view is built by grouping answers by `fact_key`.

## 5. Question generation (auto-generated only)

Questions are generated when a quiz starts, from the selected team's quizzable clips. Wrong answer choices always come from the **same team**: its own players and the play types it actually uses.

### 5.1 Video questions

| Type | Clip behavior | Question | Answer source |
|---|---|---|---|
| Name the play type | Plays in full | "What play type is this?" | Primary action's `play_type` |
| Name the player | Plays in full | "Who's the primary player?" | Primary action's `player_name` |
| Predict the action | Pauses at **30% of the clip, at least 2 s in** | "What are they running?" | Primary action's `play_type` |

- The pause points are rules, not hand-picked: Synergy doesn't record when the decision happens. The offsets are tuning parameters to adjust after playtesting.
- Prediction questions resume playback after the player answers.
- **Scouting reads** (`name_read`):
  - Watch the clip, then say how the player played it, from the Synergy String details (`web/lib/synergy.ts`).
  - Covered: ball-screen read (uses it and drives, pulls up, or passes; or rejects it), ball-screen spot, post move, post shoulder, spot-up move (catch-and-shoot or drive direction), screener's action (roll, pop, slip), isolation direction, handoff read, off-screen cut, and cut type.
  - Prompts name the player and role, e.g. "Who's the ball handler in this pick-and-roll?" or "Watch #4 Darren Rubin. What's the play type?"
- **Defensive calls** (`defend_read`, added 2026-10-13 after feedback that questions were too simple):
  - The clip freezes before the action, like a prediction question, and asks for the right defensive response, e.g. "Freeze. Ball screen coming for #4 Darren Rubin. What's your coverage?"
  - The answer is the counter to the player's **habit** (their most common read, from at least 4 actions), not to what happens in that one clip. Only clips where the player shows that habit are used, so the replay after the answer shows why.
  - The answer key is a table in `web/lib/synergy.ts` (`defense` on each read). **It encodes coaching judgment, and coaches should review it against their own scheme.**

    | Habit | The call |
    |---|---|
    | Ball screen: uses it and drives | Go under and wall off the drive |
    | Ball screen: uses it and pulls up | Go over the top and contest the pull-up |
    | Ball screen: uses it and passes | Keep it two-on-two; stay home on shooters |
    | Ball screen: rejects the screen | Sit on the reject; don't jump the screen |
    | Screener: rolls / pops / slips | Drop and protect the rim / Stay attached and close out on the pop / Don't show early; stay home for the slip |
    | Spot-up: catches and shoots | Close out hard, high hand on the shot |
    | Spot-up: drives left / right / middle | Close out short and take away the left drive / the right drive / force baseline |
    | Post: left / right shoulder | Take away that shoulder; force the turn the other way |
    | Isolation: drives left / right / pulls up early | Force the ball right / left / Crowd the ball; take away the early jumper |
    | Handoff: attacks the rim / shoots | Go under and keep the ball out of the paint / Get over the handoff; take away the jumper |

  - Wrong choices are the other calls for the same situation. Off-screen cuts, cuts, ball-screen spot, and post moves have no call yet.
- **Confidence:** after picking, and before the reveal, players rate "How sure are you?" (Guessing, Fairly sure, Certain), stored in `answers.confidence`.
  - Solo: picking stops the timer, then the rating comes.
  - Live: the pick locks in immediately, and the rating is accepted until answers close.
  - Feedback flags confident misses and lucky guesses.
  - **Coaches see every rating:**
    - Each quiz's "Answers" page shows the pick and "how sure" for every question.
    - The session grid shows a C/F/G letter per answer (certain / fairly sure / guessing), with certain misses outlined.
    - Each player's page has a "How sure vs. how right" table.
    - The players list has a "Certain but wrong" count, and weak spots name who was certain but wrong.
    - The projector shows only an anonymous count.
- **No outcome questions.** Quizzes cover play types, personnel, and tendencies, never whether a possession ended in a make, miss, or turnover (coach decision, 2026-09-28). Feedback names only the player and play type, not the result.

### 5.2 Stat and tendency questions
These are the four modes in today's `filmquiz.py`. They now use the corrected player ↔ play-type pairs.
- **Player → go-to move:** "What does X do most often?"
- **Action → player:** "Who runs the most P&R?"
- **Team → favorite action:** "What does the team run most?"
- **True/false:** a scouting statement to judge true or false.
- **Scouting read tendencies** (`stat_player_read`): e.g. "When #4 Darren Rubin gets a ball screen, what happens most?" A player needs at least 4 actions of that kind, with a clear most-common read.
- **Scouting-report calls** (`stat_defend_read`): the same habits and answer key as the defensive calls in §5.1, without a clip, e.g. "Scouting report: how do you close out on #24 AJ Harris?" Feedback gives the habit and how often, e.g. "catches and shoots, 7 of 9 times".

How many defensive questions each quiz gets is in §5.3.

To avoid trivia from small samples, a player needs **≥ 5 tagged actions** before they appear in stat questions.

### 5.3 Mix
- Default mix: **about 70% video, 30% stat**, with question types rotating so no type appears twice in a row.
- **Every quiz has defensive calls** (added 2026-10-13): at least one per 5 questions (1 in a 5-question quiz, 2 in 10, 3 in 15), spread through the quiz, on a clip when there's video and from the scouting report otherwise. This applies to solo and live quizzes. The only exception is a team with too little film to show any habit, or fewer habits than the minimum (e.g. Brandeis has two, so a 15-question quiz gets two).
- The same clip is not used twice in one quiz.

## 6. Accounts (team code + name)

- Each org has two codes:
  - a **player code**, which opens the quiz and live-join pages;
  - a **coach code**, which also opens the host screen, dashboard, and settings.
- On first visit, a user enters the code, then picks their name from the member list (coaches manage that list) or adds it. The device remembers the choice.
- Known limitation: anyone with the code can pick any name. That's acceptable for this use case. Google sign-in is a possible later upgrade.
- **How it's implemented:**
  - Codes are created with `python3 ingest/publish.py codes` and changed from the coach dashboard.
  - Sign-in sets an HMAC-signed, httpOnly cookie (`SESSION_SECRET`) that lasts 180 days. Removing a member signs them out everywhere.
  - Members, codes, attempts, answers, and live sessions are readable only by the Next.js server (secret key). Row-level security blocks the publishable key.
  - Answers are checked on the server for solo and live quizzes alike. The browser never receives answers ahead of time, so saved scores can be trusted.
  - Guests can still play solo quizzes; their scores aren't tied to anyone.

## 7. Coach dashboard

Tabs: **Players · Weak spots · All quizzes · Live sessions · Host live**. Built in M2/M3:
- **Players:** each player's quiz count, solo accuracy, live accuracy, and last quiz. Click a name to open their page, which shows accuracy per opponent and every quiz they've taken, split into solo (Edpuzzle-style) and live (Kahoot-style).
- **All quizzes:** every quiz, filterable by player, opponent, and style, 50 per page. A quiz opened but never answered isn't listed.
- **Live sessions:** every session, with a results grid per session (each player × each question: right, wrong with their pick, or no answer) and the percentage correct per question.
- **Accuracy rules:** live counts unanswered questions as misses. An unfinished solo quiz is judged on the questions answered so far.

Built in M4 (2026-09-29):
- **Weak spots:**
  - For one opponent, every tendency (answers grouped by `fact_key`) with the percentage answered right, weakest first, and who missed it.
  - Up to two clips to review per tendency: the clips players actually missed, or for stat questions, clips of that player running that play.
  - A tendency appears only after it has been asked 3 or more times, so a single miss doesn't count as a pattern.
- **Player trends:** accuracy by week (Monday-start) on each player's page, as a line chart with a hover tooltip and a table view. It uses the same accuracy rules as above.
- **Team settings** on the dashboard:
  - The upcoming opponent, the default team for solo quizzes, hosting, and weak spots.
  - A self-scout toggle that adds the home team to the team pickers. It's stats-only unless its clips were uploaded with `--include-home`.

## 8. Video storage and delivery

- The source clips stay on the owner's computer (an external drive is being considered). The ingest script records a `video_path` relative to the game folder.
- The hosted app streams clips from object storage, using **signed, expiring URLs**. The storage bucket is private.
- Clips must play inline on iOS and Android browsers: H.264 video, AAC audio, and the index at the start of the file so playback can start before the download finishes. *Verified:* the Synergy exports already meet this, so they upload as-is with no re-encoding.
- **Video is hosted on Cloudflare R2**, in a private bucket; the app hands out signed URLs. Streaming to viewers is free, and storage is $0.015 per GB per month after the first 10 GB (≈ $0.83/month for all 65 GB).
- Uploads go to R2 under `<org>/<game_id>/<clip_no>.mp4`.
- **On R2 now** (2026-10-01; opponent possessions only, both games each): Emory (183 clips, 2.27 GB), Chicago (160, 2.68 GB), WashU (168, 2.41 GB), Rochester (158, 2.23 GB). About 9.6 GB in total, just under the 10 GB free tier, so the next opponent will start a small storage bill. Other teams are stats-only until their clips are uploaded.

## 9. Stack

- **Frontend and server:** Next.js (TypeScript), deployed on Vercel.
- **Database, live updates, and storage:** Supabase.
  - Postgres holds the data in §4.
  - Supabase Realtime drives live sessions (Vercel's serverless functions can't keep the live connections open).
- **Video:** Cloudflare R2 (§8).
- **Plans and cost:**
  - Start on Supabase Free, R2's free tier, and Vercel Hobby (free, non-commercial use only), for about $1/month total.
  - Upgrade Supabase to Pro ($25/month) when the team starts relying on the app. Free projects pause after 1 week without use.
  - Vercel Pro ($20/month) is needed only if the app becomes commercial, e.g. schools pay for it.
  - Keep Supabase's spend cap on.
- **Ingest:** Python scripts (standard library only), run locally where the video lives:
  - `ingest/ingest.py` parses the exports into `data/clips.json`.
  - `ingest/publish.py` loads that into Supabase and uploads video to R2.
- The current `filmquiz.py` stays as a local prototype and reference until the milestone 1 demo replaces it.

## 10. Milestones

1. **M1 — Shareable solo demo** *(done 2026-09-28: deployed on Vercel, Emory clips on R2, verified on phone)*
   - Ingest with Synergy String parsing.
   - Supabase schema.
   - Next.js solo quiz with the full question mix (§5).
   - One opponent's clips uploaded.
   - A public demo link. No accounts: attempts are anonymous and not tracked.
2. *(done 2026-09-28; deployed)* **M2 — Teams and results:** orgs, team codes, members, saved attempts, and a basic per-player scores view.
3. *(done 2026-09-28; deployed. Leaderboard added 2026-10-01)* **M3 — Live sessions:** host screen, phone join, anonymous answer split, a Kahoot-style leaderboard.
4. *(done 2026-09-29; deployed)* **M4 — Coach insights:** weak spots by tendency, player trends, self-scout toggle, upcoming-opponent setting.
5. **M5 — Multiple programs:** onboarding a second school, uploading its own Synergy exports, and a data isolation review.

## 11. Open questions

1. ~~Video hosting~~ — decided: Cloudflare R2 (§8).
2. ~~Film sharing rights~~ — resolved 2026-09-30: authorization obtained from Synergy for the project's use of the exported data and clips. Keep the written authorization on file, and check its scope before new uses (e.g. other schools, AI/ML training, which section 4.3 of Synergy's terms names separately).
3. ~~Ingest language~~ — decided: Python (§9).
4. **Pause-point tuning:** the offsets in §5.1 need playtesting on real clips.
5. **Member list source:** coach-entered, or pre-filled from the home team's players in the exports (which misses players who haven't appeared on film yet).

## 12. Out of scope

- A native mobile app. The site runs in mobile browsers only.
- Data sources other than Synergy exports.

Not planned yet, but not ruled out:
- Coach-authored questions or an Edpuzzle-style editor.
- Google sign-in.
