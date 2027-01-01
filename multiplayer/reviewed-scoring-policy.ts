import {GOLDEN_V15_CONFIG_VERSION,GOLDEN_V15_CONFIG_HASH,GOLDEN_V15_SEQUENCE_COUNTS,GOLDEN_FIXED_TURN_CONFIG_VERSION,GOLDEN_FIXED_TURN_CONFIG_HASH,GOLDEN_FINISH_PENALTY_CONFIG_VERSION,GOLDEN_FINISH_PENALTY_CONFIG_HASH} from "../game/solo-easy";
import {BOSS_ROOM_MODE} from "./boss-room-contract";
function deepFreeze<T>(value:T):T{if(value&&typeof value==="object"){for(const nested of Object.values(value))deepFreeze(nested);Object.freeze(value)}return value;}
export const REVIEWED_ALOHA_POLICY_V2=deepFreeze({"scoringVersion":"danceup-scoring-v2","songId":"aloha","chartRowId":"61cb27d6-ce3d-4cdc-b15f-cec4932d063e","updatedAt":"2026-09-13T05:36:26.841+00:00","audioVersion":"music:61cb27d6-ce3d-4cdc-b15f-cec4932d063e:2026-09-13T05:36:26.841+00:00","audioHash":"sha256:ce777e7221e7da6a6385553884e412161e54ef92690919099cb25ad1d171bd29","chartVersion":"chart:61cb27d6-ce3d-4cdc-b15f-cec4932d063e:2026-09-13T05:36:26.841+00:00","chartHash":"sha256:089ddb77f8eeed36ab2f5065ea04c77de67fb3bdb6fca1c79db0f355435f68f4","configVersion":"solo-easy-locked-v1","configHash":"sha256:8b01fc5baf56877f4e9c40ddef97e68245980579b2a3964d32035dadbb7fc02b","modeId":"solo-easy-battle","bpmExact":101.0504,"spaceStartMs":10021,"sequenceCounts":[1,2,3,4,5,6,6,6,6],"commandLengths":[1,2,3,4,5,6,7,8,9],"finishRestTurns":4,"reviewedAudio":{"sha256":"847d16fea69b128a91ddf8825328877dfa9eea07697359efe518d2bacda49b31","durationMs":277432}} as const);

/** Independently reviewed CC0 Flying Temple policy, inactive unless exact TEST catalog enrollment is approved. */
export const REVIEWED_FLYING_TEMPLE_POLICY_V2=deepFreeze({"scoringVersion":"danceup-scoring-v2","songId":"flying-temple","chartRowId":"6923aa30-85ca-4d0e-a40e-3844857f581a","updatedAt":"2026-12-28T09:28:00+00:00","audioVersion":"music:6923aa30-85ca-4d0e-a40e-3844857f581a:2026-12-28T09:28:00+00:00","audioHash":"sha256:8fc68281a039d1b6720b17ad9481017348d41ddb181baa2d69fc4923074ed16e","chartVersion":"chart:6923aa30-85ca-4d0e-a40e-3844857f581a:2026-12-28T09:28:00+00:00","chartHash":"sha256:9cb7ab945ee386549c5f6491afe40d9dd61a2757dde00aae6cdb40fd324ec539","configVersion":"solo-easy-locked-v1","configHash":"sha256:8b01fc5baf56877f4e9c40ddef97e68245980579b2a3964d32035dadbb7fc02b","modeId":"solo-easy-battle","bpmExact":128,"spaceStartMs":7500,"sequenceCounts":[1,2,3,4,5,6,6,6,6],"commandLengths":[1,2,3,4,5,6,7,8,9],"finishRestTurns":4,"reviewedAudio":{"sha256":"186937fc33649f4406e49ddb633d6cda5f253de9ef5996ffb8dbb6850d8506c6","durationMs":136880}} as const);
// V15 changes the immutable gameplay identity, not the V2 score engine or media.
const goldenV15Cadence = {
  configVersion: GOLDEN_V15_CONFIG_VERSION,
  configHash: GOLDEN_V15_CONFIG_HASH,
  sequenceCounts: GOLDEN_V15_SEQUENCE_COUNTS,
} as const;
export const REVIEWED_ALOHA_GOLDEN_V15_POLICY_V2=deepFreeze({...REVIEWED_ALOHA_POLICY_V2,...goldenV15Cadence});
export const REVIEWED_FLYING_TEMPLE_GOLDEN_V15_POLICY_V2=deepFreeze({...REVIEWED_FLYING_TEMPLE_POLICY_V2,...goldenV15Cadence});
const fixedTurnCadence = {
  configVersion: GOLDEN_FIXED_TURN_CONFIG_VERSION,
  configHash: GOLDEN_FIXED_TURN_CONFIG_HASH,
  sequenceCounts: GOLDEN_V15_SEQUENCE_COUNTS,
} as const;
export const REVIEWED_ALOHA_FIXED_TURN_POLICY_V2=deepFreeze({...REVIEWED_ALOHA_POLICY_V2,...fixedTurnCadence});
export const REVIEWED_FLYING_TEMPLE_FIXED_TURN_POLICY_V2=deepFreeze({...REVIEWED_FLYING_TEMPLE_POLICY_V2,...fixedTurnCadence});
const finishPenaltyCadence = {
  configVersion: GOLDEN_FINISH_PENALTY_CONFIG_VERSION,
  configHash: GOLDEN_FINISH_PENALTY_CONFIG_HASH,
  sequenceCounts: GOLDEN_V15_SEQUENCE_COUNTS,
} as const;
export const REVIEWED_ALOHA_FINISH_PENALTY_POLICY_V2=deepFreeze({...REVIEWED_ALOHA_POLICY_V2,...finishPenaltyCadence});
export const REVIEWED_FLYING_TEMPLE_FINISH_PENALTY_POLICY_V2=deepFreeze({...REVIEWED_FLYING_TEMPLE_POLICY_V2,...finishPenaltyCadence});
export const REVIEWED_SCORING_POLICIES_V2=deepFreeze([
  REVIEWED_ALOHA_POLICY_V2,REVIEWED_FLYING_TEMPLE_POLICY_V2,
  REVIEWED_ALOHA_GOLDEN_V15_POLICY_V2,REVIEWED_FLYING_TEMPLE_GOLDEN_V15_POLICY_V2,
  REVIEWED_ALOHA_FIXED_TURN_POLICY_V2,REVIEWED_FLYING_TEMPLE_FIXED_TURN_POLICY_V2,
  REVIEWED_ALOHA_FINISH_PENALTY_POLICY_V2,REVIEWED_FLYING_TEMPLE_FINISH_PENALTY_POLICY_V2,
] as const);

/** Separate explicit mode binding. Uses the same audited Solo Easy chart and
 * config, but a different mode identity and only the two reviewed policies.
 * Never rewrites the reviewed_media catalog row or accepts a caller policy. */
export const REVIEWED_BOSS_SCORING_POLICIES_V2=deepFreeze(
  REVIEWED_SCORING_POLICIES_V2.map(policy=>({...policy,modeId:BOSS_ROOM_MODE})));
