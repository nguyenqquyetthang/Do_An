import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildDrawRandomness,
  buildProgramCommitment,
  computeResultHash,
  deriveDeterministicDraw,
  sha256Hex,
} from '../../backend/src/services/draw.service.js';

describe('Draw Service — Commit-Reveal SHA-256 Deterministic Engine', () => {
  it('sha256Hex returns standard 64-char lowercase hex SHA-256 digest', () => {
    const expected = crypto.createHash('sha256').update('luckydraw-test').digest('hex');
    assert.equal(sha256Hex('luckydraw-test'), expected);
    assert.equal(expected.length, 64);
  });

  it('buildProgramCommitment produces deterministic commitment for given secret and unique random commitment when omitted', () => {
    const c1 = buildProgramCommitment('LD-2026-001', 'top-secret-key');
    const c2 = buildProgramCommitment('LD-2026-001', 'top-secret-key');
    assert.equal(c1, c2);
    assert.equal(c1, sha256Hex('luckydraw|program|LD-2026-001|top-secret-key'));

    const r1 = buildProgramCommitment('LD-2026-001');
    const r2 = buildProgramCommitment('LD-2026-001');
    assert.notEqual(r1, r2);
    assert.match(r1, /^[a-f0-9]{64}$/);
  });

  it('buildDrawRandomness combines commitment and seed identically to frontend', () => {
    const commitment = buildProgramCommitment('LD-2026-001', 'secret-1');
    const seed = 'VIETLOTT-2026-04-20-PUBLIC-SEED';
    assert.equal(buildDrawRandomness(commitment, seed), sha256Hex(`${commitment}|${seed}`));
  });

  it('deriveDeterministicDraw is 100% deterministic and matches frontend bit-for-bit algorithm', () => {
    const commitment = buildProgramCommitment('LD-VERIFY', 'fixed-secret-xyz');
    const seed = 'VN-BLOCKHASH-2026-04-20-991827';
    const prizes = [
      { prizeId: 10, prizeName: 'Giải Đặc Biệt', quantity: 1 },
      { prizeId: 11, prizeName: 'Giải Nhất', quantity: 2 },
      { prizeId: 12, prizeName: 'Giải Nhì', quantity: 3 },
    ];

    const run1 = deriveDeterministicDraw({ commitment, seed, totalNumbers: 500, prizes });
    const run2 = deriveDeterministicDraw({ commitment, seed, totalNumbers: 500, prizes });

    assert.deepEqual(run1, run2);
    assert.equal(run1.length, 6);

    // Every drawn ticket number must be unique and within [1, 500], padded to 3 digits
    const seen = new Set<number>();
    for (let i = 0; i < run1.length; i += 1) {
      const entry = run1[i];
      assert.equal(entry.rank, i + 1);
      assert.ok(entry.number >= 1 && entry.number <= 500);
      assert.equal(entry.ticketNumber, String(entry.number).padStart(3, '0'));
      assert.equal(seen.has(entry.number), false, `Duplicate drawn number: ${entry.number}`);
      seen.add(entry.number);
    }

    // Verify first prize exact formula parity with frontend/src/lib/draw.ts:
    // digest = SHA-256(commitment|seed|prizeId|0); number = (parseInt(digest.slice(0, 13), 16) % totalNumbers) + 1
    const firstDigest = sha256Hex(`${commitment}|${seed}|10|0`);
    const expectedFirstNumber = (Number.parseInt(firstDigest.slice(0, 13), 16) % 500) + 1;
    assert.equal(run1[0].number, expectedFirstNumber);
    assert.equal(run1[0].digest, firstDigest);
  });

  it('changing seed or commitment alters derived results and result hash', () => {
    const commitment = buildProgramCommitment('LD-2026', 'secret-a');
    const prizes = [{ prizeId: 1, prizeName: 'Giải Chính', quantity: 5 }];

    const a = deriveDeterministicDraw({ commitment, seed: 'SEED-ALPHA-12345', totalNumbers: 1000, prizes });
    const b = deriveDeterministicDraw({ commitment, seed: 'SEED-BRAVO-12345', totalNumbers: 1000, prizes });

    const hashA = computeResultHash(commitment, 'SEED-ALPHA-12345', a);
    const hashB = computeResultHash(commitment, 'SEED-BRAVO-12345', b);
    assert.notEqual(hashA, hashB);
    assert.notDeepEqual(a.map((e) => e.ticketNumber), b.map((e) => e.ticketNumber));
  });

  it('handles edge case where totalSlots === totalNumbers (full exhaustion without duplicates)', () => {
    const commitment = buildProgramCommitment('LD-FULL', 'edge-secret');
    const entries = deriveDeterministicDraw({
      commitment,
      seed: 'EDGE-FULL-DRAW-SEED',
      totalNumbers: 5,
      prizes: [
        { prizeId: 1, prizeName: 'Giải 1', quantity: 2 },
        { prizeId: 2, prizeName: 'Giải 2', quantity: 3 },
      ],
    });
    assert.equal(entries.length, 5);
    assert.deepEqual(
      entries.map((e) => e.number).sort((x, y) => x - y),
      [1, 2, 3, 4, 5],
    );
  });

  it('handles minimal boundary totalNumbers = 1 and 1 prize slot', () => {
    const commitment = buildProgramCommitment('LD-ONE', 'one-secret');
    const entries = deriveDeterministicDraw({
      commitment,
      seed: 'SINGLE-TICKET-SEED',
      totalNumbers: 1,
      prizes: [{ prizeId: 99, prizeName: 'Giải Duy Nhất', quantity: 1 }],
    });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].number, 1);
    assert.equal(entries[0].ticketNumber, '1');
  });

  it('throws clear errors on invalid inputs', () => {
    const commitment = buildProgramCommitment('LD-ERR', 'sec');
    const prizes = [{ prizeId: 1, prizeName: 'P1', quantity: 1 }];

    assert.throws(
      () => deriveDeterministicDraw({ commitment: '   ', seed: 'VALID-SEED-123', totalNumbers: 10, prizes }),
      /Commitment/,
    );
    assert.throws(
      () => deriveDeterministicDraw({ commitment, seed: 'short', totalNumbers: 10, prizes }),
      /8 ký tự/,
    );
    assert.throws(
      () => deriveDeterministicDraw({ commitment, seed: 'VALID-SEED-123', totalNumbers: 0, prizes }),
      /nguyên dương/,
    );
    assert.throws(
      () => deriveDeterministicDraw({
        commitment,
        seed: 'VALID-SEED-123',
        totalNumbers: 2,
        prizes: [{ prizeId: 1, prizeName: 'P1', quantity: 3 }],
      }),
      /vượt quá/,
    );
  });
});
