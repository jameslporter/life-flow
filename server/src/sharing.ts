import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * Sharing tasks with one other person. Someone invites the other by email; once that
 * person signs in with the address and accepts, the two share one list of tasks, synced at
 * `sync/shared/<list id>` (sync.ts). A task in it is either for both of them, so either can
 * check it off, or assigned to one of them (the app keeps that in the task's `assignee`).
 *
 * Each account shares with at most one person at a time. The tables live in auth.db beside
 * Better Auth's, and are made on start, so updating the server is the whole migration.
 */

/** An invite nobody has answered stops showing after this long. */
export const INVITE_DAYS = 14;

/** What the app shows on Account and sync, for the signed-in person. */
export type SharingStatus = {
  /** Who they share tasks with, or null. */
  partner: Person | null;
  /** The shared list's id, while they share with someone. */
  listId: string | null;
  /** The invite they sent that hasn't been answered yet. */
  sent: { email: string } | null;
  /** Invites sent to their email address. */
  received: { id: string; from: Person }[];
};

export type Person = { id: string; email: string; name: string };

/** Why a sharing request was refused. The app turns these into words. */
export type SharingErrorCode =
  | 'INVALID_EMAIL'
  | 'SELF'
  | 'ALREADY_SHARING'
  | 'THEY_ARE_SHARING'
  | 'NO_INVITE'
  | 'NOT_SHARING';

export class SharingError extends Error {
  readonly code: SharingErrorCode;
  constructor(code: SharingErrorCode) {
    super(code);
    this.code = code;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIST_ID = /^[a-f0-9]{32}$/;

export const isListId = (id: string) => LIST_ID.test(id);

export function createSharing(db: DatabaseSync, now: () => number = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS share_member (
      userId TEXT PRIMARY KEY,
      listId TEXT NOT NULL,
      joinedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS share_member_list ON share_member (listId);
    CREATE TABLE IF NOT EXISTS share_invite (
      id TEXT PRIMARY KEY,
      fromUser TEXT NOT NULL UNIQUE,
      toEmail TEXT NOT NULL,
      createdAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS share_invite_to ON share_invite (toEmail);
  `);

  const person = (userId: string): Person | null => {
    const row = db.prepare('SELECT id, email, name FROM "user" WHERE id = ?').get(userId) as
      | { id: string; email: string; name: string | null }
      | undefined;
    return row ? { id: row.id, email: row.email, name: row.name ?? '' } : null;
  };

  const listOf = (userId: string) =>
    (db.prepare('SELECT listId FROM share_member WHERE userId = ?').get(userId) as { listId: string } | undefined)
      ?.listId ?? null;

  const oldest = () => now() - INVITE_DAYS * 24 * 60 * 60 * 1000;

  /** Runs `fn` with the database locked for writing, so two accepts can't both pass their checks. */
  function locked<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function status(userId: string): SharingStatus {
    const me = person(userId);
    const listId = listOf(userId);
    const partnerId = listId
      ? (db.prepare('SELECT userId FROM share_member WHERE listId = ? AND userId != ?').get(listId, userId) as
          | { userId: string }
          | undefined)?.userId
      : undefined;
    const sent = db.prepare('SELECT toEmail FROM share_invite WHERE fromUser = ? AND createdAt > ?').get(userId, oldest()) as
      | { toEmail: string }
      | undefined;
    const received = me
      ? (db
          .prepare('SELECT id, fromUser FROM share_invite WHERE toEmail = ? AND createdAt > ? ORDER BY createdAt')
          .all(me.email.toLowerCase(), oldest()) as { id: string; fromUser: string }[])
      : [];
    return {
      partner: partnerId ? person(partnerId) : null,
      listId,
      sent: sent ? { email: sent.toEmail } : null,
      received: received.flatMap(({ id, fromUser }) => {
        const from = person(fromUser);
        return from ? [{ id, from }] : [];
      }),
    };
  }

  /** Invites someone by email. A new invite replaces the person's earlier one. */
  function invite(userId: string, email: string) {
    const to = email.trim().toLowerCase();
    if (to.length > 254 || !EMAIL.test(to)) throw new SharingError('INVALID_EMAIL');
    if (person(userId)?.email.toLowerCase() === to) throw new SharingError('SELF');
    if (listOf(userId)) throw new SharingError('ALREADY_SHARING');
    db.prepare('INSERT OR REPLACE INTO share_invite (id, fromUser, toEmail, createdAt) VALUES (?, ?, ?, ?)').run(
      randomUUID(),
      userId,
      to,
      now()
    );
  }

  /** Takes back the invite the person sent. */
  function cancel(userId: string) {
    db.prepare('DELETE FROM share_invite WHERE fromUser = ?').run(userId);
  }

  /** Turns down an invite sent to the person's address. */
  function decline(userId: string, inviteId: string) {
    const email = person(userId)?.email.toLowerCase() ?? '';
    db.prepare('DELETE FROM share_invite WHERE id = ? AND toEmail = ?').run(inviteId, email);
  }

  /** Accepts an invite sent to the person's address: the two of them now share a list. */
  function accept(userId: string, inviteId: string): string {
    const email = person(userId)?.email.toLowerCase() ?? '';
    return locked(() => {
      const invite = db
        .prepare('SELECT fromUser FROM share_invite WHERE id = ? AND toEmail = ? AND createdAt > ?')
        .get(inviteId, email, oldest()) as { fromUser: string } | undefined;
      if (!invite || !person(invite.fromUser)) throw new SharingError('NO_INVITE');
      if (invite.fromUser === userId) throw new SharingError('SELF');
      if (listOf(userId)) throw new SharingError('ALREADY_SHARING');
      if (listOf(invite.fromUser)) throw new SharingError('THEY_ARE_SHARING');
      const listId = randomBytes(16).toString('hex');
      const add = db.prepare('INSERT INTO share_member (userId, listId, joinedAt) VALUES (?, ?, ?)');
      add.run(invite.fromUser, listId, now());
      add.run(userId, listId, now());
      // Neither of them can share with anyone else now, so their other invites go.
      db.prepare('DELETE FROM share_invite WHERE fromUser IN (?, ?)').run(invite.fromUser, userId);
      db.prepare('DELETE FROM share_invite WHERE id = ?').run(inviteId);
      return listId;
    });
  }

  /** Ends the person's sharing, for both people. Returns the list to delete, or null. */
  function stop(userId: string): string | null {
    return locked(() => {
      const listId = listOf(userId);
      if (listId) db.prepare('DELETE FROM share_member WHERE listId = ?').run(listId);
      return listId;
    });
  }

  /** After an account is deleted: its invites go, and so does its sharing. Returns the list to delete. */
  function removeUser(userId: string): string | null {
    db.prepare('DELETE FROM share_invite WHERE fromUser = ?').run(userId);
    return stop(userId);
  }

  const isMember = (userId: string, listId: string) => listOf(userId) === listId;

  /** The other person on a shared list, or null. */
  const partnerOn = (listId: string, userId: string) =>
    (db.prepare('SELECT userId FROM share_member WHERE listId = ? AND userId != ?').get(listId, userId) as
      | { userId: string }
      | undefined)?.userId ?? null;

  /** The account that signs in with an email address, if there is one. */
  const userIdForEmail = (email: string) =>
    (db.prepare('SELECT id FROM "user" WHERE lower(email) = ?').get(email.trim().toLowerCase()) as
      | { id: string }
      | undefined)?.id ?? null;

  return { status, invite, cancel, decline, accept, stop, removeUser, isMember, partnerOn, person, userIdForEmail };
}

export type Sharing = ReturnType<typeof createSharing>;
