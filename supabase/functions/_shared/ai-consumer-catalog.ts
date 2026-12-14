import {
  AI_CONSUMER_PROFILES, AI_CONSUMER_PROFILE_IDS, AI_CONSUMER_HOLDING_BOUNDS,
  type AiConsumerCatalog, type AiConsumerProfile, type AiConsumerProfileTrack,
} from './ai-consumer-profiles.ts';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const revisionValid = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
const invalid = (): never => {throw Error('AI_CONSUMER_PROFILE_CATALOG_INVALID');};

/** Validate either a full saved catalog or the selected immutable briefs carried
 * by a generation request. Identity text is code-owned; supported styles, holding
 * ceilings and the management preference come from the saved owner revision. */
export function parseAiConsumerProfileSelection(value: unknown, revision: number): readonly AiConsumerProfile[] {
  if (!revisionValid(revision) || !Array.isArray(value) || value.length < 1 || value.length > AI_CONSUMER_PROFILE_IDS.length) return invalid();
  const ids = new Set<string>();
  let previousId = '';
  return Object.freeze(value.map((row: unknown) => {
    if (!object(row) || !exact(row, ['id','revision','market','mode','label','purpose','allowedTracks','maximumHoldingSeconds','preferredManagement'])) return invalid();
    const base = AI_CONSUMER_PROFILES.find(profile => profile.id === row.id);
    if (!base || row.revision !== revision || ids.has(base.id) || base.id <= previousId ||
        (['market','mode','label','purpose'] as const).some(key => row[key] !== base[key])) return invalid();
    ids.add(base.id); previousId = base.id;
    const tracks = row.allowedTracks;
    if (!Array.isArray(tracks) || tracks.length < 1 || tracks.length > 2 ||
        tracks.some(track => track !== 'SCALP' && track !== 'INTRADAY') ||
        tracks.join(',') !== (['SCALP','INTRADAY'] as const).filter(track => tracks.includes(track)).join(',')) return invalid();
    const holds = row.maximumHoldingSeconds;
    if (!object(holds) || !exact(holds, ['SCALP','INTRADAY']) ||
        !['FULL_TARGET','TP1_THEN_RUNNER'].includes(String(row.preferredManagement))) return invalid();
    for (const track of ['SCALP','INTRADAY'] as const) {
      const seconds = holds[track], bounds = AI_CONSUMER_HOLDING_BOUNDS[track];
      if (tracks.includes(track)) {
        if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < bounds.minimum ||
            seconds > bounds.maximum || seconds % bounds.step !== 0) return invalid();
      } else if (seconds !== null) return invalid();
    }
    return Object.freeze({...base, revision,
      allowedTracks: Object.freeze([...tracks] as AiConsumerProfileTrack[]),
      maximumHoldingSeconds: Object.freeze({SCALP: holds.SCALP as number | null, INTRADAY: holds.INTRADAY as number | null}),
      preferredManagement: row.preferredManagement as AiConsumerProfile['preferredManagement'],
    });
  }));
}

/** No partial catalog or default substitution is allowed at a production boundary. */
export function parseAiConsumerCatalog(value: unknown): AiConsumerCatalog {
  if (!object(value) || !exact(value, ['revision','profiles']) || !revisionValid(value.revision)) return invalid();
  const profiles = parseAiConsumerProfileSelection(value.profiles, value.revision);
  if (profiles.length !== AI_CONSUMER_PROFILE_IDS.length || profiles.some((profile, index) => profile.id !== AI_CONSUMER_PROFILE_IDS[index])) return invalid();
  return Object.freeze({revision: value.revision, profiles});
}

/** The database RPC retains its existing array response. Every profile carries
 * the same global revision, which is checked before normalizing the envelope. */
export async function loadAiConsumerCatalog(db: any): Promise<AiConsumerCatalog> {
  const response = await db.rpc('ai_consumer_profile_catalog');
  if (response?.error || !Array.isArray(response?.data) || !response.data.length) throw Error('AI_CONSUMER_PROFILE_CATALOG_UNAVAILABLE');
  return parseAiConsumerCatalog({revision: response.data[0]?.revision, profiles: response.data});
}
