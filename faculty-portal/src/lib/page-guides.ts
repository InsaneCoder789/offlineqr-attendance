/** Plain-language walkthrough of each workspace page: what it is for, what it shows and why that is there. */
export type GuideArt = "hero" | "toggle" | "timeline" | "stats" | "cards" | "table" | "qr" | "action" | "search" | "person" | "form";

export type PageGuide = {
  /** One [art, grid column, grid row] per section, in the same order. */
  layout: Array<[GuideArt, string, string]>;
  id: string;
  title: string;
  purpose: string;
  sections: Array<{ name: string; shows: string; why: string }>;
};

export const guides: Array<PageGuide & { match: RegExp }> = [
  {
    id: "dashboard", match: /^\/dashboard$/, title: "Dashboard",
    layout: [["hero", "1 / 5", "1"], ["toggle", "1 / 5", "2"], ["timeline", "1 / 5", "3"], ["stats", "5 / 7", "1 / 3"], ["cards", "1 / 7", "4"]],
    purpose: "Your starting point for the teaching day. It puts the class you need now first, so attendance can start in one step.",
    sections: [
      { name: "Next or current class", shows: "The open session, the class in progress or the next one, with a button to start or reopen attendance.", why: "At the start of a lecture there is no time to search the timetable." },
      { name: "Offline readiness", shows: "Whether the signed session credentials are saved on this device.", why: "Classrooms lose internet. Preparing beforehand lets class run without it." },
      { name: "Today’s timeline", shows: "Every class today with its time, room and status.", why: "You can see what is finished and what is still to come." },
      { name: "Attendance review", shows: "Sessions closed today, scans waiting to sync and students below 75%.", why: "These are the things that may need your follow-up." },
      { name: "Recent sessions and your courses", shows: "The last sessions you closed and the courses assigned to you.", why: "A quick check that attendance was recorded, and a shortcut into each course." },
    ],
  },
  {
    id: "classes", match: /^\/classes$/, title: "My classes",
    layout: [["toggle", "1 / 7", "1"], ["stats", "1 / 7", "2"], ["timeline", "1 / 5", "3"], ["cards", "5 / 7", "3"]],
    purpose: "Your timetable and assigned courses. Use it to prepare for class and start attendance for a particular one.",
    sections: [
      { name: "Offline readiness", shows: "Whether today’s classes are prepared for use without internet.", why: "Preparation needs a connection, so it has to happen before class." },
      { name: "Summary", shows: "Classes today, sections and courses.", why: "Confirms your teaching assignment loaded correctly." },
      { name: "Today tab", shows: "Each class with time, section, room and a start button.", why: "Attendance always belongs to one scheduled class, so you start it from that class." },
      { name: "Courses tab", shows: "All courses assigned to you.", why: "Reach a course that is not on today’s timetable. You only see your own." },
    ],
  },
  {
    id: "attendance", match: /^\/attendance$/, title: "Live attendance",
    layout: [["stats", "1 / 7", "1"], ["cards", "1 / 7", "2"], ["qr", "1 / 3", "3 / 5"], ["table", "3 / 7", "3"], ["action", "3 / 5", "4"], ["action", "5 / 7", "4"]],
    purpose: "The classroom screen while a session is open. Students scan the rotating QR code and the roster fills in.",
    sections: [
      { name: "Session counters", shows: "Present, not recorded, waiting to sync and marked by you.", why: "You can tell at a glance whether the count matches the room." },
      { name: "Check who was really here", shows: "Students marked present whom we are less sure were in the room, with the reasons in plain words and Confirm and Reject buttons. Each decision asks for a short note.", why: "A scan is never thrown away automatically. You know the room, so you make the call on the doubtful ones." },
      { name: "QR code", shows: "A signed code that changes continually, with a projector view.", why: "A photo of an old code stops working, which makes sharing it harder. Close the session here when done." },
      { name: "Student roster", shows: "Each enrolled student’s status, with search and filters. Students marked present also show High, OK or Review: how sure we are they were in the room.", why: "Lets you spot who is missing before the class leaves, and who may need a second look." },
      { name: "Spot check", shows: "Pick a small percentage. That many present students are chosen at random and asked to scan again.", why: "Someone who scanned and left cannot pass a second scan. It also discourages sharing the code outside the room." },
      { name: "Faculty attestation", shows: "A way to mark one student present with a reason.", why: "For a dead or broken phone. It is labelled separately from scans so it can be audited." },
    ],
  },
  {
    id: "records", match: /^\/records$/, title: "Records",
    layout: [["search", "1 / 7", "1"], ["stats", "1 / 7", "2"], ["cards", "1 / 7", "3"], ["table", "1 / 7", "4"], ["action", "5 / 7", "5"]],
    purpose: "The attendance register for each course, used for follow-up and reporting.",
    sections: [
      { name: "Filters", shows: "Course, session, student search and the minimum attendance threshold.", why: "Narrows the register to the question you are answering." },
      { name: "Summary", shows: "Enrolled students, sessions held, average attendance and students below the threshold.", why: "Shows how the course is doing overall." },
      { name: "Attendance risk", shows: "Students below the threshold, downloadable as a list.", why: "So they can be warned while there is still time to recover." },
      { name: "Register and session history", shows: "Present and absent per student and per session. Select a name or date for detail.", why: "This is the evidence behind any percentage, for queries and disputes." },
      { name: "Export CSV", shows: "A spreadsheet of the filtered register.", why: "For submitting to the department." },
    ],
  },
  {
    id: "settings", match: /^\/settings$/, title: "Profile and security",
    layout: [["person", "1 / 3", "1 / 3"], ["form", "3 / 7", "1"], ["form", "3 / 7", "2"], ["toggle", "1 / 7", "3"]],
    purpose: "Your own account: directory details, password and this browser session.",
    sections: [
      { name: "Profile summary", shows: "Faculty ID, designation and department.", why: "Lets you check the institution has you recorded correctly." },
      { name: "Profile details", shows: "Display name and an optional phone number.", why: "The details you are allowed to change yourself." },
      { name: "Password", shows: "A change form with strength rules.", why: "Whoever has your password can take attendance as you. Changing it signs you out." },
      { name: "This browser", shows: "Device, connection, offline preparation and sign out.", why: "Matters on shared lab and classroom computers." },
    ],
  },
  {
    id: "admin-overview", match: /^\/admin$/, title: "Overview",
    layout: [["cards", "1 / 7", "1"], ["stats", "1 / 7", "2"], ["table", "1 / 7", "3"], ["action", "1 / 7", "4"]],
    purpose: "The ICT team’s health check for the whole service, refreshed every 15 seconds.",
    sections: [
      { name: "API server, database and Redis", shows: "Whether each is healthy, with version, speed and capacity.", why: "If attendance fails during class hours, this shows which part to look at." },
      { name: "Institution totals", shows: "Students, faculty, courses, today’s activity and device counts.", why: "Unusual numbers, such as no sessions on a teaching day, signal a problem." },
      { name: "Recent server errors", shows: "Failed requests with a reference ID.", why: "The ID links a user’s complaint to the server log." },
      { name: "Replacement approvals", shows: "Students waiting to move to a new phone.", why: "They cannot mark attendance on the new phone until someone decides." },
    ],
  },
  {
    id: "admin-assurance", match: /^\/admin\/assurance$/, title: "Assurance",
    layout: [["stats", "1 / 7", "1"], ["form", "1 / 4", "2"], ["table", "4 / 7", "2"], ["table", "1 / 7", "3"], ["action", "1 / 7", "4"]],
    purpose: "How sure are we that students who marked attendance were really in the room, and the settings that decide it.",
    sections: [
      { name: "Summary", shows: "How many attendance records were rated High, OK or Review over the range you pick, a chart by day, and which kinds of evidence were used. A table with the same numbers sits under the chart.", why: "A shift towards Review, or evidence that is easy to fake, is the early sign that something needs fixing." },
      { name: "Policy", shows: "The score needed for OK and for High, and any evidence that must be present. Set it for the whole institution, then for single courses if needed. Saving asks you to confirm.", why: "Courses differ. A lab with no Wi-Fi coverage should not flag every student, while an exam should be strict." },
      { name: "Unusual patterns", shows: "Things the server noticed, such as several students scanning from one phone. Resolving one needs a note.", why: "These are leads to check, not proof of cheating. The note shows the next person what was done." },
      { name: "Access points and rooms", shows: "Which Wi-Fi access point covers which room. Add, edit or delete each link.", why: "Without this link, a phone on the campus Wi-Fi cannot be tied to a room, so that evidence is missing." },
      { name: "Room beacons", shows: "Whether each room beacon has been heard from lately, and a button to make a new key. The key is shown once with a copy button.", why: "A beacon proves a phone was close to the room. A replaced or leaked beacon needs a new key, and the old one stops working at once." },
    ],
  },
  {
    id: "admin-students", match: /^\/admin\/students$/, title: "Students",
    layout: [["search", "1 / 5", "1"], ["table", "1 / 7", "2"], ["action", "5 / 7", "1"], ["person", "1 / 7", "3"]],
    purpose: "The student directory, for help-desk requests about sign-in, devices and attendance.",
    sections: [
      { name: "Search and filters", shows: "Find by roll number, name or email, then filter by section or device state.", why: "The institution is too large to browse by hand." },
      { name: "Student list", shows: "Attendance, registered device and last activity.", why: "Most problems can be diagnosed from this row." },
      { name: "Sorting", shows: "By roll number, name or lowest attendance.", why: "Lowest first surfaces students who may need contact." },
      { name: "Student record", shows: "Opens when you select a student.", why: "Password reset and device revocation live there, next to the facts needed to decide." },
    ],
  },
  {
    id: "admin-student", match: /^\/admin\/students\/[^/]+$/, title: "Student record",
    layout: [["person", "1 / 7", "1"], ["timeline", "1 / 4", "2"], ["table", "4 / 7", "2"], ["action", "1 / 7", "3"]],
    purpose: "Everything needed to help one student.",
    sections: [
      { name: "Profile", shows: "Email, courses, attendance, password state and any sign-in lock.", why: "Explains most reasons a student cannot get in." },
      { name: "Device and device history", shows: "The one phone allowed to mark attendance and every change to it.", why: "One registered phone per student limits proxy attendance. History shows frequent swapping." },
      { name: "Courses and recent attendance", shows: "Per-course percentage and the latest sessions.", why: "Settles “I was there” queries." },
      { name: "Reset password and revoke device", shows: "Both ask for confirmation. Revoking needs a reason.", why: "These affect the student immediately and are recorded." },
    ],
  },
  {
    id: "admin-devices", match: /^\/admin\/devices$/, title: "Devices",
    layout: [["stats", "1 / 7", "1"], ["cards", "1 / 5", "2"], ["qr", "5 / 7", "2"], ["table", "1 / 7", "3"], ["action", "1 / 7", "4"]],
    purpose: "Control over which phone may mark attendance for each student.",
    sections: [
      { name: "Summary", shows: "Pending replacements, active, revoked and flagged devices.", why: "Shows how much needs attention." },
      { name: "Replacement approvals", shows: "Old and new phone side by side, the reason and any risk flags.", why: "A person checks the change so an account cannot quietly move to a friend’s phone." },
      { name: "Activation QR", shows: "A single-use code issued after approval.", why: "Only the reviewed phone should become active." },
      { name: "Registered devices", shows: "Searchable list with integrity and last use.", why: "For investigating a lost or suspicious phone. Hardware identifiers and location are not collected." },
      { name: "Passkey requests", shows: "Students who mark attendance from a web browser and ask for a new passkey, with their reason and time. Approve or reject, each with a note.", why: "A passkey is the web version of the registered phone. The same human check stops an account moving to someone else." },
    ],
  },
  {
    id: "admin-device", match: /^\/admin\/devices\/[^/]+$/, title: "Device record",
    layout: [["form", "1 / 4", "1 / 3"], ["cards", "4 / 7", "1"], ["action", "4 / 7", "2"], ["timeline", "1 / 7", "3"]],
    purpose: "The full history of one registered phone.",
    sections: [
      { name: "Binding details", shows: "Platform, system version, integrity state, dates and key fingerprint.", why: "The fingerprint identifies the signing key this phone uses." },
      { name: "Risk flags", shows: "Warnings such as an unverified integrity check.", why: "Flags are a prompt to review, not proof of cheating." },
      { name: "Revoke binding", shows: "Stops this phone from submitting attendance. You type REVOKE to confirm.", why: "For lost or compromised phones. The extra step prevents mistakes." },
      { name: "Device history", shows: "Every enrolment, decision and revocation.", why: "The audit trail if a decision is questioned." },
    ],
  },
  {
    id: "admin-faculty", match: /^\/admin\/faculty$/, title: "Faculty",
    layout: [["search", "1 / 7", "1"], ["person", "1 / 3", "2"], ["stats", "3 / 7", "2"], ["action", "1 / 7", "3"]],
    purpose: "Teaching and administrator accounts.",
    sections: [
      { name: "Search", shows: "Find by name, email or employee code.", why: "For help-desk lookups." },
      { name: "Role", shows: "Faculty or ICT administrator.", why: "Administrator access is powerful and should be reviewed regularly." },
      { name: "Courses, live sessions and last sign-in", shows: "What each account teaches and whether it is in use.", why: "Spots missing assignments and dormant accounts." },
      { name: "Sign-in lock", shows: "Accounts locked after repeated wrong passwords.", why: "Explains why someone cannot sign in, and may indicate guessing." },
    ],
  },
];

export const signIn: PageGuide = {
  id: "sign-in",
  title: "Sign in",
    layout: [["form", "2 / 6", "1"], ["action", "2 / 6", "2"]],
  purpose: "One entry point for faculty and ICT administrators. Your account’s role decides which workspace opens.",
  sections: [
    { name: "Email and password", shows: "Your institutional account.", why: "Each person sees only the classes and controls assigned to them." },
    { name: "Messages", shows: "Offline, wrong password, too many attempts and expired session.", why: "So you know whether to retry, wait or reconnect." },
  ],
};

export function guideFor(pathname: string, signedIn: boolean): PageGuide | null {
  if (!signedIn) return signIn;
  return guides.find((guide) => guide.match.test(pathname)) ?? null;
}
