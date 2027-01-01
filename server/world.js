const WORLD_ID_RE = /[^a-z0-9_-]/g;
const WORLD_ID_MAX = 32;
const WORLD_ID_DEFAULT = 'world1';

export function sanitizeWorldId(raw) {
  const cleaned = String(raw ?? '').trim().toLowerCase().replace(WORLD_ID_RE, '').slice(0, WORLD_ID_MAX);
  return cleaned || WORLD_ID_DEFAULT;
}

const RAW_WORLD_ID = process.env.WORLD_ID;
export const WORLD_ID = sanitizeWorldId(RAW_WORLD_ID);
if (RAW_WORLD_ID != null && String(RAW_WORLD_ID) !== WORLD_ID) {
  console.warn(`[world] WORLD_ID ${JSON.stringify(String(RAW_WORLD_ID))} is not a valid world id — using ${JSON.stringify(WORLD_ID)} (lowercase a-z 0-9 _ - , max ${WORLD_ID_MAX})`);
}

export const OFFICIAL_WORLD = process.env.OFFICIAL_WORLD === '1';
