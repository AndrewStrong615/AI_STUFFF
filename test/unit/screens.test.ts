import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { classifyScreen, decide, selectOption } from '../../server/src/sessions/screens.js';

const fx = (n: string) => readFileSync(new URL(`../fixtures/screens/${n}`, import.meta.url), 'utf8');
const ctx = { autoConfirmDevChannel: true, remoteControlAnswered: false };

describe('startup screens (Section 7.2)', () => {
  it('dev-channel warning: auto-confirm selects "I am using this for local development"', () => {
    expect(classifyScreen(fx('dev-channel-warning.txt'))).toBe('dev_channel_warning');
    expect(decide(fx('dev-channel-warning.txt'), ctx)).toMatchObject({ action: 'keys', keys: ['Enter'] });
  });
  it('dev-channel warning without auto-confirm asks the user', () => {
    expect(decide(fx('dev-channel-warning.txt'), { ...ctx, autoConfirmDevChannel: false }))
      .toEqual({ action: 'alert', reason: 'dev_channel_confirm_needed' });
  });
  it('trust prompt: moves from "No, exit" to "Yes, I trust this folder"', () => {
    expect(classifyScreen(fx('trust-folder.txt'))).toBe('trust_folder');
    expect(decide(fx('trust-folder.txt'), ctx)).toMatchObject({ action: 'keys', keys: ['Down', 'Enter'] });
  });
  it('Remote Control prompt: y the first time only', () => {
    expect(decide(fx('remote-control-prompt.txt'), ctx)).toMatchObject({ action: 'keys', keys: ['y', 'Enter'], markRemoteControl: true });
    expect(decide(fx('remote-control-prompt.txt'), { ...ctx, remoteControlAnswered: true })).toEqual({ action: 'alert', reason: 'unexpected_screen' });
  });
  it('the ready prompt is recognised', () => {
    expect(decide(fx('ready.txt'), ctx)).toEqual({ action: 'ready' });
  });
  it('any other dialog is unexpected', () => {
    expect(decide(fx('onboarding-security.txt'), ctx)).toEqual({ action: 'alert', reason: 'unexpected_screen' });
    expect(decide(fx('onboarding-theme.txt'), ctx)).toEqual({ action: 'alert', reason: 'unexpected_screen' });
  });
  it('a blank screen means still loading', () => {
    expect(decide('\n\n', ctx)).toEqual({ action: 'wait' });
  });
  it('selectOption moves up when the target is above', () => {
    const s = '  1. I am using this for local development\n❯ 2. Exit\n';
    expect(selectOption(s, /local development/)).toEqual(['Up', 'Enter']);
  });
});

describe('trust prompt variant that lists pre-approved permissions', () => {
  it('is still answered with Yes', () => {
    const s = readFileSync(new URL('../fixtures/screens/trust-folder-with-settings.txt', import.meta.url), 'utf8');
    expect(decide(s, { autoConfirmDevChannel: true, remoteControlAnswered: false })).toMatchObject({ action: 'keys', keys: ['Down', 'Enter'] });
  });
});
