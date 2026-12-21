import { effectiveSaivageConfigSchema, type CardTypesSource, type SaivageConfig } from '../../src/schemas/saivage-config.js';
import { resolveSystemTemplate } from '../../src/config/system-templates/registry.js';

export function specializedCardTypes(): CardTypesSource {
  const cardTypes = structuredClone(resolveSystemTemplate('classic-typed').config.card_types);
  if (cardTypes === undefined) throw new Error('classic-typed template config has no card_types.');
  return cardTypes;
}

export function specializedConfig(): SaivageConfig {
  return effectiveSaivageConfigSchema.parse(resolveSystemTemplate('classic-typed').config);
}
