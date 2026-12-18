import bcrypt from 'bcryptjs';

/** bcrypt, compatible with the hashes the first customer's users already have. */
const COST = Number(process.env.BCRYPT_COST ?? 12);

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

// A real hash of a random string, compared against when no user matches so that a wrong email
// takes as long as a wrong password.
const DUMMY_HASH = '$2b$12$yfqoqeOfq/VCmkxk4wixuOojJCQEavMQBgS9wF8tjVrb6vpRCkqo.';

export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const ok = await bcrypt.compare(password, hash ?? DUMMY_HASH);
  return ok && hash !== null;
}

export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Enter a password.';
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) return 'That password is too long.';
  return null;
}
