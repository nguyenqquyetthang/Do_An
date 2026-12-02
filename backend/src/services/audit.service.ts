import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { pool } from '../db.js';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export interface AuditLogInput {
  actorUserId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function normalizeIpAddress(rawIp?: string | null): string | null {
  if (!rawIp) return null;
  const cleaned = rawIp.replace(/^::ffff:/, '').trim();
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(cleaned) || cleaned === '::1' || /^[0-9a-fA-F:]+$/.test(cleaned)) {
    return cleaned;
  }
  return '127.0.0.1';
}

export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return '{}';
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        return canonicalJson(parsed);
      }
      return JSON.stringify(value);
    } catch {
      return JSON.stringify(value);
    }
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const entries = sortedKeys
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

export function computeAuditEntryHash(payload: {
  prevHash: string;
  actorUserId: number | null;
  action: string;
  entityType: string;
  entityId: string | null;
  newData: string;
}): string {
  const canonical = [
    payload.prevHash,
    String(payload.actorUserId ?? 'system'),
    payload.action,
    payload.entityType,
    payload.entityId ?? '',
    payload.newData,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

const AUDIT_CHAIN_LOCK_KEY = 77123456;

async function insertAuditWithClient(
  client: PoolClient,
  input: AuditLogInput,
  entityId: string | null,
  oldJson: string | null,
  newJson: string | null,
  canonicalNewData: string,
  ip: string | null,
  userAgent: string | null,
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_CHAIN_LOCK_KEY]);
  const latest = await client.query(
    `SELECT entry_hash FROM audit_logs WHERE entry_hash IS NOT NULL ORDER BY audit_id DESC LIMIT 1`,
  );
  const prevHash: string = latest.rows[0]?.entry_hash ?? AUDIT_GENESIS_HASH;
  const entryHash = computeAuditEntryHash({
    prevHash,
    actorUserId: input.actorUserId ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId,
    newData: canonicalNewData,
  });

  await client.query(
    `INSERT INTO audit_logs (
       actor_user_id, action, entity_type, entity_id,
       old_data, new_data, ip_address, user_agent, prev_hash, entry_hash
     )
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::inet, $8, $9, $10)`,
    [
      input.actorUserId ?? null,
      input.action,
      input.entityType,
      entityId,
      oldJson,
      newJson,
      ip,
      userAgent,
      prevHash,
      entryHash,
    ],
  );
}

/**
 * Inserts an append-only, hash-chained audit record into `audit_logs`.
 * Uses a PostgreSQL advisory transaction lock so concurrent writes preserve strict chain ordering.
 */
export async function writeAuditLog(
  input: AuditLogInput,
  executor: Pool | PoolClient = pool,
): Promise<void> {
  const entityId = input.entityId === undefined || input.entityId === null ? null : String(input.entityId);
  const oldJson = input.oldData ? JSON.stringify(input.oldData) : null;
  const newJson = input.newData ? JSON.stringify(input.newData) : null;
  const canonicalNewData = input.newData ? canonicalJson(input.newData) : '{}';
  const ip = normalizeIpAddress(input.ipAddress);
  const userAgent = input.userAgent ? input.userAgent.slice(0, 500) : null;

  const isPool = executor === pool;
  if (isPool) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await insertAuditWithClient(client, input, entityId, oldJson, newJson, canonicalNewData, ip, userAgent);
      await client.query('COMMIT');
      return;
    } catch (error: unknown) {
      await client.query('ROLLBACK');
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42703') {
        await pool.query(
          `INSERT INTO audit_logs (
             actor_user_id, action, entity_type, entity_id,
             old_data, new_data, ip_address, user_agent
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::inet, $8)`,
          [input.actorUserId ?? null, input.action, input.entityType, entityId, oldJson, newJson, ip, userAgent],
        );
        return;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  try {
    await insertAuditWithClient(executor as PoolClient, input, entityId, oldJson, newJson, canonicalNewData, ip, userAgent);
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '42703') {
      await executor.query(
        `INSERT INTO audit_logs (
           actor_user_id, action, entity_type, entity_id,
           old_data, new_data, ip_address, user_agent
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::inet, $8)`,
        [input.actorUserId ?? null, input.action, input.entityType, entityId, oldJson, newJson, ip, userAgent],
      );
      return;
    }
    throw error;
  }
}

export interface AuditChainVerification {
  intact: boolean;
  checkedRecords: number;
  brokenAtAuditId: number | null;
  reason?: string;
}

export function verifyHashChainRows(
  rows: Array<{
    audit_id: number | string;
    actor_user_id: number | string | null;
    action: string;
    entity_type: string;
    entity_id: string | null;
    new_data: unknown;
    prev_hash: string | null;
    entry_hash: string | null;
  }>,
): AuditChainVerification {
  let expectedPrev = AUDIT_GENESIS_HASH;
  let checked = 0;

  for (const row of rows) {
    if (!row.entry_hash) continue;
    checked += 1;
    if (row.prev_hash !== expectedPrev) {
      return {
        intact: false,
        checkedRecords: checked,
        brokenAtAuditId: Number(row.audit_id),
        reason: 'prev_hash mismatch',
      };
    }
    const newDataString = row.new_data === null || row.new_data === undefined
      ? '{}'
      : canonicalJson(row.new_data);
    const recomputed = computeAuditEntryHash({
      prevHash: row.prev_hash,
      actorUserId: row.actor_user_id === null ? null : Number(row.actor_user_id),
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      newData: newDataString,
    });
    if (recomputed !== row.entry_hash) {
      return {
        intact: false,
        checkedRecords: checked,
        brokenAtAuditId: Number(row.audit_id),
        reason: 'entry_hash mismatch',
      };
    }
    expectedPrev = row.entry_hash;
  }

  return {
    intact: true,
    checkedRecords: checked,
    brokenAtAuditId: null,
  };
}
