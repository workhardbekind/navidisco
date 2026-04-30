export type AuthResult =
  | { kind: "ok"; admin: boolean }
  | { kind: "needsPassword" }
  | { kind: "wrongPassword" }
  | { kind: "error" };

export async function authenticateName(
  name: string,
  password?: string,
): Promise<AuthResult> {
  try {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, password }),
    });
    if (res.status === 401) {
      const data = (await res.json()) as { wrongPassword?: boolean; needsPassword?: boolean };
      if (data.wrongPassword) return { kind: "wrongPassword" };
      return { kind: "needsPassword" };
    }
    if (!res.ok) return { kind: "error" };
    const data = (await res.json()) as { admin?: boolean };
    return { kind: "ok", admin: !!data.admin };
  } catch {
    return { kind: "error" };
  }
}

export function persistAuth(name: string, password: string | undefined, admin: boolean) {
  if (typeof window === "undefined") return;
  localStorage.setItem("navidisco:name", name);
  if (admin && password) {
    localStorage.setItem("navidisco:adminPassword", password);
  } else {
    localStorage.removeItem("navidisco:adminPassword");
  }
}

export function getStoredAdminPassword(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return localStorage.getItem("navidisco:adminPassword") ?? undefined;
}

export function clearAdminPassword() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("navidisco:adminPassword");
}
