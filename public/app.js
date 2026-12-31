angular.module('lms', []).controller('MainCtrl', function ($scope, $http, $interval, $q) {

  // All data lives on the server. The browser only shows what the server sends and asks it to make changes.
  $scope.ready = false; $scope.user = null;
  $scope.data = { students: [], enrolments: [], customCourses: [], currentId: null };
  $scope.courses = []; $scope.categories = [];
  $scope.message = ''; $scope.isError = false; $scope.authMode = 'login'; $scope.reg = {}; $scope.log = {};
  // Theme preference: light, dark, or follow the operating system.
  function systemPrefersDark() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function applyThemePreference() {
    $scope.darkMode = $scope.themePreference === 'dark' || ($scope.themePreference === 'system' && systemPrefersDark());
    $scope.themeLabel = $scope.themePreference === 'system' ? 'Theme: System' : ($scope.themePreference === 'dark' ? 'Theme: Dark' : 'Theme: Light');
  }
  try {
    var savedTheme = window.localStorage.getItem('learnhub-theme');
    $scope.themePreference = ['light', 'dark', 'system'].indexOf(savedTheme) >= 0 ? savedTheme : 'system';
  } catch (e) { $scope.themePreference = 'system'; }
  applyThemePreference();
  $scope.toggleTheme = function () {
    var modes = ['light', 'dark', 'system'];
    $scope.themePreference = modes[(modes.indexOf($scope.themePreference) + 1) % modes.length];
    applyThemePreference();
    try { window.localStorage.setItem('learnhub-theme', $scope.themePreference); } catch (e) { /* storage may be disabled */ }
  };
  if (window.matchMedia) {
    var colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    var onSystemThemeChange = function () {
      if ($scope.themePreference === 'system') $scope.$evalAsync(applyThemePreference);
    };
    if (colorScheme.addEventListener) colorScheme.addEventListener('change', onSystemThemeChange);
    else if (colorScheme.addListener) colorScheme.addListener(onSystemThemeChange);
  }
  $scope.search = ''; $scope.level = ''; $scope.category = ''; $scope.page = 'courses';

  function api(method, url, body) { return $http({ method: method, url: url, data: body }); }
  function say(msg) { $scope.message = msg; $scope.isError = false; }
  function fail(r) { $scope.message = (r && r.data && r.data.error) || 'Could not reach the server.'; $scope.isError = true; }
  function courseById(id) { return $scope.courses.filter(function (c) { return c.id === id; })[0]; }
  function mine(courseId) { return $scope.myEnrolments().filter(function (e) { return e.courseId === courseId; })[0]; }

  function rebuild() {
    $scope.courses = $scope.data.customCourses.map(function (c) {
      c.instructor = { name: c.instructorName || 'Instructor', bio: c.instructorBio || '' };   // v2.9.14: no filler bio
      return c;
    });
    $scope.categories = $scope.courses.map(function (c) { return c.category; })
      .filter(function (v, i, a) { return a.indexOf(v) === i; }).sort();
  }
  function refresh() {
    return api('GET', '/api/state').then(function (r) {
      var s = r.data;
      $scope.data = { students: s.students || [], enrolments: s.enrolments || [], customCourses: s.courses || [], currentId: s.user ? s.user.id : null };
      $scope.user = s.user || null;
      rebuild();
      // keep open screens pointing at the fresh objects
      if ($scope.quiz) $scope.quiz.e = mine($scope.quiz.e.courseId) || $scope.quiz.e;
      if ($scope.certEnrol) $scope.certEnrol = mine($scope.certEnrol.courseId) || null;
    }, fail).finally(function () { $scope.ready = true; });
  }

  // Only known category classes are allowed; instructor-entered text never becomes a CSS class.
  var categoryClasses = { web: 'cat-web', programming: 'cat-programming', data: 'cat-data', networking: 'cat-networking', security: 'cat-security', tools: 'cat-tools', design: 'cat-design', systems: 'cat-systems' };
  $scope.categoryClass = function (c) { return categoryClasses[String(c.category || '').trim().toLowerCase()] || ''; };

  // Course search: text matches title, subject, description or instructor; subject and level must match exactly
  $scope.courseFilter = function (c) {
    if ($scope.category && c.category !== $scope.category) return false;
    if ($scope.level && c.level !== $scope.level) return false;
    var q = ($scope.search || '').trim().toLowerCase();
    if (!q) return true;
    return [c.title, c.category, c.description, c.instructor.name].join(' ').toLowerCase().indexOf(q) > -1;
  };

  // ---------- Roles: student, instructor, admin ----------
  $scope.role = function () { return ($scope.user && $scope.user.role) || 'student'; };
  $scope.isAdmin = function () { return $scope.role() === 'admin'; };
  $scope.canTeach = function () { return $scope.role() !== 'student'; };
  $scope.sidebarCollapsed = false; $scope.mobileNavOpen = false; $scope.instructorNavFocus = 'overview';
  $scope.toggleSidebar = function () { $scope.sidebarCollapsed = !$scope.sidebarCollapsed; };
  $scope.toggleMobileNav = function () { $scope.mobileNavOpen = !$scope.mobileNavOpen; };
  $scope.closeMobileNav = function () { $scope.mobileNavOpen = false; };
  $scope.showInstructorOverview = function () { $scope.instructorNavFocus = 'overview'; $scope.go('teach'); window.scrollTo(0, 0); };
  $scope.showInstructorCourses = function () {
    $scope.instructorNavFocus = 'courses'; $scope.go('teach');
    setTimeout(function () { var section = document.getElementById('instructor-courses'); if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
  };
  $scope.pageTitle = function () {
    var titles = { dashboard: 'My dashboard', courses: 'Course catalog', community: 'Learning community', teach: 'Instructor workspace', editor: 'Course editor', manage: 'Course management', admin: 'Administration', profile: 'My profile', learn: 'Classroom', quiz: 'Quiz', certificate: 'Certificate' };
    return titles[$scope.page] || 'Learning workspace';
  };
  function landing() { return $scope.isAdmin() ? 'admin' : $scope.canTeach() ? 'teach' : 'dashboard'; }

  $scope.setMode = function (m) { $scope.authMode = m; $scope.message = ''; };
  $scope.go = function (page, replace) {
    if (page !== 'quiz') stopTimer();
    if ($scope.isAdmin() && (page === 'teach' || page === 'dashboard' || page === 'community')) page = 'admin';
    else if ($scope.canTeach() && page === 'dashboard') page = 'teach';
    if ((page === 'admin' && !$scope.isAdmin()) || ((page === 'teach' || page === 'editor' || page === 'manage') && !$scope.canTeach())) page = 'dashboard';
    $scope.page = page; $scope.mobileNavOpen = false; $scope.message = ''; $scope.isError = false;
    pushHash(page, replace); setTimeout(syncTopbar, 0);
    onPage(page);
  };

  // ---------- Address bar: the current page lives in the URL, so refresh and the Back button work ----------
  var HASHED = ['courses', 'dashboard', 'teach', 'admin', 'profile', 'community'];
  function hashFor(page) {
    if (page === 'admin') {   // v2.3: admin tabs; v2.4: #/admin/user/<id> is the page of one user
      var a = $scope.adm || {};
      return a.tab === 'user' ? '#/admin/user/' + a.userId : '#/admin' + (a.tab && a.tab !== 'overview' ? '/' + a.tab : '');
    }
    if (HASHED.indexOf(page) > -1) return '#/' + page;
    if (page === 'learn' && $scope.cur) return '#/learn/' + $scope.cur.courseId + ($scope.hub && $scope.hub.tab !== 'lessons' ? '/' + $scope.hub.tab : '');
    if (page === 'manage' && $scope.mg) return '#/manage/' + $scope.mg.courseId + '/' + $scope.mg.tab;
    if (page === 'certificate' && $scope.certEnrol) return '#/certificate/' + $scope.certEnrol.courseId;
    return null;   // quiz and editor are not bookmarkable
  }
  function pushHash(page, replace) {
    var h = hashFor(page); if (!h || window.location.hash === h) return;
    try { window.history[replace ? 'replaceState' : 'pushState'](null, '', h); } catch (e) { /* not available */ }
  }
  function applyHash() {
    var mu = /^#\/admin\/user\/(\d+)$/.exec(window.location.hash);   // v2.4: the page of one user
    if (mu && $scope.user) {
      if ($scope.isAdmin()) {
        var who = $scope.data.students.filter(function (u) { return u.id === +mu[1]; })[0];
        if ($scope.adm.tab !== 'user' || $scope.adm.userId !== +mu[1]) $scope.adm.from = who ? LIST_OF[who.role] : 'students';
        $scope.adm.tab = 'user'; $scope.adm.userId = +mu[1]; $scope.adm.pw = {};
      }
      return $scope.go('admin', true);
    }
    var m = /^#\/(\w+)(?:\/(\d+))?(?:\/(\w+))?(?:\/(\w+))?$/.exec(window.location.hash) || [], p = m[1], id = m[2] ? +m[2] : null, tab = m[3], e, c;
    if (!$scope.user || !p) return;
    if (p === 'learn') { if (id && (e = mine(id)) && (c = courseById(id))) $scope.study(c, true, tab, m[4]); return; }
    if (p === 'manage') { if (id && (c = courseById(id)) && (c.ownerId === $scope.user.id || $scope.isAdmin())) $scope.openTools(c, tab, true); return; }
    if (p === 'certificate') { if (id && (e = mine(id)) && e.passed) $scope.viewCert(e, true); return; }
    if (p === 'profile') return $scope.openProfile(true);
    if (p === 'admin') { $scope.adm.tab = ADM_TABS.indexOf(tab) > -1 ? tab : 'overview'; $scope.adm.add = false; return $scope.go('admin', true); }   // v2.3
    if (HASHED.indexOf(p) > -1) $scope.go(p, true);
  }
  window.addEventListener('popstate', function () { $scope.$apply(applyHash); });
  // the quiz timer sticks just under the top bar, whatever height that bar has on this screen
  function syncTopbar() { var t = document.querySelector('.topbar'); if (t && t.offsetHeight) document.documentElement.style.setProperty('--topbar-h', t.offsetHeight + 'px'); }
  window.addEventListener('resize', syncTopbar);

  // ---------- Registration and sign in ----------
  $scope.register = function () {
    if ($scope.regForm.$invalid) return;
    if ($scope.reg.password !== $scope.reg.confirm) { $scope.message = 'The passwords do not match.'; return; }
    api('POST', '/api/register', $scope.reg).then(refresh).then(function () {
      $scope.reg = {}; $scope.go('courses'); say('Account created. Pick a course and press Enrol.');
    }, fail);
  };
  $scope.login = function () {
    api('POST', '/api/login', $scope.log).then(refresh).then(function () { $scope.log = {}; $scope.go(landing()); }, fail);
  };
  $scope.logout = function () {
    api('POST', '/api/logout').then(function () { resetViews(); return refresh(); }).then(function () { $scope.authMode = 'login'; $scope.go('courses'); }, fail);
  };

  function resetViews() {   // nothing from the last user may linger on screen after sign out
    stopTimer(); $scope.quiz = null; $scope.cur = null; $scope.certEnrol = null; $scope.ed = null; $scope.prof = null;
    $scope.openRoster = {}; $scope.search = ''; $scope.category = ''; $scope.level = ''; $scope.reg = {}; $scope.log = {}; $scope.nu = { role: 'instructor' };
    $scope.hub = null; $scope.mg = null; $scope.feed = []; $scope.todo = []; $scope.bk = null; $scope.adminAnn = { audience: 'all' };
    $scope.notif = { unread: 0, items: [], open: false }; notifUser = null; lastOnPage = { page: null, t: 0 };
    $scope.att = { list: [], link: {}, err: {} };
    $scope.adm = newAdm();   // v2.3
  }

  // ---------- Profile picture ----------
  $scope.initial = function () { return $scope.user ? $scope.user.name.charAt(0).toUpperCase() : ''; };
  $scope.initials = function (n) {
    return n.split(' ').filter(function (w) { return w.slice(-1) !== '.'; }).map(function (w) { return w.charAt(0); }).join('').slice(0, 2);
  };
  $scope.setPhoto = function (url) { api('PUT', '/api/photo', { photo: url }).then(refresh, fail); };
  $scope.removePhoto = function () { api('PUT', '/api/photo', { photo: null }).then(refresh, fail); };

  // ---------- Enrolment ----------
  $scope.myEnrolments = function () {
    if (!$scope.user) return [];
    return $scope.data.enrolments.filter(function (e) { return e.studentId === $scope.user.id; });
  };
  $scope.isEnrolled = function (course) { return $scope.myEnrolments().some(function (e) { return e.courseId === course.id; }); };
  $scope.enrol = function (course) {
    if (!$scope.user || $scope.canTeach()) return;
    api('POST', '/api/enrol', { courseId: course.id }).then(refresh).then(function () { say('You are enrolled in ' + course.title + '.'); }, fail);
  };
  $scope.unenrol = function (e) {
    var warn = e.passed ? ' Your certificate will be lost.' : (e.attempts ? ' The quiz attempts you have used will still count.' : '');
    if (!confirm('Leave "' + $scope.courseOf(e).title + '"? Your progress will be deleted.' + warn)) return;
    api('DELETE', '/api/enrol/' + e.courseId).then(refresh, fail);
  };

  // ---------- Progress ----------
  $scope.courseOf = function (e) { return $scope.courses.filter(function (c) { return c.id === e.courseId; })[0]; };
  $scope.progress = function (e) { return Math.round(e.done.length / $scope.courseOf(e).lessons.length * 100); };
  $scope.totalDone = function () { return $scope.myEnrolments().reduce(function (sum, e) { return sum + e.done.length; }, 0); };
  $scope.finished = function () { return $scope.myEnrolments().filter(function (e) { return e.passed; }).length; };
  // Student dashboard presentation helpers (derived only from existing account/course data).
  $scope.continueEnrollment = function () {
    var list = $scope.myEnrolments();
    for (var i = 0; i < list.length; i++) {
      var c = $scope.courseOf(list[i]);
      if (c && !list[i].passed && list[i].done.length < c.lessons.length) return list[i];
    }
    return list.length ? list[0] : null;
  };
  $scope.courseInitial = function (c) { return c && c.title ? c.title.trim().charAt(0).toUpperCase() : 'L'; };
  $scope.dashboardGreeting = function () {
    var h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  };
  $scope.dashboardDate = function () { return new Date().getDate(); };
  $scope.dashboardMonth = function () { return new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', year: 'numeric' }); };


  // ---------- Certificate ----------
  $scope.certEnrol = null;
  $scope.viewCert = function (e, replace) {
    if (!e.passed) return;
    $scope.certEnrol = e; $scope.go('certificate', replace); window.scrollTo(0, 0);
  };
  $scope.certDate = function (e) { return new Date(e.completedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }); };
  $scope.certId = function (e) { return 'LH-' + e.courseId + '-' + String(e.studentId).padStart(6, '0'); };
  $scope.printCert = function () { window.print(); };

  // ---------- Course player ----------
  $scope.cur = null;
  $scope.curCourse = function () { return $scope.courses.filter(function (c) { return c.id === $scope.cur.courseId; })[0]; };
  $scope.curEnrol = function () { return mine($scope.cur.courseId); };
  $scope.curLesson = function () { return $scope.curCourse().lessons[$scope.cur.index]; };
  $scope.isDone = function (i) { return $scope.curEnrol().done.indexOf(i) > -1; };
  $scope.isLast = function () { return $scope.cur.index === $scope.curCourse().lessons.length - 1; };

  $scope.study = function (course, replace, tab, lessonKey) {
    var e = mine(course.id), idx = e.last;
    if (idx === undefined) {
      idx = 0;
      for (var i = 0; i < course.lessons.length; i++) { if (e.done.indexOf(i) === -1) { idx = i; break; } }
    }
    course.lessons.forEach(function (l, k) { if (lessonKey && l.key === lessonKey) idx = k; });   // v2.2: a link straight to one lesson
    $scope.cur = { courseId: course.id, index: idx };
    if (!$scope.hub || $scope.hub.courseId !== course.id) $scope.hub = { courseId: course.id, tab: 'lessons', data: null, forms: {} };
    $scope.hub.tab = HUB_TABS.indexOf(tab) > -1 ? tab : 'lessons';
    $scope.go('learn', replace); window.scrollTo(0, 0);
    loadHub();
  };
  $scope.pick = function (i) {
    $scope.cur.index = i; $scope.curEnrol().last = i;
    api('POST', '/api/last', { courseId: $scope.cur.courseId, index: i });
    window.scrollTo(0, 0);
  };
  $scope.complete = function () {
    var idx = $scope.cur.index, id = $scope.cur.courseId;
    api('POST', '/api/progress', { courseId: id, index: idx }).then(refresh).then(function () {
      if (!$scope.isLast()) $scope.pick(idx + 1);
      else if ($scope.progress($scope.curEnrol()) === 100 && !$scope.curEnrol().passed) {
        say('All lessons are complete. Start the quiz when you are ready.');
      }
    }, fail);
  };

  // ---------- Quiz (graded by the server) ----------
  var timer = null;
  function stopTimer() { if (timer) { $interval.cancel(timer); timer = null; } }
  $scope.mmss = function (s) { var m = Math.floor(s / 60), r = s % 60; return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r; };
  $scope.quiz = null;
  $scope.startQuiz = function (e, note) {
    stopTimer();
    api('POST', '/api/quiz/start', { courseId: e.courseId }).then(function (r) {
      var total = r.data.seconds;   // null = no time limit
      $scope.quiz = { e: e, questions: r.data.questions, answers: {}, submitted: false, score: 0, passed: false, timeUp: false, correct: null,
                      total: total, left: total, endAt: total ? Date.now() + total * 1000 : 0 };
      $scope.go('quiz'); if (note) say(note);
      if (total) timer = $interval(function () {
        var q = $scope.quiz;
        q.left = Math.max(0, Math.ceil((q.endAt - Date.now()) / 1000));
        if (q.left <= 0) { q.timeUp = true; $scope.submitQuiz(); }
      }, 1000);
      window.scrollTo(0, 0);
      refresh();   // an attempt is used up when the quiz starts, so update the counts
    }, fail);
  };
  // A student can start a quiz if attempts are unlimited, some are left, or one is already in progress
  $scope.canTry = function (e) { var c = $scope.courseOf(e); return !c.maxAttempts || (e.attempts || 0) < c.maxAttempts || !!e.inProgress; };
  $scope.resetAttempts = function (c, e) {
    if (!confirm('Give ' + $scope.studentOf(e).name + ' new quiz attempts for "' + c.title + '"?')) return;
    api('POST', '/api/attempts/reset', { courseId: c.id, studentId: e.studentId }).then(refresh).then(function () { say('Attempts reset.'); }, fail);
  };
  $scope.quizQuestions = function () { return $scope.quiz.questions; };
  $scope.passMark = function () { return Math.ceil($scope.quizQuestions().length * 0.75); };
  $scope.answeredCount = function () { return Object.keys($scope.quiz.answers).length; };
  $scope.submitQuiz = function () {
    var q = $scope.quiz;
    if (q.submitted || q.sending) return;
    q.sending = true; stopTimer();
    api('POST', '/api/quiz/submit', { courseId: q.e.courseId, answers: q.answers }).then(function (r) {
      q.score = r.data.score; q.passed = r.data.passed; q.correct = r.data.correct; q.submitted = true;
      window.scrollTo(0, document.body.scrollHeight);
      return refresh();
    }, function (r) { fail(r); $scope.quiz = null; $scope.go('dashboard'); $scope.message = (r.data && r.data.error) || 'Could not submit the quiz.'; $scope.isError = true; });
  };
  $scope.retryQuiz = function () { $scope.startQuiz($scope.quiz.e); };

  // ---------- Ratings ----------
  $scope.stars = [1, 2, 3, 4, 5];
  $scope.rate = function (e, n) { api('POST', '/api/rate', { courseId: e.courseId, rating: n }).then(refresh, fail); };
  $scope.avgRating = function (c) { return { count: c.ratingCount || 0, avg: c.ratingAvg || 0 }; };

  // ---------- Edit profile ----------
  $scope.prof = null; $scope.profError = '';
  $scope.openProfile = function (replace) {
    $scope.prof = { name: $scope.user.name, email: $scope.user.email, current: '', newPw: '', confirm: '' };
    $scope.profError = ''; $scope.go('profile', replace); window.scrollTo(0, 0);
  };
  $scope.saveProfile = function () {
    if ($scope.prof.newPw && $scope.prof.newPw !== $scope.prof.confirm) { $scope.profError = 'The new passwords do not match.'; return; }
    api('PUT', '/api/profile', $scope.prof).then(refresh).then(function () { $scope.go('dashboard'); say('Profile updated.'); },
      function (r) { $scope.profError = (r.data && r.data.error) || 'Could not save.'; });
  };

  // ---------- Instructor: create and manage courses ----------
  $scope.myCourses = function () { return $scope.data.customCourses.filter(function (c) { return c.ownerId === $scope.user.id; }); };
  $scope.enrolmentsOf = function (c) { return $scope.data.enrolments.filter(function (e) { return e.courseId === c.id && e.studentId !== c.ownerId; }); };
  $scope.studentOf = function (e) { return $scope.data.students.filter(function (s) { return s.id === e.studentId; })[0] || { name: 'Unknown', email: '' }; };
  $scope.openRoster = {};
  $scope.studentCount = function (c) { return $scope.enrolmentsOf(c).length; };
  $scope.myStudents = function () { return $scope.myCourses().reduce(function (sum, c) { return sum + $scope.studentCount(c); }, 0); };
  $scope.myLessons = function () { return $scope.myCourses().reduce(function (sum, c) { return sum + (c.lessons || []).length; }, 0); };
  function blankQ() { return { q: '', options: ['', '', '', ''], answer: 0 }; }
  function blankL() { return { title: '', text: '', code: '', key: newLessonKey() }; }
  $scope.ed = null; $scope.edError = '';
  $scope.newCourse = function () {
    $scope.instructorNavFocus = 'courses';
    $scope.ed = { level: 'Beginner', ownerId: $scope.user.id, quizMinutes: 10, maxAttempts: 3, shuffle: true, lessons: [blankL()], questions: [blankQ()] };
    startAtt($scope.ed);
    $scope.edError = ''; $scope.go('editor'); window.scrollTo(0, 0);
  };
  $scope.editCourse = function (c) {
    $scope.instructorNavFocus = 'courses';
    $scope.ed = angular.copy(c); delete $scope.ed.instructor;
    startAtt($scope.ed);
    $scope.edError = ''; $scope.go('editor'); window.scrollTo(0, 0);
  };
  $scope.addLesson = function () { $scope.ed.lessons.push(blankL()); };
  $scope.addQuestion = function () { $scope.ed.questions.push(blankQ()); };
  $scope.removeAt = function (list, i) {
    var lesson = list === $scope.ed.lessons, progress = lesson && $scope.ed.id && $scope.studentCount($scope.ed);
    var saved = lesson ? $scope.lessonAtt(list[i]).filter(function (a) { return a.id && !a.removed; }) : [];   // v2.2
    if ((progress || saved.length) && !confirm('Remove this lesson?' + (progress ? ' Students who finished it will lose that progress.' : '') +
      (saved.length ? ' Its ' + attPhrase(saved) + ' will be deleted when you save the course.' : ''))) return;
    list.splice(i, 1);
  };
  $scope.saveCourse = function () {
    var d = $scope.ed, at = $scope.att;
    if (at.busy) return;
    var problem = attProblem(d);   // v2.2
    if (problem) { $scope.edError = problem; return; }
    at.busy = true; $scope.edError = '';
    var req = d.id ? api('PUT', '/api/courses/' + d.id, d) : api('POST', '/api/courses', d);
    req.then(function (r) {
      if (!d.id && r.data && r.data.id) d.id = r.data.id;   // v2.2: pressing Save again updates this course instead of making a second one
      return syncAtt(d);   // v2.2: then the lesson files and links are uploaded, added or deleted
    }).then(function (res) {
      return refresh().then(function () {
        if (res.failed) {
          $scope.edError = 'The course was saved, but ' + (res.failed === 1 ? 'one file or link' : res.failed + ' files or links') +
            ' could not be saved. See the red message under the lesson, fix or remove it, then press Save course again.';
          return;
        }
        if ($scope.page === 'editor' && $scope.ed === d) $scope.go($scope.isAdmin() && d.ownerId && d.ownerId !== $scope.user.id ? 'admin' : 'teach');   // not if the instructor already went elsewhere during a long upload
        say('Course saved.' + (res.added.length ? ' Added to the lessons: ' + attPhrase(res.added) + '.' : ''));
      });
    }, function (r) { $scope.edError = (r.data && r.data.error) || 'Could not save the course.'; })
      .finally(function () { at.busy = false; at.status = ''; });
  };
  $scope.deleteCourse = function (c) {
    if (!confirm('Delete "' + c.title + '"? It will also be removed from ' + $scope.studentCount(c) + ' student(s).')) return;
    api('DELETE', '/api/courses/' + c.id).then(refresh).then(function () { say('Course deleted.'); }, fail);
  };

  // ---------- Admin: manage users ----------
  $scope.staff = function () { return $scope.data.students.filter(function (s) { return s.role !== 'student'; }); };
  function ownerId() {
    var a = $scope.data.students.filter(function (s) { return s.role === 'admin'; }).sort(function (x, y) { return x.id - y.id; });
    return a[0] && a[0].id;
  }
  $scope.isOwner = function (u) { return u.id === ownerId(); };
  $scope.iAmOwner = function () { return !!$scope.user && $scope.user.id === ownerId(); };
  $scope.roleChoices = function () { return $scope.iAmOwner() ? ['instructor', 'admin'] : ['instructor']; };
  $scope.nu = { role: 'instructor' }; $scope.nuError = '';
  $scope.addUser = function () {
    var n = $scope.nu;
    if (n.password !== n.confirm) { $scope.nuError = 'The passwords do not match.'; return; }
    api('POST', '/api/users', n).then(refresh).then(function () {
      say(n.name + ' was added as ' + n.role + '.'); $scope.nu = { role: n.role }; $scope.nuError = ''; $scope.adm.add = false;
    }, function (r) { $scope.nuError = (r.data && r.data.error) || 'Could not add the user.'; });
  };
  $scope.count = function (role) { return $scope.data.students.filter(function (s) { return s.role === role; }).length; };
  $scope.finishedCount = function (c) { return $scope.data.enrolments.filter(function (e) { return e.courseId === c.id && e.studentId !== c.ownerId && e.passed; }).length; };
  $scope.finishedBy = function (u) { return $scope.data.enrolments.filter(function (e) { return e.studentId === u.id && e.passed; }).length; };
  $scope.myFinished = function () { return $scope.myCourses().reduce(function (sum, c) { return sum + $scope.finishedCount(c); }, 0); };
  $scope.teachFinished = function (u) {
    return $scope.data.customCourses.filter(function (c) { return c.ownerId === u.id; })
      .reduce(function (sum, c) { return sum + $scope.finishedCount(c); }, 0);
  };
  $scope.byRole = function (role) { return $scope.data.students.filter(function (s) { return s.role === role; }); };
  $scope.enrolCount = function (u) { return $scope.data.enrolments.filter(function (e) { return e.studentId === u.id; }).length; };
  $scope.instructors = function () { return $scope.data.students.filter(function (s) { return s.role === 'instructor'; }); };
  $scope.courseCount = function (u) { return $scope.data.customCourses.filter(function (c) { return c.ownerId === u.id; }).length; };
  $scope.teachStudents = function (u) {
    return $scope.data.customCourses.filter(function (c) { return c.ownerId === u.id; })
      .reduce(function (sum, c) { return sum + $scope.studentCount(c); }, 0);
  };
  $scope.deleteUser = function (u) {
    if (u.id === $scope.user.id || $scope.isOwner(u) || (u.role === 'admin' && !$scope.iAmOwner())) return;
    var n = $scope.courseCount(u);
    if (!confirm((u.role === 'instructor' ? 'Remove instructor ' : 'Delete ') + u.name + '?' + (n ? ' Their ' + n + ' course(s) will be moved to you.' : ''))) return;
    api('DELETE', '/api/users/' + u.id).then(refresh).then(function () {
      if ($scope.page === 'admin' && $scope.adm.tab === 'user') $scope.admTab($scope.adm.from);   // v2.4: back to the list
      say('User deleted.');
    }, fail);
  };

  // =================================================================================================================
  // v2.3: the Admin panel has one tab per part (Overview, Students, Instructors, Admins, Courses, Announcements,
  // Backups), each with its own address (#/admin/students ...), so Refresh and the Back button keep the tab.
  // The long lists have a search box, a sort order and pages of 25. Same data and same actions as before.
  // =================================================================================================================
  $scope.admTabs = [{ id: 'overview', label: 'Overview', icon: 'layout-dashboard' }, { id: 'students', label: 'Students', icon: 'users' }, { id: 'instructors', label: 'Instructors', icon: 'school' },
    { id: 'admins', label: 'Admins', icon: 'user-shield' }, { id: 'courses', label: 'Courses', icon: 'books' }, { id: 'announcements', label: 'Announcements', icon: 'speakerphone' }, { id: 'backups', label: 'Backups', icon: 'database-export' }];
  var ADM_TABS = $scope.admTabs.map(function (t) { return t.id; }), ADM_PAGE = 25, admMemo = {};
  // v2.9.14: the heading of each Admin section, so the page says where you are
  var ADM_HINTS = { students: 'Find, add and manage student accounts.', instructors: 'Manage the people who teach on LearnHub.', admins: 'Accounts that can manage the whole site.',
    courses: 'Every course on LearnHub, with its instructor and students.', announcements: 'Send news to everyone, or to one role.', backups: 'Automatic and manual copies of the database and uploads.', user: 'Account details, enrolments and password.' };
  $scope.admSection = function () {
    var t = $scope.adm.tab, hit = $scope.admTabs.filter(function (x) { return x.id === t; })[0];
    return { label: t === 'user' ? 'User details' : (hit ? hit.label : 'Admin'), hint: ADM_HINTS[t] || '' };
  };
  function newAdm() { return { tab: 'overview', q: {}, sort: { students: 'name', instructors: 'name', courses: 'title' }, pg: {}, course: null, add: false, userId: null, from: 'students', pw: {} }; }
  $scope.adm = newAdm();
  $scope.admTab = function (t) {
    var a = $scope.adm, fromUser = a.tab === 'user';
    a.tab = ADM_TABS.indexOf(t) > -1 ? t : 'overview'; a.add = false; a.pw = {};
    $scope.message = ''; $scope.isError = false;   // v2.4: an old message does not follow you to another tab
    if ($scope.page !== 'admin') { $scope.go('admin'); return; }
    pushHash('admin', !fromUser);   // switching tabs replaces the address; leaving a user's page adds one (v2.4)
    if (a.tab === 'overview' || a.tab === 'backups') loadBackups();
    if (a.tab === 'announcements') loadFeed();
  };
  $scope.admCount = function (t) {   // the number shown on a tab ('' = none)
    if (t === 'students') return $scope.count('student');
    if (t === 'instructors') return $scope.count('instructor');
    if (t === 'admins') return $scope.count('admin');
    if (t === 'courses') return $scope.courses.length;
    if (t === 'announcements' && $scope.feed.length) return $scope.feed.length;
    return '';
  };
  function byText(x, y) { return String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true }); }
  function admList(kind) {   // the whole filtered and sorted list; admRows() shows one page of it
    var a = $scope.adm, q = (a.q[kind] || '').trim().toLowerCase(), sort = a.sort[kind], list, inCourse = null, n = {};
    if (kind === 'courses') {
      list = $scope.courses.filter(function (c) { return !q || [c.title, c.category, c.instructor.name].join(' ').toLowerCase().indexOf(q) > -1; });
      if (sort === 'students') list.forEach(function (c) { n[c.id] = $scope.studentCount(c); });
      return list.sort(sort === 'new' ? function (x, y) { return y.id - x.id; }
        : sort === 'students' ? function (x, y) { return n[y.id] - n[x.id] || byText(x.title, y.title); } : function (x, y) { return byText(x.title, y.title) || x.id - y.id; });
    }
    if (kind === 'students' && a.course) {   // one course, or -1 = students who are not in any course (v2.4)
      inCourse = {}; $scope.data.enrolments.forEach(function (e) { if (a.course === -1 || e.courseId === a.course) inCourse[e.studentId] = true; });
    }
    var role = kind === 'students' ? 'student' : 'instructor', none = a.course === -1;
    list = $scope.data.students.filter(function (u) {
      return u.role === role && (!inCourse || (none ? !inCourse[u.id] : inCourse[u.id])) && (!q || (u.name + ' ' + u.email).toLowerCase().indexOf(q) > -1);
    });
    return list.sort(sort === 'new' ? function (x, y) { return y.id - x.id; } : function (x, y) { return byText(x.name, y.name) || x.id - y.id; });
  }
  $scope.admRows = function (kind) {   // {rows, total, page, pages, from, to}; worked out again only when the data, search or order change
    var a = $scope.adm, key = [a.q[kind] || '', a.sort[kind], kind === 'students' ? a.course : ''].join('|'), m = admMemo[kind];
    if (!m || m.data !== $scope.data || m.courses !== $scope.courses || m.key !== key) {
      m = admMemo[kind] = { data: $scope.data, courses: $scope.courses, key: key, list: admList(kind), view: null };
    }
    var total = m.list.length, pages = Math.max(1, Math.ceil(total / ADM_PAGE)), page = Math.min(Math.max(1, a.pg[kind] || 1), pages);
    if (!m.view || m.view.page !== page) {
      m.view = { rows: m.list.slice((page - 1) * ADM_PAGE, page * ADM_PAGE), total: total, page: page, pages: pages,
                 from: total ? (page - 1) * ADM_PAGE + 1 : 0, to: Math.min(page * ADM_PAGE, total) };
    }
    return m.view;
  };
  $scope.admFirst = function (kind) { $scope.adm.pg[kind] = 1; };
  $scope.admGo = function (kind, step) {
    var v = $scope.admRows(kind);
    $scope.adm.pg[kind] = Math.min(Math.max(1, v.page + step), v.pages); window.scrollTo(0, 0);
  };
  $scope.admNewest = function (kind) {   // the 5 newest students or courses, for the overview
    var m = admMemo['new-' + kind];
    if (!m || m.data !== $scope.data || m.courses !== $scope.courses) {
      var src = kind === 'course' ? $scope.courses : $scope.data.students.filter(function (u) { return u.role === kind; });
      m = admMemo['new-' + kind] = { data: $scope.data, courses: $scope.courses, list: src.slice().sort(function (x, y) { return y.id - x.id; }).slice(0, 5) };
    }
    return m.list;
  };
  $scope.admAdd = function (role) {   // "+ Add instructor" / "+ Add admin": opens (or closes) the Add a user form on that tab
    var a = $scope.adm, tab = role === 'admin' ? 'admins' : 'instructors', open = !(a.add && a.tab === tab);
    if (a.tab !== tab || $scope.page !== 'admin') $scope.admTab(tab);
    a.add = open;
    if (open) { $scope.nu = { role: role }; $scope.nuError = ''; }
  };

  // ---------- v2.4: calmer lists, a page per user (courses, progress, a new password, delete), and an overview that
  // shows what needs attention and the most popular courses ----------
  function memo(name, make) {   // worked out again only when the data from the server changes
    var m = admMemo[name];
    if (!m || m.data !== $scope.data || m.courses !== $scope.courses) m = admMemo[name] = { data: $scope.data, courses: $scope.courses, v: make() };
    return m.v;
  }
  var LIST_OF = { student: 'students', instructor: 'instructors', admin: 'admins' };
  $scope.admActive = function () { return $scope.adm.tab === 'user' ? $scope.adm.from : $scope.adm.tab; };
  $scope.openUser = function (u) {
    var a = $scope.adm;
    a.from = ['students', 'instructors', 'admins'].indexOf(a.tab) > -1 ? a.tab : LIST_OF[u.role] || 'students';
    a.tab = 'user'; a.userId = u.id; a.add = false; a.pw = {}; $scope.message = ''; $scope.isError = false;
    if ($scope.page !== 'admin') { $scope.go('admin'); return; }
    pushHash('admin'); window.scrollTo(0, 0);   // a new history entry: the Back button returns to the list
  };
  $scope.admUser = function () {
    var id = $scope.adm.userId;
    return memo('users', function () { var by = {}; $scope.data.students.forEach(function (u) { by[u.id] = u; }); return by; })[id] || null;
  };
  $scope.admFromLabel = function () {
    var u = $scope.admUser(), from = $scope.adm.tab === 'user' && u && !$scope.adm.from ? LIST_OF[u.role] : $scope.adm.from;
    return { students: 'Students', instructors: 'Instructors', admins: 'Admins' }[from] || 'the list';
  };
  $scope.admUserEnrolments = function () {
    var u = $scope.admUser(); if (!u) return [];
    return memo('enrol-' + u.id, function () {
      return $scope.data.enrolments.filter(function (e) { return e.studentId === u.id; })
        .map(function (e) { return { e: e, c: $scope.courseOf(e) }; }).filter(function (x) { return x.c; })
        .sort(function (x, y) { return byText(x.c.title, y.c.title); });
    });
  };
  $scope.admUserCourses = function () {
    var u = $scope.admUser(); if (!u) return [];
    return memo('teach-' + u.id, function () { return $scope.courses.filter(function (c) { return c.ownerId === u.id; }).sort(function (x, y) { return byText(x.title, y.title); }); });
  };
  $scope.canManage = function (u) {   // the same rules as the server: not yourself, never the main admin, other admins only by the main admin
    return !!u && !!$scope.user && u.id !== $scope.user.id && !$scope.isOwner(u) && (u.role !== 'admin' || $scope.iAmOwner());
  };
  $scope.admMakePw = function () {   // 12 letters and digits that are easy to read out (no 0/O, 1/l/I)
    var abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', r = new Uint32Array(12), pw = '';
    window.crypto.getRandomValues(r);
    for (var i = 0; i < r.length; i++) pw += abc.charAt(r[i] % abc.length);
    $scope.adm.pw = { password: pw, confirm: pw, made: pw };
  };
  $scope.admResetPw = function () {
    var u = $scope.admUser(), f = $scope.adm.pw;
    f.error = ''; f.done = '';
    if (!u) return;
    if (!f.password || f.password.length < 8) { f.error = 'The new password needs at least 8 characters.'; return; }
    if (f.password !== f.confirm) { f.error = 'The passwords do not match.'; return; }
    f.busy = true;
    api('PUT', '/api/users/' + u.id + '/password', { password: f.password, confirm: f.confirm }).then(function () {
      $scope.adm.pw = { done: 'Saved. ' + u.name + ' was signed out everywhere and can now sign in with the new password' +
        (f.made ? ' ' + f.made : '') + '. Give it to them yourself; they can change it under Edit profile.' };
    }, function (r) { f.error = errText(r); }).finally(function () { f.busy = false; });
  };
  $scope.admPct = function (part, whole) { return (whole ? Math.round(part / whole * 100) : 0) + '%'; };
  $scope.admTopCourses = function () {   // the 6 courses with the most students
    return memo('top', function () {
      var n = {}; $scope.courses.forEach(function (c) { n[c.id] = $scope.studentCount(c); });
      return $scope.courses.filter(function (c) { return n[c.id] > 0; }).sort(function (x, y) { return n[y.id] - n[x.id] || byText(x.title, y.title); }).slice(0, 6);
    });
  };
  $scope.admBar = function (v) {
    var top = $scope.admTopCourses()[0], max = top ? $scope.studentCount(top) : 0;
    return (max ? Math.max(v ? 1.5 : 0, v / max * 100) : 0) + '%';
  };
  $scope.admAttention = function () {
    return memo('attention', function () {
      var byId = {}, enrolled = {}, stuck = [];
      $scope.courses.forEach(function (c) { byId[c.id] = c; });
      $scope.data.enrolments.forEach(function (e) {
        var c = byId[e.courseId]; enrolled[e.studentId] = true;
        if (c && c.maxAttempts && !e.passed && !e.inProgress && e.attempts >= c.maxAttempts) stuck.push({ e: e, c: c });
      });
      var users = $scope.admUser ? memo('users', function () { var by = {}; $scope.data.students.forEach(function (u) { by[u.id] = u; }); return by; }) : {};
      stuck = stuck.map(function (x) { return { u: users[x.e.studentId], c: x.c }; }).filter(function (x) { return x.u && x.u.role === 'student'; });
      var empty = $scope.courses.filter(function (c) { return !$scope.studentCount(c); }).sort(function (x, y) { return byText(x.title, y.title); });
      var idle = $scope.data.students.filter(function (u) { return u.role === 'student' && !enrolled[u.id]; }).length;
      return { stuck: stuck, empty: empty, emptyNames: empty.slice(0, 4).map(function (c) { return c.title; }).join(', ') + (empty.length > 4 ? ' and ' + (empty.length - 4) + ' more' : ''),
               idle: idle, count: stuck.length + empty.length + idle };
    });
  };
  $scope.admBackupWarning = function () {
    var b = $scope.bk; if (!b) return '';
    if (b.lastError) return 'The last backup failed: ' + b.lastError;
    if (!b.items.length) return 'There is no backup yet.';
    var days = (Date.now() - b.items[0].at) / 86400000;
    return days > 2 ? 'The last backup is ' + Math.floor(days) + ' days old.' : '';
  };
  $scope.admShowIdle = function () { $scope.adm.course = -1; $scope.adm.q.students = ''; $scope.adm.pg.students = 1; $scope.admTab('students'); };
  $scope.admCourseChoices = function () {   // the course filter: every course, and "Not in any course"
    return memo('choices', function () {
      return [{ id: -1, title: 'Not in any course' }].concat($scope.courses.slice().sort(function (x, y) { return byText(x.title, y.title); })
        .map(function (c) { return { id: c.id, title: c.title }; }));
    });
  };

  // =================================================================================================================
  // v2.1: course tools (materials, assignments, grades, announcements), notifications and backups
  // =================================================================================================================
  var MAX_MB = 25, notifUser = null, lastOnPage = { page: null, t: 0 };
  $scope.hub = null; $scope.mg = null; $scope.feed = []; $scope.todo = []; $scope.bk = null; $scope.adminAnn = { audience: 'all' };
  $scope.notif = { unread: 0, items: [], open: false };
  function errText(r) { return (r && r.data && r.data.error) || 'Could not reach the server.'; }

  // data for the page just opened (called from go() and on first load)
  function onPage(page) {
    if (!$scope.user) return;
    if (lastOnPage.page === page && Date.now() - lastOnPage.t < 300) return;
    lastOnPage = { page: page, t: Date.now() };
    if (notifUser !== $scope.user.id) loadNotifs();
    if (page === 'dashboard' || page === 'teach' || page === 'admin') loadFeed();
    if (page === 'community') loadFeatures();
    if (page === 'dashboard') loadTodo();
    if (page === 'admin') loadBackups();
  }

  // ---------- community features: classes, course chat, discussion board and lesson-grounded study helper ----------
  $scope.featureData = {classes:[], discussions:[]}; $scope.communityTab = 'classes'; $scope.newClass = {duration:60}; $scope.newDiscussion = {}; $scope.availableCourses = [];
  $scope.chatMessages = []; $scope.chatDraft = ''; $scope.tutorQuestion = ''; $scope.tutorAnswer = ''; $scope.tutorSource = ''; $scope.tutorBusy = false;
  $scope.ownedCourse = function(c) { return $scope.isAdmin() || c.ownerId === $scope.user.id; };
  function rebuildAvailableCourses() {
    $scope.availableCourses = $scope.courses.filter(function(c) { return $scope.isAdmin() || c.ownerId === $scope.user.id || $scope.data.enrolments.some(function(e){return e.courseId===c.id && e.studentId===$scope.user.id;}); });
  }
  function loadFeatures() {
    rebuildAvailableCourses();
    api('GET','/api/feature-data').then(function(r){$scope.featureData=r.data||{classes:[],discussions:[]};},fail);
  }
  $scope.scheduleClass = function() {
    var payload=angular.copy($scope.newClass); payload.startsAt=new Date(payload.startsAt).getTime();
    api('POST','/api/classes',payload).then(function(){ $scope.newClass={duration:60}; say('Live class scheduled.'); loadFeatures(); },fail);
  };
  $scope.deleteClass = function(cl) { if(!window.confirm('Delete this scheduled class?')) return; api('DELETE','/api/classes/'+cl.id).then(loadFeatures,fail); };
  $scope.loadChat = function() { if(!$scope.chatCourseId){$scope.chatMessages=[];return;} api('GET','/api/chat/'+$scope.chatCourseId).then(function(r){$scope.chatMessages=r.data.messages||[];},fail); };
  $scope.sendChat = function() { var body=$scope.chatDraft; if(!body||!$scope.chatCourseId)return; api('POST','/api/chat/'+$scope.chatCourseId,{body:body}).then(function(){ $scope.chatDraft=''; $scope.loadChat(); loadNotifs(); say('Message sent. Course participants have been notified.'); },fail); };
  // Refresh the active course chat periodically so participants see new messages without reloading.
  $interval(function(){ if($scope.page==='community' && $scope.chatCourseId && document.visibilityState !== 'hidden') $scope.loadChat(); },5000);
  $scope.postDiscussion = function() { api('POST','/api/discussions',$scope.newDiscussion).then(function(){ $scope.newDiscussion={}; say('Discussion posted.'); loadFeatures(); },fail); };
  $scope.toggleDiscussion = function(d) { if(d.open){d.open=false;return;} api('GET','/api/discussions/'+d.id).then(function(r){d.thread=r.data;d.open=true;},fail); };
  $scope.replyDiscussion = function(d) { api('POST','/api/discussions/'+d.id+'/replies',{body:d.replyText}).then(function(){d.replyText='';return api('GET','/api/discussions/'+d.id);}).then(function(r){d.thread=r.data;d.replies=d.thread.replies.length;},fail); };
  $scope.askTutor = function() { if(!$scope.tutorCourseId||!$scope.tutorQuestion)return; $scope.tutorBusy=true; $scope.tutorAnswer=''; api('POST','/api/tutor',{courseId:$scope.tutorCourseId,question:$scope.tutorQuestion}).then(function(r){$scope.tutorAnswer=r.data.answer;$scope.tutorSource=r.data.source;},fail).finally(function(){$scope.tutorBusy=false;}); };

  // ---------- small display helpers ----------
  $scope.maxMb = function () { return MAX_MB; };
  $scope.fileUrl = function (f, download) { return f ? '/api/files/' + f.id + (download ? '?download=1' : '') : ''; };
  $scope.fileSize = function (n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; };
  $scope.when = function (ms) { return ms ? new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
  $scope.ago = function (ms) {
    var s = (Date.now() - ms) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 7 * 86400) return Math.floor(s / 86400) + (s < 2 * 86400 ? ' day ago' : ' days ago');
    return $scope.when(ms);
  };
  $scope.isOverdue = function (a) { return !!a.dueAt && a.dueAt < Date.now(); };
  $scope.dueText = function (a) {
    if (!a.dueAt) return 'No due date';
    var left = a.dueAt - Date.now(), days = Math.floor(left / 864e5);
    if (left < 0) return 'Was due ' + $scope.when(a.dueAt);
    return 'Due ' + $scope.when(a.dueAt) + (left < 864e5 ? ' (less than a day left)' : ' (' + days + (days === 1 ? ' day left)' : ' days left)'));
  };
  $scope.pts = function (n) { return n === null || n === undefined ? '' : String(Math.round(n * 10) / 10); };
  $scope.statusText = function (s, a) {
    if (s && s.grade !== null && s.grade !== undefined) return 'Graded';
    if (s && s.submittedAt) return s.late ? 'Handed in late' : 'Handed in';
    return $scope.isOverdue(a) ? 'Missing' : 'To do';
  };
  $scope.statusClass = function (s, a) {
    var t = $scope.statusText(s, a);
    return { 'st-done': t === 'Graded' || t === 'Handed in', 'st-late': t === 'Handed in late' || t === 'Missing', 'st-todo': t === 'To do' };
  };
  $scope.audienceText = function (x) {
    if (x.courseId) return x.courseTitle || 'Course';
    return x.audience === 'student' ? 'All students' : x.audience === 'instructor' ? 'All instructors' : 'Everyone';
  };

  // ---------- file upload (step 1: send the file; step 2: the form sends its id as fileId) ----------
  function upload(file, courseId, purpose, prog) {
    if (file.size > MAX_MB * 1048576) return $q.reject({ data: { error: 'That file is larger than ' + MAX_MB + ' MB.' } });
    if (prog) prog.pct = 0;
    return $http({
      method: 'POST', url: '/api/upload?course=' + courseId + '&for=' + purpose, data: file, transformRequest: angular.identity,
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      uploadEventHandlers: { progress: function (e) { if (prog && e.lengthComputable) prog.pct = Math.round(e.loaded / e.total * 100); } }
    }).then(function (r) { return r.data.id; });
  }

  // ---------- student course page: Lessons | Materials | Assignments | Announcements | Grades ----------
  $scope.hubTabs = [{ id: 'lessons', label: 'Lessons' }, { id: 'materials', label: 'Materials' }, { id: 'assignments', label: 'Assignments' },
    { id: 'announcements', label: 'Announcements' }, { id: 'grades', label: 'Grades' }];
  var HUB_TABS = $scope.hubTabs.map(function (t) { return t.id; });
  function loadHub() {
    var h = $scope.hub;
    if (!h) return $q.when();
    return api('GET', '/api/courses/' + h.courseId + '/hub').then(function (r) {
      if ($scope.hub !== h) return;
      h.data = r.data; h.error = ''; MAX_MB = r.data.limits.uploadMB;
      r.data.assignments.forEach(function (a) { if (!h.forms[a.id]) h.forms[a.id] = { text: (a.mine && a.mine.text) || '', file: null, prog: {} }; });
    }, function (r) { if ($scope.hub === h) h.error = errText(r); });
  }
  $scope.hubTab = function (t) { $scope.hub.tab = t; pushHash('learn', true); if (t !== 'lessons') loadHub(); };
  $scope.hubCount = function (t) {
    var d = $scope.hub && $scope.hub.data;
    if (!d) return 0;
    if (t === 'materials') return d.materials.length;
    if (t === 'assignments') return d.assignments.filter(function (a) { return !a.mine || (!a.mine.submittedAt && a.mine.grade === null); }).length;
    if (t === 'announcements') return d.announcements.length;
    return 0;
  };
  $scope.handIn = function (a) {
    var h = $scope.hub, f = h.forms[a.id];
    f.error = ''; f.ok = '';
    if (!(f.text || '').trim() && !f.file && !(a.mine && a.mine.file && !f.removeFile)) { f.error = 'Write an answer or attach a file.'; return; }
    f.busy = true;
    (f.file ? upload(f.file, h.courseId, 'submission', f.prog) : $q.when(null)).then(function (fileId) {
      var body = { text: f.text || '' };
      if (fileId) body.fileId = fileId; else if (f.removeFile) body.removeFile = true;
      return api('POST', '/api/assignments/' + a.id + '/submit', body);
    }).then(function () {
      f.file = null; f.removeFile = false; f.edit = false; f.ok = 'Handed in. Your instructor can see it now.';
      return loadHub();
    }, function (r) { f.error = errText(r); }).finally(function () { f.busy = false; f.prog = {}; });
  };
  $scope.quizResult = function () {
    var q = $scope.hub && $scope.hub.data && $scope.hub.data.quiz;
    if (!q) return '';
    if (q.passed) return 'Passed: ' + q.score + ' / ' + q.total;
    return q.attempts ? 'Not passed yet (best ' + q.best + ' / ' + q.questions + ')' : 'Not taken yet';
  };
  $scope.gradeAvg = function () {
    var got = 0, max = 0, d = $scope.hub && $scope.hub.data;
    if (!d) return '';
    d.assignments.forEach(function (a) { if (a.mine && a.mine.grade !== null) { got += a.mine.grade; max += a.points; } });
    return max ? Math.round(got / max * 100) + '%' : '';
  };

  // ---------- instructor "Course tools" page: Materials | Assignments | Gradebook | Announcements ----------
  $scope.mgTabs = [{ id: 'materials', label: 'Materials' }, { id: 'assignments', label: 'Assignments' }, { id: 'gradebook', label: 'Gradebook' },
    { id: 'announcements', label: 'Announcements' }];
  var MG_TABS = $scope.mgTabs.map(function (t) { return t.id; });
  $scope.openTools = function (c, tab, replace) {
    $scope.instructorNavFocus = 'courses';
    $scope.mg = { courseId: c.id, title: c.title, tab: MG_TABS.indexOf(tab) > -1 ? tab : 'materials', data: null, gb: null,
      subs: {}, open: {}, grade: {}, mat: { kind: 'file', prog: {} }, asg: null, ann: {} };
    $scope.go('manage', replace); window.scrollTo(0, 0);
    loadMg();
  };
  function loadMg() {
    var m = $scope.mg;
    if (!m) return $q.when();
    var p = api('GET', '/api/courses/' + m.courseId + '/hub').then(function (r) {
      if ($scope.mg !== m) return;
      m.data = r.data; m.error = ''; MAX_MB = r.data.limits.uploadMB;
      m.lessonChoices = r.data.course.lessons.map(function (l, i) { return { key: l.key, label: 'Lesson ' + (i + 1) + ': ' + l.title }; });   // v2.2
    }, function (r) { if ($scope.mg === m) m.error = errText(r); });
    return m.tab === 'gradebook' ? p.then(loadGradebook) : p;
  }
  $scope.mgTab = function (t) { $scope.mg.tab = t; pushHash('manage', true); loadMg(); };
  $scope.canModerate = function () { return !!($scope.mg && $scope.mg.data && ($scope.mg.data.manage || $scope.isAdmin())); };

  $scope.addMaterial = function () {
    var m = $scope.mg, f = m.mat;
    f.error = '';
    if (!(f.title || '').trim()) { f.error = 'Give the material a title.'; return; }
    if (f.kind === 'file' && !f.file) { f.error = 'Choose a file.'; return; }
    if (f.kind === 'link' && !/^https?:\/\/\S+$/i.test((f.url || '').trim())) { f.error = 'Enter a link that starts with http:// or https://'; return; }
    f.busy = true;
    (f.kind === 'file' ? upload(f.file, m.courseId, 'material', f.prog) : $q.when(null)).then(function (fileId) {
      var body = { title: f.title, note: f.note || '' };
      if (fileId) body.fileId = fileId; else body.url = f.url.trim();
      if (f.lessonKey) body.lessonKey = f.lessonKey;   // v2.2: shown inside that lesson too
      return api('POST', '/api/courses/' + m.courseId + '/materials', body);
    }).then(function () {
      var where = (m.lessonChoices || []).filter(function (o) { return o.key === f.lessonKey; })[0];
      m.mat = { kind: f.kind, prog: {}, lessonKey: where ? f.lessonKey : null };
      say('Material added' + (where ? ' to ' + where.label.split(':')[0] : '') + '. Enrolled students have been notified.');
      return loadMg();
    }, function (r) { f.error = errText(r); }).finally(function () { f.busy = false; });
  };
  $scope.deleteMaterial = function (x) {
    if (!confirm('Delete "' + x.title + '"? Students will no longer see it.')) return;
    api('DELETE', '/api/materials/' + x.id).then(function () { say('Material deleted.'); return loadMg(); }, fail);
  };

  $scope.newAssignment = function () { $scope.mg.asg = { points: 100, prog: {} }; };
  $scope.editAssignment = function (a) {
    $scope.mg.asg = { id: a.id, title: a.title, instructions: a.instructions, points: a.points, current: a.file, prog: {},
      due: a.dueAt ? new Date(Math.floor(a.dueAt / 60000) * 60000) : null };
    window.scrollTo(0, 0);
  };
  $scope.saveAssignment = function () {
    var m = $scope.mg, f = m.asg;
    f.error = '';
    if (!(f.title || '').trim() || !(f.instructions || '').trim()) { f.error = 'Enter a title and instructions.'; return; }
    if (!(f.points >= 1 && f.points <= 1000 && f.points % 1 === 0)) { f.error = 'Points must be a whole number from 1 to 1000.'; return; }
    if (f.due === undefined) { f.error = 'The due date is not complete.'; return; }
    f.busy = true;
    (f.file ? upload(f.file, m.courseId, 'assignment', f.prog) : $q.when(null)).then(function (fileId) {
      var body = { title: f.title, instructions: f.instructions, points: f.points, dueAt: f.due ? f.due.getTime() : null };
      if (fileId) body.fileId = fileId; else if (f.removeFile) body.removeFile = true;
      return f.id ? api('PUT', '/api/assignments/' + f.id, body) : api('POST', '/api/courses/' + m.courseId + '/assignments', body);
    }).then(function () {
      m.asg = null;
      say(f.id ? 'Assignment updated.' : 'Assignment created. Enrolled students have been notified.');
      return loadMg();
    }, function (r) { f.error = errText(r); }).finally(function () { f.busy = false; });
  };
  $scope.deleteAssignment = function (a) {
    var extra = a.submitted ? ' The ' + a.submitted + ' hand-in(s) and their grades will be deleted too.' : '';
    if (!confirm('Delete the assignment "' + a.title + '"?' + extra)) return;
    api('DELETE', '/api/assignments/' + a.id).then(function () { say('Assignment deleted.'); return loadMg(); }, fail);
  };
  function loadSubs(a) {
    var m = $scope.mg;
    return api('GET', '/api/assignments/' + a.id + '/submissions').then(function (r) {
      m.subs[a.id] = r.data.rows;
      r.data.rows.forEach(function (row) {
        var s = row.submission, k = a.id + ':' + row.studentId, old = m.grade[k] || {};
        m.grade[k] = { grade: s && s.grade !== null ? s.grade : null, feedback: (s && s.feedback) || '', saved: old.saved };
      });
    }, fail);
  }
  $scope.toggleSubs = function (a) { var m = $scope.mg; m.open[a.id] = !m.open[a.id]; if (m.open[a.id]) loadSubs(a); };
  $scope.saveGrade = function (a, row) {
    var g = $scope.mg.grade[a.id + ':' + row.studentId];
    g.error = ''; g.saved = false;
    if (typeof g.grade !== 'number') { g.error = 'Enter a grade from 0 to ' + a.points + '.'; return; }
    api('PUT', '/api/assignments/' + a.id + '/grades/' + row.studentId, { grade: g.grade, feedback: g.feedback || '' })
      .then(function () { g.saved = true; return $q.all([loadSubs(a), loadMg()]); }, function (r) { g.error = errText(r); });
  };
  $scope.clearGrade = function (a, row) {
    if (!confirm('Clear the grade for ' + row.name + '? They will be able to hand in again.')) return;
    api('PUT', '/api/assignments/' + a.id + '/grades/' + row.studentId, { grade: null, feedback: '' })
      .then(function () { return $q.all([loadSubs(a), loadMg()]); }, fail);
  };

  function loadGradebook() {
    var m = $scope.mg;
    return api('GET', '/api/courses/' + m.courseId + '/gradebook').then(function (r) { if ($scope.mg === m) m.gb = r.data; }, fail);
  }
  $scope.cellText = function (cell, a) {
    if (cell.status === 'graded') return $scope.pts(cell.grade) + ' / ' + a.points;
    return cell.status === 'submitted' ? 'To grade' : '-';
  };
  $scope.quizText = function (q, count) {
    if (q.passed) return 'Passed ' + q.score + '/' + q.total;
    return q.attempts ? 'Best ' + q.best + '/' + count + ' (' + q.attempts + (q.attempts === 1 ? ' try)' : ' tries)') : 'Not taken';
  };
  $scope.avgOf = function (row) {   // over graded assignments only
    var got = 0, max = 0, list = $scope.mg.gb.assignments;
    row.cells.forEach(function (c, i) { if (c.status === 'graded') { got += c.grade; max += list[i].points; } });
    return max ? Math.round(got / max * 100) + '%' : '-';
  };
  $scope.downloadCsv = function () {
    var gb = $scope.mg.gb;
    var cell = function (v) {   // quoted, and a leading = + - @ cannot turn into a spreadsheet formula
      v = String(v === null || v === undefined ? '' : v);
      if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
      return '"' + v.replace(/"/g, '""') + '"';
    };
    var head = ['Student', 'Email', 'Lessons done', 'Quiz'].concat(gb.assignments.map(function (a) { return a.title + ' (out of ' + a.points + ')'; }), ['Assignment average']);
    var rows = gb.rows.map(function (r) {
      return [r.name, r.email, r.lessonsDone + ' of ' + gb.lessonCount, $scope.quizText(r.quiz, gb.questionCount)]
        .concat(r.cells.map(function (c) { return c.status === 'graded' ? c.grade : c.status === 'submitted' ? 'handed in, not graded' : ''; }), [$scope.avgOf(r)]);
    });
    var csv = '\ufeff' + [head].concat(rows).map(function (l) { return l.map(cell).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = (gb.course.title.replace(/[^\w\- ]+/g, '').trim() || 'course') + ' - grades.csv';
    a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  };

  // ---------- announcements ----------
  function loadFeed() { if ($scope.user) api('GET', '/api/announcements').then(function (r) { $scope.feed = r.data.items; }, angular.noop); }
  $scope.postAnnouncement = function (courseId) {   // no courseId = site-wide (admins)
    var f = courseId ? $scope.mg.ann : $scope.adminAnn;
    f.error = '';
    if (!(f.title || '').trim() || !(f.body || '').trim()) { f.error = 'Enter a title and a message.'; return; }
    var body = { title: f.title, body: f.body };
    if (courseId) body.courseId = courseId; else body.audience = f.audience || 'all';
    f.busy = true;
    api('POST', '/api/announcements', body).then(function () {
      if (courseId) { $scope.mg.ann = {}; loadMg(); } else { $scope.adminAnn = { audience: body.audience }; loadFeed(); }
      say('Announcement published.');
    }, function (r) { f.error = errText(r); }).finally(function () { f.busy = false; });
  };
  $scope.deleteAnnouncement = function (x) {
    if (!confirm('Delete the announcement "' + x.title + '"?')) return;
    api('DELETE', '/api/announcements/' + x.id).then(function () {
      say('Announcement deleted.'); loadFeed(); if ($scope.mg) loadMg(); if ($scope.hub) loadHub();
    }, fail);
  };
  $scope.canDeleteAnnouncement = function (x) { return !!$scope.user && ($scope.isAdmin() || x.authorId === $scope.user.id); };

  // ---------- student dashboard: assignments from all my courses ----------
  function loadTodo() {
    if (!$scope.user || $scope.canTeach()) return;
    api('GET', '/api/my/assignments').then(function (r) {
      var rank = { todo: 0, submitted: 1, graded: 2 };
      $scope.todo = r.data.items.slice().sort(function (a, b) { return rank[a.status] - rank[b.status]; });
    }, angular.noop);
  }
  $scope.todoLeft = function () { return $scope.todo.filter(function (t) { return t.status === 'todo'; }).length; };
  $scope.openAssignment = function (t) { var c = courseById(t.courseId); if (c && mine(c.id)) $scope.study(c, false, 'assignments'); };

  // ---------- notifications (bell in the top bar; checked every minute while the tab is visible) ----------
  function loadNotifs() {
    if (!$scope.user) return $q.when();
    var uid = $scope.user.id;
    return api('GET', '/api/notifications').then(function (r) {
      if (!$scope.user || $scope.user.id !== uid) return;
      notifUser = uid; $scope.notif.unread = r.data.unread; $scope.notif.items = r.data.items;
    }, angular.noop);
  }
  $scope.toggleNotifs = function () { var n = $scope.notif; n.open = !n.open; if (n.open) loadNotifs(); };
  $scope.readAll = function () { api('POST', '/api/notifications/read', {}).then(loadNotifs, angular.noop); };
  $scope.openNotif = function (n) {
    $scope.notif.open = false;
    if (!n.readAt) { n.readAt = Date.now(); $scope.notif.unread = Math.max(0, $scope.notif.unread - 1); api('POST', '/api/notifications/read', { ids: [n.id] }).then(loadNotifs, angular.noop); }
    if (n.link && n.link !== window.location.hash) { try { window.history.pushState(null, '', n.link); } catch (e) { /* not available */ } }
    applyHash();
  };
  $interval(function () { if ($scope.user && document.visibilityState !== 'hidden') loadNotifs(); }, 15000);
  document.addEventListener('click', function (e) {
    if ($scope.notif.open && !(e.target.closest && e.target.closest('.notif-wrap'))) $scope.$apply(function () { $scope.notif.open = false; });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $scope.notif.open) $scope.$apply(function () { $scope.notif.open = false; });
  });

  // ---------- backups (admin) ----------
  function loadBackups() { if ($scope.isAdmin()) api('GET', '/api/backups').then(function (r) { $scope.bk = r.data; }, angular.noop); }
  $scope.backupNow = function () {
    $scope.bkBusy = true;
    api('POST', '/api/backups').then(function (r) { say('Backup saved: ' + r.data.name); loadBackups(); }, fail)
      .finally(function () { $scope.bkBusy = false; });
  };

  // =================================================================================================================
  // v2.2: files and links inside a lesson. In the course editor every lesson has "+ Add files" and "+ Add link";
  // they are uploaded when the course is saved. Students see them on the lesson page, under the lesson text.
  // =================================================================================================================
  var rules = null;   // {maxMB, blocked: [...]} from the server, so a file that will be refused is reported as soon as it is chosen
  $scope.att = { list: [], link: {}, err: {} };
  function newLessonKey() {
    var a = new Uint8Array(6); window.crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function attPhrase(list) {   // "2 files and 1 link"
    var f = list.filter(function (a) { return a.file; }).length, k = list.length - f, parts = [];
    if (f) parts.push(f + (f === 1 ? ' file' : ' files'));
    if (k) parts.push(k + (k === 1 ? ' link' : ' links'));
    return parts.join(' and ');
  }
  function startAtt(ed) {   // called when the editor opens: lesson keys, upload rules and the files the lessons already have
    var at = $scope.att = { list: [], link: {}, err: {}, busy: false, status: '', loading: !!ed.id, loadError: '' };
    ed.lessons.forEach(function (l) { if (!l.key) l.key = newLessonKey(); });
    if (!rules) api('GET', '/api/upload-rules').then(function (r) { rules = r.data; }, angular.noop);
    if (!ed.id) return;
    api('GET', '/api/courses/' + ed.id + '/hub').then(function (r) {
      if ($scope.att !== at) return;
      MAX_MB = r.data.limits.uploadMB;
      at.list = r.data.materials.filter(function (m) { return m.lessonKey; }).reverse()
        .map(function (m) { return { id: m.id, key: m.lessonKey, title: m.title, file: m.file, url: m.url }; }).concat(at.list);
    }, function (r) { if ($scope.att === at) at.loadError = errText(r); }).finally(function () { at.loading = false; });
  }
  $scope.canAttach = function () { var d = $scope.ed; return !!d && (!d.ownerId || d.ownerId === $scope.user.id); };
  $scope.lessonAtt = function (l) { return ($scope.att.list || []).filter(function (a) { return a.key === l.key; }); };
  function fileProblem(f) {
    var max = rules ? rules.maxMB : MAX_MB, name = f.name.replace(/[\s.]+$/, '');
    var blocked = rules && rules.blocked.length && new RegExp('\\.(' + rules.blocked.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')$', 'i');
    if (blocked && blocked.test(name)) return f.name + ': programs and scripts (.exe, .bat, .msi ...) cannot be uploaded. Put them in a .zip file instead.';
    if (f.size > max * 1048576) return f.name + ' is larger than ' + max + ' MB.';
    if (!f.size) return f.name + ' is empty.';
    return '';
  }
  $scope.addFiles = function (l, files) {
    var at = $scope.att, bad = [];
    files.forEach(function (f) {
      var p = fileProblem(f);
      if (p) bad.push(p);
      else at.list.push({ key: l.key, title: f.name.replace(/\.[^.]*$/, '') || f.name, file: { name: f.name, size: f.size }, upload: f, pending: true });
    });
    at.err[l.key] = bad.join(' ');
  };
  $scope.openLink = function (l) { $scope.att.link[l.key] = { title: '', url: '' }; };
  $scope.closeLink = function (l) { delete $scope.att.link[l.key]; };
  $scope.addLink = function (l) {
    var f = $scope.att.link[l.key], url = (f.url || '').trim();
    if (!/^https?:\/\/\S+$/i.test(url)) { f.error = 'Enter a link that starts with http:// or https://'; return; }
    $scope.att.list.push({ key: l.key, title: (f.title || '').trim() || url.replace(/^https?:\/\//i, ''), url: url, pending: true });
    delete $scope.att.link[l.key];
  };
  $scope.linkKey = function (e, l) { if (e.keyCode === 13) { e.preventDefault(); $scope.addLink(l); } };   // Enter adds the link instead of saving the course
  $scope.dropAtt = function (a) {
    var at = $scope.att; a.error = '';
    if (a.pending) at.list.splice(at.list.indexOf(a), 1); else a.removed = !a.removed;
  };
  $scope.kindOf = function (a) { var m = a.file && /\.([a-z0-9]{1,4})$/i.exec(a.file.name); return a.file ? (m ? m[1].toUpperCase() : 'FILE') : 'LINK'; };
  $scope.hostOf = function (url) { var m = /^https?:\/\/([^\/?#]+)/i.exec(url || ''); return m ? m[1] : url; };
  function attProblem(d) {   // checked before saving
    var pending = $scope.att.list.filter(function (a) { return a.pending; });
    if (!pending.length) return '';
    if (!$scope.canAttach()) return 'Only the course manager can add files and links. Remove the new ones, or choose yourself as course manager.';
    for (var i = 0; i < d.lessons.length; i++) {
      var l = d.lessons[i], has = pending.some(function (a) { return a.key === l.key; });
      if (has && !((l.title || '').trim() && (l.text || '').trim())) return 'Lesson ' + (i + 1) + ' has files or links, so it needs a title and text too.';
    }
    return '';
  }
  function syncAtt(d) {   // after the course is saved: delete the removed ones, then upload and add the new ones, one at a time
    var at = $scope.att, keys = d.lessons.map(function (l) { return l.key; }), res = { added: [], failed: 0 }, chain = $q.when();
    var jobs = at.list.filter(function (a) { return a.id ? (a.removed || keys.indexOf(a.key) < 0) : (a.pending && keys.indexOf(a.key) > -1); });
    jobs.forEach(function (a, n) {
      chain = chain.then(function () {
        a.error = ''; at.status = 'Saving files and links: ' + (n + 1) + ' of ' + jobs.length;
        if (a.id) {
          return api('DELETE', '/api/materials/' + a.id).then(function () { a.gone = true; },
            function (r) { if (r.status === 404) a.gone = true; else { a.error = errText(r); res.failed++; } });
        }
        a.sending = true; a.prog = {};
        return (a.upload ? upload(a.upload, d.id, 'material', a.prog) : $q.when(null)).then(function (fileId) {
          var body = { title: ((a.title || '').trim() || (a.upload ? a.upload.name : a.url)).slice(0, 150), note: '', lessonKey: a.key };
          if (fileId) body.fileId = fileId; else body.url = a.url;
          return api('POST', '/api/courses/' + d.id + '/materials', body);
        }).then(function (r) { a.pending = false; a.upload = null; a.id = r.data.id; res.added.push(a); },
          function (r) { a.error = errText(r); res.failed++; }).finally(function () { a.sending = false; });
      });
    });
    return chain.then(function () {
      at.list = at.list.filter(function (a) { return !a.gone && keys.indexOf(a.key) > -1; });
      return res;
    });
  }
  // student lesson page and materials lists
  $scope.lessonFiles = function () {
    var d = $scope.hub && $scope.hub.data, l = $scope.cur && $scope.curLesson();
    if (!d || !l || !l.key || d.course.id !== $scope.cur.courseId) return [];
    return d.materials.filter(function (m) { return m.lessonKey === l.key; }).reverse();   // in the order they were added
  };
  $scope.lessonLabel = function (x, data) {
    var list = x.lessonKey && data && data.course && data.course.lessons;
    for (var i = 0; list && i < list.length; i++) if (list[i].key === x.lessonKey) return 'Lesson ' + (i + 1) + ': ' + list[i].title;
    return '';
  };

  refresh().then(function () { $scope.page = landing(); applyHash(); syncTopbar(); onPage($scope.page); });
})

// Show / Hide button for a password box: put pw-field on the wrapper that holds one <input> and one <button>
.directive('pwField', function () {
  return {
    link: function (scope, el) {
      var input = el[0].querySelector('input'), btn = el[0].querySelector('button'), form = el[0].closest('form');
      function set(show) { input.type = show ? 'text' : 'password'; btn.textContent = show ? 'Hide' : 'Show'; btn.setAttribute('aria-pressed', show ? 'true' : 'false'); }
      btn.addEventListener('click', function () { set(input.type === 'password'); input.focus(); });
      if (form) form.addEventListener('submit', function () { set(false); });   // never leave a password showing after submit
    }
  };
})

// Reads a chosen image, crops it to a small square and hands it to setPhoto()
.directive('photoInput', function () {
  return {
    link: function (scope, el) {
      el.on('change', function () {
        var file = el[0].files[0];
        if (!file || file.type.indexOf('image/') !== 0) return;
        var reader = new FileReader();
        reader.onload = function () {
          var img = new Image();
          img.onload = function () {
            var size = 200, min = Math.min(img.width, img.height);
            var c = document.createElement('canvas');
            c.width = c.height = size;
            c.getContext('2d').drawImage(img, (img.width - min) / 2, (img.height - min) / 2, min, min, 0, 0, size, size);
            scope.$apply(function () { scope.setPhoto(c.toDataURL('image/jpeg', 0.8)); });
            el[0].value = '';
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }
  };
})

// <input type="file" multiple files-picked="fn(list, $files)">: hands the chosen files to fn, then empties the box (v2.2)
.directive('filesPicked', function ($parse) {
  return {
    link: function (scope, el, attrs) {
      var fn = $parse(attrs.filesPicked);
      el.on('change', function () {
        var files = Array.prototype.slice.call(el[0].files || []);
        el[0].value = '';   // the same file can be chosen again
        if (files.length) scope.$apply(function () { fn(scope, { $files: files }); });
      });
    }
  };
})

// <input type="file" file-select="model.file">: puts the chosen File on the model; clearing the model clears the box
.directive('fileSelect', function ($parse) {
  return {
    link: function (scope, el, attrs) {
      var model = $parse(attrs.fileSelect);
      el.on('change', function () { scope.$apply(function () { model.assign(scope, el[0].files[0] || null); }); });
      scope.$watch(attrs.fileSelect, function (v) { if (!v) el[0].value = ''; });
    }
  };
})

// <div adm-add-user>: the "Add a user" form of the Admin panel (template in index.html), on the Instructors and Admins tabs (v2.3).
// A small directive instead of ng-include, because ng-include loads Angular's $location service, which would rewrite the address bar.
.directive('admAddUser', function () {
  return { restrict: 'A', templateUrl: 'adm-add-user.html' };
});
