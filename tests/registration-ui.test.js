import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Window } from "happy-dom";
import * as helpers from "../public/registration-ranges.js";
import * as authHelpers from "../public/auth-flow.js";

const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8").replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "");
const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "");
const styles = fs.readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(saved = [], options = {}) {
  const window = new Window({settings: {enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true}});
  window.document.write(html);
  Object.defineProperty(window.navigator, "userAgent", {configurable: true, value: options.userAgent || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/140"});
  // Happy DOM omits the browser's Option convenience constructor.
  window.Option = function Option(text, value) { const option = window.document.createElement("option"); option.textContent = text; option.value = value; return option; };
  const data = new Map(saved.map(range => [range.prefix, {...range}]));
  const enrollmentData = new Map((options.enrollments || []).map(item => [item.id, {...item}]));
  const privateMarksData = new Map((options.privateMarks || []).map(item => [item.id, {...item}]));
  const claimData = new Map((options.registrationClaims || []).map(item => [item.registration_number, {...item}]));
  const writes = []; const confirmations = []; const popupCalls = []; const redirectCalls = []; const mobileAuthCalls = []; const githubFetches = []; let listener, listenerError, failNext = false, failNextBatch = false, confirmResult = options.confirmResult ?? true;
  const publish = () => listener?.({docs: [...data].map(([id, value]) => ({id, data: () => ({...value})}))});
  const applyOperations = operations => operations.forEach(operation => {
    if (operation.operation === "set" && operation.ref.name === "registration_claims") claimData.set(operation.ref.id, {...operation.value});
    if (operation.operation === "set" && operation.ref.name === "private_marks") privateMarksData.set(operation.ref.id, {...operation.value});
    if (operation.operation === "delete" && operation.ref.name === "registration_claims") claimData.delete(operation.ref.id);
    if (operation.operation === "delete" && operation.ref.name === "enrollments") enrollmentData.delete(operation.ref.id);
    if (operation.operation === "delete" && operation.ref.name === "private_marks") privateMarksData.delete(operation.ref.id);
    if (operation.operation === "update" && operation.ref.name === "enrollments") enrollmentData.set(operation.ref.id, {...(enrollmentData.get(operation.ref.id) || {}), ...operation.value});
    if (operation.operation === "delete" && operation.ref.name === "registration_ranges") { data.delete(operation.ref.id); publish(); }
  });
  const commitOperations = async operations => {if (failNextBatch) {failNextBatch = false; throw {code: "permission-denied"};} writes.push(...operations); applyOperations(operations);};
  const mock = {
    firebaseConfig: {}, initializeApp: () => ({}), getAuth: () => ({}), getFirestore: () => ({}), GithubAuthProvider: class {addScope() {} static credentialFromResult(result) {return result?.credential || null;}}, getAdditionalUserInfo: result => result?.additionalUserInfo || null, getRedirectResult: async () => null, signInWithPopup: async (...args) => {popupCalls.push(args); return {user: {displayName: "Test User", email: "test@example.com", providerData: [{providerId: "github.com", uid: "1"}]}, additionalUserInfo: {username: "test-user", profile: {login: "test-user", id: 1}}};}, signInWithRedirect: async (...args) => {redirectCalls.push(args);}, beginMobileGithubSignIn: async (...args) => {mobileAuthCalls.push(args);}, onAuthStateChanged() {},
    doc: (_db, name, id) => ({name, id}), collection: (_db, name) => ({name}), where: (field, operator, value) => ({field, operator, value}), query: (ref, ...filters) => ({...ref, filters}), serverTimestamp: () => "updated",
    fetch: async (url, request) => {githubFetches.push({url, request}); return options.fetch ? options.fetch(url, request) : {ok: false, json: async () => ({})};},
    getDocs: async ref => ({docs: (ref.name === "registration_claims" ? [...claimData] : [...enrollmentData].filter(([, value]) => ref.name === "enrollments" && (ref.filters || []).every(filter => filter.operator === "==" && value[filter.field] === filter.value))).map(([id, value]) => ({id, data: () => ({...value})}))}),
    onSnapshot: (ref, callback, error) => {assert.equal(ref.name, "registration_ranges"); listener = callback; listenerError = error; publish(); return () => {listener = null;};},
    setDoc: async (ref, value) => {await Promise.resolve(); if (failNext) {failNext = false; throw {code: "permission-denied"};} writes.push({ref, value}); data.set(ref.id, value); publish();},
    updateDoc: async (ref, value) => {const operation = {operation: "update", ref, value}; writes.push(operation); applyOperations([operation]);},
    deleteDoc: async ref => {const operation = {operation: "delete", ref}; writes.push(operation); applyOperations([operation]);},
    writeBatch: () => {const operations = []; return {set: (ref, value) => operations.push({operation: "set", ref, value}), update: (ref, value) => operations.push({operation: "update", ref, value}), delete: ref => operations.push({operation: "delete", ref}), commit: () => commitOperations(operations)};},
    runTransaction: async (_db, updateFunction) => {const operations = []; const transaction = {get: async ref => {const value = ref.name === "courses" ? window.testHooks.getCourse(ref.id) : ({registration_claims: claimData, enrollments: enrollmentData, private_marks: privateMarksData}[ref.name])?.get(ref.id); return {exists: () => Boolean(value), data: () => value};}, set: (ref, value) => operations.push({operation: "set", ref, value}), update: (ref, value) => operations.push({operation: "update", ref, value}), delete: ref => operations.push({operation: "delete", ref})}; const result = await updateFunction(transaction); await commitOperations(operations); return result;},
    confirm: message => {confirmations.push(message); return confirmResult;}, alert: () => {}
  };
  Object.assign(window, helpers, authHelpers, mock);
  window.eval(app + `\nwindow.testHooks = {
    startRegistrationRangesListener,
    renderEditorIdentity,
    renderStudentDashboard,
    generateReport,
    renderMarksVisibility,
    saveMarksVisibility,
    selectEnrollment,
    synchronizeStudentEditor,
    getCourse: courseById,
    reconcileRegistrationClaims,
    repairMissingGithubProfiles,
    setAdminRecords(nextUsers, nextEnrollments, nextPrivateMarks = []) { users = nextUsers; enrollments = nextEnrollments; privateMarksByEnrollment = new Map(nextPrivateMarks.map(item => [item.id, {...item}])); privateMarksReady = true; renderEnrollmentList(); renderMarksVisibility(); refreshReportCategories(); },
    setCourses(nextCourses) { courses = nextCourses; populateCourseControls(); renderCourseList(); renderMarksVisibility(); },
    setCurrentUser(user) { currentUser = user; },
    setProfile(profile) { currentProfile = profile; updateRegistrationRangeHelp(); },
    setup() { currentUser = {uid: "test-student"}; privateMarksReady = true; courses = [{id: "cloud", name: "Cloud Computing", code: "CC", sections: ["A", "B"], hidden_mark_categories: []}]; populateCourseControls(); renderCourseList(); renderMarksVisibility(); },
    stopListeners
  };`);
  window.testHooks.setup();
  const el = id => window.document.getElementById(id);
  const submit = async id => {el(id).dispatchEvent(new window.Event("submit", {bubbles: true, cancelable: true})); await flush();};
  const fillRange = (prefix, first, last, digits) => {el("registration-prefix").value = prefix; el("registration-range-start").value = first; el("registration-range-end").value = last; el("registration-range-digits").value = digits;};
  const rangeButton = label => window.document.querySelector(`#registration-range-list button[aria-label="${label}"]`);
  return {window, el, writes, data, enrollmentData, privateMarksData, claimData, confirmations, popupCalls, redirectCalls, mobileAuthCalls, githubFetches, submit, fillRange, rangeButton, start: () => window.testHooks.startRegistrationRangesListener(), setConfirm: value => {confirmResult = value;}, failSave: () => {failNext = true;}, failBatch: () => {failNextBatch = true;}, failLoad: () => listenerError({code: "permission-denied"}), close: () => window.happyDOM.close()};
}

test("GitHub login uses a popup in desktop browsers such as Edge", async () => {
  const f = fixture();
  try {
    f.el("github-login").click(); await flush();
    assert.equal(f.popupCalls.length, 1);
    assert.equal(f.redirectCalls.length, 0);
    assert.equal(f.el("github-login").disabled, true);
    assert.equal(f.el("login-message").textContent, "Waiting for GitHub sign-in…");
  } finally {await f.close();}
});

test("GitHub login uses the cross-tab-safe mobile flow on Android", async () => {
  const f = fixture([], {userAgent: "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36"});
  try {
    f.el("github-login").click(); await flush();
    assert.equal(f.popupCalls.length, 0);
    assert.equal(f.redirectCalls.length, 0);
    assert.equal(f.mobileAuthCalls.length, 1);
    assert.equal(f.el("login-message").textContent, "Opening mobile GitHub sign-in…");
  } finally {await f.close();}
});

test("admin areas are separated into three accessible tabs", async () => {
  const f = fixture();
  try {
    const management = f.el("admin-panel-management");
    const students = f.el("admin-panel-students");
    const reports = f.el("admin-panel-reports");
    assert.equal(management.hidden, false);
    assert.equal(students.hidden, true);
    assert.equal(reports.hidden, true);
    assert.equal(management.contains(f.window.document.querySelector(".course-admin-card")), true);
    assert.equal(management.contains(f.window.document.querySelector(".registration-ranges-card")), true);
    assert.equal(students.contains(f.window.document.querySelector(".users-card")), true);
    assert.equal(students.contains(f.window.document.querySelector(".editor-card")), true);
    assert.equal(reports.contains(f.window.document.querySelector(".report-card")), true);

    f.el("admin-tab-students").click();
    assert.equal(management.hidden, true);
    assert.equal(students.hidden, false);
    assert.equal(f.el("admin-tab-students").getAttribute("aria-selected"), "true");

    f.el("admin-tab-students").dispatchEvent(new f.window.KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true}));
    assert.equal(students.hidden, true);
    assert.equal(reports.hidden, false);
    assert.equal(f.window.document.activeElement, f.el("admin-tab-reports"));

    f.el("admin-tab-reports").dispatchEvent(new f.window.KeyboardEvent("keydown", {key: "Home", bubbles: true}));
    assert.equal(management.hidden, false);
    assert.equal(reports.hidden, true);
    assert.equal(f.window.document.activeElement, f.el("admin-tab-management"));
  } finally {await f.close();}
});

test("marks visibility is course-wise and appears above allowed registrations", async () => {
  const f = fixture();
  const marks = {categories: [
    {name: "Class Participation", items: [{name: "Participation", obtained: 8, total: 10}]},
    {name: "Quiz", items: [{name: "Quiz 1", obtained: 7, total: 10}]}
  ]};
  try {
    f.window.testHooks.setCourses([
      {id: "cloud", name: "Cloud Computing", code: "CC", sections: ["A"], hidden_mark_categories: []},
      {id: "devops", name: "Cloud DevOps", code: "CD", sections: ["A"], hidden_mark_categories: ["class participation"]}
    ]);
    f.window.testHooks.setAdminRecords([], [
      {id: "student__cloud", user_id: "student", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks},
      {id: "student__devops", user_id: "student", course_id: "devops", course_name: "Cloud DevOps", course_code: "CD", section: "A", approved: true, marks}
    ], [
      {id: "student__cloud", marks},
      {id: "student__devops", marks}
    ]);

    const managementChildren = [...f.el("admin-panel-management").children];
    assert(managementChildren.indexOf(f.window.document.querySelector(".marks-visibility-card")) < managementChildren.indexOf(f.window.document.querySelector(".registration-ranges-card")));

    f.el("visibility-course").value = "cloud"; f.el("visibility-course").dispatchEvent(new f.window.Event("change", {bubbles: true}));
    let participation = f.window.document.querySelector('[data-category-key="class participation"]');
    assert(participation, "Class Participation is available for Cloud Computing");
    assert.equal(participation.checked, true);
    assert.equal(participation.closest("label").querySelector(".visibility-category-status").textContent, "Visible");

    f.el("visibility-course").value = "devops"; f.el("visibility-course").dispatchEvent(new f.window.Event("change", {bubbles: true}));
    participation = f.window.document.querySelector('[data-category-key="class participation"]');
    assert.equal(participation.checked, false);
    assert.equal(participation.closest("label").querySelector(".visibility-category-status").textContent, "Admin only");
  } finally {await f.close();}
});

test("saving visibility preserves complete admin marks and publishes only visible categories", async () => {
  const f = fixture();
  const marks = {categories: [
    {name: "Class Participation", items: [{name: "Participation", obtained: 8, total: 10}]},
    {name: "Quiz", items: [{name: "Quiz 1", obtained: 7, total: 10}]}
  ]};
  const enrollment = {id: "student__cloud", user_id: "student", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks};
  try {
    f.window.testHooks.setAdminRecords([], [enrollment]);
    f.el("visibility-course").value = "cloud"; f.window.testHooks.renderMarksVisibility();
    const participation = f.window.document.querySelector('[data-category-key="class participation"]');
    participation.checked = false; participation.dispatchEvent(new f.window.Event("change", {bubbles: true}));
    f.el("save-mark-visibility").click(); await flush(); await flush();

    const privateWrite = f.writes.find(item => item.operation === "set" && item.ref.name === "private_marks");
    const publicWrite = f.writes.find(item => item.operation === "update" && item.ref.name === "enrollments");
    const courseWrite = f.writes.find(item => item.operation === "update" && item.ref.name === "courses");
    assert.deepEqual(Array.from(privateWrite.value.marks.categories, category => category.name), ["Class Participation", "Quiz"]);
    assert.deepEqual(Array.from(publicWrite.value.marks.categories, category => category.name), ["Quiz"]);
    assert.deepEqual(Array.from(courseWrite.value.hidden_mark_categories), ["class participation"]);
    assert.match(f.el("visibility-message").textContent, /1 category is administrator-only/);
  } finally {await f.close();}
});

test("hidden categories stay available to admin editors and reports but not student marks", async () => {
  const f = fixture();
  const publicMarks = {categories: [{name: "Quiz", items: [{name: "Quiz 1", obtained: 7, total: 10}]}]};
  const completeMarks = {categories: [
    {name: "Class Participation", items: [{name: "Participation", obtained: 8, total: 10}]},
    ...publicMarks.categories
  ]};
  const profile = {id: "student", first_name: "Test", last_name: "Student", registration_number: "2024-BSE-01", user_name: "test-student"};
  const enrollment = {id: "student__cloud", user_id: "student", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks: publicMarks};
  try {
    f.window.testHooks.setCourses([{id: "cloud", name: "Cloud Computing", code: "CC", sections: ["A"], hidden_mark_categories: ["class participation"]}]);
    f.window.testHooks.setAdminRecords([profile], [enrollment], [{id: enrollment.id, marks: completeMarks}]);
    f.window.testHooks.selectEnrollment(enrollment.id);
    assert.deepEqual([...f.window.document.querySelectorAll("#category-editor .category-name")].map(input => input.value), ["Class Participation", "Quiz"]);

    f.el("report-course").value = "cloud"; f.el("report-section").value = "both"; f.el("report-type").value = "overall";
    f.window.testHooks.generateReport();
    assert.deepEqual([...f.window.document.querySelectorAll("#report-head th")].map(cell => cell.textContent), ["Registration", "Student", "Section", "Class Participation", "Quiz"]);

    f.window.testHooks.setProfile(profile); f.window.testHooks.renderStudentDashboard([enrollment]);
    assert.deepEqual([...f.window.document.querySelectorAll("#category-tabs .tab")].map(tab => tab.textContent), ["Quiz"]);
  } finally {await f.close();}
});

test("the enrollment list stays within its card without horizontal scrolling", () => {
  const listRule = styles.match(/\.users-list\s*\{([^}]+)\}/)?.[1] || "";
  const itemRule = styles.match(/\.user-item\s*\{([^}]+)\}/)?.[1] || "";
  const contentRule = styles.match(/\.user-item-content\s*\{([^}]+)\}/)?.[1] || "";
  assert.match(listRule, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(listRule, /overflow-x:\s*hidden/);
  assert.match(itemRule, /width:\s*100%/);
  assert.match(itemRule, /min-width:\s*0/);
  assert.match(contentRule, /flex:\s*1 1 0/);
});

test("the student directory filters by course, section and identity and sorts registration numbers naturally", async () => {
  const f = fixture();
  const profiles = [
    {id: "ten", first_name: "Amina", registration_number: "2024-BSE-10", user_name: "amina-dev", email: "amina@example.com"},
    {id: "two", first_name: "Zara", registration_number: "2024-BSE-2", user_name: "zara-dev"},
    {id: "pending", first_name: "Pending", registration_number: "2024-BSE-3"}
  ];
  const records = profiles.map((profile, index) => ({id: `${profile.id}__cloud`, user_id: profile.id, course_id: "cloud", course_code: "CC", section: index === 1 ? "B" : "A", approved: index !== 2, marks: {categories: []}}));
  records.push({id: "ten__devops", user_id: "ten", course_id: "devops", course_code: "DO", section: "C", approved: true, marks: {categories: []}});
  const change = (id, value, type = "change") => {f.el(id).value = value; f.el(id).dispatchEvent(new f.window.Event(type, {bubbles: true}));};
  const ids = () => [...f.el("users-list").querySelectorAll(".user-item")].map(row => row.dataset.enrollmentId);
  try {
    f.window.testHooks.setCourses([{id: "cloud", code: "CC", name: "Cloud Computing", sections: ["A", "B"]}, {id: "devops", code: "DO", name: "DevOps", sections: ["C"]}]);
    f.window.testHooks.setAdminRecords(profiles, records);
    assert.deepEqual(ids(), ["two__cloud", "ten__cloud", "ten__devops"]);
    change("admin-course-filter", "cloud"); change("admin-section-filter", "B");
    assert.deepEqual(ids(), ["two__cloud"]);
    assert.equal(f.el("enrollment-list-count").textContent, "1 of 1 enrollments");
    change("admin-section-filter", "all"); change("admin-student-sort", "name");
    assert.deepEqual(ids(), ["ten__cloud", "two__cloud"]);
    change("user-search", "amina-dev @example.com", "input");
    assert.deepEqual(ids(), ["ten__cloud"]);
    f.el("clear-student-filters").click();
    assert.deepEqual(ids(), ["two__cloud", "ten__cloud", "ten__devops"]);
    assert.equal(f.el("pending-users-count").textContent, "1");
    f.window.document.querySelector('[data-user-view="pending"]').click();
    assert.deepEqual(ids(), ["pending__cloud"]);
    assert.equal(f.el("users-list").querySelector(".approve-user").textContent, "Approve");
  } finally {await f.close();}
});

test("the student marks editor shows totals, protects drafts, and saves protected and public marks atomically", async () => {
  const publicMarks = {categories: [{name: "Quiz", items: [{name: "Quiz 1", obtained: 7, total: 10, graded_at: "2026-12-01T12:00:00Z"}]}]};
  const completeMarks = {categories: [{name: "Participation", items: [{name: "Classwork", obtained: 8, total: 10}]}, ...publicMarks.categories]};
  const records = ["one", "two"].map((id, index) => ({id: `${id}__cloud`, user_id: id, course_id: "cloud", course_code: "CC", section: "A", approved: true, marks: index ? {categories: []} : publicMarks}));
  const profiles = ["one", "two"].map((id, index) => ({id, first_name: id, registration_number: `2024-BSE-0${index + 1}`}));
  const protectedRecords = [{id: records[0].id, marks: completeMarks}];
  const f = fixture([], {enrollments: records, privateMarks: protectedRecords});
  try {
    f.window.testHooks.setCourses([{id: "cloud", code: "CC", name: "Cloud Computing", sections: ["A", "B"], hidden_mark_categories: ["participation"]}]);
    f.window.testHooks.setAdminRecords(profiles, records, protectedRecords);
    f.el("open-first-enrollment").click();
    assert.equal(f.el("editor-marks-total").textContent, "15 / 20");
    assert.equal(f.el("editor-marks-percent").textContent, "75.0%");
    assert.equal(f.el("editor-position").textContent, "1 of 2 matching enrollments");
    assert.equal(f.el("category-editor").querySelector(".category-visibility").textContent, "Administrator only");
    f.el("collapse-categories").click();
    assert.equal(f.el("save-student").disabled, true);
    f.el("collapse-categories").click();
    const input = f.el("category-editor").querySelector(".mark-obtained");
    input.value = "9"; input.dispatchEvent(new f.window.Event("input", {bubbles: true}));
    assert.equal(f.el("editor-marks-total").textContent, "16 / 20");
    assert.equal(f.el("editor-save-status").textContent, "Unsaved changes");
    f.setConfirm(false); f.el("editor-next-student").click();
    assert.equal(f.el("editor-name").textContent, "one");
    assert.equal(input.value, "9");
    f.failBatch(); await f.submit("student-editor");
    assert.match(f.el("admin-message").textContent, /Access denied/);
    assert.equal(f.el("save-student").disabled, false);
    await f.submit("student-editor");
    assert.match(f.el("admin-message").textContent, /saved/);
    assert.equal(f.el("save-student").disabled, true);
    const stored = f.privateMarksData.get(records[0].id).marks.categories;
    assert.equal(stored[0].items[0].obtained, 9);
    assert.equal(stored[1].items[0].graded_at, "2026-12-01T12:00:00Z");
    assert.deepEqual(Array.from(f.enrollmentData.get(records[0].id).marks.categories, category => category.name), ["Quiz"]);
    f.el("editor-next-student").click();
    assert.equal(f.el("editor-name").textContent, "two");
    assert.equal(f.el("editor-empty-marks").hidden, false);
  } finally {await f.close();}
});

test("the student marks editor rejects an unseen concurrent mark update and preserves the draft", async () => {
  const marks = {categories: [{name: "Quiz", items: [{name: "Quiz 1", obtained: 5, total: 10}]}]};
  const record = {id: "student__cloud", user_id: "student", course_id: "cloud", course_code: "CC", section: "A", approved: true, marks};
  const profile = {id: "student", first_name: "Student", registration_number: "2024-BSE-01"};
  const f = fixture([], {enrollments: [record], privateMarks: [{id: record.id, marks}]});
  try {
    f.window.testHooks.setAdminRecords([profile], [record], [{id: record.id, marks}]);
    f.window.testHooks.selectEnrollment(record.id);
    const input = f.el("category-editor").querySelector(".mark-obtained");
    input.value = "11"; input.dispatchEvent(new f.window.Event("input", {bubbles: true}));
    await f.submit("student-editor");
    assert.match(f.el("admin-message").textContent, /between 0 and the maximum/);
    assert.equal(f.writes.length, 0);
    input.value = "6"; input.dispatchEvent(new f.window.Event("input", {bubbles: true}));
    const newer = {id: record.id, marks: {categories: [{name: "Quiz", items: [{name: "Quiz 1", obtained: 9, total: 10}]}]}};
    f.privateMarksData.set(record.id, newer);
    await f.submit("student-editor");
    assert.match(f.el("admin-message").textContent, /Marks changed elsewhere/);
    assert.equal(f.writes.length, 0);
    assert.equal(input.value, "6");
    f.window.testHooks.setAdminRecords([profile], [record], [newer]);
    f.window.testHooks.synchronizeStudentEditor();
    assert.equal(f.el("save-student").disabled, true);
    f.el("discard-student-changes").click();
    assert.equal(f.el("category-editor").querySelector(".mark-obtained").value, "9");
  } finally {await f.close();}
});

test("registered-user GitHub usernames open the matching profile in a new tab", async () => {
  const f = fixture();
  try {
    const profile = {id: "student-79", first_name: "Nidaa", last_name: "Wajid", registration_number: "2024-BSE-79", email: "nidaawajid624@gmail.com", user_name: "nidaawajid"};
    f.window.testHooks.renderEditorIdentity(profile);
    const identity = f.el("editor-identity"); const link = identity.querySelector("a.github-profile-link");
    assert(link, "A valid GitHub username is linked");
    assert.equal(identity.textContent, "2024-BSE-79 · nidaawajid624@gmail.com · nidaawajid");
    assert.equal(link.textContent, "nidaawajid");
    assert.equal(link.getAttribute("href"), "https://github.com/nidaawajid");
    assert.equal(link.target, "_blank");
    assert.equal(link.rel, "noopener noreferrer");

    f.window.testHooks.setProfile(profile);
    f.window.testHooks.renderStudentDashboard([{id: "student-79__cloud", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks: {categories: []}}]);
    const studentLink = f.el("student-username").querySelector("a.github-profile-link");
    assert(studentLink, "The registered student's profile shows a link");
    assert.equal(studentLink.textContent, "nidaawajid");
    assert.equal(studentLink.getAttribute("href"), "https://github.com/nidaawajid");
    assert.equal(studentLink.target, "_blank");

    f.window.testHooks.setAdminRecords([profile], [{id: "student-79__cloud", user_id: "student-79", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks: {categories: []}}]);
    const listLink = f.window.document.querySelector("#users-list a.user-item-github");
    assert(listLink, "The enrollment list shows the GitHub username as a link");
    assert.equal(listLink.textContent, "@nidaawajid");
    assert.equal(listLink.getAttribute("href"), "https://github.com/nidaawajid");
    assert.equal(listLink.target, "_blank");
    assert.equal(listLink.rel, "noopener noreferrer");

    const usernameOnlyProfile = {id: "student-79", registration_number: "2024-BSE-79", email: "nidaawajid624@gmail.com", user_name: "nidaawajid"};
    f.window.testHooks.setAdminRecords([usernameOnlyProfile], [{id: "student-79__cloud", user_id: "student-79", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "A", approved: true, marks: {categories: []}}]);
    const usernameOnlyLink = f.window.document.querySelector("#users-list a.user-item-github");
    assert(usernameOnlyLink, "A separate GitHub link remains visible when the display name equals the username");
    assert.equal(f.window.document.querySelector("#users-list strong").textContent, "nidaawajid");
    assert.equal(usernameOnlyLink.textContent, "@nidaawajid");
    assert.equal(usernameOnlyLink.getAttribute("href"), "https://github.com/nidaawajid");

    const registrationUsernameProfile = {id: "student-38", registration_number: "2024-BSE-38", email: "fa24b1-se-038@fjwu.edu.pk", user_name: "2024-BSE-38"};
    f.window.testHooks.setAdminRecords([registrationUsernameProfile], [{id: "student-38__cloud", user_id: "student-38", course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "B", approved: true, marks: {categories: []}}]);
    const registrationUsernameLink = f.window.document.querySelector("#users-list a.user-item-github");
    assert(registrationUsernameLink, "A numeric and hyphenated GitHub username has a visible link");
    assert.equal(registrationUsernameLink.textContent, "@2024-BSE-38");
    assert.equal(registrationUsernameLink.getAttribute("href"), "https://github.com/2024-BSE-38");

    f.window.testHooks.renderEditorIdentity({registration_number: "2024-BSE-80", email: "student@example.com", user_name: "not/a/username"});
    assert.equal(identity.querySelector("a"), null, "An invalid username cannot create an unsafe profile link");
    assert.match(identity.textContent, /not\/a\/username$/);
  } finally {await f.close();}
});

test("duplicate registrations are flagged and deleting one assigns the number to the remaining account", async () => {
  const f = fixture();
  try {
    const profiles = [
      {id: "duplicate-a", first_name: "First", registration_number: "2024-BSE-38", user_name: "first-account"},
      {id: "duplicate-b", first_name: "Alizeh", last_name: "Anwar", registration_number: "2024-BSE-38", user_name: "alizeh-anwar"}
    ];
    const records = profiles.map((profile, index) => ({id: `${profile.id}__cloud`, user_id: profile.id, course_id: "cloud", course_name: "Cloud Computing", course_code: "CC", section: "B", approved: true, marks: {categories: []}, order: index}));
    f.window.testHooks.setAdminRecords(profiles, records);

    assert.equal(f.window.document.querySelectorAll(".duplicate-registration-badge").length, 2);
    assert.match(f.el("registration-integrity-message").textContent, /2024-BSE-38/);
    assert.match(f.el("registration-integrity-message").textContent, /Delete the incorrect account/);
    f.el("report-course").value = "cloud"; f.el("report-section").value = "both";
    f.window.testHooks.generateReport();
    assert.match(f.el("report-summary").textContent, /Warning: duplicate registration 2024-BSE-38/);
    assert.equal(f.el("report-summary").classList.contains("duplicate-warning"), true);

    await f.window.testHooks.reconcileRegistrationClaims();
    assert.deepEqual(Array.from(f.claimData.get("2024-BSE-38").user_ids), ["duplicate-a", "duplicate-b"]);
    assert.equal(f.claimData.get("2024-BSE-38").conflict, true);

    f.writes.length = 0;
    f.window.document.querySelector(".delete-user").click(); await flush();
    const reassigned = f.writes.find((item) => item.operation === "set" && item.ref.name === "registration_claims");
    assert(reassigned, "Deleting one duplicate updates the unique registration claim");
    assert.equal(reassigned.value.user_id, "duplicate-b");
    assert.deepEqual(Array.from(reassigned.value.user_ids), ["duplicate-b"]);
    assert.equal(reassigned.value.conflict, false);
  } finally {await f.close();}
});

test("course deletion requires confirmation and removes enrollments while keeping student accounts", async () => {
  const f = fixture([], {enrollments: [
    {id: "student-1__cloud", user_id: "student-1", course_id: "cloud", marks: {categories: [{name: "Quiz", items: []}]}},
    {id: "student-2__cloud", user_id: "student-2", course_id: "cloud", marks: {categories: []}}
  ]});
  try {
    const edit = f.window.document.querySelector('[aria-label="Edit CC"]');
    const remove = f.window.document.querySelector('[aria-label="Delete CC"]');
    assert(edit, "Edit remains available");
    assert(remove, "Delete is available");

    f.setConfirm(false); remove.click(); await flush();
    assert.equal(f.writes.length, 0);
    assert.match(f.confirmations.at(-1), /2 enrollments and their marks/);
    assert.match(f.confirmations.at(-1), /Student accounts will remain/);

    f.setConfirm(true); remove.click(); await flush();
    const deleted = f.writes.filter(item => item.operation === "delete").map(item => `${item.ref.name}/${item.ref.id}`);
    assert.deepEqual(deleted, ["private_marks/student-1__cloud", "enrollments/student-1__cloud", "private_marks/student-2__cloud", "enrollments/student-2__cloud", "courses/cloud"]);
    assert.equal(f.enrollmentData.size, 0);
    assert.match(f.el("course-message").textContent, /2 enrollments and associated marks/);
    assert.equal(f.el("course-message").className, "message success");
  } finally {await f.close();}
});

test("registration controls add, edit, disable, enable and cancel a class range", async () => {
  const f = fixture();
  try {
    assert.equal(f.el("admin-panel-management").contains(f.window.document.querySelector(".registration-ranges-card")), true);
    assert.equal(f.el("registration-number").hasAttribute("pattern"), false);
    f.start(); f.fillRange("2022-bse", "1", "99", "2"); await f.submit("registration-range-form");
    assert.equal(f.data.get("2022-BSE").digits, 2);
    assert.match(f.el("registration-range-help").textContent, /2022-BSE-01 to 2022-BSE-99/);
    f.rangeButton("Edit registration range 2022-BSE").click();
    assert.equal(f.el("registration-prefix").readOnly, true);
    f.el("registration-range-end").value = "150"; f.el("registration-range-digits").value = "3";
    await f.submit("registration-range-form");
    assert.equal(f.data.get("2022-BSE").end, 150);
    f.rangeButton("Disable registrations for 2022-BSE").click(); await flush();
    assert.equal(f.data.get("2022-BSE").active, false);
    assert.doesNotMatch(f.el("registration-range-help").textContent, /2022-BSE/);
    f.rangeButton("Enable registrations for 2022-BSE").click(); await flush();
    assert.equal(f.data.get("2022-BSE").active, true);
    f.rangeButton("Edit registration range 2022-BSE").click(); f.el("registration-range-start").value = "40";
    f.el("registration-range-cancel").click();
    assert.equal(f.el("registration-prefix").readOnly, false);
    assert.equal(f.el("registration-prefix").value, "");
    assert.equal(f.data.get("2022-BSE").start, 1);
  } finally {await f.close();}
});

test("registration ranges can be deleted without restoring the legacy default", async () => {
  const f = fixture([{prefix: "2023-BSCS", start: 1, end: 99, digits: 2, active: true}]);
  try {
    f.start();
    const removeClass = f.rangeButton("Delete registration range 2023-BSCS");
    assert(removeClass, "Delete is available for a saved class");
    f.setConfirm(false); removeClass.click(); await flush();
    assert.equal(f.data.has("2023-BSCS"), true);
    assert.match(f.confirmations.at(-1), /Existing student accounts and enrollments will remain/);

    f.setConfirm(true); removeClass.click(); await flush();
    assert.equal(f.data.has("2023-BSCS"), false);
    assert.equal(f.rangeButton("Delete registration range 2023-BSCS"), null);

    const removeLegacy = f.rangeButton("Delete registration range 2024-BSE");
    assert(removeLegacy, "Delete is available for the legacy fallback");
    removeLegacy.click(); await flush();
    assert.equal(f.data.get("2024-BSE").deleted, true);
    assert.equal(f.data.get("2024-BSE").active, false);
    assert.equal(f.rangeButton("Delete registration range 2024-BSE"), null);
    assert.match(f.el("registration-range-help").textContent, /currently closed/);

    f.fillRange("2024-BSE", "1", "99", "2"); await f.submit("registration-range-form");
    assert.equal(f.data.get("2024-BSE").deleted, undefined);
    assert.equal(f.data.get("2024-BSE").active, true);
    assert(f.rangeButton("Delete registration range 2024-BSE"), "A deleted class can be added again later");
  } finally {await f.close();}
});

test("disabling every class closes new registrations but keeps existing students enabled", async () => {
  const f = fixture([{prefix: "2024-BSE", start: 1, end: 99, digits: 2, active: false}]);
  try {
    f.start();
    assert.equal(f.el("registration-submit").disabled, true);
    assert.match(f.el("registration-range-help").textContent, /currently closed/);
    f.window.testHooks.setProfile({registration_number: "2024-BSE-01"});
    assert.equal(f.el("registration-submit").disabled, false);
  } finally {await f.close();}
});

test("duplicate prefixes and failed saves retain settings and permit retry", async () => {
  const f = fixture();
  try {
    f.start(); f.fillRange("2024-BSE", "1", "10", "2"); await f.submit("registration-range-form");
    assert.match(f.el("registration-range-message").textContent, /already exists/); assert.equal(f.writes.length, 0);
    f.fillRange("2024-BSCS", "1", "150", "2"); await f.submit("registration-range-form");
    assert.match(f.el("registration-range-message").textContent, /enough digits/); assert.equal(f.writes.length, 0);
    f.el("registration-range-digits").value = "3"; f.failSave(); await f.submit("registration-range-form");
    assert.match(f.el("registration-range-message").textContent, /Access denied/);
    assert.equal(f.el("registration-prefix").value, "2024-BSCS"); assert.equal(f.el("registration-range-submit").disabled, false);
    await f.submit("registration-range-form"); assert.equal(f.data.get("2024-BSCS").end, 150);
  } finally {await f.close();}
});

test("student signup uses saved ranges and fails closed when settings cannot load", async () => {
  const f = fixture([{prefix: "2024-BSCS", start: 1, end: 150, digits: 3, active: true}]);
  try {
    f.el("registration-course").value = "cloud"; f.el("registration-section").add(new f.window.Option("Section A", "A")); f.el("registration-section").value = "A";
    f.el("registration-number").value = "2024-BSCS-150";
    await f.submit("registration-form"); assert.equal(f.writes.length, 0);
    f.start(); f.el("registration-number").value = "2024-BSCS-151"; await f.submit("registration-form"); assert.equal(f.writes.length, 0);
    f.el("registration-number").value = " 2024-bscs-150 "; await f.submit("registration-form");
    assert.equal(f.writes[0].ref.name, "registration_claims"); assert.equal(f.writes[0].value.user_id, "test-student");
    assert.equal(f.writes[1].value.registration_number, "2024-BSCS-150"); assert.equal(f.writes[2].value.approved, false);
    f.failLoad(); assert.equal(f.el("registration-submit").disabled, true);
    await f.submit("registration-form"); assert.equal(f.writes.length, 3);
    f.window.testHooks.setProfile({registration_number: "2022-BSE-49"});
    assert.equal(f.el("registration-submit").disabled, false);
    await f.submit("registration-form");
    assert.equal(f.writes.length, 4); assert.equal(f.writes[3].ref.name, "enrollments");
  } finally {await f.close();}
});

test("student signup recovers GitHub username and ID when the temporary cache is empty", async () => {
  const avatar = "https://avatars.githubusercontent.com/u/327825772?v=4";
  const f = fixture([{prefix: "2024-BSE", start: 1, end: 99, digits: 2, active: true}], {fetch: async () => ({ok: true, json: async () => ({id: 327825772, login: "iraj-github", name: "Iraj Taimur Malik", avatar_url: avatar})})});
  try {
    f.window.sessionStorage.clear();
    f.window.testHooks.setCurrentUser({uid: "firebase-iraj", displayName: "Iraj Taimur Malik", email: "irajtaimur@gmail.com", photoURL: avatar, providerData: [{providerId: "github.com", uid: "327825772", photoURL: avatar}]});
    f.start(); f.el("registration-course").value = "cloud"; f.el("registration-section").add(new f.window.Option("Section A", "A")); f.el("registration-section").value = "A"; f.el("registration-number").value = "2024-BSE-15";
    await f.submit("registration-form");
    const profileWrite = f.writes.find((item) => item.ref?.name === "users");
    assert(profileWrite, "The student profile is created");
    assert.equal(profileWrite.value.github_id, "327825772");
    assert.equal(profileWrite.value.user_name, "iraj-github");
    assert.equal(f.githubFetches[0].url, "https://api.github.com/user/327825772");
  } finally {await f.close();}
});

test("an admin repairs an existing blank GitHub identity from its avatar account ID", async () => {
  const avatar = "https://avatars.githubusercontent.com/u/327825772?v=4";
  const f = fixture([], {fetch: async () => ({ok: true, json: async () => ({id: 327825772, login: "iraj-github", avatar_url: avatar})})});
  try {
    await f.window.testHooks.repairMissingGithubProfiles([{id: "firebase-iraj", github_id: "", user_name: "", photo_url: avatar}], true);
    const update = f.writes.find((item) => item.operation === "update" && item.ref?.name === "users");
    assert(update, "The existing profile is updated");
    assert.equal(update.ref.id, "firebase-iraj");
    assert.deepEqual({...update.value}, {github_id: "327825772", user_name: "iraj-github"});
  } finally {await f.close();}
});

test("a rejected unique claim gives a clear duplicate-registration message", async () => {
  const f = fixture([{prefix: "2024-BSE", start: 1, end: 99, digits: 2, active: true}], {registrationClaims: [{registration_number: "2024-BSE-38", user_id: "original-account", user_ids: ["original-account"], conflict: false}]});
  try {
    f.start(); f.el("registration-course").value = "cloud"; f.el("registration-section").add(new f.window.Option("Section B", "B")); f.el("registration-section").value = "B"; f.el("registration-number").value = "2024-BSE-38";
    await f.submit("registration-form");
    assert.equal(f.writes.length, 0);
    assert.match(f.el("registration-message").textContent, /already registered/);
  } finally {await f.close();}
});
