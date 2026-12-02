/**
 * Guided-solving sessions on disk: one JSON file each under GUIDED_STORE_PATH (default
 * .data/guided), written whole (temp file + rename). A session is its owner's: someone else's is
 * "not found".
 */
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { BankError } from "../bank/store";
import { lt } from "../llm/output-locale";
import type { GuidedSession } from "./types";

const root = () => process.env.GUIDED_STORE_PATH ?? path.join(".data", "guided");
const fileOf = (id: string) => path.join(root(), `${id}.json`);
const validId = (id: string) => /^[a-z0-9]{8,32}$/.test(id);

export const newGuidedId = () => randomUUID().replace(/-/g, "").slice(0, 16);

export function putGuided(s: GuidedSession): GuidedSession {
  fs.mkdirSync(root(), { recursive: true });
  const tmp = `${fileOf(s.id)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, fileOf(s.id));
  return s;
}

function read(id: string): GuidedSession | undefined {
  if (!validId(id)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(fileOf(id), "utf8")) as GuidedSession;
  } catch {
    return undefined;
  }
}

export function guidedOf(owner: string, id: string): GuidedSession {
  const s = read(id);
  if (!s || s.owner !== owner) throw new BankError(lt("没有找到这次在线解题", "Guided session not found"), 404);
  return s;
}

export function guidedList(owner: string): GuidedSession[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(root()).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  return names
    .map((n) => read(n.slice(0, -5)))
    .filter((s): s is GuidedSession => !!s && s.owner === owner)
    .sort((a, b) => b.updated_at - a.updated_at);
}

export function deleteGuided(owner: string, id: string): void {
  guidedOf(owner, id);
  fs.rmSync(fileOf(id), { force: true });
}
