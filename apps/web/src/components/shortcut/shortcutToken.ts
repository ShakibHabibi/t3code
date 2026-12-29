import * as Schema from "effect/Schema";

import {
  type HostCommandResult,
  isHostCommandError,
  localEnvironmentId,
  runHostCommand,
} from "../forkHost/hostCommand";

const REFERENCE_KEY = "t3.shortcut.tokenReference";
// Touch ID waits for the user.
const READ_TIMEOUT_MS = 60_000;

let sessionToken: string | null = null;

export class ShortcutTokenError extends Schema.TaggedError<ShortcutTokenError>()(
  "ShortcutTokenError",
  {
    reason: Schema.Literals([
      "invalid-reference",
      "op-missing",
      "op-locked",
      "not-found",
      "timeout",
      "not-a-token",
      "failed",
    ]),
  },
) {
  override get message(): string {
    return `Could not read the Shortcut token: ${this.reason}`;
  }
}

export const isShortcutTokenError = Schema.is(ShortcutTokenError);

export function readStoredReference(): string | null {
  try {
    return localStorage.getItem(REFERENCE_KEY);
  } catch {
    return null;
  }
}
export function storeReference(ref: string): void {
  try {
    localStorage.setItem(REFERENCE_KEY, ref);
  } catch {}
}
export const isValidReference = (ref: string): boolean =>
  /^op:\/\/[^\s/"';|&$`\\]+\/[^\s/"';|&$`\\]+\/[^\s"';|&$`\\]+$/.test(ref) && !ref.endsWith("\n");
export const isShortcutToken = (value: string): boolean =>
  /^sct_[a-z]+_[A-Za-z0-9-]+_\S+$/.test(value);

export const getToken = (): string | null => sessionToken;
export const setToken = (token: string): void => {
  sessionToken = token;
};
export const clearToken = (): void => {
  sessionToken = null;
};

function failureReason(output: string, exitCode: number): ShortcutTokenError["reason"] {
  if (exitCode === 127) return "op-missing";
  if (/isn't an? |could not (?:find|get) item|no item|not found/i.test(output)) return "not-found";
  if (/sign(?:ed)? ?in|authoriz|dismissed|locked|session expired|connect/i.test(output))
    return "op-locked";
  return "failed";
}

async function publicKeyPem(key: CryptoKey): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.exportKey("spki", key));
  const base64 = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  const lines = base64.match(/.{1,64}/g) ?? [];
  return ["-----BEGIN PUBLIC KEY-----", ...lines, "-----END PUBLIC KEY-----"].join("\n");
}

const runLocally = async (command: string) => {
  const environmentId = localEnvironmentId();
  if (environmentId === null) throw new ShortcutTokenError({ reason: "failed" });
  return runHostCommand(environmentId, command, { timeoutMs: READ_TIMEOUT_MS });
};

/**
 * The engine saves terminal output to disk, so the shell encrypts the secret with a one-time
 * public key and only this page can read it.
 */
export async function readTokenFromOnePassword(
  ref: string,
  run: (command: string) => Promise<HostCommandResult> = runLocally,
): Promise<string> {
  if (!isValidReference(ref)) throw new ShortcutTokenError({ reason: "invalid-reference" });
  const algorithm = { name: "RSA-OAEP", hash: "SHA-256" };
  const keys = await crypto.subtle.generateKey(
    { ...algorithm, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) },
    false,
    ["encrypt", "decrypt"],
  );
  const command = `secret=$(op read --no-newline "${ref}") || exit $?
printf %s "$secret" | openssl pkeyutl -encrypt -pubin -inkey /dev/fd/3 -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 3<<'KEY' | openssl base64 -A
${await publicKeyPem(keys.publicKey)}
KEY`;
  const { output, exitCode } = await run(command).catch((error: unknown) => {
    const timedOut = isHostCommandError(error) && error.reason === "timeout";
    throw new ShortcutTokenError({ reason: timedOut ? "timeout" : "failed" });
  });
  if (exitCode !== 0) throw new ShortcutTokenError({ reason: failureReason(output, exitCode) });

  let token: string;
  try {
    const encrypted = Uint8Array.from(atob(output), (char) => char.charCodeAt(0));
    token = new TextDecoder()
      .decode(await crypto.subtle.decrypt(algorithm, keys.privateKey, encrypted))
      .trim();
  } catch {
    throw new ShortcutTokenError({ reason: "failed" });
  }
  if (!isShortcutToken(token)) throw new ShortcutTokenError({ reason: "not-a-token" });
  return token;
}
