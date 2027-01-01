import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { decisionPoints, groupReviewItems, projectedScore, reviewProgress, selectedReferenceCandidates, reviewNoteIdentity, matchingReviewNotes, nextUnresolvedReview } from "../public/manual-review.js";

const items = [
  { id: "b", enrollment_id: "test-002__cc", registration_number: "TEST-STUDENT-002", criterion_id: "question-2", criterion_order: 1, criterion_label: "Question 2", decision: "pending", automatic_points: 0, max_points: 1 },
  { id: "a", enrollment_id: "test-001__cc", registration_number: "TEST-STUDENT-001", criterion_id: "question-2", criterion_order: 1, criterion_label: "Question 2", decision: "valid", automatic_points: 0, max_points: 1 },
  { id: "c", enrollment_id: "test-001__cc", registration_number: "TEST-STUDENT-001", criterion_id: "question-3", criterion_order: 2, criterion_label: "Question 3", decision: "invalid", automatic_points: 1, max_points: 1 }
];

test("groups by question and orders students by registration", () => {
  const groups = groupReviewItems(items);
  assert.deepEqual(groups.map((group) => group.id), ["question-2", "question-3"]);
  assert.deepEqual(groups[0].items.map((item) => item.registration_number), ["TEST-STUDENT-001", "TEST-STUDENT-002"]);
});

test("progress treats Review later and pending as unresolved", () => {
  assert.deepEqual(reviewProgress([...items, { decision: "review-later" }]), { total: 4, resolved: 2, pending: 2, deferred: 1 });
});

test("projected score changes only reviewed criterion contributions", () => {
  assert.equal(projectedScore({ obtained: 7, total: 10 }, items.filter((item) => item.enrollment_id === "test-001__cc")), 7);
});

test("expected-image selection can retain several full-credit examples", () => {
  const criterion = {
    selected_reference_ids: ["student-01", "student-02"],
    reference_candidates: [
      { id: "student-01", label: "2024-BSE-01", image_url: "https://example.test/01.png" },
      { id: "student-02", label: "2024-BSE-02", image_url: "https://example.test/02.png" },
      { id: "student-03", label: "2024-BSE-03", image_url: "https://example.test/03.png" }
    ]
  };
  assert.deepEqual(selectedReferenceCandidates(criterion).map((candidate) => candidate.id), ["student-01", "student-02"]);
});

test("the administrator portal exposes question-first comparison and finalization controls", () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(html, /data-admin-panel="admin-panel-review"/);
  assert.match(html, /id="review-reference-image"/);
  assert.match(html, /id="review-reference-options"/);
  assert.match(html, /id="review-reference-invalid"/);
  assert.doesNotMatch(html, /id="review-reference-valid"/);
  assert.doesNotMatch(html, /id="review-reference-checklist"/);
  assert.match(html, />Mark as invalid evidence</);
  assert.ok(html.indexOf('id="review-reference-image"') < html.indexOf('id="review-reference-invalid"'));
  assert.ok(html.indexOf('id="review-reference-image"') < html.indexOf('id="review-reference-count"'));
  assert.match(html, />Save expected images</);
  assert.match(html, /id="review-student-image"/);
  assert.match(html, />Evidence valid</);
  assert.match(html, />Evidence invalid</);
  assert.match(html, />Review later</);
  assert.match(html, /id="review-open-finalize"/);
  assert.match(html, /id="review-delete-run"/);
  assert.match(html, />Delete grading run</);
  assert.match(app, /Published marks, sent emails, student submissions, and the GitHub Actions history will not be changed/);
  assert.match(app, /\["items", "criteria", "results"\]/);
  assert.match(html, /<dialog id="review-image-dialog"/);
  assert.match(html, /id="image-viewer-zoom-in"/);
  assert.match(html, /id="image-viewer-zoom-out"/);
  assert.match(html, /id="image-viewer-fit"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(app, /dialog\.showModal\(\)/);
  assert.match(app, /addEventListener\("wheel"/);
  assert.doesNotMatch(html, /id="review-save-note"/);
  assert.match(html, /id="review-note-suggestions"/);
  assert.ok(html.indexOf('id="review-note"') < html.indexOf('id="review-invalid"'));
  assert.match(html, /id="review-auto-next"/);
  assert.match(html, /id="review-next-unresolved"/);
});

// Exercise the actual review UI and transaction code without contacting Firebase.
function noteFixture() {
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const elements = new Map();
  const element = () => ({ value: "", textContent: "", children: [], events: {}, classList: { add() {}, toggle() {} }, removeAttribute() {}, setAttribute() {}, focus() {}, replaceChildren() { this.children = []; }, append(...children) { this.children.push(...children); }, addEventListener(name, listener) { this.events[name] = listener; }, querySelector: () => ({ textContent: "" }) });
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const records = new Map(items.map((item) => [item.id, { ...item, reviewer_note: item.id === "a" ? "Previously saved" : "" }]));
  const storedRun = { id: "run", status: "reviewing", item_count: 3, pending_count: 1, reviewed_count: 2 };
  const storedSuggestions = new Map();
  let fail = false;
  let writes = 0;
  const ctx = vm.createContext({
    el, groupReviewItems, reviewProgress, projectedScore, decisionPoints, selectedReferenceCandidates, reviewNoteIdentity, matchingReviewNotes, nextUnresolvedReview,
    document: { createElement: element }, crypto: webcrypto, TextEncoder,
    reviewStatusLabel: String, markNumber: String, friendlyError: (error) => error.message,
    reviewItems: [...records.values()].map((item) => ({ ...item })), reviewResults: new Map(), reviewCriteria: new Map(),
    gradingRuns: [{ ...storedRun }], selectedReviewRunId: "run", reviewQuestionIndex: 0, reviewStudentIndex: 0, reviewReferenceIndex: 0,
    reviewNoteDrafts: new Map(), reviewNoteHistory: [], reviewNoteSuggestionKey: "", browsingReviewNotes: false, lastDeletedReviewNote: null, savingReviewDecision: false, confirmingReview: false, savingReferenceSelection: false, deletingReviewRunId: "",
    currentUser: { uid: "reviewer" }, db: {}, doc: (_db, ...path) => path, serverTimestamp: () => "now",
    setDoc: async (ref, value) => { if (fail) throw new Error("Save failed"); storedSuggestions.set(ref[3], { ...value }); },
    runTransaction: async (_db, callback) => {
      const updates = [];
      const record = (ref) => ref.length === 2 ? storedRun : records.get(ref[3]);
      const result = await callback({ get: async (ref) => ({ exists: () => Boolean(record(ref)), data: () => ({ ...record(ref) }) }), update: (ref, value) => updates.push([ref, value]), set: (ref, value) => updates.push([ref, value]) });
      if (fail) throw new Error("Save failed");
      updates.forEach(([ref, value]) => { if (ref[0] === "admins") storedSuggestions.set(ref[3], { ...value }); else Object.assign(record(ref), value); });
      writes++;
      // Emulate a fresh Firestore snapshot during the asynchronous write.
      ctx.reviewItems = [...records.values()].map((item) => ({ ...item }));
      ctx.gradingRuns = [{ ...storedRun }];
      ctx.renderReviewPanel();
      return result;
    }
  });
  vm.runInContext(app.slice(app.indexOf("function renderReviewPanel()"), app.indexOf("async function deleteDocumentReferences(")), ctx);
  ctx.renderReviewPanel();
  return { ctx, el, records, storedRun, storedSuggestions, writes: () => writes, fail: () => { fail = true; }, type(note) { el("review-note").value = note; ctx.editReviewNote(); } };
}

test("a rejection saves the typed note even when rendering or snapshots occur", async () => {
  const f = noteFixture();
  assert.equal(f.el("review-note").value, "Previously saved");
  f.type("Build number is odd; please show an even result.");
  f.ctx.renderReviewPanel();
  assert.equal(f.el("review-note").value, "Build number is odd; please show an even result.");
  assert.equal(await f.ctx.saveReviewDecision("invalid"), true);
  assert.equal(f.records.get("a").decision, "invalid");
  assert.equal(f.records.get("a").reviewer_note, "Build number is odd; please show an even result.");
  assert.equal(f.el("review-note-status").textContent, "✓ Note saved");
  assert.equal([...f.storedSuggestions.values()][0].note, "Build number is odd; please show an even result.");
  assert.equal(f.storedRun.pending_count, 1);
});

test("notes entered after a decision save when moving between students and criteria", async () => {
  const f = noteFixture();
  await f.ctx.saveReviewDecision("invalid");
  f.type("Wrong screenshot for this criterion.");
  await f.ctx.moveReviewStudent(1);
  assert.equal(f.records.get("a").reviewer_note, "Wrong screenshot for this criterion.");
  assert.equal(f.records.get("a").decision, "invalid");
  assert.equal(f.el("review-note").value, "");
  f.type("A separate note on the pending student.");
  await f.ctx.moveReviewQuestion(1);
  assert.equal(f.records.get("b").decision, "pending");
  assert.equal(f.records.get("b").reviewer_note, "A separate note on the pending student.");
  assert.equal(f.storedRun.pending_count, 1);
  assert.equal(f.el("review-note").value, "");
  await f.ctx.moveReviewQuestion(-1);
  assert.equal(f.el("review-note").value, "Wrong screenshot for this criterion.");
  await f.ctx.moveReviewStudent(1);
  assert.equal(f.el("review-note").value, "A separate note on the pending student.");
  f.type("");
  await f.ctx.saveReviewDecision();
  assert.equal(f.records.get("b").reviewer_note, "");
  assert.equal(f.records.get("b").decision, "pending");
});

test("a failed note save retains the draft and blocks navigation", async () => {
  const f = noteFixture();
  f.type("Keep this draft if the network fails.");
  f.fail();
  await f.ctx.moveReviewStudent(1);
  assert.equal(f.ctx.reviewStudentIndex, 0);
  assert.equal(f.el("review-note").value, "Keep this draft if the network fails.");
  assert.equal(f.el("review-note-status").textContent, "Unsaved note");
  assert.equal(f.el("review-message").textContent, "Save failed");
  assert.equal(f.writes(), 0);
});

test("autocomplete matches any words case-insensitively, deduplicates and honors deleted suggestions", () => {
  const history = [{ note: "Build number is odd.", deleted: false }, { note: "Screenshot is cropped.", deleted: true }];
  const previous = [{ reviewer_note: "BUILD  NUMBER IS ODD." }, { reviewer_note: "Screenshot is cropped." }, { reviewer_note: "Missing build output." }, { reviewer_note: "Build belongs to another reviewer.", reviewer_uid: "other" }];
  assert.deepEqual(matchingReviewNotes(history, previous, "bUiLd", "reviewer"), ["Build number is odd.", "Missing build output."]);
  assert.deepEqual(matchingReviewNotes(history, previous, "odd number", "reviewer"), ["Build number is odd."]);
  assert.deepEqual(matchingReviewNotes(history, previous, "cropped", "reviewer"), []);
  assert.deepEqual(matchingReviewNotes(history, previous, "", "reviewer"), []);
});

test("all evidence decisions save custom notes and suggestions without a separate save button", async () => {
  const f = noteFixture();
  for (const decision of ["invalid", "valid", "review-later"]) {
    f.type(`Custom reason: ${decision}`);
    assert.equal(await f.ctx.saveReviewDecision(decision), true);
    assert.equal(f.records.get("a").reviewer_note, `Custom reason: ${decision}`);
    assert.equal(f.records.get("a").decision, decision);
  }
  assert.equal(f.storedSuggestions.size, 3);
});

test("selecting a suggestion fills the editor and deleting one does not erase past student feedback", async () => {
  const f = noteFixture();
  f.type("Previously");
  const dropdown = f.el("review-note-suggestions");
  const options = f.el("review-note-options");
  assert.equal(dropdown.hidden, false);
  const [choice] = options.children[0].children;
  choice.events.click();
  assert.equal(f.el("review-note").value, "Previously saved");
  assert.equal(dropdown.hidden, true);
  await f.ctx.moveReviewStudent(1);
  f.type("saved");
  const [, remove] = options.children[0].children;
  await f.ctx.deleteReviewNoteSuggestion("Previously saved", remove);
  assert.equal(dropdown.hidden, true);
  assert.equal(f.records.get("a").reviewer_note, "Previously saved");
  assert.equal([...f.storedSuggestions.values()][0].deleted, true);
  f.ctx.reviewNoteHistory = [...f.storedSuggestions.values()];
  f.type("Previously");
  assert.equal(dropdown.hidden, true);
  assert.equal(f.el("review-note").value, "Previously");
});

test("saved-note browsing filters independently of the student's current draft", () => {
  const f = noteFixture();
  f.ctx.reviewNoteHistory = [{ id: "one", note: "Odd build number.", deleted: false }, { id: "two", note: "Missing console output.", deleted: false }];
  f.type("My own unfinished explanation.");
  f.ctx.openReviewNoteSuggestions(true);
  assert.equal(f.el("review-note-suggestions").hidden, false);
  assert.equal(f.el("review-note-options").children.length, 3);
  f.el("review-note-search").value = "console";
  f.ctx.renderReviewNoteSuggestions();
  assert.equal(f.el("review-note-options").children.length, 1);
  assert.equal(f.el("review-note-options").children[0].children[0].textContent, "Missing console output.");
  assert.equal(f.el("review-note").value, "My own unfinished explanation.");
  f.el("review-note-search").value = "unmatched";
  f.ctx.renderReviewNoteSuggestions();
  assert.equal(f.el("review-note-empty").hidden, false);
  assert.equal(f.el("review-note-suggestions").hidden, false);
});

test("delete undo restores the suggestion without changing the current note or past reviews", async () => {
  const f = noteFixture();
  f.ctx.openReviewNoteSuggestions(true);
  const [choice, remove] = f.el("review-note-options").children[0].children;
  await f.ctx.deleteReviewNoteSuggestion(choice.textContent, remove);
  assert.equal(f.el("review-note-undo").hidden, false);
  assert.equal(f.el("review-note-options").children.length, 0);
  await f.ctx.undoReviewNoteDeletion();
  assert.equal(f.el("review-note-undo").hidden, true);
  assert.equal(f.el("review-note-options").children.length, 1);
  assert.equal(f.records.get("a").reviewer_note, "Previously saved");
  assert.equal([...f.storedSuggestions.values()][0].deleted, false);
});

test("next unresolved follows criterion order, skips decided items, and prioritizes pending over deferred", () => {
  const groups = [{ items: [{ decision: "valid" }, { decision: "review-later" }, { decision: "invalid" }] }, { items: [{ decision: "pending" }, { decision: "pending" }] }];
  assert.deepEqual(nextUnresolvedReview(groups, 0, 0), { questionIndex: 1, studentIndex: 0 });
  assert.deepEqual(nextUnresolvedReview(groups, 1, 1), { questionIndex: 1, studentIndex: 0 });
  groups[1].items[0].decision = "valid";
  groups[1].items[1].decision = "valid";
  assert.deepEqual(nextUnresolvedReview(groups, 1, 1), { questionIndex: 0, studentIndex: 1 });
  assert.equal(nextUnresolvedReview(groups, 0, 1), null);
});

test("automatic advancement is optional and only happens after a successful save", async () => {
  const f = noteFixture();
  f.type("First note");
  await f.ctx.decideAndAdvance("invalid");
  assert.equal(f.ctx.reviewStudentIndex, 0);
  f.el("review-auto-next").checked = true;
  f.type("Second note");
  await f.ctx.decideAndAdvance("invalid");
  assert.equal(f.records.get("a").reviewer_note, "Second note");
  assert.equal(f.ctx.reviewStudentIndex, 1);
  assert.equal(f.el("review-note").value, "");
  assert.equal(f.el("review-progress-label").textContent, "2 of 3 reviewed");
  f.type("Draft after failed save");
  f.fail();
  await f.ctx.decideAndAdvance("valid");
  assert.equal(f.ctx.reviewStudentIndex, 1);
  assert.equal(f.el("review-note").value, "Draft after failed save");
  assert.equal(f.records.get("b").decision, "pending");
});
