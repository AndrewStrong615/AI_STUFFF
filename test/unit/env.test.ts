import { describe, it, expect } from 'vitest';
import { loadEnv, ZeroCostError, API_KEY_ERROR } from '../../server/src/env.js';

describe('env', () => {
  it('refuses to load when ANTHROPIC_API_KEY is set (Section 10.5)', () => {
    expect(() => loadEnv({ ANTHROPIC_API_KEY: 'sk-ant-xxx' })).toThrow(ZeroCostError);
    expect(() => loadEnv({ ANTHROPIC_API_KEY: 'sk-ant-xxx' })).toThrow(API_KEY_ERROR);
  });
  it('loads defaults', () => {
    const env = loadEnv({});
    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe('127.0.0.1');
    expect(env.JARVIS_PLAN).toBe('pro');
    expect(env.AUTO_CONFIRM_DEV_CHANNEL).toBe(false);
  });
  it('parses plan and auto-confirm', () => {
    const env = loadEnv({ JARVIS_PLAN: 'max5x', AUTO_CONFIRM_DEV_CHANNEL: 'true' });
    expect(env.JARVIS_PLAN).toBe('max5x');
    expect(env.AUTO_CONFIRM_DEV_CHANNEL).toBe(true);
  });
});
