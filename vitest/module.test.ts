/**
 * @file vitest/module.test.ts
 * @description This file contains the tests for the Platform class.
 * @author Luca Liguori
 */

const MATTER_PORT = 6000;
const NAME = 'Platform';
const MATTER_CREATE_ONLY = true;

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { internalFor, type PlatformMatterbridge } from 'matterbridge';
import { DoorLock, OnOff } from 'matterbridge/matter/clusters';
import {
  addMatterbridge,
  createServerNode,
  createTestEnvironment,
  destroyTestEnvironment,
  flushServerNode,
  getMatterbridge,
  log,
  loggerInfoSpy,
  setupTest,
  startServerNode,
  stopServerNode,
} from 'matterbridge/test-utils/vitest';
import { waiter } from 'matterbridge/utils';

import type { SecurityEvent } from '../src/history.js';
import initializePlugin, {
  alerts,
  MODE_AWAY,
  MODE_NIGHT,
  MODE_OFF,
  MODE_VACATION,
  type Modes,
  modes,
  Platform,
  type SecurityPlatformConfig,
  setters,
  TRIGGER_AWAY,
  TRIGGER_HOME,
  triggers,
} from '../src/module.js';

// Setup the test environment
await setupTest(NAME);

describe('TestPlatform', () => {
  let matterbridge: PlatformMatterbridge;
  let platform: Platform;

  const config = JSON.parse(readFileSync(path.join('.', 'matterbridge-security.config.json'), 'utf-8')) as SecurityPlatformConfig;

  beforeAll(async () => {
    // Create Matterbridge environment
    await createTestEnvironment();
    await createServerNode(MATTER_PORT);
    if (!MATTER_CREATE_ONLY) await startServerNode();
    matterbridge = getMatterbridge();
  });

  beforeEach(() => {
    // Reset the mock calls before each test
    vi.clearAllMocks();
  });

  afterEach(() => {
    // Cleanup after each test
    vi.clearAllMocks();
  });

  afterAll(async () => {
    // Destroy Matterbridge environment
    if (MATTER_CREATE_ONLY) await flushServerNode();
    else await stopServerNode();
    await destroyTestEnvironment();

    // Restore all mocks
    vi.restoreAllMocks();
  });

  it('should return an instance of TestPlatform', async () => {
    platform = initializePlugin(matterbridge, log, config);
    addMatterbridge(platform);
    expect(platform).toBeInstanceOf(Platform);
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Initializing platform ${config.name}...`);
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Platform ${config.name} initialized successfully`);
    await platform.ready;
    await platform.onShutdown();
  });

  it('should throw error in load when version is not valid', () => {
    expect(() => new Platform({ ...matterbridge, matterbridgeVersion: '3.8.0' }, log, config)).toThrow(
      'This plugin requires Matterbridge version >= "3.11.0". Please update Matterbridge to the latest version in the frontend.',
    );
  });

  it('should initialize platform with config name', () => {
    const legacyConfig = { ...config };
    Reflect.deleteProperty(legacyConfig, 'eventsNumber');
    platform = new Platform(matterbridge, log, legacyConfig);
    addMatterbridge(platform);
    expect(platform.config.eventsNumber).toBe(200);
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Initializing platform ${config.name}...`);
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Platform ${config.name} initialized successfully`);
  });

  it('should call onStart with reason', async () => {
    await platform.onStart('Test reason');
    platform.shortTimeout = 10;
    platform.config.alertTimeout = 0.001;
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Starting platform ${config.name} with reason: Test reason...`);

    // Test modes
    for (const mode of modes) {
      const device = platform.getDeviceById(platform.getId(mode));
      expect(device).toBeDefined();
      if (!device) continue;
      expect(device.configUrl).toBe(`/plugins/matterbridge-security?endpoint=${encodeURIComponent(mode)}`);
      const internal = await internalFor(device, DoorLock);
      expect(internal).toBeDefined();
      if (internal) internal.enableTimeout = false;
      await device?.invokeBehaviorCommand(DoorLock, 'lockDoor', {});
      await waiter(`Mode ${mode} locked`, () => device.getAttribute(DoorLock, 'lockState') === DoorLock.LockState.Locked, true, 1000, 10);
      await device?.invokeBehaviorCommand(DoorLock, 'unlockDoor', {});
      await waiter('Mode reset to off', () => platform.getDeviceById(platform.getId(MODE_OFF))?.getAttribute(DoorLock, 'lockState') === DoorLock.LockState.Locked, true, 1000, 10);
      await device?.invokeBehaviorCommand(DoorLock, 'unlockWithTimeout', { timeout: 1 });
      await waiter(`Mode ${mode} unlocked`, () => device.getAttribute(DoorLock, 'lockState') === DoorLock.LockState.Unlocked, true, 1000, 10);
    }

    // Test setters
    for (const setter of setters) {
      const device = platform.getDeviceById(platform.getId(setter));
      expect(device).toBeDefined();
      await device?.invokeBehaviorCommand(OnOff, 'on');
      await waiter(`Setter ${setter} reset`, () => device?.getAttribute(OnOff, 'onOff') === false, true, 1000, 10);
    }

    // Test triggers
    for (const trigger of triggers) {
      platform.currentMode = trigger.replaceAll('Trigger', 'Mode') as Modes;
      const device = platform.getDeviceById(platform.getId(trigger));
      expect(device).toBeDefined();
      expect(device?.configUrl).toBe(`/plugins/matterbridge-security?endpoint=${encodeURIComponent(trigger)}`);
      platform.currentMode = MODE_OFF;
      await device?.invokeBehaviorCommand(OnOff, 'on');
      await waiter(`Trigger ${trigger} reset`, () => device?.getAttribute(OnOff, 'onOff') === false, true, 1000, 10);
      platform.currentMode = MODE_VACATION;
      await device?.invokeBehaviorCommand(OnOff, 'on');
      await waiter(`Trigger ${trigger} reset`, () => device?.getAttribute(OnOff, 'onOff') === false, true, 1000, 10);
      platform.currentMode = MODE_NIGHT;
      await device?.invokeBehaviorCommand(OnOff, 'on');
      await waiter(`Trigger ${trigger} reset`, () => device?.getAttribute(OnOff, 'onOff') === false, true, 1000, 10);
    }
    platform.config.unregisterOnShutdown = true;
    await platform.onShutdown('Test reason');

    platform.shortTimeout = 500;
    platform.config.alertTimeout = 60;
    platform.config.unregisterOnShutdown = false;
  });

  it('should call onStart without reason', async () => {
    platform = new Platform(matterbridge, log, { ...config });
    addMatterbridge(platform);
    platform.config.useSwitch = true;
    await platform.onStart();
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Starting platform ${config.name} with reason: no reason provided...`);
  });

  it('should call onConfigure', async () => {
    await platform.onConfigure();
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Configuring platform ${config.name}...`);
  });

  it('should call onShutdown with reason', async () => {
    platform.config.unregisterOnShutdown = true;
    await platform.onShutdown('Test reason');
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Shutting down platform ${config.name} with reason: Test reason...`);
  });

  it('should call onShutdown without reason', async () => {
    platform = new Platform(matterbridge, log, { ...config });
    addMatterbridge(platform);
    platform.config.unregisterOnShutdown = true;
    await platform.ready;
    await platform.onShutdown();
    expect(loggerInfoSpy).toHaveBeenCalledWith(`Shutting down platform ${config.name} with reason: no reason provided...`);
  });

  describe('Platform event recording', () => {
    let historyPlatform: Platform;

    beforeEach(async () => {
      historyPlatform = new Platform(matterbridge, log, { ...config, unregisterOnShutdown: true });
      addMatterbridge(historyPlatform);
      await historyPlatform.ready;
      await historyPlatform.context?.set('SecurityEvents', []);
      await historyPlatform.context?.set('LastSecurityMode', MODE_OFF);
    });

    afterEach(async () => {
      await historyPlatform.onShutdown();
    });

    it('should expose configuration links for all five setters', async () => {
      await historyPlatform.onStart();
      for (const setter of setters) {
        const device = historyPlatform.getDeviceById(historyPlatform.getId(setter));
        expect(device).toBeDefined();
        expect(device?.configUrl).toBe(`/plugins/matterbridge-security?endpoint=${encodeURIComponent(setter)}`);
      }
    });

    it('should expose configuration links for all five alerts', async () => {
      await historyPlatform.onStart();
      for (const alert of alerts) {
        const device = historyPlatform.getDeviceById(historyPlatform.getId(alert));
        expect(device).toBeDefined();
        expect(device?.configUrl).toBe(`/plugins/matterbridge-security?endpoint=${encodeURIComponent(alert)}`);
      }
    });

    it('should return all events from the plugin history API', async () => {
      await historyPlatform.syncronizeModes(MODE_AWAY);
      expect(await historyPlatform.onFetch('GET', 'events')).toEqual(historyPlatform.events);
      expect(historyPlatform.events).toHaveLength(1);
    });

    it('should delegate unsupported API requests to the base platform', async () => {
      expect(await historyPlatform.onFetch('POST', 'events')).toBeUndefined();
      expect(await historyPlatform.onFetch('GET', 'unknown')).toBeUndefined();
      expect(await historyPlatform.onFetch('GET')).toBeUndefined();
    });

    it('should persist mode changes without recording repeated modes', async () => {
      const datetime = '2026-10-17T17:38:25.632Z';
      const now = vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(datetime);
      try {
        await historyPlatform.syncronizeModes(MODE_AWAY);
        await historyPlatform.syncronizeModes(MODE_AWAY);
        await historyPlatform.setModeOff();
        await historyPlatform.setModeOff();
        expect(historyPlatform.events).toEqual([
          { datetime, event: MODE_AWAY, type: 'mode' },
          { datetime, event: MODE_OFF, type: 'mode' },
        ]);
        expect(await historyPlatform.context?.get('SecurityEvents')).toEqual(historyPlatform.events);
        expect(await historyPlatform.context?.get('LastSecurityMode')).toBe(MODE_OFF);
      } finally {
        now.mockRestore();
      }
    });

    it('should end in the last requested mode when mode changes overlap', async () => {
      await historyPlatform.onStart();
      await Promise.all([historyPlatform.syncronizeModes(MODE_AWAY), historyPlatform.setModeOff()]);
      expect(await historyPlatform.context?.get('LastSecurityMode')).toBe(MODE_OFF);
      for (const mode of modes) {
        const locked = historyPlatform.getDeviceById(historyPlatform.getId(mode))?.getAttribute(DoorLock, 'lockState') === DoorLock.LockState.Locked;
        expect(locked).toBe(mode === MODE_OFF);
      }
    });

    it('should restore history and mode and append a startup event without a duplicate mode event', async () => {
      const events: SecurityEvent[] = [{ datetime: '2026-10-17T17:38:25.632Z', event: MODE_AWAY, type: 'mode' }];
      await historyPlatform.context?.set('SecurityEvents', events);
      await historyPlatform.context?.set('LastSecurityMode', MODE_AWAY);
      await historyPlatform.onStart();
      expect(historyPlatform.config.eventsNumber).toBe(200);
      expect(historyPlatform.currentMode).toBe(MODE_AWAY);
      expect(historyPlatform.events).toEqual([...events, { datetime: expect.any(String), event: 'Startup', type: 'startup' }]);
      expect(await historyPlatform.context?.get('SecurityEvents')).toEqual(historyPlatform.events);
    });

    it('should use the configured number of events after startup', async () => {
      const configuredPlatform = new Platform(matterbridge, log, { ...config, eventsNumber: 100, unregisterOnShutdown: true });
      addMatterbridge(configuredPlatform);
      await configuredPlatform.ready;
      await configuredPlatform.context?.set('SecurityEvents', []);
      await configuredPlatform.context?.set('LastSecurityMode', MODE_OFF);
      try {
        await configuredPlatform.onStart();
        for (let index = 0; index < 50; index++) {
          await configuredPlatform.syncronizeModes(MODE_AWAY);
          await configuredPlatform.setModeOff();
        }
        expect(configuredPlatform.events.map((event) => event.event)).toEqual(Array.from({ length: 100 }, (_, index) => (index % 2 === 0 ? MODE_AWAY : MODE_OFF)));
        expect(await configuredPlatform.context?.get('SecurityEvents')).toEqual(configuredPlatform.events);
      } finally {
        await configuredPlatform.onShutdown();
      }
    });

    it('should record only triggers that activate alerts', async () => {
      await historyPlatform.onStart();
      historyPlatform.config.alertTimeout = 0;
      historyPlatform.shortTimeout = 1;
      const away = historyPlatform.getDeviceById(historyPlatform.getId(TRIGGER_AWAY));
      const home = historyPlatform.getDeviceById(historyPlatform.getId(TRIGGER_HOME));
      expect(away).toBeDefined();
      expect(home).toBeDefined();
      await away?.invokeBehaviorCommand(OnOff, 'on');
      expect(historyPlatform.events.map((event) => event.type)).toEqual(['startup']);
      await historyPlatform.syncronizeModes(MODE_VACATION);
      await home?.invokeBehaviorCommand(OnOff, 'on');
      expect(historyPlatform.events).toHaveLength(2);
      await away?.invokeBehaviorCommand(OnOff, 'on');
      expect(historyPlatform.events).toHaveLength(3);
      expect(historyPlatform.events[2]).toEqual({
        datetime: expect.any(String),
        event: TRIGGER_AWAY,
        type: 'trigger',
      });
      expect(await historyPlatform.context?.get('SecurityEvents')).toEqual(historyPlatform.events);
      await waiter('Triggers reset', () => away?.getAttribute(OnOff, 'onOff') === false && home?.getAttribute(OnOff, 'onOff') === false, true, 1000, 10);
    });

    it('should persist shutdown after pending events and restore it on the next startup', async () => {
      await historyPlatform.onStart();
      const pending = historyPlatform.syncronizeModes(MODE_AWAY);
      await historyPlatform.onShutdown();
      await pending;
      expect(historyPlatform.events.map((event) => event.type)).toEqual(['startup', 'mode', 'shutdown']);
      const previousEvents = [...historyPlatform.events];
      historyPlatform = new Platform(matterbridge, log, { ...config, unregisterOnShutdown: true });
      addMatterbridge(historyPlatform);
      await historyPlatform.onStart();
      expect(historyPlatform.events).toEqual([...previousEvents, { datetime: expect.any(String), event: 'Startup', type: 'startup' }]);
      expect(await historyPlatform.context?.get('SecurityEvents')).toEqual(historyPlatform.events);
    });

    it('should preserve restored history without reloading it during shutdown', async () => {
      const events: SecurityEvent[] = [{ datetime: '2026-10-17T17:38:25.632Z', event: MODE_AWAY, type: 'mode' }];
      await historyPlatform.context?.set('SecurityEvents', events);
      await historyPlatform.onStart();
      const context = historyPlatform.context;
      if (!context) throw new Error('Test platform storage is unavailable.');
      const get = vi.spyOn(context, 'get');
      await historyPlatform.onShutdown();
      expect(get).not.toHaveBeenCalled();
      const expected = [...events, { datetime: expect.any(String), event: 'Startup', type: 'startup' }, { datetime: expect.any(String), event: 'Shutdown', type: 'shutdown' }];
      expect(historyPlatform.events).toEqual(expected);
      historyPlatform = new Platform(matterbridge, log, { ...config, unregisterOnShutdown: true });
      addMatterbridge(historyPlatform);
      await historyPlatform.ready;
      expect(await historyPlatform.context?.get('SecurityEvents')).toEqual(expected);
    });
  });
});
