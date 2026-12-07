import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCOUNT_SETTINGS,
  isLiveThemeEnabled,
  AccountSettings,
} from '../../types/settings';
import { mergeAccountSettingsForWrite } from '../backtestMerge';
import {
  LIVE_THEME_MIRROR_KEY,
  readLiveThemeMirror,
  writeLiveThemeMirror,
} from '../liveThemeStorage';

test('liveTheme defaults to false on missing/legacy AccountSettings', () => {
  assert.equal(isLiveThemeEnabled(undefined), false);
  assert.equal(isLiveThemeEnabled(null), false);
  assert.equal(isLiveThemeEnabled(DEFAULT_ACCOUNT_SETTINGS), false);

  const legacyWithoutUi: Partial<AccountSettings> = {
    accountSize: 25000,
    maxRiskPercent: 1,
    maxTradesPerDay: 3,
    theme: 'dark',
  };
  assert.equal(isLiveThemeEnabled(legacyWithoutUi), false);
  assert.equal(isLiveThemeEnabled({ ui: { liveTheme: true } }), true);
});

test('mergeAccountSettingsForWrite preserves and updates ui.liveTheme safely', () => {
  const serverBase: Partial<AccountSettings> = {
    accountSize: 25000,
    maxRiskPercent: 1,
    maxTradesPerDay: 3,
    showPrintButton: false,
    ui: { liveTheme: true },
  };

  // Unrelated patch keeps server ui.liveTheme intact
  const afterUnrelated = mergeAccountSettingsForWrite(serverBase, {
    showPrintButton: true,
  });
  assert.equal(afterUnrelated.showPrintButton, true);
  assert.equal(afterUnrelated.ui?.liveTheme, true);

  // Explicit ui.liveTheme toggle updates cleanly without wiping other fields
  const afterToggleOff = mergeAccountSettingsForWrite(afterUnrelated, {
    ui: { liveTheme: false },
  });
  assert.equal(afterToggleOff.showPrintButton, true);
  assert.equal(afterToggleOff.ui?.liveTheme, false);
});

test('liveThemeStorage mirror handles empty, valid, and throwing storage safely', () => {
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

  assert.equal(readLiveThemeMirror(null), false);
  assert.equal(readLiveThemeMirror(mockStorage), false);

  writeLiveThemeMirror(true, mockStorage);
  assert.equal(mem.get(LIVE_THEME_MIRROR_KEY), 'on');
  assert.equal(readLiveThemeMirror(mockStorage), true);

  writeLiveThemeMirror(false, mockStorage);
  assert.equal(mem.get(LIVE_THEME_MIRROR_KEY), 'off');
  assert.equal(readLiveThemeMirror(mockStorage), false);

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
  assert.equal(readLiveThemeMirror(throwingStorage), false);
  assert.doesNotThrow(() => writeLiveThemeMirror(true, throwingStorage));
});
