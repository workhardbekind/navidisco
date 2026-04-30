// Optional admin role. Set NAVIDISCO_ADMIN_NAME and NAVIDISCO_ADMIN_PASSWORD
// in your environment to grant one display name unlimited queue + the ability
// to delete rooms. Leave either unset and admin is disabled entirely — every
// user is equal, no name is reserved, no password is ever asked for.

function getAdminName(): string | null {
  const raw = process.env.NAVIDISCO_ADMIN_NAME;
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

function getAdminPassword(): string | null {
  return process.env.NAVIDISCO_ADMIN_PASSWORD || null;
}

export function isAdminName(name: string): boolean {
  const adminName = getAdminName();
  if (!adminName) return false;
  return name.trim().toLowerCase() === adminName;
}

export function validateAdmin(name: string, password: string | undefined): boolean {
  if (!getAdminName() || !getAdminPassword()) return false;
  if (!password) return false;
  return isAdminName(name) && password === getAdminPassword();
}
