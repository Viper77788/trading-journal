import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCOUNT_SETTINGS,
  getLiveThemeStrength,
  getLiveThemeStyle,
  isLiveThemeEnabled,
  AccountSettings,
} from '../../types/settings';
import { mergeAccountSettingsForWrite } from '../backtestMerge';
import {
  LIVE_STRENGTH_MIRROR_KEY,
  LIVE_STYLE_MIRROR_KEY,
  LIVE_THEME_MIRROR_KEY,
  readAllLiveMirrorState,
  readLiveStrengthMirror,
  readLiveStyleMirror,
  readLiveThemeMirror,
  writeLiveStrengthMirror,
  writeLiveStyleMirror,
  writeLiveThemeMirror,
} from '../liveThemeStorage';

test('liveTheme, liveStyle, and liveStrength fall back cleanly on legacy AccountSettings', () => {
  assert.equal(isLiveThemeEnabled(undefined), false);
  assert.equal(isLiveThemeEnabled(null), false);
  assert.equal(isLiveThemeEnabled(DEFAULT_ACCOUNT_SETTINGS), false);
  assert.equal(getLiveThemeStyle(undefined), 'aurora');
  assert.equal(getLiveThemeStrength(undefined), 'medium');

  const legacyWithoutUi: Partial<AccountSettings> = {
    accountSize: 25000,
    maxRiskPercent: 1,
    maxTradesPerDay: 3,
    theme: 'dark',
  };
  assert.equal(isLiveThemeEnabled(legacyWithoutUi), false);
  assert.equal(getLiveThemeStyle(legacyWithoutUi), 'aurora');
  assert.equal(getLiveThemeStrength(legacyWithoutUi), 'medium');

  assert.equal(isLiveThemeEnabled({ ui: { liveTheme: true } }), true);
  assert.equal(getLiveThemeStyle({ ui: { liveStyle: 'calm' } }), 'calm');
  assert.equal(getLiveThemeStyle({ ui: { liveStyle: 'aurora' } }), 'aurora');
  assert.equal(getLiveThemeStrength({ ui: { liveStrength: 'soft' } }), 'soft');
  assert.equal(getLiveThemeStrength({ ui: { liveStrength: 'rich' } }), 'rich');
});

test('mergeAccountSettingsForWrite preserves and updates ui.liveTheme, liveStyle, and liveStrength safely', () => {
  const serverBase: Partial<AccountSettings> = {
    accountSize: 25000,
    maxRiskPercent: 1,
    maxTradesPerDay: 3,
    showPrintButton: false,
    ui: { liveTheme: true, liveStyle: 'aurora', liveStrength: 'rich' },
  };

  // Unrelated patch keeps all server ui fields intact
  const afterUnrelated = mergeAccountSettingsForWrite(serverBase, {
    showPrintButton: true,
  });
  assert.equal(afterUnrelated.showPrintButton, true);
  assert.equal(afterUnrelated.ui?.liveTheme, true);
  assert.equal(afterUnrelated.ui?.liveStyle, 'aurora');
  assert.equal(afterUnrelated.ui?.liveStrength, 'rich');

  // Partial ui patch updates only the changed key without wiping the others
  const afterStyleChange = mergeAccountSettingsForWrite(afterUnrelated, {
    ui: { liveStyle: 'calm' },
  });
  assert.equal(afterStyleChange.ui?.liveTheme, true);
  assert.equal(afterStyleChange.ui?.liveStyle, 'calm');
  assert.equal(afterStyleChange.ui?.liveStrength, 'rich');

  const afterToggleOff = mergeAccountSettingsForWrite(afterStyleChange, {
    ui: { liveTheme: false },
  });
  assert.equal(afterToggleOff.ui?.liveTheme, false);
  assert.equal(afterToggleOff.ui?.liveStyle, 'calm');
  assert.equal(afterToggleOff.ui?.liveStrength, 'rich');
});

test('liveThemeStorage mirror handles all three keys safely including empty and throwing storage', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };

  assert.deepEqual(readAllLiveMirrorState(null), {
    enabled: false,
    style: 'aurora',
    strength: 'medium',
  });
  assert.deepEqual(readAllLiveMirrorState(mockStorage), {
    enabled: false,
    style: 'aurora',
    strength: 'medium',
  });

  writeLiveThemeMirror(true, mockStorage);
  writeLiveStyleMirror('calm', mockStorage);
  writeLiveStrengthMirror('rich', mockStorage);
  assert.equal(mem.get(LIVE_THEME_MIRROR_KEY), 'on');
  assert.equal(mem.get(LIVE_STYLE_MIRROR_KEY), 'calm');
  assert.equal(mem.get(LIVE_STRENGTH_MIRROR_KEY), 'rich');
  assert.deepEqual(readAllLiveMirrorState(mockStorage), {
    enabled: true,
    style: 'calm',
    strength: 'rich',
  });

  writeLiveThemeMirror(false, mockStorage);
  assert.equal(readLiveThemeMirror(mockStorage), false);
  assert.equal(readLiveStyleMirror(mockStorage), 'calm');
  assert.equal(readLiveStrengthMirror(mockStorage), 'rich');

  const throwingStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(readAllLiveMirrorState(throwingStorage), {
    enabled: false,
    style: 'aurora',
    strength: 'medium',
  });
  assert.doesNotThrow(() => writeLiveThemeMirror(true, throwingStorage));
  assert.doesNotThrow(() => writeLiveStyleMirror('aurora', throwingStorage));
  assert.doesNotThrow(() => writeLiveStrengthMirror('soft', throwingStorage));
});
