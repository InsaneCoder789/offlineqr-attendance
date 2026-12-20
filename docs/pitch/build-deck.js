// Builds OfflineQR-investor-deck.pptx. Run: NODE_PATH=<dir with pptxgenjs> node build-deck.js
const path = require("path");
const pptxgen = require("pptxgenjs");
const { applyTheme } = require(process.env.PPTX_SKILL + "/scripts/apply_theme.js");

const D = path.join(__dirname, "assets", "deck");
const img = (n) => path.join(D, n);
const OUT = path.join(__dirname, "OfflineQR-investor-deck.pptx");

const THEME = {
  name: "OfflineQR",
  headFontFace: "Calibri",
  bodyFontFace: "Calibri",
  colors: {
    dk1: "0E1A14", lt1: "FFFFFF", dk2: "0B3B26", lt2: "EEF4F0",
    accent1: "0B7D44", accent2: "0B5566", accent3: "43348F", accent4: "B8650F", accent5: "A6311F", accent6: "7FC79F",
    hlink: "0B7D44", folHlink: "0B5566",
  },
};
const HEX = { ink: "0E1A14", ink2: "425248", ink3: "5F6F66", jade: "0B7D44", jadeSoft: "E2F3E9", teal: "0B5566", violet: "43348F", amber: "B8650F", amberSoft: "FBF0DC", coral: "A6311F", coralSoft: "FBE9E5", forest: "0B3B26", mist: "EEF4F0", hair: "DDE8E1", grid: "E3ECE6" };

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = "OfflineQR investor presentation";
pres.author = "OfflineQR";
pres.company = "OfflineQR";
const C = pres.SchemeColor;
const W = 13.333;

// ---------- layouts ----------
pres.defineSlideMaster({
  title: "OQR_CONTENT",
  background: { color: "FFFFFF" },
  margin: [0.5, 0.6, 0.6, 0.6],
  objects: [
    { image: { x: 0.6, y: 0.36, w: 0.36, h: 0.36, path: img("logo.png"), altText: "OfflineQR logo" } },
    { text: { text: "OfflineQR", options: { x: 1.04, y: 0.34, w: 2.4, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, valign: "middle" } } },
    { text: { text: "Investor presentation", options: { x: 8.73, y: 0.34, w: 4.0, h: 0.4, fontSize: 11, color: HEX.ink3, align: "right", margin: 0, valign: "middle" } } },
    { text: { text: "Confidential. Prepared for investor discussion.", options: { x: 0.6, y: 6.98, w: 6, h: 0.3, fontSize: 10, color: HEX.ink3, margin: 0 } } },
    { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.95, w: 12.13, h: 0.85, fontSize: 32, bold: true, color: C.text1, align: "left", valign: "middle", margin: 0 }, text: "" } },
  ],
  slideNumber: { x: 12.33, y: 6.98, w: 0.4, h: 0.3, fontSize: 10, color: HEX.ink3, align: "right" },
});
pres.defineSlideMaster({
  title: "OQR_DARK",
  background: { color: HEX.forest },
  objects: [
    { image: { x: 0.8, y: 0.62, w: 0.62, h: 0.62, path: img("logo.png"), altText: "OfflineQR logo" } },
    { text: { text: "OfflineQR", options: { x: 1.58, y: 0.62, w: 3, h: 0.62, fontSize: 24, bold: true, color: "FFFFFF", margin: 0, valign: "middle" } } },
    { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.15, w: 6.6, h: 2.0, fontSize: 44, bold: true, color: "FFFFFF", align: "left", valign: "top", margin: 0 }, text: "" } },
  ],
});

// ---------- helpers ----------
const shadow = () => ({ type: "outer", blur: 12, offset: 3, angle: 90, color: "1E4632", opacity: 0.2 });
function iconCircle(slide, x, y, d, icon, fill = C.accent1, variant = "w") {
  slide.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: { color: fill, width: 0 }, objectName: "icon circle " + icon });
  const p = d * 0.24;
  slide.addImage({ path: img(`i-${icon}-${variant}.png`), x: x + p, y: y + p, w: d - 2 * p, h: d - 2 * p, altText: icon + " icon" });
}
function browser(slide, file, x, y, w, alt) {
  const ih = (w - 0.16) * (1640 / 2880);
  const h = ih + 0.42;
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: "F4F7F5" }, line: { color: HEX.hair, width: 1 }, shadow: shadow(), objectName: "browser frame" });
  [0, 1, 2].forEach((i) => slide.addShape(pres.shapes.OVAL, { x: x + 0.16 + i * 0.17, y: y + 0.12, w: 0.1, h: 0.1, fill: { color: ["E58B7E", "E9C46A", "8BC79F"][i] }, line: { color: "FFFFFF", width: 0 } }));
  slide.addImage({ path: img(file), x: x + 0.08, y: y + 0.34, w: w - 0.16, h: ih, altText: alt });
  return h;
}
function phone(slide, file, x, y, h, alt) {
  const sw = (h - 0.16) * (1170 / 2532);
  const w = sw + 0.16;
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.28, fill: { color: "0E1A14" }, line: { color: "0E1A14", width: 0 }, shadow: shadow(), objectName: "phone frame" });
  slide.addImage({ path: img(file), x: x + 0.08, y: y + 0.08, w: sw, h: h - 0.16, altText: alt });
  return w;
}
function point(slide, x, y, w, icon, head, body, fill = C.accent1) {
  iconCircle(slide, x, y + 0.02, 0.5, icon, fill);
  slide.addText([
    { text: head, options: { bold: true, fontSize: 17, color: C.text1, breakLine: true } },
    { text: body, options: { fontSize: 14, color: HEX.ink2 } },
  ], { x: x + 0.7, y, w: w - 0.7, h: 0.95, valign: "top", margin: 0, isTextBox: true, paraSpaceAfter: 2 });
}
const chartText = { catAxisLabelColor: HEX.ink2, valAxisLabelColor: HEX.ink3, catAxisLabelFontSize: 12, valAxisLabelFontSize: 11, catAxisLabelFontFace: "+mn-lt", valAxisLabelFontFace: "+mn-lt", dataLabelFontFace: "+mn-lt", dataLabelFontSize: 12, titleFontFace: "+mn-lt", titleFontSize: 14, titleColor: HEX.ink, legendFontFace: "+mn-lt", legendFontSize: 12, legendColor: HEX.ink2 };

// ================= Section: Opening =================
pres.addSection({ title: "Opening" });

// 1. Title
{
  const s = pres.addSlide({ masterName: "OQR_DARK", sectionTitle: "Opening" });
  s.addText("Attendance that cannot be borrowed", { placeholder: "title" });
  s.addText("One platform for faculty, administrators and students. It runs on any iPhone or Android phone, with or without signal, and it is built so one student cannot mark another present.", { x: 0.8, y: 4.3, w: 6.3, h: 1.3, fontSize: 18, color: "D6E8DD", margin: 0, valign: "top", isTextBox: true });
  s.addText("Investor presentation, December 2026", { x: 0.8, y: 6.45, w: 5, h: 0.4, fontSize: 13, color: "A9C9B6", margin: 0, isTextBox: true });
  browser(s, "faculty-records.png", 7.35, 1.75, 5.3, "Faculty records screen");
  phone(s, "student-timetable.png", 10.55, 1.15, 5.3, "Student app timetable screen");
  s.addNotes(`Open with the promise, then the proof.

"Thank you for your time. OfflineQR is attendance that cannot be borrowed. In most colleges today attendance is either slow, a paper roll call, or easy to fake, a QR code that gets photographed and forwarded. We built one platform that fixes both."

Point to the two screens: "On the left is what a teacher sees. On the right is the student's phone. Everything you will see today is the real product running, not mock-ups."

Keep this slide short, about 30 seconds. The key words to land are: one platform, any phone, works offline, and one student cannot mark another present.`);
}

// 2. Problem
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Opening" });
  s.addText("Attendance today is slow to take and easy to fake", { placeholder: "title" });
  point(s, 0.6, 2.15, 6.2, "clock", "It eats teaching time", "Roll calls and paper registers take minutes from every lecture, and someone still has to type them up.");
  point(s, 0.6, 3.45, 6.2, "forward", "QR codes get forwarded", "A photo of the code on the projector reaches a friend outside the room in seconds.");
  point(s, 0.6, 4.75, 6.2, "user", "Proxy attendance stays invisible", "When one student marks another present, nothing in today's records shows it happened.");
  s.addImage({ path: img("classroom.png"), x: 7.2, y: 2.15, w: 5.53, h: 2.765, altText: "Students in a lecture hall", shadow: shadow() });
  s.addText("Where a 75 percent attendance rule decides exam eligibility, every mark has real consequences for students and for the institution.", { x: 7.2, y: 5.1, w: 5.53, h: 0.9, fontSize: 14, italic: true, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  s.addNotes(`Make the pain concrete. Avoid quoting numbers you cannot back up.

1. Time: "A roll call for a class of 60 takes real minutes, every lecture, and the paper then has to be typed in."
2. Forwarding: "Many colleges moved to QR attendance. The problem is a QR code is just a picture. One student photographs it and sends it to a friend in the hostel."
3. Proxy: "The worst part is that today's records cannot tell a genuine mark from a proxy. Nobody even knows how big the problem is."

Close with stakes: "Under a 75 percent rule, a mark decides whether a student may sit the exam. So the record has to be trustworthy."

If asked for market size or the scale of proxy attendance: say honestly that we have not commissioned that research yet, and that the pilot will produce our own measured data.`);
}

// 3. Solution overview
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Opening" });
  s.addText("One platform, three products", { placeholder: "title" });
  const cols = [
    { x: 0.6, color: C.accent1, name: "Faculty dashboard", who: "For teachers", text: "Start class in one tap and see who is really in the room.", kind: "browser", file: "faculty-records.png" },
    { x: 4.84, color: C.accent2, name: "Admin portal", who: "For the ICT team", text: "Govern devices, rules and records for the whole institution.", kind: "browser", file: "admin-assurance.png" },
    { x: 9.08, color: C.accent3, name: "Student app", who: "For students", text: "Scan from the phone in their pocket, even with no signal.", kind: "phone", file: "student-scan.png" },
  ];
  for (const c of cols) {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: c.x, y: 2.1, w: 3.65, h: 2.75, rectRadius: 0.14, fill: { color: HEX.mist }, line: { color: HEX.mist, width: 0 }, objectName: c.name + " panel" });
    if (c.kind === "browser") browser(s, c.file, c.x + 0.2, 2.42, 3.25, c.name + " screen");
    else phone(s, c.file, c.x + 1.25, 2.25, 2.45, c.name + " screen");
    s.addText(c.name, { x: c.x, y: 5.08, w: 3.65, h: 0.45, fontSize: 20, bold: true, color: c.color, margin: 0, isTextBox: true });
    s.addText(c.who, { x: c.x, y: 5.52, w: 3.65, h: 0.3, fontSize: 12, color: HEX.ink3, margin: 0, isTextBox: true });
    s.addText(c.text, { x: c.x, y: 5.86, w: 3.65, h: 0.8, fontSize: 14, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  }
  s.addNotes(`This is the map for the rest of the talk.

"OfflineQR is three products on one platform, each for a different person."
- Faculty dashboard: "The teacher starts attendance in one tap and sees, live, who is really in the room."
- Admin portal: "The ICT team controls devices, the rules for what counts as proof, and the audit trail, for the whole institution."
- Student app: "Students scan with the phone they already have. No app store, and it works with no signal."

"The three share one backend, so a scan on a student's phone shows up on the teacher's screen and in the institution's records within seconds." Then move on.`);
}

// ================= Section: Product =================
pres.addSection({ title: "Product" });

// 4. How it works
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Product" });
  s.addText("How one scan becomes a trusted record", { placeholder: "title" });
  const stages = [
    { icon: "phone", fill: C.accent3, head: "Student app", sub: "Scans and signs", body: "Reads the live QR code. The student unlocks their passkey with fingerprint or face." },
    { icon: "server", fill: C.text2, head: "Server", sub: "Checks and scores", body: "Is the code current, and is this the student's own passkey? Then it adds up the evidence." },
    { icon: "monitor", fill: C.accent1, head: "Faculty dashboard", sub: "Shows and decides", body: "A live roster rated High, OK or Review. The teacher confirms the doubtful ones." },
    { icon: "building", fill: C.accent2, head: "Admin portal", sub: "Governs and audits", body: "Rules per course, devices and passkeys, sharing patterns and the audit trail." },
  ];
  stages.forEach((st, i) => {
    const x = 0.6 + i * 3.093;
    iconCircle(s, x, 2.15, 0.85, st.icon, st.fill);
    if (i < 3) s.addShape(pres.shapes.LINE, { x: x + 1.05, y: 2.575, w: 1.85, h: 0, line: { color: HEX.ink3, width: 1.5, endArrowType: "triangle" } });
    s.addText(st.head, { x, y: 3.2, w: 2.85, h: 0.4, fontSize: 18, bold: true, color: C.text1, margin: 0, isTextBox: true });
    s.addText(st.sub, { x, y: 3.6, w: 2.85, h: 0.32, fontSize: 13, bold: true, color: HEX.ink3, margin: 0, isTextBox: true });
    s.addText(st.body, { x, y: 4.0, w: 2.85, h: 1.3, fontSize: 14, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 5.6, w: 12.13, h: 1.0, rectRadius: 0.12, fill: { color: HEX.jadeSoft }, line: { color: HEX.jadeSoft, width: 0 }, objectName: "offline band" });
  iconCircle(s, 0.85, 5.82, 0.56, "wifioff", C.accent1);
  s.addText([
    { text: "No signal in the room? ", options: { bold: true, color: HEX.forest } },
    { text: "The scan is signed and saved on the phone, then sent automatically when it is back online. Late scans are accepted for 7 days.", options: { color: HEX.forest } },
  ], { x: 1.65, y: 5.7, w: 10.8, h: 0.8, fontSize: 15, margin: 0, valign: "middle", isTextBox: true });
  s.addNotes(`Walk left to right, one sentence per stage.

1. Student app: "The student points the camera at the code on the projector and unlocks with their fingerprint or face. That unlock creates a cryptographic signature on the phone."
2. Server: "The server checks the code is current, that the signature comes from this student's own registered passkey, and then adds up independent evidence that they were in the room."
3. Faculty dashboard: "The teacher sees each student rated High, OK or Review, with plain-language reasons, and decides on the doubtful few."
4. Admin portal: "The institution sets the rules, manages devices and keeps the audit trail."

Then the offline point, which matters a lot in Indian classrooms: "Lecture halls often have no signal. The scan is signed on the phone itself, saved, and sent later. Nothing is lost."`);
}

// 5. Faculty
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Product" });
  s.addText("Faculty dashboard: start class in one tap", { placeholder: "title" });
  browser(s, "faculty-records.png", 0.6, 2.05, 7.5, "Faculty records page for Computer Networks");
  s.addText("For teachers", { x: 8.55, y: 2.05, w: 4.2, h: 0.35, fontSize: 13, bold: true, color: C.accent1, margin: 0, isTextBox: true });
  point(s, 8.55, 2.5, 4.2, "qr", "One tap to start", "A signed QR code that keeps changing, with a projector view.");
  point(s, 8.55, 3.5, 4.2, "eye", "See how sure the system is", "Each present student is rated High, OK or Review, with reasons.");
  point(s, 8.55, 4.5, 4.2, "badge", "Spot checks", "Ask a random few to scan again in the middle of class.");
  point(s, 8.55, 5.5, 4.2, "file", "Records ready to submit", "Register, students below 75 percent, CSV export.");
  s.addNotes(`This is the screen a teacher lives in. The screenshot is the real Records page.

Talk through the four benefits:
- "Start class in one tap. The QR code on the projector changes continuously and is signed, so a photo of an old code stops working."
- "The teacher does not just see present or absent. They see how sure we are: High, OK or Review, with the reasons in plain words. Review never removes attendance silently; the teacher decides."
- "Spot checks: the teacher can ask a random few present students to scan again mid-class. Someone who scanned and left cannot pass."
- "At the end, the register, the students below 75 percent and a CSV export are ready for the department."

Also worth saying: class still runs if the classroom internet drops, because the session credentials are prepared on the teacher's device beforehand. If a student's phone dies, the teacher can mark them present with a reason, and that is labelled separately for audit.`);
}

// 6. Admin
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Product" });
  s.addText("Admin portal: one place for trust decisions", { placeholder: "title" });
  s.addText("For the ICT team", { x: 0.6, y: 2.05, w: 4.2, h: 0.35, fontSize: 13, bold: true, color: C.accent2, margin: 0, isTextBox: true });
  point(s, 0.6, 2.5, 4.3, "building", "Whole-institution directory", "Students, faculty and devices, searchable. Load-tested on 30 lakh synthetic records.", C.accent2);
  point(s, 0.6, 3.5, 4.3, "key", "Passkeys under control", "One active passkey per student. A replacement needs ICT approval.", C.accent2);
  point(s, 0.6, 4.5, 4.3, "gauge", "Rules for what counts as proof", "Set evidence thresholds for the institution or for one course.", C.accent2);
  point(s, 0.6, 5.5, 4.3, "alert", "Sharing becomes visible", "Flags students who always scan together, or appear in two rooms too fast.", C.accent2);
  browser(s, "admin-students.png", 5.23, 2.05, 7.5, "Admin students directory");
  s.addNotes(`This is the control room. The screenshot is the real Students directory: every student with their attendance, registered device and last activity.

- Directory: "Every student, teacher and device in one searchable place. We load-tested the directory with 30 lakh synthetic student records to be sure it holds at university-system scale." (Be clear the 30 lakh were synthetic test records, not real users.)
- Passkeys: "Each student has exactly one active passkey. If a phone is lost, the student requests a replacement and ICT approves it, which revokes the old one. Nobody can quietly re-register on a friend's phone."
- Rules: "ICT decides how much evidence counts as High or OK, institution-wide or for a single course, say a stricter rule for exams."
- Patterns: "The system flags patterns that look like sharing: two students who always scan together, many scans from one network, or a student appearing in two rooms impossibly fast."

Also mention: every approval and rule change is in an audit log, and there are export, erasure and retention tools for India's DPDP Act.`);
}

// 7. Student
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Product" });
  s.addText("Student app: the phone already in their pocket", { placeholder: "title" });
  const shots = [["student-timetable.png", "Today's classes and a countdown"], ["student-attendance.png", "Attendance by course"], ["student-scan.png", "Scan, even offline"]];
  shots.forEach(([f, cap], i) => {
    const x = 0.6 + i * 2.45;
    phone(s, f, x, 2.0, 4.35, cap);
    s.addText(cap, { x: x - 0.1, y: 6.42, w: 2.25, h: 0.35, fontSize: 12, color: HEX.ink2, align: "center", margin: 0, isTextBox: true });
  });
  s.addText("For students", { x: 8.3, y: 2.05, w: 4.4, h: 0.35, fontSize: 13, bold: true, color: C.accent3, margin: 0, isTextBox: true });
  point(s, 8.3, 2.5, 4.43, "phone", "Opens from a link", "Add to Home Screen once. No app store download.", C.accent3);
  point(s, 8.3, 3.5, 4.43, "fingerprint", "Fingerprint or face", "A passkey in the phone's secure chip signs every scan.", C.accent3);
  point(s, 8.3, 4.5, 4.43, "wifioff", "Works with no signal", "Saved on the phone, sent later, with a clear receipt.", C.accent3);
  point(s, 8.3, 5.5, 4.43, "chart", "Know where you stand", "Attendance by course, and how many classes it takes to recover.", C.accent3);
  s.addNotes(`These are real screens from the student app.

- "Students get it from a link and add it to their Home Screen once. There is no app store download and no store approval for updates."
- "Every scan is unlocked with the student's fingerprint or face. That unlocks a passkey stored in the phone's secure chip, the same technology banks and Google use for passwordless sign-in."
- "It works with no signal. The scan is saved on the phone and sent later, and the student always sees whether it is saved, sent or recorded."
- "Students also see their attendance by course, a warning below 75 percent, and exactly how many classes in a row they need to recover. That turns attendance from a threat into something they can manage."

If asked why students would not just share the phone: the next slides cover that.`);
}

// 8. Web vs native
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Product" });
  s.addText("One web app for iPhone and Android, not two native apps", { placeholder: "title" });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 1.35, y: 2.15, w: 3.5, h: 0.95, rectRadius: 0.14, fill: { color: C.accent3 }, line: { color: C.accent3, width: 0 }, objectName: "one codebase" });
  s.addText([{ text: "OfflineQR student app", options: { bold: true, fontSize: 17, color: "FFFFFF", breakLine: true } }, { text: "One codebase, one release", options: { fontSize: 13, color: "E4E0F7" } }], { x: 1.35, y: 2.15, w: 3.5, h: 0.95, align: "center", valign: "middle", margin: 0, isTextBox: true });
  s.addShape(pres.shapes.LINE, { x: 3.1, y: 3.1, w: 0, h: 0.45, line: { color: HEX.ink3, width: 1.5 } });
  s.addShape(pres.shapes.LINE, { x: 1.775, y: 3.55, w: 2.65, h: 0, line: { color: HEX.ink3, width: 1.5 } });
  s.addShape(pres.shapes.LINE, { x: 1.775, y: 3.55, w: 0, h: 0.45, line: { color: HEX.ink3, width: 1.5, endArrowType: "triangle" } });
  s.addShape(pres.shapes.LINE, { x: 4.425, y: 3.55, w: 0, h: 0.45, line: { color: HEX.ink3, width: 1.5, endArrowType: "triangle" } });
  [["apple", "iPhone", "Safari, then Add to Home Screen", 0.6], ["android", "Android", "Chrome, then Install app", 3.25]].forEach(([ic, name, how, x]) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 4.05, w: 2.35, h: 1.55, rectRadius: 0.14, fill: { color: "FFFFFF" }, line: { color: HEX.hair, width: 1 }, shadow: shadow(), objectName: name + " card" });
    s.addImage({ path: img(`i-${ic}-d.png`), x: x + 0.925, y: 4.2, w: 0.5, h: 0.5, altText: name + " icon" });
    s.addText([{ text: name, options: { bold: true, fontSize: 16, color: C.text1, breakLine: true } }, { text: how, options: { fontSize: 12, color: HEX.ink2 } }], { x: x + 0.1, y: 4.75, w: 2.15, h: 0.75, align: "center", valign: "top", margin: 0, isTextBox: true });
  });
  s.addText("Same screens and the same safeguards on both. Opens full screen from the Home Screen and keeps working offline.", { x: 0.6, y: 5.8, w: 5.0, h: 0.8, fontSize: 14, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  const head = (t) => ({ text: t, options: { bold: true, color: "FFFFFF", fill: { color: HEX.forest } } });
  const win = (t) => ({ text: t, options: { bold: true, color: HEX.jade, fill: { color: HEX.jadeSoft } } });
  const cell = (t) => ({ text: t, options: { color: HEX.ink2 } });
  const rowH = (t) => ({ text: t, options: { bold: true, color: HEX.ink } });
  s.addTable([
    [head(""), head("Two native apps"), head("OfflineQR web app")],
    [rowH("Code to maintain"), cell("Two apps"), win("One")],
    [rowH("Reaching students"), cell("Store listing, review, download"), win("A link and one tap")],
    [rowH("Shipping a fix"), cell("Store review, then users update"), win("Live on next open")],
    [rowH("Works offline"), cell("Yes"), win("Yes, including saving scans")],
    [rowH("Proof of a genuine phone"), win("Hardware attestation"), cell("Secure-chip passkey plus campus evidence")],
  ], { x: 6.1, y: 2.15, w: 6.63, colW: [2.05, 2.15, 2.43], fontSize: 13, fontFace: "Calibri", border: { type: "solid", pt: 0.75, color: HEX.hair }, rowH: 0.52, valign: "middle", margin: 0.08 });
  iconCircle(s, 6.1, 5.9, 0.45, "alert", C.accent4);
  s.addText([{ text: "The trade-off: ", options: { bold: true } }, { text: "a browser cannot prove the phone's model the way a native app can, so presence is proven with several independent signals instead." }], { x: 6.7, y: 5.83, w: 6.03, h: 0.8, fontSize: 14, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  s.addNotes(`This is the "why not just build an app?" slide. Investors will ask it, so own it.

"We actually built the native app first. It worked, but it meant two codebases, two app stores, and every fix waiting for store review and for students to update. For a college rollout, that friction is the difference between adoption and not."

"The web app gives the same experience from one codebase. On iPhone it is Safari, then Add to Home Screen. On Android it is Chrome, then Install. It opens full screen and works offline, exactly like an app."

Be upfront about the trade-off in the table's last row: "A native app can ask the phone manufacturer to prove the phone is genuine. A browser cannot. So instead of one hardware check, we prove presence with several independent signals. That is the next section."

Note: the Flutter native app is kept in our codebase, so native remains an option if a customer needs it.`);
}

// ================= Section: Trust and security =================
pres.addSection({ title: "Trust and security" });

// 9. Security story
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Trust and security" });
  s.addText("What if a student signs out and scans as someone else?", { placeholder: "title" });
  s.addText("Ravi signs out of his own account and tries to mark Asha present from his phone. He has to get through six independent gates.", { x: 0.6, y: 1.85, w: 12.13, h: 0.4, fontSize: 16, color: HEX.ink2, margin: 0, isTextBox: true });
  const gates = [
    ["key", "Asha's password", "Sign-in needs her roll number and private password, which she set on first use."],
    ["phonelock", "Ravi's phone is Ravi's", "A phone registered to one student cannot sign in as another. Only ICT can release it."],
    ["lockkey", "Class-time lock", "While Asha's class is live, her account opens only on her own phone, and sign-out is locked."],
    ["fingerprint", "Asha's own passkey", "Every scan is signed by her passkey, unlocked by her fingerprint or face. Any other is refused."],
    ["lock", "ICT approval", "One active passkey per student. A new one is blocked until ICT approves it."],
    ["eye", "Teacher review", "Room evidence is tied to the student. Anything weak goes to the teacher, with reasons."],
  ];
  gates.forEach(([ic, head, body], i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = 0.6 + col * 4.11, y = 2.4 + row * 1.72;
    const fresh = i === 1 || i === 2;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 3.91, h: 1.55, rectRadius: 0.12, fill: { color: fresh ? HEX.jadeSoft : "FFFFFF" }, line: { color: fresh ? "BFE0CD" : HEX.hair, width: 1 }, shadow: shadow(), objectName: "gate " + (i + 1) });
    iconCircle(s, x + 0.22, y + 0.25, 0.56, ic, C.accent5);
    s.addText(String(i + 1), { x: x + 3.3, y: y + 0.12, w: 0.45, h: 0.45, fontSize: 22, bold: true, color: fresh ? "9BC9AE" : HEX.hair, align: "right", margin: 0, isTextBox: true });
    s.addText(head, { x: x + 0.98, y: y + 0.18, w: 2.4, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, valign: "top", isTextBox: true });
    s.addText(body, { x: x + 0.98, y: y + 0.58, w: 2.78, h: 0.9, fontSize: 12, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  });
  iconCircle(s, 0.6, 5.95, 0.45, "check", C.accent1);
  s.addText([{ text: "Result: ", options: { bold: true } }, { text: "refused at gate 2. If he wipes his phone first, refused at gate 3 during class and at gate 4 at any time. Every attempt is logged." }], { x: 1.2, y: 5.9, w: 5.4, h: 0.85, fontSize: 13, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  iconCircle(s, 6.83, 5.95, 0.45, "alert", C.accent4);
  s.addText([{ text: "What we do not claim: ", options: { bold: true } }, { text: "two students sharing one phone and fingerprint in the same room. Co-scan detection and spot checks make repeat sharing visible." }], { x: 7.43, y: 5.9, w: 5.3, h: 0.85, fontSize: 13, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  s.addNotes(`This is the slide that answers "can't students just cheat?". Tell it as a story. Gates 2 and 3 are new: they are the class-time lock.

"Ravi wants to be marked present as his friend Asha. He signs out of his own account and tries to sign in as Asha on his phone."

1. "First he needs Asha's password. Every student sets their own on first sign-in."
2. "Even with her password, his phone is registered to him. The app remembers which student a phone belongs to, and the server refuses to let that phone sign in as anyone else. Only ICT can release a phone."
3. "Suppose he wipes his phone so it forgets him. While Asha's class is live, her account only opens on Asha's own registered phone, and sign-out is locked, so the account cannot be handed over mid-class."
4. "This is the cryptographic core. Every scan must be signed by Asha's passkey, which lives in the secure chip of Asha's phone and only unlocks with her fingerprint or face. A scan signed by any other passkey is refused and logged."
5. "He cannot quietly register a new passkey for Asha. One active passkey per student, and a replacement needs ICT approval."
6. "Anything borderline goes to the teacher, with reasons."

Then the honesty line: "What no app can stop is one student handing over their own unlocked phone in the same room. We make that visible with co-scan detection and spot checks."`);
}

// 9b. Class-time lock
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Trust and security" });
  s.addText("During class, one account, one phone", { placeholder: "title" });
  phone(s, "student-locked.png", 0.9, 1.95, 4.75, "Student profile showing sign-out locked during class");
  s.addText("The class-time lock, from the moment the teacher opens attendance until it closes", { x: 4.2, y: 2.0, w: 8.5, h: 0.4, fontSize: 15, bold: true, color: C.accent1, margin: 0, isTextBox: true });
  point(s, 4.2, 2.55, 4.15, "phonelock", "One phone per student", "A phone registered to one student cannot sign in as another.");
  point(s, 4.2, 3.6, 4.15, "lockkey", "Pinned to the student's phone", "During class, the account opens only on the phone holding the student's passkey.");
  point(s, 4.2, 4.65, 4.15, "logout", "Sign-out locked until class ends", "The server refuses it. Offline, the app keeps it locked until the class ends.");
  point(s, 8.55, 2.55, 4.18, "one", "One login at a time", "A new sign-in ends every other session for that student.");
  point(s, 8.55, 3.6, 4.18, "log", "Every refusal is recorded", "Written to the audit log and raised for review with the class it happened in.");
  point(s, 8.55, 4.65, 4.18, "shield", "Enforced by the server", "The app explains the lock; the server decides, so it cannot be bypassed in the browser.");
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 4.2, y: 5.85, w: 8.53, h: 0.85, rectRadius: 0.12, fill: { color: HEX.mist }, line: { color: HEX.mist, width: 0 }, objectName: "mac note" });
  s.addText([{ text: "Why not the phone's MAC address? ", options: { bold: true, color: HEX.ink } }, { text: "Browsers cannot read it, phones randomise it per network, and it is easy to fake. The passkey in the phone's secure chip is a stronger lock.", options: { color: HEX.ink2 } }], { x: 4.4, y: 5.9, w: 8.2, h: 0.75, fontSize: 13, margin: 0, valign: "middle", isTextBox: true });
  s.addNotes(`This slide shows the class-time lock, a feature added for exactly the scenario on the previous slide.

"From the moment a teacher opens attendance until it closes, each student's account is pinned to their own phone." Point to the screenshot: "This is what the student sees if they try to sign out during class: the button is replaced with 'Sign out after class', and the reason is explained."

Walk the six rules briefly:
- One phone per student: a phone registered to Asha cannot sign in as Ravi, ever, until ICT releases it.
- During class, Asha's account only opens on the phone holding her passkey.
- Sign-out is refused by the server while class is live, so nobody can hand the account over mid-lecture.
- One login at a time: signing in anywhere ends the other sessions.
- Every refusal is logged and raised for review, with the class it happened in.
- The app only explains the lock; the server enforces it, so clearing the browser or reloading does not get around it.

If someone asks "why not just use the phone's MAC address?": "We looked at that. Browsers are not allowed to read it, modern iPhones and Android phones show a random address to each network, and it is easy to spoof. The passkey stored in the phone's secure chip is a much stronger device lock, and it is what we use."

Honest trade-off if asked: a student whose phone dies mid-class cannot sign in on a friend's phone; the teacher marks them present with a reason instead, which is audited.`);
}

// 10. Evidence charts
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Trust and security" });
  s.addText("Presence is proven by several signals, not one", { placeholder: "title" });
  // Left: points per signal (drawn bars, so the chart renders the same in PowerPoint, Keynote and Google Slides)
  s.addText("Points each signal adds, out of 100", { x: 0.6, y: 2.0, w: 6.2, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, isTextBox: true });
  const sig = [["Passkey unlocked by the student", 35], ["Campus Wi-Fi, student's own login", 30], ["Room beacon, changes every 10 s", 25], ["Passed a random spot check", 15], ["Request from the campus network", 10], ["Phone's secure chip check", 10]];
  sig.forEach(([label, v], i) => {
    const y = 2.6 + i * 0.66;
    s.addText(label, { x: 0.6, y, w: 2.85, h: 0.42, fontSize: 13, color: HEX.ink2, margin: 0, valign: "middle", isTextBox: true });
    s.addShape(pres.shapes.RECTANGLE, { x: 3.55, y: y + 0.06, w: 2.7, h: 0.3, fill: { color: HEX.mist }, line: { color: HEX.mist, width: 0 }, objectName: "bar track" });
    s.addShape(pres.shapes.RECTANGLE, { x: 3.55, y: y + 0.06, w: 2.7 * v / 35, h: 0.3, fill: { color: C.accent1 }, line: { color: C.accent1, width: 0 }, objectName: "bar " + label });
    s.addText(String(v), { x: 6.3, y, w: 0.5, h: 0.42, fontSize: 14, bold: true, color: C.text1, margin: 0, valign: "middle", isTextBox: true });
  });
  // Right: two scans compared, as stacked bars with the thresholds marked
  s.addText("Two scans compared", { x: 7.1, y: 2.0, w: 5.6, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, isTextBox: true });
  const BX = 7.1, BW = 5.6, unit = BW / 100;
  const segs = { "Passkey": [C.accent1, "FFFFFF"], "Campus Wi-Fi": [C.accent2, "FFFFFF"], "Room beacon": [C.accent3, "FFFFFF"], "Campus network": [C.accent6, HEX.forest] };
  const rows = [["In the room, on campus Wi-Fi", [["Passkey", 35], ["Campus Wi-Fi", 30], ["Room beacon", 25], ["Campus network", 10]], "100, High"], ["QR forwarded to the hostel", [["Passkey", 35], ["Campus network", 10]], "45, Review"]];
  rows.forEach(([label, parts, verdict], r) => {
    const y = 2.75 + r * 1.2;
    s.addText(label, { x: BX, y, w: 3.8, h: 0.35, fontSize: 13, color: HEX.ink2, margin: 0, isTextBox: true });
    s.addText(verdict, { x: BX + 3.8, y, w: 1.8, h: 0.35, fontSize: 13, bold: true, color: r === 0 ? HEX.jade : HEX.amber, align: "right", margin: 0, isTextBox: true });
    s.addShape(pres.shapes.RECTANGLE, { x: BX, y: y + 0.4, w: BW, h: 0.45, fill: { color: HEX.mist }, line: { color: HEX.mist, width: 0 }, objectName: "track " + label });
    let cx = BX;
    parts.forEach(([name, v]) => {
      const [fill, txt] = segs[name];
      s.addShape(pres.shapes.RECTANGLE, { x: cx, y: y + 0.4, w: v * unit, h: 0.45, fill: { color: fill }, line: { color: "FFFFFF", width: 1 }, objectName: label + " " + name });
      s.addText(String(v), { x: cx, y: y + 0.4, w: v * unit, h: 0.45, fontSize: 12, bold: true, color: txt, align: "center", valign: "middle", margin: 0, isTextBox: true });
      cx += v * unit;
    });
  });
  [[50, "OK from 50"], [70, "High from 70"]].forEach(([v, t]) => {
    s.addShape(pres.shapes.LINE, { x: BX + v * unit, y: 3.05, w: 0, h: 1.95, line: { color: HEX.ink, width: 1, dashType: "dash" } });
    s.addText(t, { x: BX + v * unit - 0.7, y: 5.02, w: 1.4, h: 0.3, fontSize: 11, color: HEX.ink2, align: "center", margin: 0, isTextBox: true });
  });
  Object.entries(segs).forEach(([name, [fill]], i) => {
    const x = BX + i * 1.42;
    s.addShape(pres.shapes.RECTANGLE, { x, y: 5.42, w: 0.18, h: 0.18, fill: { color: fill }, line: { color: fill, width: 0 } });
    s.addText(name, { x: x + 0.25, y: 5.36, w: 1.15, h: 0.3, fontSize: 11, color: HEX.ink2, margin: 0, isTextBox: true });
  });
  s.addText([
    { text: "100 points: High. ", options: { bold: true, color: HEX.jade } },
    { text: "45 points: sent to the teacher for review. ", options: { bold: true, color: HEX.amber } },
    { text: "High starts at 70 and OK at 50. A weak score never silently fails a student.", options: { color: HEX.ink2 } },
  ], { x: 7.1, y: 5.85, w: 5.63, h: 0.85, fontSize: 14, margin: 0, valign: "top", isTextBox: true });
  s.addNotes(`Explain the scoring with the two charts.

Left chart: "Because a browser cannot prove the phone is genuine, we never rely on one signal. Each independent signal adds points: the student's own passkey unlock, campus Wi-Fi under the student's own login, a room beacon whose token changes every 10 seconds, the campus network address, the phone's secure-chip check, and passing a random spot check."

Right chart: "Here are two real scenarios from our test sandbox. A student sitting in the room on campus Wi-Fi scores 100, rated High. A student in the hostel who received a forwarded photo of the QR code gets only the passkey and campus network, 45 points, so the teacher is asked to review it."

Key message: "A low score never silently marks a student absent. It asks a human to look, with the reasons."

If asked: the Wi-Fi signal needs the campus IT team to share access-point logs. That is on the launch plan. The thresholds 70 and 50 are configurable per course in the admin portal.`);
}

// 11. Attack testing
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Trust and security" });
  s.addText("We attacked it 14 ways before showing it to you", { placeholder: "title" });
  s.addText("Outcome of 14 attack scenarios", { x: 0.6, y: 2.0, w: 4.9, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, isTextBox: true });
  const outc = [["Blocked", 8, C.accent5], ["Sent to teacher review", 5, C.accent4], ["Genuine student accepted", 1, C.accent1]];
  let ox = 0.6;
  outc.forEach(([n, v, fill]) => { s.addShape(pres.shapes.RECTANGLE, { x: ox, y: 2.55, w: 4.9 * v / 14, h: 0.55, fill: { color: fill }, line: { color: "FFFFFF", width: 1.5 }, objectName: "outcome " + n }); ox += 4.9 * v / 14; });
  outc.forEach(([n, v, fill], i) => {
    const y = 3.4 + i * 0.72;
    s.addText(String(v), { x: 0.6, y, w: 0.9, h: 0.6, fontSize: 32, bold: true, color: fill, margin: 0, valign: "middle", isTextBox: true });
    s.addText(n, { x: 1.55, y, w: 3.9, h: 0.6, fontSize: 15, color: HEX.ink2, margin: 0, valign: "middle", isTextBox: true });
  });
  iconCircle(s, 0.6, 5.85, 0.45, "sparkles", C.accent3);
  s.addText([{ text: "Quantum-ready. ", options: { bold: true } }, { text: "Every scan also carries a post-quantum signature, so forging a passkey with a future quantum computer is not enough." }], { x: 1.2, y: 5.78, w: 4.4, h: 0.95, fontSize: 13, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  const ok = (t) => ({ text: t, options: { color: HEX.coral, bold: true } });
  const rv = (t) => ({ text: t, options: { color: HEX.amber, bold: true } });
  const a = (t) => ({ text: t, options: { color: HEX.ink } });
  const h = (t) => ({ text: t, options: { bold: true, color: "FFFFFF", fill: { color: HEX.forest } } });
  s.addTable([
    [h("Attack we tried"), h("What happened")],
    [a("A script scanning with its own key"), ok("Refused")],
    [a("Using another student's passkey"), ok("Refused")],
    [a("Replaying a captured scan"), ok("Refused")],
    [a("Tampering with or reusing an old QR code"), ok("Refused")],
    [a("Re-registering after wiping the browser"), ok("Needs ICT approval")],
    [a("Fake Wi-Fi log uploads"), ok("Refused")],
    [a("QR code photographed and sent to a friend"), rv("Sent to review")],
    [a("Two students always scanning together"), rv("Flagged")],
  ], { x: 5.95, y: 2.0, w: 6.78, colW: [4.6, 2.18], fontSize: 13, fontFace: "Calibri", border: { type: "solid", pt: 0.75, color: HEX.hair }, rowH: 0.47, valign: "middle", margin: 0.09 });
  s.addText("A pass means the attack was blocked or flagged as designed. It does not mean the system cannot be broken; an independent test is on the launch plan.", { x: 5.95, y: 6.33, w: 6.78, h: 0.5, fontSize: 11, color: HEX.ink3, margin: 0, valign: "top", isTextBox: true });
  s.addNotes(`"Before showing this to anyone, we tried to break it ourselves." We built an automated attack suite that runs 14 realistic attacks against the live system on every change.

Doughnut: "Eight were blocked outright. Five were let through but sent to the teacher for review, which is the intended behaviour for borderline cases like a forwarded QR code. The fourteenth is the control: a genuine student in the room, who was correctly accepted with High confidence."

Pick two or three rows from the table rather than reading them all:
- "A script that fakes the app: refused, it has no registered passkey."
- "Using another student's passkey: refused and logged."
- "Wiping the browser to re-register: blocked until ICT approves."

Quantum point, briefly: "Attendance records are kept for years. We already sign every scan with a second, post-quantum signature, the new NIST standard, so a future quantum computer forging the phone's key is still not enough."

Close honestly: "These are our own tests. An independent security firm testing it is part of the launch plan."`);
}

// ================= Section: Readiness =================
pres.addSection({ title: "Readiness" });

// 12. Readiness
{
  const s = pres.addSlide({ masterName: "OQR_CONTENT", sectionTitle: "Readiness" });
  s.addText("Built and tested today, with a clear path to launch", { placeholder: "title" });
  const stats = [["307", "server tests passing"], ["248", "app and browser tests passing"], ["14", "attack scenarios run on every change"], ["11", "security checks in one pipeline"]];
  stats.forEach(([n, l], i) => {
    const x = 0.6 + i * 3.08;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 2.05, w: 2.85, h: 1.65, rectRadius: 0.12, fill: { color: HEX.mist }, line: { color: HEX.mist, width: 0 }, objectName: "stat " + l });
    s.addText(n, { x: x + 0.25, y: 2.15, w: 2.4, h: 0.85, fontSize: 48, bold: true, color: C.accent1, margin: 0, valign: "middle", isTextBox: true });
    s.addText(l, { x: x + 0.25, y: 3.0, w: 2.45, h: 0.6, fontSize: 14, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  });
  s.addText("Before full launch", { x: 0.6, y: 4.05, w: 6, h: 0.4, fontSize: 18, bold: true, color: C.text1, margin: 0, isTextBox: true });
  s.addShape(pres.shapes.LINE, { x: 0.85, y: 4.88, w: 11.6, h: 0, line: { color: HEX.hair, width: 2 } });
  const steps = [["Real-phone pilot", "iPhone and Android in real classrooms"], ["Campus Wi-Fi logs", "IT shares access-point data to switch on the Wi-Fi signal"], ["Independent security test", "An outside team attacks the system"], ["College sign-in", "Single sign-on, production hosting, monitoring"], ["Privacy review", "Counsel reviews the DPDP compliance pack"]];
  steps.forEach(([t, d], i) => {
    const x = 0.6 + i * 2.465;
    s.addShape(pres.shapes.OVAL, { x: x + 0.07, y: 4.7, w: 0.36, h: 0.36, fill: { color: i === 0 ? C.accent1 : "FFFFFF" }, line: { color: C.accent1, width: 2 }, objectName: "milestone " + (i + 1) });
    s.addText(String(i + 1), { x: x + 0.07, y: 4.7, w: 0.36, h: 0.36, fontSize: 12, bold: true, color: i === 0 ? "FFFFFF" : C.accent1, align: "center", valign: "middle", margin: 0, isTextBox: true });
    s.addText(t, { x, y: 5.2, w: 2.3, h: 0.4, fontSize: 15, bold: true, color: C.text1, margin: 0, isTextBox: true });
    s.addText(d, { x, y: 5.6, w: 2.3, h: 0.9, fontSize: 13, color: HEX.ink2, margin: 0, valign: "top", isTextBox: true });
  });
  s.addNotes(`Show that this is real and engineered, then be specific about what remains.

Numbers: "The product is built. 307 automated tests on the server, 248 on the apps including browser tests on phone, tablet and desktop sizes, the 14 attack scenarios, and 11 security checks that run automatically on every change: code scanning, dependency audits, secret scanning and the live attacks." Every number here is measured, none is a projection.

Roadmap, left to right:
1. "A pilot on real iPhones and Android phones in real classrooms. This is the next step and where we would like your support."
2. "The campus IT team shares Wi-Fi access-point logs so the room-level Wi-Fi signal switches on."
3. "An independent security firm tests the system."
4. "Connect the college's single sign-on and run on production infrastructure with monitoring and backups."
5. "Privacy counsel reviews our DPDP Act compliance pack."

Do not give dates you cannot commit to. If asked for a timeline, give one after agreeing the pilot scope.`);
}

// 13. Closing
{
  const s = pres.addSlide({ masterName: "OQR_DARK", sectionTitle: "Readiness" });
  s.addText("Thank you", { placeholder: "title" });
  s.addText("OfflineQR: attendance that cannot be borrowed.", { x: 0.8, y: 3.35, w: 6.4, h: 0.6, fontSize: 22, color: "D6E8DD", margin: 0, isTextBox: true });
  const prods = [["monitor", "Faculty dashboard"], ["building", "Admin portal"], ["phone", "Student app"]];
  prods.forEach(([ic, n], i) => {
    iconCircle(s, 0.8, 4.35 + i * 0.68, 0.48, ic, C.accent1);
    s.addText(n, { x: 1.45, y: 4.35 + i * 0.68, w: 4, h: 0.48, fontSize: 17, color: "FFFFFF", margin: 0, valign: "middle", isTextBox: true });
  });
  phone(s, "student-attendance.png", 9.2, 0.9, 5.7, "Student attendance screen");
  s.addNotes(`Close on the one-line promise and the next step.

"OfflineQR is attendance that cannot be borrowed: a faculty dashboard, an admin portal and a student app, on one platform, on any phone, with or without signal."

State your ask clearly here. A natural one, given the roadmap, is support for a real-classroom pilot. Then open the floor: "We would be glad to show it live, on a phone, right now."

Tip: keep the demo copy of the student app open on a phone before you start, so you can hand it over during questions.`);
}

(async () => {
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log("wrote", OUT);
})();
