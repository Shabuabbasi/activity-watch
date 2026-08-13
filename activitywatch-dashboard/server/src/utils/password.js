import bcrypt from "bcryptjs";

const SALT_ROUNDS = 12;

export function hashPassword(plain) {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

// Fixed, valid bcrypt hash not tied to any real account. Used so that a login
// attempt against an unknown (or inactive) email still pays the cost of one
// bcrypt comparison, the same as a known active email with a wrong password —
// otherwise an unknown-user response returns almost instantly while a known
// user's wrong-password response takes ~100ms at 12 rounds, letting an
// attacker enumerate valid emails purely from response timing.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password-used-only-for-timing-safety", SALT_ROUNDS);

// Verifies `plain` against `user`'s stored hash when `user` is present, or
// against a dummy hash (which can never match) when it is not — always
// performing exactly one bcrypt comparison either way.
export function verifyPasswordForUser(plain, user) {
  return verifyPassword(plain, user ? user.passwordHash : DUMMY_HASH);
}
