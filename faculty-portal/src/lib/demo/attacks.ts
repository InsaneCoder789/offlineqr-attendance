/** The attack lab: each entry is something a student or a script might try, run against the sandbox. */
import { type Outcome, type Sandbox } from "./sandbox";

export type Attack = {
  id: string;
  title: string;
  story: string;
  /** What a healthy system does, in plain words. */
  expected: string;
  quantum?: boolean;
  run: (box: Sandbox) => Promise<Outcome>;
  /** True when the system behaved the way the college wants. */
  held: (outcome: Outcome, box: Sandbox) => boolean;
};

const rejectedWith = (...codes: string[]) => (o: Outcome) => o.result === "REJECTED" && codes.includes(o.code ?? "");

export const ATTACKS: Attack[] = [
  {
    id: "relay", title: "Send the QR code to a friend",
    story: "Ravi is in the hostel. A friend photographs the code on the projector and messages it to him.",
    expected: "The scan is accepted, but with nothing placing Ravi in the room it lands in teacher review, not as confirmed attendance.",
    run: (box) => box.scan("ravi"),
    held: (o) => o.result === "ACCEPTED" && o.level === "REVIEW",
  },
  {
    id: "script", title: "Scan with a script",
    story: "Dev runs a program that builds scans with a key it generated itself.",
    expected: "Refused. The college only trusts passkeys that were registered through a real enrolment.",
    run: (box) => box.scan("dev"),
    held: rejectedWith("PASSKEY_NOT_FOUND"),
  },
  {
    id: "replay", title: "Send the same scan twice",
    story: "Asha's scan is captured and sent again, hoping to be counted twice or to confuse the record.",
    expected: "The second copy is recognised by its proof id and changes nothing.",
    run: async (box) => {
      const { proof, steps } = await box.buildProof("asha");
      await box.submit(proof, "asha", steps);
      return box.submit(proof, "asha", []);
    },
    held: (o) => o.result === "ALREADY_ACCEPTED",
  },
  {
    id: "move", title: "Reuse a signature on a new scan",
    story: "Someone copies Asha's signed scan and gives it a fresh proof id so it looks new.",
    expected: "Refused. The signature covers the proof id, so it cannot be moved to a different scan.",
    run: async (box) => {
      const { proof, steps } = await box.buildProof("asha");
      return box.submit({ ...proof, proof_id: crypto.randomUUID() }, "asha", steps);
    },
    held: rejectedWith("CHALLENGE_MISMATCH"),
  },
  {
    id: "stale", title: "Scan an old QR code",
    story: "Meera saves the code and scans it two minutes later, after it stopped being valid.",
    expected: "Refused. Codes expire within seconds, and the scan time is part of what gets signed.",
    run: (box) => box.scan("meera", { offsetMs: 120_000 }),
    held: rejectedWith("QR_EXPIRED"),
  },
  {
    id: "strip", title: "Strip the post-quantum signature",
    story: "An attacker removes the second signature, hoping the server falls back to the passkey alone.",
    expected: "Refused in hybrid mode. Once a phone has a post-quantum key, scans without it never pass.",
    quantum: true,
    run: (box) => box.scan("asha", { withPq: false }),
    held: (o, box) => box.mode === "hybrid" && rejectedWith("PQ_SIGNATURE_REQUIRED")(o),
  },
  {
    id: "swap", title: "Pair signatures from two different scans",
    story: "An attacker keeps Asha's post-quantum signature but swaps in another valid passkey signature.",
    expected: "Refused in hybrid mode. The post-quantum signature covers a hash of the passkey signature, so the pair cannot be split.",
    quantum: true,
    run: async (box) => {
      const a = await box.buildProof("asha", { proofId: crypto.randomUUID() });
      const b = await box.buildProof("asha", { proofId: a.proof.proof_id, qr: a.proof.qr_payload, offsetMs: 1500 });
      return box.submit({ ...a.proof, assertion: b.proof.assertion }, "asha", a.steps);
    },
    held: (o, box) => box.mode === "hybrid" && rejectedWith("PQ_SIGNATURE_INVALID")(o),
  },
  {
    id: "proxy", title: "A quantum computer signs for an absent friend",
    story: "Nisha is at home. Kabir sits in the room, and a quantum computer turns Nisha's leaked passkey public key into her private key. He signs her attendance from his own phone.",
    expected: "Refused in hybrid mode, because the post-quantum private key never left Nisha's phone. With the passkey alone, this passes as confirmed attendance.",
    quantum: true,
    run: async (box) => {
      const broken = await box.breakPasskey("nisha");
      return box.scan("kabir", { claimAs: "nisha", passkeyOwner: "nisha", credentialOwner: "nisha", ecKeyOverride: broken, withPq: false });
    },
    held: (o, box) => box.mode === "hybrid" && o.result === "REJECTED",
  },
];
