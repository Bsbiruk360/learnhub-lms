# LearnHub LMS (v2.9.14, hardened) - role dashboards, admin panel and community

See CHANGES.md for what changed in each release. Docker and server notes are in DEPLOYMENT.md.

## Screenshots

![Student dashboard](screenshots/student-1-dashboard.png)
*Student dashboard with enrolled courses, progress and upcoming tasks.*

![Course catalog](screenshots/student-2-catalog.png)
*Course catalog with search, subject and level filters.*

![Lesson view](screenshots/student-3-lesson.png)
*Lesson view with the lesson list, content and progress.*

![Instructor dashboard](screenshots/teacher-1-dashboard.png)
*Instructor workspace with courses, enrolments and course tools.*

Needs Node 22.13 or newer (earlier 22.x versions do not include the built-in `node:sqlite`). No `npm install` is required.

    npm start            # http://localhost:3000

On the first start the server creates `lms.db` and one admin account. There are no demo courses and no demo instructors.
The admin password is printed once in the terminal. To choose your own (at least 12 characters; the email is stored in lower case), start with:

    ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a long password' npm start

On Windows, set the variables first, one per line: `set ADMIN_EMAIL=you@example.com` and `set ADMIN_PASSWORD=a long password`
(Command Prompt), or `$env:ADMIN_EMAIL='you@example.com'` and `$env:ADMIN_PASSWORD='a long password'` (PowerShell); then `npm start`.

`Error: listen EADDRINUSE ... :3000` means another program already uses port 3000 (often an older LearnHub that is still
running in another window). Close it, or use another port: `set PORT=3001` (Command Prompt) or `$env:PORT=3001`
(PowerShell), then `npm start`, and open http://localhost:3001.

Other settings: `PORT`, `DB_FILE`, `SECURE=1` (adds the Secure cookie flag; production enables it automatically; `SECURE=0` turns it off for plain-HTTP testing), `ALLOWED_ORIGINS` (extra site addresses allowed to send changes, only needed when a proxy rewrites the Host header), `TRUST_PROXY=1` (one trusted proxy) or `TRUST_PROXY_HOPS` (the exact trusted proxy count). Only trust forwarded IP headers when the app is reachable solely through your trusted proxy chain.

New in 2.1 (all optional):

| Setting | Default | What it does |
|---|---|---|
| `UPLOAD_DIR` | `uploads/` next to the database | Where uploaded files are kept. It is outside `public/`, so files are only served after a permission check. |
| `MAX_UPLOAD_MB` | `25` | Largest file a user can upload. |
| `BACKUP_DIR` | `backups/` next to the database | Where backups are written. |
| `BACKUP_HOURS` | `24` | How often an automatic backup is made. `0` turns automatic backups off. |
| `BACKUP_KEEP` | `14` | How many backups are kept (the oldest are deleted). |

## Theme preferences (v2.7.0)
The theme control cycles through **Light**, **Dark** and **System**. System follows the operating system color preference, including changes while the app is open. The choice is saved in the browser.

## How to start using it
1. Sign in as the admin and open the Admin panel.
2. Open the **Instructors** tab, press **+ Add instructor** and fill in a name, email and password.
3. Each instructor signs in and creates courses with "New course", with files and links inside the lessons if they like.
4. Students register themselves, enrol in courses, take the lessons and the quiz, and get a certificate.

Everyone can change their own password under Edit profile. If someone forgets theirs, the admin gives them a new one in
the Admin panel (see below). The admin can also remove any instructor there.

## Admin panel (tabs since 2.3, user pages since 2.4)
The Admin panel has one tab per part, each with its own address, so Refresh and the Back button keep the tab open:

| Tab | What is on it |
|---|---|
| Overview (`#/admin`) | The counts, quick buttons, **Needs attention** (students with no quiz tries left, courses with no students, students in no course, a missing or old backup), the most popular courses, the 5 newest students and when the last backup was made. |
| Students (`#/admin/students`) | All students, 25 per page, with search (name or email), a course filter (or *Not in any course*) and sorting. Click a student to open their page. |
| Instructors (`#/admin/instructors`) | All instructors with their courses and students, and **+ Add instructor**. Click an instructor to open their page. |
| Admins (`#/admin/admins`) | The admins. Only the main admin (marked *owner*) can add, change or remove admins. |
| Courses (`#/admin/courses`) | All courses, 25 per page, with search (title, subject or instructor) and sorting; **Tools** opens a course. |
| Announcements (`#/admin/announcements`) | Publish a site-wide announcement; all announcements, with Delete. |
| Backups (`#/admin/backups`) | **Back up now**, the latest backups and how to restore one. |

**A user's page** (`#/admin/user/<id>`) shows a student's courses with the lessons done and the quiz result, or the
courses an instructor teaches, each with a Tools button. It is also where you give a new password and where you delete
the user (an instructor's courses move to you, as before).

**Someone forgot their password?** Open their page, press **Make one for me** (or type a password twice) and press
**Save new password**. Then give them the password yourself. They are signed out everywhere, earlier wrong tries no
longer keep them out, and they can choose their own password later under Edit profile. You cannot do this for your own
account (use Edit profile) or for the main admin, and only the main admin can do it for other admins.

**Sign-in protection.** 8 wrong passwords from one network, or 12 from anywhere, pause sign-in for that email for
15 minutes. This stops password guessing, but it also means someone who knows an email can pause that account for a
while. An admin can lift the pause at once by giving the user a new password.

**Course levels (v2.9.14).** A course is Beginner or Intermediate. Any other level (for example "Advanced") is refused with a clear message; leaving it empty means Beginner.

**Admins and courses (v2.9.13).** Admins can edit, delete and reset quiz attempts on any course from Admin > Courses.
Editing keeps the instructor as the course manager. Lesson files, materials, assignments and grading stay with the instructor.

**Upload limits (v2.9.13).** Each person can upload 120 files an hour and keep up to 60 files (or 250 MB) that are not
attached to anything yet. Unattached files are removed after 6 hours.

To start over, stop the server and delete `lms.db` and the `uploads` and `backups` folders.

Quiz settings are per course, in the course editor: time limit in minutes (empty = no limit, default 10),
maximum attempts (empty = unlimited, default 3) and shuffling of questions and answers (default on).
An attempt is used up when a student starts the quiz, and an unfinished quiz is resumed instead of restarted.
Attempts already used still count if a student leaves the course and enrols again.
The instructor can press "Reset attempts" next to a student in the course roster.

## Files and links in lessons (new in 2.2)
While writing a course (Teach > **+ New course**, or **Edit** on a course card), every lesson has
*Files and links for this lesson*:

- **+ Add files** picks one or more files (PDF, Word, PowerPoint, images, video ... up to 25 MB each).
  **+ Add link** adds a web address, for example a video. The title students see can be changed before saving.
  A file that would be refused (a program or script, too big, or empty) is reported as soon as it is chosen.
- Press **Save course**. The course is saved first, then the files are uploaded one by one (progress is shown).
  If one fails, the course stays saved, the editor says which file failed and why, and *Save course* again retries it.
- Saved files can be opened from the editor, or removed (crossed out until you save, with Undo).
- Removing a lesson also deletes its files and links when you save; the editor warns you first.

Enrolled students see them on the lesson page, under the lesson text, with Open and Download buttons, and also in the
*Materials* tab, marked with their lesson. Students are notified, and the notification opens that lesson.
A file can also be put in a lesson from Course tools > Materials (*Where students see it*).

## Course tools (new in 2.1)
Instructors press **Course tools** on a course card (Teach page). Admins can open any course with **Tools** on the
Admin panel's Courses tab; they can look at everything and remove unsuitable materials or announcements, but only the
course manager can make other changes.

- **Materials**: upload a file (PDF, Word, PowerPoint, images, video, ... up to 25 MB) or add a link (for example a video).
  *Where students see it* puts it inside one lesson, or keeps it for the whole course (2.2).
  Enrolled students find them on the course page under *Materials*; PDFs, images, video, audio and text open in the
  browser, everything else is downloaded. Programs, scripts and installers (.exe, .bat, .msi, .js, .jar, .iso, .pkg ...,
  the same types Gmail blocks) cannot be uploaded; put them in a .zip file if you really need to share one.
- **Assignments**: title, instructions, optional due date, points (default 100) and an optional attachment.
  Students hand in text and/or a file on the course page under *Assignments*. Late work is accepted and marked as late.
  Students can hand in again until their work is graded.
- **Grading**: *Hand-ins and grading* under each assignment lists every enrolled student with what they handed in.
  Enter a grade (decimals allowed) and optional feedback. A grade can be changed later or cleared (the student can then
  hand in again). A student who handed nothing in can still be given a grade.
- **Gradebook**: lesson progress, quiz result and every assignment grade per student, with an average over graded work.
  *Download CSV* saves it for Excel or Google Sheets.
- **Announcements**: course announcements go to the students enrolled in that course. Admins can also publish site-wide
  announcements (Admin panel) to everyone, all students or all instructors.

Students see their grades and feedback on the course page under *Grades*, and the dashboard lists their assignments
from all courses and the latest announcements. Nobody can see another student's work or grades.

**Notifications**: the bell in the top bar shows a count of unread notifications (checked every minute while the page
is open). People are notified about new materials, assignments and announcements, hand-ins (the instructor), grades,
reset quiz attempts, and assignments due within 24 hours that they have not handed in. Clicking a notification opens
the right page. Read notifications are removed after 60 days, all notifications after 180 days.

## Backups and restore (new in 2.1)
The server makes a backup automatically every 24 hours (and about a minute after it starts, if the last backup is older
than that). An admin can also press **Back up now** on the Admin panel's Backups tab, which shows when the last backup was made.
Each backup is a complete, consistent copy of the database (`backups/lms-YYYYMMDD-HHMMSS.db`); uploaded files are copied
once into `backups/files/`. The newest 14 backups are kept.

Keep a copy somewhere else too: copy the whole `backups` folder to another computer or cloud storage regularly
(for example every night), so a broken disk cannot take the backups with it.

To restore:

    npm run restore                              # lists the backups
    npm run restore -- lms-20261013-020000.db    # restores one; stop the server first

The restore tool checks the backup before using it, keeps your current database as `lms.db.before-restore-<time>`,
puts back any missing uploaded files, and refuses to run while the server is still running. Then start the server
again with `npm start`. If you use `DB_FILE`, `UPLOAD_DIR`, `BACKUP_DIR` or `PORT`, give the restore tool the same settings.

To verify the procedure (recommended once, and after moving to a new server): press *Back up now*, note something
(for example the number of courses), stop the server, restore the backup on a copy of the folder, start it and check
that everything is there. `npm test` also runs an automatic backup-change-restore test.

## Upgrading from 2.0 or 2.1
Stop the server, replace the program files (`server.js`, `restore.js`, `package.json`, `public/`, `tests/`) and keep
your `lms.db`. On the next start the new tables are added automatically; nothing in the existing data is changed and
everyone stays signed in. Going back is also safe: version 2.0 still runs on the upgraded database and simply ignores
the new tables. As always, make a copy of `lms.db` before upgrading.

2.2 also gives every lesson a permanent key on the first start (the lessons themselves are not changed) and adds one
column to the materials table. Going back to 2.1.1 is safe: lesson files then appear in the Materials tab.

From 2.2 or 2.3, replacing the program files is all there is to it: 2.3 and 2.4 change nothing in the database, so
going back is safe too.

## Tests
    npm test

Starts a temporary server with its own database (your `lms.db` is not touched) and checks the new features:
permissions, uploads, assignments, hand-ins, grading, gradebook, announcements, notifications, backup and restore,
files and links inside lessons, and new passwords given by an admin (39 tests).

## Features
- Roles: student, instructor, admin.
- Passwords are asked for twice, have a Show / Hide button and are stored hashed.
- The server grades the quiz and keeps the clock and the attempts. Lesson text is sent only to enrolled students and the course owner; quiz questions only to the owner.
- The current page is kept in the address bar (#/learn/3, #/learn/3/assignments, #/dashboard, #/admin/students, #/admin/user/12 ...), so refresh and the Back button work.
- Certificates, course ratings, profile photos and an editable profile.
- Learning materials, assignments with hand-ins and grading, a gradebook with CSV export, announcements,
  in-app notifications, and automatic backups with a restore tool (2.1).
- Files and links inside each lesson, added in the course editor and shown on the lesson page (2.2).
- An Admin panel with tabs, search and pages, so it stays tidy with hundreds of students (2.3).
