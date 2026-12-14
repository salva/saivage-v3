import {
  ContentPolicyRuntimeResponseSchema,
  type ContentPolicyRuntimeResponse,
} from '../../contracts/index.js';
import {
  iterateCanonicalLinkedCardHistoryTree,
  type CanonicalReadInstrumentation,
} from '../../persistence/index.js';

export function buildContentPolicyReadModel(
  projectRoot: string,
  instrumentation?: CanonicalReadInstrumentation,
): ContentPolicyRuntimeResponse {
  let count = 0;
  let latest: ContentPolicyRuntimeResponse['latest'] = null;
  let latestVersion = 0;
  for (const { rows } of iterateCanonicalLinkedCardHistoryTree(projectRoot, instrumentation)) {
    for (const { change, version } of rows) {
      const policy = change?.terminal_summary?.content_policy;
      if (!policy) continue;
      count++;
      if (
        latest === null ||
        (policy.blocked_at.localeCompare(latest.blocked_at) ||
          change.card_id.localeCompare(latest.card_id) ||
          version - latestVersion) >= 0
      ) {
        latest = {
          card_id: change.card_id,
          session_id: policy.session_id,
          marker_id: policy.marker_id,
          evidence_url: policy.evidence_url,
          blocked_at: policy.blocked_at,
        };
        latestVersion = version;
      }
    }
  }
  return ContentPolicyRuntimeResponseSchema.parse({ refusal_high_water: count, latest });
}
