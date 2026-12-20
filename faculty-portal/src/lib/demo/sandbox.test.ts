import { describe, expect, it } from "vitest";
import { ATTACKS } from "./attacks";
import { levelFor, Sandbox } from "./sandbox";

describe("the sandbox classroom", () => {
  it("scores the honest cast the way the real engine does", async () => {
    const box = await Sandbox.create();
    const asha = await box.scan("asha");
    expect([asha.result, asha.level, asha.total]).toEqual(["ACCEPTED", "HIGH", 100]);
    const meera = await box.scan("meera");
    expect([meera.level, meera.total]).toEqual(["OK", 60]);
    const ravi = await box.scan("ravi");
    expect([ravi.level, ravi.total]).toEqual(["REVIEW", 45]);
  });

  it("uses the same thresholds as the backend", () => {
    expect([levelFor(49), levelFor(50), levelFor(69), levelFor(70)]).toEqual(["REVIEW", "OK", "OK", "HIGH"]);
  });

  it("every attack is held in hybrid mode", async () => {
    for (const attack of ATTACKS) {
      const box = await Sandbox.create();
      const outcome = await attack.run(box);
      expect(attack.held(outcome, box), `${attack.id}: ${outcome.code ?? outcome.result}`).toBe(true);
    }
  });

  it("without post-quantum signing, a forged passkey signature gets full marks", async () => {
    const box = await Sandbox.create();
    box.mode = "classical";
    const proxy = ATTACKS.find((a) => a.id === "proxy")!;
    const outcome = await proxy.run(box);
    expect([outcome.result, outcome.level, outcome.claimedId, outcome.actorId]).toEqual(["ACCEPTED", "HIGH", "nisha", "kabir"]);
    expect(proxy.held(outcome, box)).toBe(false);
  });

  it("stripping the signature only works when the post-quantum check is off", async () => {
    const box = await Sandbox.create();
    box.mode = "classical";
    const outcome = await ATTACKS.find((a) => a.id === "strip")!.run(box);
    expect(outcome.result).toBe("ACCEPTED");
  });

  it("a different student's passkey cannot be used in someone else's name", async () => {
    const box = await Sandbox.create();
    const outcome = await box.scan("kabir", { claimAs: "nisha" });
    expect(outcome.code).toBe("PASSKEY_NOT_OWNER");
  });
});
