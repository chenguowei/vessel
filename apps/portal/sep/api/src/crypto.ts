/**
 * AES-256-GCM 对称加解密。
 *
 * 用途:portal sep 把用户的 GitHub PAT 加密落盘 — 平台底座永远不见明文。
 * 密钥从 sep 自有 env(GH_ENC_KEY)读,32 字节 base64 / hex / utf8 都接受。
 *
 * 落盘格式(单行 base64):
 *   [12 字节 IV][16 字节 authTag][密文…]
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

function loadKey(): Buffer {
  const raw = process.env.GH_ENC_KEY;
  if (!raw) throw new Error('env GH_ENC_KEY required (32-byte secret)');
  // 接受三种喂法:hex / base64 / 任意原文(取 sha256 拍成 32 字节)。生产建议用 hex / base64 直送。
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  try {
    const b = Buffer.from(raw, 'base64');
    if (b.length === 32) return b;
  } catch { /* ignore */ }
  return createHash('sha256').update(raw, 'utf8').digest();
}

let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (!cachedKey) cachedKey = loadKey();
  return cachedKey;
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decryptSecret(payload: string): string {
  const buf = Buffer.from(payload, 'base64');
  if (buf.length < IV_LEN + TAG_LEN + 1) throw new Error('ciphertext too short');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const data = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key(), iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(data), decipher.final()]);
  return dec.toString('utf8');
}

/** 仅用于 UI 展示;不参与决策 */
export function tokenLast4(token: string): string {
  return token.slice(-4);
}

/** 启发式:fine-grained 以 github_pat_ 开头,classic 是 ghp_,其它一律标 unknown(仍可用) */
export function classifyToken(token: string): 'fine_grained' | 'classic' | 'unknown' {
  if (token.startsWith('github_pat_')) return 'fine_grained';
  if (token.startsWith('ghp_')) return 'classic';
  return 'unknown';
}
