import { customAlphabet } from "nanoid";
import { prisma } from "@/lib/prisma";

const suffix = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 4);

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

export async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name) || "room";
  if (!(await prisma.room.findUnique({ where: { slug: base } }))) return base;
  for (let i = 0; i < 5; i++) {
    const candidate = `${base}-${suffix()}`;
    if (!(await prisma.room.findUnique({ where: { slug: candidate } }))) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}
