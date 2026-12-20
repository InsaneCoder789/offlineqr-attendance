"""Builds the speaker notes HTML from the deck: one page per slide (slide image + notes), then likely questions.
Usage: python build-notes.py <deck.pptx> <deck.pdf> <out.html>   (needs python-pptx and pypdfium2)"""
import base64
import html
import io
import sys

import pypdfium2 as pdfium
from pptx import Presentation

deck, deck_pdf, out = sys.argv[1:4]
prs = Presentation(deck)
pdf = pdfium.PdfDocument(deck_pdf)
logo = base64.b64encode(open("assets/deck/logo.png", "rb").read()).decode()


def shot(i: int) -> str:
    buf = io.BytesIO()
    pdf[i].render(scale=0.9).to_pil().convert("RGB").save(buf, "JPEG", quality=82)
    return base64.b64encode(buf.getvalue()).decode()


def title_of(slide) -> str:
    for sh in slide.shapes:
        if sh.is_placeholder and sh.has_text_frame and sh.text_frame.text.strip():
            return sh.text_frame.text.strip()
    return ""


head = f'<header><img src="data:image/png;base64,{logo}"><b>OfflineQR</b><span>Speaker notes</span></header>'
pages = []
count = len(prs.slides)
for i, sl in enumerate(prs.slides):
    notes = sl.notes_slide.notes_text_frame.text if sl.has_notes_slide else ""
    paras = "".join(f"<p>{html.escape(p)}</p>" for p in notes.split("\n") if p.strip())
    timing = "About 30 seconds" if i in (0, count - 1) else "About 1.5 minutes"
    pages.append(
        f'<section class="pg">{head}<div class="row"><div class="shot"><img src="data:image/jpeg;base64,{shot(i)}">'
        f'<div class="cap">Slide {i + 1}: {html.escape(title_of(sl))}</div><div class="time">{timing}</div></div>'
        f'<div class="notes">{paras}</div></div><footer>Slide {i + 1} of {count}</footer></section>'
    )

qa = [
    ("Why can't two students just share one phone and fingerprint?", "They can if they sit in the same room and one hands over an unlocked phone. No app can stop that, including native apps. We make it visible: the co-scan detector flags students who keep scanning together, and random spot checks ask a few present students to scan again mid-class."),
    ("What stops a student signing in on a friend's phone during class?", "The class-time lock. A phone registered to one student cannot sign in as another, and while a class is live each account only opens on the phone holding that student's passkey. Sign-out is refused by the server until the class ends, and every refusal is logged and raised for review."),
    ("Why not lock it to the phone's MAC address?", "Browsers are not allowed to read it, modern phones show each network a random address, and it is easy to fake. The passkey in the phone's secure chip cannot be copied out and only unlocks with the student's fingerprint or face, so it is the stronger device lock."),
    ("Why not face recognition cameras in every classroom?", "Cameras cost money per room, raise privacy and consent issues under India's DPDP Act, and fail with poor lighting or masks. OfflineQR uses the phone students already own, and the fingerprint or face check happens on the phone. The college never receives biometric data."),
    ("What personal data do you store?", "Roll number, name, institutional email, attendance records and the public half of each passkey. No biometrics, no camera images; the camera feed stays on the phone. There are export, erasure and retention tools for the DPDP Act, and privacy counsel review is on the launch plan."),
    ("What if the classroom has no internet, or a phone dies?", "Scans are signed and saved on the phone and sent later; late scans are accepted for 7 days. If a phone is dead, the teacher marks the student present with a reason, labelled separately for audit. Because of the class-time lock, the student cannot sign in on a friend's phone instead."),
    ("Why a web app if a native app is more secure?", "A native app can ask the manufacturer to prove the phone is genuine; a browser cannot. We compensate with several independent presence signals. In return we get one codebase, no app store review, and instant updates. The native app is kept in our codebase if a customer needs it."),
    ("How do you know it is secure?", "307 server tests, 248 app and browser tests, 14 automated attack scenarios and 11 security checks run on every change. These are our own tests; an independent security firm is on the launch plan."),
    ("Can it handle a whole university?", "The admin directory was load-tested with 30 lakh synthetic student records. Production hardening (redundant database, monitoring, backups) is part of the launch plan; we have not yet run it at that scale with real users."),
    ("What is quantum-ready about it?", "Every scan carries a second signature using ML-DSA, the post-quantum standard NIST published in 2024. Records signed today stay hard to forge even if large quantum computers arrive."),
    ("What will it cost, and who pays?", "Do not improvise a number. Say pricing will be set with the first customer after the pilot, based on the number of students and the hosting model."),
    ("Who are your competitors?", "Plain QR attendance apps and biometric devices exist. Our difference is proof of presence (not just a scanned code), working offline, and no app store. Prepare named competitors and their prices before the meeting; this deck does not include them."),
]
qa_html = "".join(f'<div class="qa"><h3>{html.escape(q)}</h3><p>{html.escape(a)}</p></div>' for q, a in qa)
tips = ("<ul><li>Talk for about 20 minutes and leave time for questions. The title and closing slides take about 30 seconds each.</li>"
        "<li>Keep the student app open on a phone before you start, so you can hand it over during questions.</li>"
        "<li>Every number in the deck is measured. If asked for a figure that is not in the deck, say you will follow up rather than estimate.</li>"
        "<li>Fill in your ask on the last slide before the meeting.</li></ul>")
pages.append(f'<section class="pg">{head}<h2>Before you present</h2>{tips}<h2>Questions investors are likely to ask</h2><div class="qagrid">{qa_html}</div><footer>Questions and answers</footer></section>')

css = """@page{size:A4 landscape;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Calibri,Arial,sans-serif;color:#0E1A14}
.pg{width:297mm;height:210mm;padding:12mm 14mm;position:relative;break-after:page;overflow:hidden}
header{display:flex;align-items:center;gap:8px;margin-bottom:8mm;font-size:15px}header img{width:24px;height:24px}header span{margin-left:auto;color:#5F6F66;font-size:12px}
.row{display:grid;grid-template-columns:150mm 1fr;gap:10mm}.shot img{width:100%;border:1px solid #DDE8E1;border-radius:6px}
.cap{font-weight:700;margin-top:4mm;font-size:14px}.time{color:#5F6F66;font-size:12px;margin-top:1mm}
.notes p{margin:0 0 3mm;font-size:12.8px;line-height:1.42;color:#26342C}
footer{position:absolute;left:14mm;bottom:8mm;font-size:11px;color:#5F6F66}
h2{font-size:17px;margin:0 0 2.5mm;color:#0B3B26}ul{margin:0 0 4mm;padding-left:18px;font-size:12.5px;line-height:1.4}
.qagrid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:3mm 7mm}.qa h3{font-size:12px;margin:0 0 1mm;color:#0B7D44}.qa p{margin:0;font-size:10.8px;line-height:1.34;color:#26342C}"""
open(out, "w").write(f"<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>OfflineQR speaker notes</title><style>{css}</style></head><body>{''.join(pages)}</body></html>")
print("pages", len(pages))
