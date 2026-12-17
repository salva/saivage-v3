import { types } from 'node:util';

function ownDataValue(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object' || types.isProxy(value)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

export function nativeCode(error: unknown): unknown {
  return ownDataValue(error, 'code');
}

export function nativeCauseCode(error: unknown): unknown {
  return nativeCode(ownDataValue(error, 'cause'));
}
