## v2.9.14 — UI design review fixes

- **Dark mode:** primary buttons now use dark text on light blue (they had white text on pale blue). Teach announcement titles, number badges on tabs, red due dates, Delete buttons and progress bars are readable. Tables use dark borders.
- **Phones:** tab bars wrap onto a second line instead of hiding tabs off screen. Admin › Courses and Admin › Announcements turn into one card per row, so the Delete button is no longer cut off. The Gradebook keeps its columns, scrolls sideways with the student names pinned, and says "Swipe sideways to see every column". On a lesson, the lesson text comes first and the lesson list follows.
- **Text size and tap targets:** no text in the stylesheet is smaller than 12 px (84 sizes raised). Small buttons, links and the dashboard task titles are at least 40 px tall on phones.
- **Buttons:** one primary, one secondary and one danger style. Admin Edit/Delete links and the Community Join/Delete/Reply buttons now use them; links use the brand blue instead of the default Bootstrap blue.
- **Course pictures:** every subject has one colour, used in the catalog, on the dashboard and on Teach (they were different on each page).
- **Community:** each tab no longer repeats its own heading; classes and discussions show as cards. "1 replies" now reads "1 reply".
- **Admin:** each section shows its name and a short description ("Admin › Courses"). The quick-access strip that repeated the sidebar is gone, and the ↗ arrows are now → icons.
- **Student dashboard:** one "Continue learning" button (on the Up next card) instead of three; course cards say "Open course".
- **Assignments:** the hand-in form stays closed until you press "Hand in your work", so long assignment lists are shorter.
- **Wording:** "1 quiz questions" is fixed, "Enrol" is used everywhere, the filler bio "Instructor on LearnHub." is gone, and the stray ↵ key hint in the search box is removed.
- **Course level:** the API refuses an unknown level such as "Advanced" instead of quietly saving it as Beginner. An empty level still means Beginner.
- Includes all v2.9.13 fixes and the v2.9.12 ui-polish changes.
- Verification: all 77 tests pass (72 earlier + 5 new). Automated browser checks on 56 screen views (desktop, phone, light and dark) found no contrast failures, no text under 12 px, no content cut off at the right edge and no console errors.

## v2.9.13 — Fixes from the v2.9.12 review

- **Admin sign-in:** `ADMIN_EMAIL` is stored in lower case, so an email with capitals no longer locks the admin out. Existing accounts with capitals are fixed at start-up. A first start with an invalid `ADMIN_EMAIL` or an `ADMIN_PASSWORD` under 12 characters stops with a clear message. The password from `ADMIN_PASSWORD` is no longer printed to the log.
- **Many sign-ins at once:** password checks now wait in a queue (up to 15 seconds) instead of answering "server busy". 16 simultaneous sign-ins all succeed.
- **Community page:** discussions and live classes are filtered by course before the 100-item limit, so busy courses no longer hide a student's own discussions. Classes that ended over a week ago are hidden. Removed one database query per class.
- **Docker / HTTPS:** `SECURE=0` now really turns off the Secure cookie flag and HSTS (for plain-HTTP testing). Docs and `.env.example` explain that HTTPS is required otherwise.
- **Removing an instructor** keeps the live classes of the courses that move to the admin.
- **Admins** can edit, delete and reset quiz attempts on any course (Admin > Courses). Editing no longer changes the course manager. Teaching content (materials, assignments, grading) stays with the instructor, as before.
- **Chat notifications:** a busy chat leaves one unread notice per course instead of one per message.
- **Upload limits:** each person can upload 120 files an hour and keep up to 60 files / 250 MB that are not attached yet.
- **Cross-site protection:** changes are refused when the browser says they come from another website (`Origin` / `Sec-Fetch-Site`). `ALLOWED_ORIGINS` is available for unusual proxy setups.
- **Uploaded files** are served with a `sandbox` Content-Security-Policy (PDFs get a strict non-sandbox policy so browsers still show them).
- **Performance:** `/api/state` filters in SQL, and profile photos are served from `/api/photo/:id` instead of being embedded in every response. Backups copy files without freezing the server. Chat stops polling while the tab is hidden.
- AngularJS now runs with `ng-csp="no-unsafe-eval"` (no CSP probe warning).
- Docs updated: test count, bundled assets, sign-in lockout trade-off, AngularJS end-of-life note.
- Includes the v2.9.12 ui-polish changes (theme-aware top bar, admin sidebar icons, 44 px phone buttons, phone search button, tagline removed, "Start learning" / course-count wording).
- Verification: all 72 tests pass (59 earlier + 13 new regression tests).

## v2.9.12 — Sidebar collapse/expand control layout

- Fixed the collapsed sidebar header so the toggle sits beside the LearnHub emblem instead of overlapping it.
- Replaced the text chevrons with locally bundled Tabler SVG icons and kept the accessible Expand/Collapse navigation labels.
- Restored a working compact/expanded toggle between 641px and 900px; mobile continues to use the off-canvas menu.
- No API, data, role, or learning-workflow changes.
- Verification: all 59 tests pass on Node.js 22.13.0; collapse header layout is covered by regression tests.

## v2.9.11 — Local Tabler icon system

- Replaced navigation, dashboard KPI, quick-access, notification and key status glyphs with outline SVGs from Tabler Icons, selected from the user-linked Awesome Icons directory.
- Bundled a single local SVG sprite with 35 icons; no CDN, icon font, or network dependency at runtime.
- Included Tabler's MIT license and added regression checks for symbol references and server delivery of the SVG sprite.
- Preserved v2.2 styling, LearnHub branding, roles, LMS workflows and app data; no API or database changes.
- Verification: all 57 tests pass on Node.js 22.13.0; the SVG sprite was smoke-tested in Chromium.

## v2.9.10 — Fix PNG branding not displaying

- Fixed the static-file MIME allowlist: it now serves PNG branding assets as `image/png` (also adds JPEG, WebP and ICO support).
- Root cause: the v2.9.9 server only allowed HTML, JavaScript, CSS and SVG files, so the logo PNG requests returned 404.
- Added an integration test that fetches both branding PNGs from the actual server and verifies status, MIME type and PNG signature.
- Verification: all 55 tests pass on Node.js 22.13.0.

## v2.9.9 — Supplied LearnHub branding

- Added the user-provided LearnHub wordmark and LH education emblem as local, optimized transparent PNG assets.
- Replaced the app sidebar emblem, sign-in brand, certificate logo, admin welcome mark, favicon and touch icon with the supplied assets.
- Removed the checkerboard background from the emblem so it displays cleanly over the navy interface.
- All brand assets load locally; no CDN or API dependency was added.
- Verification: all 54 tests pass on Node.js 22.13.0; image references and PNG assets are checked by a regression test.

## v2.9.8 — Admin and learner portal redesign

- Applied the LMS v2.2 navy, amber and soft-neutral palette across the admin and student app shells, including sidebar active states, buttons, form focus rings and cards.
- Refined the admin control-center hero, KPI cards, platform-health and backup panels; retained existing data, routes and user-management actions.
- Simplified the student overview into a clean heading, progress KPIs, learning cards, task list, announcements and recent activity; removed redundant date/profile panels while keeping profile access in the sidebar.
- Preserved dark theme, responsive navigation, existing APIs and all learning workflows.
- Verification: all 53 tests pass on Node.js 22.13.0. No instructor login was created for browser testing.

## v2.9.7 — Instructor dashboard redesign in the LMS v2.2.0 style

- Rebuilt the instructor overview around the v2.2.0 navy, amber and soft-neutral palette.
- Replaced the gradient-heavy hero and duplicate quick-access cards with a clear heading, three data-backed KPI cards, announcements, and a responsive two-column course-card layout.
- Added a compact note distinguishing lesson-level file uploads during course editing from course-wide Materials added after saving.
- Applied the palette to the instructor sidebar, active states, buttons, cards and focus rings while retaining a readable dark-theme variant.
- Preserved existing course editing, lesson attachments, course tools, rosters, announcements, grading and deletion actions; no API or database changes.
- Verification: all 51 tests pass on Node.js 22.13.0. The instructor login wasn’t available for a browser smoke test; no preview account was created.

## v2.9.6 — Instructor color palette alignment

- Matched the instructor hero and date-card gradients to the admin page’s navy-to-teal palette.
- Aligned instructor metric, announcement and quick-access accent shades with the admin palette.
- Preserved the instructor dark-theme colors and subject-specific course-cover colors.
- Verification: all 50 tests pass on Node.js 22.13.0.

## v2.9.5 — Instructor workspace navigation and dashboard cleanup

- Grouped instructor Overview, My courses, and Create a course in the primary sidebar, while keeping Course catalog, Community and My profile available.
- Added direct course-list navigation with active-state behavior; course editing and course tools keep the Teaching navigation selected.
- Replaced the duplicate “Courses to manage” count with the real lesson total from the instructor’s courses.
- Removed repeated teaching-summary counts and clarified lesson-file uploads versus course-wide Materials.
- Preserved instructor routes, course editing, lesson attachments, course tools, rosters, announcements and responsive navigation.
- Verification: all 49 tests pass on Node.js 22.13.0.

## v2.9.4 — Admin navigation in the primary sidebar

- Moved Overview, the Management links (Students, Instructors, Admins, Courses) and the Platform links (Announcements, Backups) into the global left navigation for admins.
- Removed the duplicate admin-only section sidebar from the page content. Admin pages now use the full content area.
- Kept Course catalog and My profile in the same primary menu, existing routes and count badges, plus active states and mobile drawer behavior.
- No API, database, authentication or role-access changes.
- Verification: all 48 tests pass on Node.js 22.13.0; admin navigation smoke-tested in a browser.

## v2.9.3
- Reworked admin section navigation into a grouped, text-only left sidebar based on the approved reference.
- Moved the admin page heading into the content column and added a compact mobile grouped selector.

## 2.9.2
- Repositioned Admin sections into a dedicated vertical text-only sidebar beside the active admin page.
- Removed all navigation icons; retained section labels, counts, active states, keyboard focus, and mobile horizontal scrolling.

## 2.9.1
- Redesigned administrator section navigation into responsive icon-led section tiles with clearer active states and count badges.

# Changes

## v2.9.1
- Redesigned the Admin overview as a modern platform control center.
- Added a personalized welcome panel and role-management quick actions.
- Rebuilt platform KPI cards for students, instructors, courses, and enrolments.
- Added clearer platform-health and backup-status panels.
- Refined popular-course activity and newest-student panels.
- Added responsive layouts and dark-theme treatments.
- Preserved existing admin tabs, actions, data sources, APIs, and backend behavior.

## v2.8.0 — Instructor dashboard redesign
- Replaced the legacy instructor workspace overview with a dedicated responsive dashboard using the approved LearnHub design language.
- Added an instructor welcome area, teaching statistics (courses, enrolments, completions and lessons), course management cards, recent announcements, quick links, and a teaching summary.
- Preserved existing course editing, course tools, student roster, quiz-attempt reset and course deletion actions.
- Added a derived lesson-count helper using existing course data; no API, database or backend changes.
- Added responsive desktop, tablet and mobile layouts plus dark-theme styling.
- Verification: JavaScript syntax checks passed; all 46 existing tests passed.

## v2.5.2 — LearnHub shell foundation
- Introduced shared semantic design tokens aligned with the LearnHub navy, blue and cyan design direction.
- Refined shared top navigation, active and hover treatments, focus visibility and typography fallback.
- Added Light, Dark and System theme preferences; System follows operating-system color-scheme changes.
- Preserved existing routes, API contracts, database schema and role-specific workflows.
- Verified with the complete existing test suite: 46 tests passing.

# Changes

## 2.5.0 — Admin panel (2.4.0) and Community (2.3.4) in one version

The two lines of development are now merged. Version 2.5.0 is version 2.4.0 with the Community features and the
deployment files of version 2.3.4 added. Nothing was removed from either.

- **From 2.4.0 (kept as is)**: the tabbed Admin panel, a page for each user, giving a user a new password, and the
  Overview with what needs attention.
- **From 2.3.4 (added)**: Community & tools for students and instructors with Live classes, Discussions, Course chat and
  the Study helper, and the notifications they send. Database: four new tables (`live_classes`, `course_messages`,
  `discussions`, `discussion_replies`), created automatically on the first start.
- **Also from 2.3.4**: `Dockerfile`, `docker-compose.yml`, `DEPLOYMENT.md`, `.env.example` and `.dockerignore`.
- **Admins and Community**: as in 2.3.4, admins do not see Community & tools; they keep Course tools through the pages of
  users, as in 2.4.0.
- **Notifications** are checked every 15 seconds (2.3.4) instead of every minute.
- **Tests**: `npm test` runs 40 tests (the 39 from 2.4.0 and the Community test), all passing.

Upgrading from 2.4.0 or 2.3.4: stop the server, replace the program files and keep `lms.db` (make a copy first).

## 2.4.0 (16 October 2026)

A tidier Admin panel. Every student, instructor and admin now has **their own page**, so the lists only show names and
numbers and all the details and actions are in one place. An admin can **give a new password** to someone who forgot
theirs, which was not possible before. The Overview now says **what needs attention**.

The new password is the first part of ISS-20 in the analysis report. There is still no "forgot password" by email, and
admins still cannot enrol students or edit an instructor's course.

### New
- **A page for each user**: click anywhere on a row in Students, Instructors or Admins (address `#/admin/user/<id>`).
  - *Students*: every course with the lessons done (a bar and "1 of 3 (33%)"), the quiz result ("Passed, 4/5", "No
    tries left (3 of 3)", "1 try, not passed yet", "Not taken yet") and a Tools button for the course.
  - *Instructors*: the courses they teach, with how many students enrolled and finished, and a Tools button.
  - **Give a new password**, with **Make one for me** (a random 12-character password that is filled in for you).
    The user is signed out on every device, earlier wrong tries no longer keep them out, and they sign in with the new
    password, which you give them yourself. They can change it under Edit profile.
  - **Delete student** / **Remove instructor** / **Delete admin** moved here from the lists, with the same
    confirmation as before (an instructor's courses still move to you).
  - The same rules as before apply. On your own page you are pointed to Edit profile. Nobody can change or remove the
    main admin. Only the main admin can change or remove other admins.
  - "Back to Students" (or Instructors, Admins) and the browser's Back button return to the list. "Back to the admin
    panel" in Course tools returns to the user's page you came from.
- **Calmer lists**: initials (or the profile photo) next to each name, small progress bars instead of long text, and no
  buttons on every row. On a phone, the less important columns are hidden.
- **Overview**:
  - *Needs attention* lists students who used all their quiz tries without passing (click a name to open their page),
    courses with no students yet, students who are not in any course (**Show them** opens the list), and a missing,
    failed or old backup. When all is well it says "Nothing needs your attention right now".
  - *Most popular courses* shows the 6 courses with the most students as bars (finished and still learning).
- **Students** filter: a new choice, *Not in any course*.
- **Courses**: a Tools button on each course, and the Students column shows "21 enrolled, 4 finished".

### Server
- One new API route: `PUT /api/users/:id/password` with `{ password, confirm }` (admins only). It uses the same
  password rules as everywhere else (at least 8 characters, typed twice), deletes the user's sessions and clears the
  failed sign-in counter for that email. Errors:
  - 400 for your own account, a short password, or passwords that do not match;
  - 403 for the main admin, another admin (unless you are the main admin) and anyone who is not an admin;
  - 404 for an unknown user.
- Nothing else in `server.js` changed, and the database is the same.

### Also
- A message such as "User deleted." no longer stays on screen when you open another tab or user.
- Tests: `tests/admin.test.mjs` (5 new tests for the new route); `npm test` now runs 39 tests.

Changed: `server.js` (the one new route), `public/index.html` (the Admin panel section), `public/app.js` (user pages,
new password, Needs attention, address bar for `#/admin/user/<id>`), `public/style.css` (new styles at the end), the
new test file, the README and the version number.
Not changed: `restore.js`, the other tests and the database.

### Upgrading and going back
Replace the program files (`server.js`, `public/`, `tests/`, `package.json`) and keep `lms.db`, as before. Going back
to 2.3.0 is safe: nothing in the database changed. Passwords given with 2.4 keep working in 2.3.

## 2.3.0 (13 October 2026)

The Admin panel is no longer one long page. Students, instructors, admins, courses, announcements and backups each have
their own tab, and the long lists have a search box, sorting and pages of 25, so the panel stays tidy with hundreds of
students. Only the screens changed: the server, the database and the API are exactly the same as in 2.2.0.

### New
- **Tabs**: Overview, Students, Instructors, Admins, Courses, Announcements and Backups, each with the number of items.
  Every tab has its own address (`#/admin/students`, `#/admin/courses` ...), so Refresh and the Back button keep it open,
  and "Back to the admin panel" in Course tools returns to the tab you came from. `#/admin` still opens the panel.
- **Overview**: the counts (click one to open that list), quick buttons (+ Add instructor, Publish an announcement,
  Backups), the 5 newest students and courses, and when the last backup was made (or a warning if there is none).
- **Students**: 25 per page with Previous / Next, search by name or email, a filter for the students of one course, and
  sorting by name or newest first. Click a student's number of courses to see those courses and how far the student is.
- **Instructors**: the same search, sorting and pages; **+ Add instructor** opens the Add a user form with the role
  already chosen; click the number of courses to list them, each with a Tools link.
- **Admins**: **+ Add admin** for the main admin (the same rule as before: only the main admin can add or remove admins).
- **Courses**: search by title, subject or instructor, sorting by title, newest or most students, and pages of 25.

### Also
- Accessibility: the Add a user form now has visible labels, the action columns have a (hidden) header for screen
  readers, and the panel's headings are in order. axe-core finds no problems on the Admin tabs apart from the missing
  page title heading that every page of the app has.
- Much faster with many users, because only the 25 rows on screen are built. Measured with 3,031 users in Chromium:
  the panel appeared about 0.6 s after signing in (2.2.0: about 7 s), and each click redrew the page in about 0.05 s
  (2.2.0: about 1 s). The page still downloads the data of every user when it loads, as before (a server change).
- README: an "Admin panel" section, the Windows commands for the settings, and what to do when port 3000 is already in
  use (`EADDRINUSE`).

Changed: `public/index.html` (the Admin panel section), `public/app.js` (the admin tabs, lists and pages; the address
bar for `#/admin/...`), `public/style.css` (a few new styles at the end), the README and the version number.
Not changed: `server.js`, `restore.js`, the tests and the database.

### Upgrading and going back
Replace `public/` and `package.json` (or all program files) and keep `lms.db`, as before. Going back to 2.2.0 is safe:
nothing in the database changed.

## 2.2.0 (13 October 2026)

Instructors can now add files and links **while writing a lesson**, and students find them **on that lesson's page**,
right under the lesson text. The course-wide *Materials* tab from 2.1 still works as before.

Why 2.1 did not do this: lessons are stored inside the course and only had a position (1, 2, 3...), no number of their
own. A file tied to "lesson 3" would have moved to another lesson as soon as an earlier lesson was removed. To keep the
course editor and lesson saving untouched, 2.1 kept materials per course. 2.2 gives every lesson a permanent key, so a
file belongs to one lesson and stays with it.

### New
- **Course editor**: every lesson has *Files and links for this lesson* with **+ Add files** (one or more files at
  once) and **+ Add link**. New items are uploaded when the course is saved, also for a course that is being created.
  A file that would be refused (a program or script, over 25 MB, or empty) is reported as soon as it is chosen.
  Saved items can be opened or removed (crossed out, with Undo, deleted when the course is saved).
- **Lesson page** (students): a *Files and links for this lesson* box under the text, with Open, Download and Open link.
- **Materials tab** (students and Course tools): every item shows the lesson it belongs to.
  Course tools > Materials has a new choice, *Where students see it*: a lesson, or the Materials tab only.
- **Notifications** about a lesson file name the lesson and open it directly (`#/learn/3/lessons/<key>`).
- **Removing a lesson** in the editor warns how many files and links it has; they are deleted when the course is saved.
- **If an upload fails** the course is still saved, the editor shows which file failed and why, and pressing
  *Save course* again retries it (it does not create a second course).

### Changes to existing behaviour (kept small)
- Each lesson has a new `key` field (12 letters and digits) in the course data, also in `GET /api/state` for the people
  who can read the lesson. Existing courses get their keys automatically on the first start; the lesson text is not changed.
- `POST /api/courses` and `POST /api/courses/:id/materials` also return the new `id` (they returned only `ok` before).
- `POST /api/courses/:id/materials` accepts an optional `lessonKey`. `GET /api/courses/:id/hub` returns `lessonKey` for
  every material, and the lesson keys and titles of the course.
- New route `GET /api/upload-rules` (signed-in users): the size limit and the refused file types, so the editor can check
  a file before uploading it. The list of refused types is the same 69 types as in 2.1.1.
- Saving a course never deletes files by itself. If a lesson disappears from a course (for example when another program
  saves the course without it), its files and links move to the Materials tab. A program that saves a course without
  lesson keys keeps the files with the lesson in the same position.
- Database: one new column, `materials.lesson_key`. Nothing else in the database changes.

Changed code: `server.js` (keys in `cleanCourse` and `saveCourse`, the materials route and course data, the new route;
the refused types are now kept in a list), `public/app.js`, `public/index.html`, `public/style.css`.
New tests: `tests/lesson-files.test.mjs` (12 tests; `npm test` now runs 34).

### Upgrading and going back
Replace the program files and keep `lms.db`, as before. Going back to 2.1.1 is safe: lesson files then simply appear in
the Materials tab. If a course is saved while 2.1.1 is running, its lessons lose their keys; when 2.2 starts again they
get new keys and the earlier lesson files stay in the Materials tab. Nothing is lost.

## 2.1.1 (13 October 2026)

Fixes two ways around the rule that programs cannot be uploaded (found while checking the Learning materials feature).
- A file name ending in a dot or a space (for example `setup.exe.`) was accepted. Windows ignores those characters, so
  the file could end up as `setup.exe` on someone's computer. Dots and spaces at the end of a name are now removed first.
- The list of refused types was short. It now has every type Gmail blocks, plus Mac, Linux and phone installers and a
  few more Windows types that run when opened: 69 types, for example .js, .jar, .msc, .iso, .img, .vhd, .pkg and .deb.
  Files that were uploaded before are not affected, and such files can still be shared inside a .zip file.

Also: the text of the *Download* buttons in the materials lists is now centred like the *Open* button next to it.

Changed: two lines of the 2.1 code in `server.js`, one line in `style.css` (used only by the 2.1 materials lists), one
test, the README and the version number. Nothing else.

## 2.1.0 (13 October 2026)

Adds the six features the sign-off form needs that 2.0.0 did not have. Everything is additive: existing screens,
routes and data behave as before, and a 2.0.0 database is upgraded automatically on the first start.

### New
| Sign-off item | What was added |
|---|---|
| Req 6, UAT-05: learning materials | Instructors upload files (up to 25 MB) or add links per course; enrolled students open or download them. |
| Req 7, UAT-06: assignments | Assignments with instructions, due date, points and an optional attachment; students hand in text and/or a file; late work is flagged; hand in again until graded. |
| Req 9, UAT-08: grading | Grades (0 to the assignment's points, one decimal) and feedback per student; grades can be changed or cleared; gradebook with quiz results, averages and CSV download; students see only their own results. |
| Req 10, UAT-09: announcements | Course announcements (course manager, to enrolled students) and site-wide announcements (admins, to everyone / students / instructors). |
| Req 11: notifications | Bell with unread count in the top bar; notifications for new materials, assignments, announcements, hand-ins, grades, reset attempts and a 24-hour due reminder. |
| Req 18: backup and recovery | Automatic backups (default every 24 h, newest 14 kept), "Back up now" in the Admin panel, uploaded files copied into the backup folder, and `npm run restore` to list and restore backups safely. |

Also new: `npm test` (22 automated API tests, including backup → change → restore) and README sections for every feature.

### Changes to existing code (kept to a minimum)
- `server.js`
  - Line 2 comment and `package.json` engines: Node **22.13** or newer (22.5 to 22.12 cannot load `node:sqlite`).
  - The database path is kept in a `DB_PATH` constant (same value as before) so the backup folder can be placed next to it.
  - Deleting a course also deletes its materials, assignments, hand-ins, announcements and files; deleting a user also
    deletes their hand-ins and notifications. A student who leaves a course keeps their hand-ins.
  - "Reset attempts" now also notifies the student.
  - The request handler passes `POST /api/upload` (binary file) to its own handler before the JSON reader, and a route
    may stream a file instead of returning JSON (file downloads). All other requests are handled exactly as before.
  - One new database index (`enrolments` by student) to keep the new pages fast.
- `public/app.js`, `public/index.html`, `public/style.css`: new tabs on the course page, the new Course tools page,
  the bell, and new sections on the dashboards and in the Admin panel. Existing buttons, pages and addresses are unchanged
  (`#/learn/3` still opens the lessons; `#/learn/3/assignments` and `#/manage/3/gradebook` are new).
- `GET /api/state` is unchanged (same data, same size).

### New API routes
`POST /api/upload?course=&for=material|assignment|submission` (file body, name in `X-File-Name`) ·
`GET /api/files/:id` · `GET /api/courses/:id/hub` · `POST /api/courses/:id/materials` · `DELETE /api/materials/:id` ·
`POST /api/courses/:id/assignments` · `PUT|DELETE /api/assignments/:id` · `POST /api/assignments/:id/submit` ·
`GET /api/assignments/:id/submissions` · `PUT /api/assignments/:id/grades/:studentId` · `GET /api/courses/:id/gradebook` ·
`GET /api/my/assignments` · `GET|POST /api/announcements` · `DELETE /api/announcements/:id` · `GET /api/notifications` ·
`POST /api/notifications/read` · `GET|POST /api/backups` (admins)

New tables: `files`, `materials`, `assignments`, `submissions`, `announcements`, `notifications`, `removed_files`.

### Security notes
Uploaded files are stored under random names outside `public/` and are only served by `/api/files/:id` after a
permission check (course manager, admins, enrolled students; hand-ins only to their student, the manager and admins).
Only PDFs, images, video, audio and plain text are shown in the browser; everything else (including HTML and SVG) is
sent as a download, always with `X-Content-Type-Options: nosniff`. Programs and scripts are refused. Links must start
with http:// or https://. Every new text field is shown as plain text, and each new route checks the role on the server.

### Not changed in this release
The issues listed in the analysis report that are not part of these six features are unchanged on purpose and can be
fixed in a separate release: the login throttle and X-Forwarded-For, login flooding, the quiz starting on its own,
subject text used as CSS classes, the CDN dependency, the full-data `/api/state` call, the accessibility items,
password reset, and the other hardening items.

## 2.5.1 — security and cleanup hardening

This maintenance build keeps the v2.5.0 student, instructor, and admin workflows and adds the following fixes:

- `.dockerignore` excludes local `.env` secrets from Docker build contexts while retaining `.env.example`.
- Password hashing is asynchronous with a capped number of concurrent jobs; login and registration have network/account throttles.
- Session tokens are stored as SHA-256 digests; older raw-token sessions migrate when used. Secure cookies are automatic in production; CSP and production HSTS are set.
- Changing an email now requires the current password. Proxy client-IP selection supports an explicit trusted-hop count.
- Deleting courses cleans up community tables, including discussion replies; deleting users removes their authored community items.
- Instructor-entered course categories map only to known styling classes. Completing lessons no longer launches a timed quiz or consumes an attempt automatically.
- Dark mode is available across the student, instructor, and admin dashboards and remembered on the device. The three dashboards remain role-specific and use real app data, rather than mockup-only metrics.
- Bootstrap and AngularJS are bundled locally; the app no longer requires CDN access at runtime. License notices are included with the vendor files.
- Added regression coverage for session hashing/migration, email-change authorization, production headers, community cleanup, Docker secret exclusions, and local frontend assets.

The admin overview is intentionally platform-wide; student and instructor workspaces remain role-specific. Search and pagination in the admin lists are still browser-side and may need a server-side API for very large deployments.


## v2.6.0 — application shell redesign

- Replaced the horizontal navigation bar with a persistent LearnHub workspace shell.
- Added a role-aware left sidebar for student, instructor and administrator navigation.
- Added expanded and collapsed desktop sidebar states.
- Added a responsive mobile navigation drawer with backdrop and close behavior.
- Added a redesigned topbar with page context, course search, notifications and profile access.
- Added consistent workspace content spacing and responsive layout foundations.
- Preserved existing AngularJS page states, API behavior, authentication and SQLite backend.


## v2.7.0 — student dashboard redesign

- Replaced the legacy student dashboard layout with a responsive LearnHub student home experience.
- Added a personalized greeting and clear primary action to resume learning or explore the course catalog.
- Added learning summary metrics for enrolled courses, completed lessons, completed courses and outstanding assignments.
- Added a featured continue-learning card and redesigned enrolled-course progress cards using existing course and enrollment data.
- Added upcoming assignment tasks, instructor announcements, recent notification activity, date context and profile access.
- Added dedicated empty states for students who have not enrolled or have no upcoming tasks or announcements.
- Added responsive desktop, tablet and mobile layouts plus dark-theme surface treatments.
- Preserved the existing backend, SQLite schema, APIs, authentication, routes and role workflows.
- Verified frontend/server syntax and all 46 existing automated tests.
