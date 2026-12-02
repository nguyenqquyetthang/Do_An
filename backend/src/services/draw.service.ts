import crypto from 'node:crypto';

export interface DrawPrizeTerm {
  prizeId: number;
  prizeName: string;
  quantity: number;
}

export interface DeterministicDrawEntry {
  prizeId: number;
  prizeName: string;
  number: number;
  ticketNumber: string;
  rank: number;
  digest: string;
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Generates a pre-sale commitment hash for a program: SHA-256("luckydraw|program|<programCode>|<secret>").
 * Matches frontend `buildCommitment` in `frontend/src/lib/draw.ts`.
 */
export function buildProgramCommitment(programCode: string, secret?: string): string {
  const effectiveSecret = secret && secret.trim().length > 0
    ? secret.trim()
    : crypto.randomBytes(24).toString('hex');
  return sha256Hex(`luckydraw|program|${programCode}|${effectiveSecret}`);
}

/**
 * Public randomness derived from pre-sale commitment and revealed public seed.
 * Matches frontend `buildRandomness` in `frontend/src/lib/draw.ts`.
 */
export function buildDrawRandomness(commitment: string, publicSeed: string): string {
  return sha256Hex(`${commitment}|${publicSeed}`);
}

/**
 * Deterministic, publicly re-verifiable Commit-Reveal SHA-256 draw algorithm.
 * Matches frontend `deriveWinners` in `frontend/src/lib/draw.ts` bit-for-bit:
 *   digest = SHA-256(commitment | "|" | seed | "|" | prizeId | "|" | nonce)
 *   number = (parseInt(digest.slice(0, 13), 16) % totalNumbers) + 1
 */
export function deriveDeterministicDraw({
  commitment,
  seed,
  totalNumbers,
  prizes,
}: {
  commitment: string;
  seed: string;
  totalNumbers: number;
  prizes: DrawPrizeTerm[];
}): DeterministicDrawEntry[] {
  if (!commitment.trim()) {
    throw new Error('Commitment không hợp lệ.');
  }
  if (seed.trim().length < 8) {
    throw new Error('Public seed cần tối thiểu 8 ký tự.');
  }
  if (!Number.isInteger(totalNumbers) || totalNumbers <= 0) {
    throw new Error('Tổng số vé phải là số nguyên dương.');
  }

  const totalSlots = prizes.reduce((sum, prize) => sum + prize.quantity, 0);
  if (totalSlots > totalNumbers) {
    throw new Error('Tổng số giải thưởng không thể vượt quá tổng số vé phát hành.');
  }

  const numberLength = String(totalNumbers).length;
  const entries: DeterministicDrawEntry[] = [];
  const used = new Set<number>();
  let rank = 0;

  for (const prize of prizes) {
    for (let index = 0; index < prize.quantity; index += 1) {
      let nonce = index;
      let chosenNumber = 1;
      let chosenDigest = '';

      for (let attempt = 0; attempt < 256; attempt += 1) {
        const digest = sha256Hex(`${commitment}|${seed}|${prize.prizeId}|${nonce}`);
        const candidate = (Number.parseInt(digest.slice(0, 13), 16) % totalNumbers) + 1;
        if (!used.has(candidate)) {
          chosenNumber = candidate;
          chosenDigest = digest;
          break;
        }
        nonce += 1;
      }

      if (used.has(chosenNumber)) {
        // Guaranteed fallback scan if hash collisions exhausted 256 attempts on very small ranges
        for (let fallback = 1; fallback <= totalNumbers; fallback += 1) {
          if (!used.has(fallback)) {
            chosenNumber = fallback;
            chosenDigest = sha256Hex(`${commitment}|${seed}|${prize.prizeId}|fallback|${fallback}`);
            break;
          }
        }
      }

      used.add(chosenNumber);
      rank += 1;
      entries.push({
        prizeId: prize.prizeId,
        prizeName: prize.prizeName,
        number: chosenNumber,
        ticketNumber: String(chosenNumber).padStart(numberLength, '0'),
        rank,
        digest: chosenDigest,
      });
    }
  }

  return entries;
}

export function computeResultHash(
  commitment: string,
  seed: string,
  entries: Array<{ prizeId: number | string; ticketNumber: string; rank: number }>,
): string {
  const canonical = entries
    .map((entry) => `${entry.rank}:${entry.prizeId}:${entry.ticketNumber}`)
    .join('|');
  return sha256Hex(`${commitment}|${seed}|${canonical}`);
}
