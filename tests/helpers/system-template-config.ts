import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { effectiveSaivageConfigSchema } from '../../src/schemas/saivage-config.js';
import { SYSTEM_TEMPLATES, resolveSystemTemplate, materializeSystemTemplate, type RegisteredSystemTemplate, type SystemTemplateDefinition } from '../../src/config/system-templates/registry.js';

export const syntheticGitProvisioning = {
  delivery_branch: 'fixture-delivery', private_ref_namespace: 'refs/saivage/fixture',
  source_roots: ['.'], excluded_paths: ['.git', '.saivage'],
};
export function templateConfig(template: RegisteredSystemTemplate) {
  return materializeSystemTemplate(template, 'provisioning' in template ? syntheticGitProvisioning : undefined);
}
export const OFF_SYSTEM_TEMPLATES = SYSTEM_TEMPLATES.filter((template): template is SystemTemplateDefinition => !('provisioning' in template));

const typed = resolveSystemTemplate('classic-typed');
export const TYPED_CONFIG = effectiveSaivageConfigSchema.parse(typed.config);
export const typedPromptRoot = typed.promptRoot;

export function installTypedPrompts(root: string) {
  cpSync(typedPromptRoot, join(root, '.saivage/config/prompts'), { recursive: true, force: false });
}
