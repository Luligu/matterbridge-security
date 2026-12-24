/**
 * @file src/module.ts
 * @description This file contains the class Platform.
 * @author Luca Liguori
 * @created 2026-04-02
 * @version 1.2.2
 * @license Apache-2.0
 *
 * Copyright 2026, 2027, 2028 Luca Liguori.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  bridgedNode,
  contactSensor,
  type DeviceTypeDefinition,
  doorLock,
  MatterbridgeDynamicPlatform,
  MatterbridgeEndpoint,
  mountedOnOffControl,
  onOffLightSwitch,
  onOffPlugInUnit,
  type PlatformConfig,
  type PlatformMatterbridge,
} from 'matterbridge';
import type { AnsiLogger } from 'matterbridge/logger';
import type { AtLeastOne } from 'matterbridge/matter';
import { BooleanState, DoorLock, OnOff } from 'matterbridge/matter/clusters';

import { type SecurityEvent, SecurityHistory } from './history.js';

export const MODE_AWAY = 'Mode Away';
export const MODE_HOME = 'Mode Home';
export const MODE_NIGHT = 'Mode Night';
export const MODE_VACATION = 'Mode Vacation';
export const MODE_OFF = 'Mode Off';

export const SET_AWAY = 'Set Away'; // Set the mode to away, can be used for automations
export const SET_HOME = 'Set Home'; // Set the mode to home, can be used for automations
export const SET_NIGHT = 'Set Night'; // Set the mode to night, can be used for automations
export const SET_VACATION = 'Set Vacation'; // Set the mode to vacation, can be used for automations
export const SET_OFF = 'Set Off'; // Set the mode to off, can be used for automations

export const TRIGGER_AWAY = 'Trigger Away'; // Trigger from contact sensors and presence/volumetric sensors
export const TRIGGER_HOME = 'Trigger Home'; // Trigger from security sensors like gas smoke levels, water leak, etc.
export const TRIGGER_NIGHT = 'Trigger Night'; // Trigger from contact sensors
export const TRIGGER_24H = 'Trigger 24h'; // Trigger from contact sensors

export const ALERT_AWAY = 'Alert Away'; // Alert for away mode, can be used for notifications or automations
export const ALERT_HOME = 'Alert Home'; // Alert for home mode, can be used for notifications or automations
export const ALERT_NIGHT = 'Alert Night'; // Alert for night mode, can be used for notifications or automations
export const ALERT_24H = 'Alert 24h'; // Alert for 24h mode, can be used for notifications or automations
export const ALERT_MASTER = 'Alert Master'; // Alert for master mode, can be used for notifications or automations

export const modes: Modes[] = [MODE_AWAY, MODE_HOME, MODE_NIGHT, MODE_VACATION, MODE_OFF];

export const setters: Setters[] = [SET_AWAY, SET_HOME, SET_NIGHT, SET_VACATION, SET_OFF];

export const triggers: Triggers[] = [TRIGGER_AWAY, TRIGGER_HOME, TRIGGER_NIGHT, TRIGGER_24H];

export const alerts: Alerts[] = [ALERT_AWAY, ALERT_HOME, ALERT_NIGHT, ALERT_24H, ALERT_MASTER];

export type Modes = typeof MODE_AWAY | typeof MODE_HOME | typeof MODE_NIGHT | typeof MODE_VACATION | typeof MODE_OFF;

export type Setters = typeof SET_AWAY | typeof SET_HOME | typeof SET_NIGHT | typeof SET_VACATION | typeof SET_OFF;

export type Triggers = typeof TRIGGER_AWAY | typeof TRIGGER_HOME | typeof TRIGGER_NIGHT | typeof TRIGGER_24H;

export type Alerts = typeof ALERT_AWAY | typeof ALERT_HOME | typeof ALERT_NIGHT | typeof ALERT_24H | typeof ALERT_MASTER;

/** Configuration for the Matterbridge security platform. */
export type SecurityPlatformConfig = PlatformConfig & {
  /** Room name prefix used for all device names and serials (e.g. "Security Mode Away"). Defaults to "Security". */
  securityRoom: string;
  /** Duration in seconds that an alert stays active before it resets. Set to 0 to disable the automatic reset. Defaults to 60. */
  alertTimeout: number;
  /** Maximum retained security events: an integer from 100 to 1000, defaulting to 200. */
  eventsNumber: number;
  /** Whether to create the five setter devices (Home, Away, Night, Vacation, Off). Defaults to true. */
  useSetters: boolean;
  /** Whether triggers and setters use an on/off light switch device type instead of an on/off plug-in unit or mounted on/off control. Defaults to false. */
  useSwitch: boolean;
};

/**
 * This is the standard interface for Matterbridge plugins.
 * Each plugin should export a default function that follows this signature.
 *
 * @param {PlatformMatterbridge} matterbridge - An instance of MatterBridge. This is the main interface for interacting with the MatterBridge system.
 * @param {AnsiLogger} log - An instance of AnsiLogger. This is used for logging messages in a format that can be displayed with ANSI color codes.
 * @param {SecurityPlatformConfig} config - The platform configuration.
 * @returns {Platform} - An instance of the SecurityPlatform. This is the main interface for interacting with the Security system.
 */
export default function initializePlugin(matterbridge: PlatformMatterbridge, log: AnsiLogger, config: SecurityPlatformConfig): Platform {
  return new Platform(matterbridge, log, config);
}

export class Platform extends MatterbridgeDynamicPlatform {
  /** Delay in milliseconds before reverting momentary device states. */
  shortTimeout = 500;
  /** The currently active security mode. */
  currentMode: Modes = MODE_OFF;
  /** The retained security event history. */
  private readonly history: SecurityHistory;

  /**
   * Get the latest security events in chronological order.
   *
   * @returns {SecurityEvent[]} The retained security events.
   */
  get events(): SecurityEvent[] {
    return this.history.events;
  }

  constructor(
    matterbridge: PlatformMatterbridge,
    log: AnsiLogger,
    override config: SecurityPlatformConfig,
  ) {
    super(matterbridge, log, config);

    // Verify that Matterbridge is the correct version
    if (typeof this.verifyMatterbridgeVersion !== 'function' || !this.verifyMatterbridgeVersion('3.11.0')) {
      throw new Error(`This plugin requires Matterbridge version >= "3.11.0". Please update Matterbridge to the latest version in the frontend.`);
    }

    this.log.info(`Initializing platform ${this.config.name}...`);

    // Set default values for config options if they are not set in old versions of the config
    // v8 ignore start -- defaults for missing options in old configs, never hit in tests
    {
      config.securityRoom = config.securityRoom ?? 'Security';
      config.alertTimeout = config.alertTimeout ?? 60;
      config.eventsNumber ??= 200;
      config.useSetters = config.useSetters ?? true;
      config.useSwitch = config.useSwitch ?? false;
    }
    // v8 ignore stop

    this.history = new SecurityHistory(this.config.eventsNumber);

    this.log.info(`Platform ${this.config.name} initialized successfully`);
  }

  override async onStart(reason?: string): Promise<void> {
    this.log.info(`Starting platform ${this.config.name} with reason: ${reason ?? 'no reason provided'}...`);

    // Make sure the platform is ready before registering devices
    await this.ready;
    const context = await this.history.load(this.context);
    const triggerSetterDeviceTypes: AtLeastOne<DeviceTypeDefinition> = this.config.useSwitch
      ? [onOffLightSwitch, bridgedNode]
      : [mountedOnOffControl, onOffPlugInUnit, bridgedNode];

    // Create devices for modes
    for (const mode of modes) {
      const doorLockDevice = new MatterbridgeEndpoint([doorLock, bridgedNode], { id: this.getId(mode) })
        .createDefaultBridgedDeviceBasicInformationClusterServer(this.getName(mode), this.getSerial(mode), undefined, 'Matterbridge', 'Matterbridge Security Plugin')
        .createDefaultDoorLockClusterServer()
        .addRequiredClusters()
        .addCommandHandler('DoorLock.lockDoor', async ({ context }) => {
          this.log.info(`Received lockDoor command for mode: ${mode}`);
          await this.getDeviceById(this.getId(mode))?.triggerEvent(DoorLock, 'doorLockAlarm', { alarmCode: DoorLock.AlarmCode.DoorForcedOpen }, this.log);
          await this.getDeviceById(this.getId(mode))?.triggerEvent(
            DoorLock,
            'lockOperation',
            {
              lockOperationType: DoorLock.LockOperationType.Lock,
              operationSource: DoorLock.OperationSource.Remote,
              userIndex: null,
              // v8 ignore next
              fabricIndex: context?.fabric ?? null,
              sourceNode: null,
              credentials: null,
            },
            this.log,
          );
          setTimeout(() => {
            void (async (): Promise<void> => {
              this.log.debug(`Synchronizing modes after lock command for mode: ${mode}`);
              await this.syncronizeModes(mode);
            })();
          }, this.shortTimeout).unref();
        })
        .addCommandHandler('DoorLock.unlockDoor', async ({ context }) => {
          this.log.info(`Received unlockDoor command for mode: ${mode}`);
          await this.getDeviceById(this.getId(mode))?.triggerEvent(DoorLock, 'doorLockAlarm', { alarmCode: DoorLock.AlarmCode.DoorForcedOpen }, this.log);
          await this.getDeviceById(this.getId(mode))?.triggerEvent(
            DoorLock,
            'lockOperation',
            {
              lockOperationType: DoorLock.LockOperationType.Unlock,
              operationSource: DoorLock.OperationSource.Remote,
              userIndex: null,
              // v8 ignore next
              fabricIndex: context?.fabric ?? null,
              sourceNode: null,
              credentials: null,
            },
            this.log,
          );
          setTimeout(() => {
            void (async (): Promise<void> => {
              this.log.debug(`Resetting mode to off after unlock command for mode: ${mode}`);
              await this.setModeOff();
            })();
          }, this.shortTimeout).unref();
        })
        .addCommandHandler('DoorLock.unlockWithTimeout', () => {
          this.log.info(`Received unlockWithTimeout command for mode: ${mode}`);
        });
      doorLockDevice.configUrl = `/plugins/matterbridge-security?endpoint=${encodeURIComponent(mode)}`;
      await this.registerDevice(doorLockDevice);
      await doorLockDevice.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Unlocked, this.log);
    }
    const lastSecurityMode = await context.get<Modes>('LastSecurityMode', MODE_OFF);
    this.currentMode = lastSecurityMode;
    this.log.notice(`Last security mode: ${lastSecurityMode}`);
    await this.getDeviceById(this.getId(lastSecurityMode))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
    await this.syncronizeModes(lastSecurityMode);

    // Create devices for setters
    // v8 ignore else
    if (this.config.useSetters) {
      for (const setter of setters) {
        const setterDevice = new MatterbridgeEndpoint(triggerSetterDeviceTypes, { id: this.getId(setter) })
          .createDefaultBridgedDeviceBasicInformationClusterServer(this.getName(setter), this.getSerial(setter), undefined, 'Matterbridge', 'Matterbridge Security Plugin')
          // Extraneous server cluster for Apple Home app to recognize the device as a switch and not a plug.
          // The on/off cluster server will be removed from required clusters of onOffLightSwitch in a future release.
          .createDefaultOnOffClusterServer()
          .addRequiredClusters()
          .addCommandHandler('OnOff.on', async () => {
            this.log.info(`Received on command for setter: ${setter}`);
            // Restore the setter state after a short timeout
            setTimeout(() => {
              void (async (): Promise<void> => {
                this.log.debug(`Resetting setter state to off after on command for setter: ${setter}`);
                await setterDevice.setAttribute(OnOff, 'onOff', false);
              })();
            }, this.shortTimeout).unref();
            // v8 ignore else
            if (setter === SET_AWAY) {
              await this.getDeviceById(this.getId(MODE_AWAY))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
              await this.syncronizeModes(MODE_AWAY);
            } else if (setter === SET_HOME) {
              await this.getDeviceById(this.getId(MODE_HOME))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
              await this.syncronizeModes(MODE_HOME);
            } else if (setter === SET_NIGHT) {
              await this.getDeviceById(this.getId(MODE_NIGHT))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
              await this.syncronizeModes(MODE_NIGHT);
            } else if (setter === SET_VACATION) {
              await this.getDeviceById(this.getId(MODE_VACATION))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
              await this.syncronizeModes(MODE_VACATION);
            } else if (setter === SET_OFF) await this.setModeOff();
          });
        setterDevice.configUrl = `/plugins/matterbridge-security?endpoint=${encodeURIComponent(setter)}`;
        await this.registerDevice(setterDevice);
        await setterDevice.setAttribute(OnOff, 'onOff', false, this.log);
      }
    }

    // Create devices for triggers
    for (const trigger of triggers) {
      const triggerDevice = new MatterbridgeEndpoint(triggerSetterDeviceTypes, { id: this.getId(trigger) })
        .createDefaultBridgedDeviceBasicInformationClusterServer(this.getName(trigger), this.getSerial(trigger), undefined, 'Matterbridge', 'Matterbridge Security Plugin')
        // Extraneous server cluster for Apple Home app to recognize the device as a switch and not a plug.
        .createDefaultOnOffClusterServer()
        .addRequiredClusters()
        .addCommandHandler('OnOff.on', async () => {
          this.log.info(`Received on command for trigger: ${trigger}`);
          // Restore the trigger state after a short timeout
          setTimeout(() => {
            void (async (): Promise<void> => {
              this.log.debug(`Resetting trigger state to off after on command for trigger: ${trigger}`);
              await triggerDevice.setAttribute(OnOff, 'onOff', false);
            })();
          }, this.shortTimeout).unref();
          if (this.currentMode === MODE_OFF) return;
          if (trigger === TRIGGER_AWAY && this.currentMode !== MODE_AWAY && this.currentMode !== MODE_VACATION) return;
          else if (trigger === TRIGGER_HOME && this.currentMode !== MODE_HOME) return;
          else if (trigger === TRIGGER_NIGHT && this.currentMode !== MODE_NIGHT) return;
          else this.log.info(`Trigger ${trigger} activated for mode ${this.currentMode}, activating alerts...`);
          await this.history.add(this.context, { event: trigger, type: 'trigger' });
          // Trigger the master alert and the alert device associated with the trigger and reset the trigger after the alert timeout
          await this.getDeviceById(this.getId(ALERT_MASTER))?.setAttribute(BooleanState, 'stateValue', false, this.log);
          await this.getDeviceById(this.getId(ALERT_MASTER))?.triggerEvent(BooleanState, 'stateChange', { stateValue: false }, this.log);
          await this.getDeviceById(this.getId(trigger.replace('Trigger', 'Alert')))?.setAttribute(BooleanState, 'stateValue', false, this.log);
          await this.getDeviceById(this.getId(trigger.replace('Trigger', 'Alert')))?.triggerEvent(BooleanState, 'stateChange', { stateValue: false }, this.log);
          // v8 ignore else
          if (this.config.alertTimeout > 0) {
            setTimeout(() => {
              void (async (): Promise<void> => {
                await this.getDeviceById(this.getId(ALERT_MASTER))?.setAttribute(BooleanState, 'stateValue', true, this.log);
                await this.getDeviceById(this.getId(ALERT_MASTER))?.triggerEvent(BooleanState, 'stateChange', { stateValue: true }, this.log);
                await this.getDeviceById(this.getId(trigger.replace('Trigger', 'Alert')))?.setAttribute(BooleanState, 'stateValue', true, this.log);
                await this.getDeviceById(this.getId(trigger.replace('Trigger', 'Alert')))?.triggerEvent(BooleanState, 'stateChange', { stateValue: true }, this.log);
              })();
            }, this.config.alertTimeout * 1000).unref();
          }
        });
      triggerDevice.configUrl = `/plugins/matterbridge-security?endpoint=${encodeURIComponent(trigger)}`;
      await this.registerDevice(triggerDevice);
      await triggerDevice.setAttribute(OnOff, 'onOff', false, this.log);
    }

    // Create devices for alerts
    for (const alert of alerts) {
      const alertDevice = new MatterbridgeEndpoint([contactSensor, bridgedNode], { id: this.getId(alert) })
        .createDefaultBridgedDeviceBasicInformationClusterServer(this.getName(alert), this.getSerial(alert), undefined, 'Matterbridge', 'Matterbridge Security Plugin')
        .addRequiredClusters();
      alertDevice.configUrl = `/plugins/matterbridge-security?endpoint=${encodeURIComponent(alert)}`;
      await this.registerDevice(alertDevice);
      await alertDevice.setAttribute(BooleanState, 'stateValue', true, this.log);
    }
    await this.history.add(this.context, { event: 'Startup', type: 'startup' });
    this.log.info(`Platform ${this.config.name} started successfully`);
  }

  override async onConfigure(): Promise<void> {
    await super.onConfigure();
    this.log.info(`Configuring platform ${this.config.name}...`);
    this.log.info(`Platform ${this.config.name} configured successfully`);
  }

  /**
   * Serve the event history through the plugin API.
   *
   * @param {string} method HTTP request method.
   * @param {string} [path] Plugin API route.
   * @returns {Promise<unknown>} Stored events or the base platform response for other routes.
   */
  override async onFetch(method: string, path?: string): Promise<unknown> {
    if (method === 'GET' && path === 'events') return this.events;
    return super.onFetch(method, path);
  }

  override async onShutdown(reason?: string): Promise<void> {
    await this.history.add(this.context, { event: 'Shutdown', type: 'shutdown' });
    await super.onShutdown(reason);
    this.log.info(`Shutting down platform ${this.config.name} with reason: ${reason ?? 'no reason provided'}...`);
    if (this.config.unregisterOnShutdown) await this.unregisterAllDevices();
    this.log.info(`Platform ${this.config.name} shut down successfully`);
  }

  /**
   * Build the display name for a security device.
   *
   * @param {string} name Device role name.
   * @returns {string} Display name prefixed with the configured security room.
   */
  getName(name: string): string {
    return this.config.securityRoom + ' ' + name;
  }

  /**
   * Build the stable Matterbridge endpoint id for a security device.
   *
   * @param {string} name Device role name.
   * @returns {string} Endpoint id prefixed with the configured security room and stripped of spaces.
   */
  getId(name: string): string {
    return (this.config.securityRoom + name).replaceAll(' ', '');
  }

  /**
   * Build the stable serial number for a security device.
   *
   * @param {string} name Device role name.
   * @returns {string} Lowercase serial number prefixed with security and using dashes for spaces.
   */
  getSerial(name: string): string {
    return 'security-' + name.toLowerCase().replaceAll(' ', '-');
  }

  /**
   * Set the mode to off by unlocking all other modes.
   * It also updates the current mode and the last security mode so it can be restored on restart.
   */
  async setModeOff(): Promise<void> {
    await this.getDeviceById(this.getId(MODE_OFF))?.setAttribute(DoorLock, 'lockState', DoorLock.LockState.Locked, this.log);
    await this.syncronizeModes(MODE_OFF);
    await this.resetAlerts();
  }

  /**
   * Syncronize the modes locking the current mode and unlocking all other modes.
   * It also updates the current mode and the last security mode so it can be restored on restart.
   *
   * @param {Modes} mode - The current mode, all other modes will be unlocked.
   */
  async syncronizeModes(mode: Modes): Promise<void> {
    this.log.info(`Synchronizing modes for mode ${mode}`);
    const modeChanged = this.currentMode !== mode;
    this.currentMode = mode;
    if (modeChanged) await this.history.add(this.context, { event: mode, type: 'mode' });
    // Use this.currentMode from here on: a newer mode change may have started in the meantime
    await this.context?.set('LastSecurityMode', this.currentMode);
    if (mode === MODE_OFF) await this.resetAlerts();
    for (const m of modes) {
      await this.getDeviceById(this.getId(m))?.setAttribute(DoorLock, 'lockState', m === this.currentMode ? DoorLock.LockState.Locked : DoorLock.LockState.Unlocked, this.log);
    }
  }

  /**
   * Reset all alerts by setting their stateValue to true and triggering a stateChange event.
   * This can be used to reset the alerts after they have been triggered if the alertTimeout is set to 0 or to a very high value.
   */
  async resetAlerts(): Promise<void> {
    for (const alert of alerts) {
      await this.getDeviceById(this.getId(alert))?.setAttribute(BooleanState, 'stateValue', true, this.log);
      await this.getDeviceById(this.getId(alert))?.triggerEvent(BooleanState, 'stateChange', { stateValue: true }, this.log);
    }
  }
}
