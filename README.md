# LearnHub LMS

Role-based learning management system with student, instructor and admin dashboards.

![Node.js](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=nodedotjs&logoColor=white)
![AngularJS](https://img.shields.io/badge/AngularJS-1.8.3-DD0031?logo=angular&logoColor=white)
![Bootstrap](https://img.shields.io/badge/Bootstrap-5.3.3-7952B3?logo=bootstrap&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=black)
![License: MIT](https://img.shields.io/badge/License-MIT-3da639?logo=mit&logoColor=white)

## Demo

![LearnHub LMS demo](docs/demo.gif)

## Features by role

### Student

- **Dashboard:** enrolled courses, lessons completed, courses completed, tasks to complete, upcoming assignments, announcements and recent activity.
- **Course catalog:** search by course, topic or instructor, filter by subject and level, and enrol in courses.
- **Lessons:** read lesson text and code, open files and links attached to lessons, and track progress through the course.
- **Assignments and grades:** hand in text and/or a file, see grades and feedback, and review grades by course.
- **Quizzes and certificates:** take course quizzes with a time limit, attempt limit and shuffled questions; pass to earn a certificate and rate the course.
- **Community:** join scheduled live classes, take part in discussions, use course chat and get help from the study helper.
- **Profile:** edit name, email, password and profile photo.

### Instructor

- **Instructor workspace:** see course, enrolment and completion counts, and create, edit or delete courses.
- **Course editor:** add lessons with text, code, files and links; set the course level, quiz time limit, attempts and questions.
- **Student roster:** check enrolled students, their progress and quiz status, and reset quiz attempts.
- **Course tools:** add materials (files or links, course-wide or for a lesson), create assignments and grade hand-ins, view the gradebook with CSV export, and post course announcements.
- **Community:** schedule live classes for courses, join discussions and chat, and use the study helper.

### Admin

- **Overview:** site counts, "Needs attention" items, popular courses, newest students and the last backup.
- **Students and instructors:** search, filter, sort and paginate accounts; add instructors; open a user page to see courses, set a new password or remove an account.
- **Admins:** the main admin can add, change or remove other admins.
- **Courses:** search, sort and paginate all courses; edit or delete any course, reset quiz attempts and open course tools.
- **Announcements:** publish site-wide announcements for everyone, all students or all instructors.
- **Backups:** make a backup on demand and see recent backups; restore a backup with the command-line restore tool.

## Screenshots

| Student dashboard | Course catalog |
|:---:|:---:|
| ![Student dashboard](screenshots/student-1-dashboard.png) | ![Course catalog](screenshots/student-2-catalog.png) |
| Enrolled courses, progress and upcoming tasks | Search, subject and level filters |
| **Lesson view** | **Instructor dashboard** |
| ![Lesson view](screenshots/student-3-lesson.png) | ![Instructor dashboard](screenshots/teacher-1-dashboard.png) |
| Lesson list, content and progress | Courses, enrolments and course tools |

## Tech stack

- **Server:** Node.js 22.13+ using built-in modules (`http`, `node:sqlite`); no npm dependencies.
- **Frontend:** AngularJS 1.8.3, Bootstrap 5.3.3 CSS, Tabler Icons SVG sprite, custom CSS and vanilla JavaScript.
- **Database:** SQLite through Node's built-in `node:sqlite`, stored in `lms.db`.
- **Auth and security:** scrypt-hashed passwords, server-side sessions, sign-in rate limiting, security headers and permission checks in the API.
- **Backups:** automatic database backups and uploaded-file snapshots, plus the `restore.js` restore tool.
- **Containers:** `Dockerfile` and `docker-compose.yml`.
- **Tests:** Node.js built-in test runner (`npm test`).

## How to run

Requires Node.js 22.13 or newer. No `npm install` is required.

```bash
npm start
```

Open http://localhost:3000. On first start the server creates `lms.db` and one admin account; the admin password is printed once in the terminal.

To choose your own admin login (password at least 12 characters):

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a long password' npm start
```

On Windows, set the variables first. Command Prompt:

```bat
set ADMIN_EMAIL=you@example.com
set ADMIN_PASSWORD=a long password
npm start
```

PowerShell:

```powershell
$env:ADMIN_EMAIL = 'you@example.com'
$env:ADMIN_PASSWORD = 'a long password'
npm start
```

Full documentation is in [docs/GUIDE.md](docs/GUIDE.md). See [CHANGES.md](CHANGES.md) for release history and [DEPLOYMENT.md](DEPLOYMENT.md) for Docker and deployment notes.
