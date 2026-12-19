/** Passkey calls. Wraps @simplewebauthn/browser so the rest of the app never touches raw credential objects. */
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import { bytesToBase64Url } from "./encoding";
import type { AssertionParts } from "./types";

export type PasskeyFailure = "cancelled" | "unsupported" | "already_registered" | "security" | "unknown";

export class PasskeyError extends Error {
  constructor(public readonly kind: PasskeyFailure, message: string) { super(message); this.name = "PasskeyError"; }
}

function classify(error: unknown): PasskeyError {
  const name = (error as { name?: string })?.name ?? "";
  const code = (error as { code?: string })?.code ?? "";
  if (name === "NotAllowedError" || name === "AbortError") return new PasskeyError("cancelled", "The check was cancelled or timed out. Nothing was saved. Try again and confirm when your phone asks.");
  if (name === "NotSupportedError" || code === "ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCRED_ALGORITHMS") return new PasskeyError("unsupported", "This phone or browser cannot make a passkey. Use the Safari or Chrome app on a phone with a screen lock set.");
  if (name === "InvalidStateError" || code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return new PasskeyError("already_registered", "This phone already has a passkey for this college account. Remove it in your phone's passkey settings if you want to start again.");
  if (name === "SecurityError") return new PasskeyError("security", "This web address is not allowed to use passkeys. Open the app from the link your college gave you.");
  return new PasskeyError("unknown", "The passkey step did not finish. Try again.");
}

export async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON> {
  try { return await startRegistration({ optionsJSON: options }); } catch (error) { throw classify(error); }
}

/** Asks for the fingerprint, face or screen lock and signs the derived challenge. */
export async function signChallenge(challenge: Uint8Array, credentialId: string, rpId: string | null): Promise<{ assertion: AssertionParts; credentialId: string }> {
  try {
    const result: AuthenticationResponseJSON = await startAuthentication({
      optionsJSON: {
        challenge: bytesToBase64Url(challenge),
        ...(rpId ? { rpId } : {}),
        allowCredentials: [{ id: credentialId, type: "public-key" }],
        userVerification: "required",
        timeout: 60_000,
      },
    });
    const { clientDataJSON, authenticatorData, signature, userHandle } = result.response;
    return { assertion: { clientDataJSON, authenticatorData, signature, ...(userHandle ? { userHandle } : {}) }, credentialId: result.id };
  } catch (error) { throw classify(error); }
}
