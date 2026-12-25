export { type MachineIncidentAlertBody, notifyMachineIncident } from './api';
export type { ArtisanMachineIssue, ArtisanMachineMapping } from './artisan';
export { mapArtisanMachine } from './artisan';
export type { CropsterMachineMapping } from './cropster';
export { mapCropsterMachine } from './cropster';
export type { FirescopeMachineIssue, FirescopeMachineMapping } from './firescope';
export { firescopeFeedbackUpdate, mapFirescopeMachine } from './firescope';
export {
    addressFormFieldsForProtocol,
    buildProtocolRoasterDef,
    buildTypedConnectionParams,
    CUSTOM_CONNECT_KEYS,
    copyMachineSnapshot,
    EMPTY_MACHINE_SNAPSHOT,
    flattenAddressMaps,
    groupRoastersByBrand,
    initRoasterFormParams,
    invalidSupportedAddressField,
    isCustomConnectKey,
    isLoringRoasterKey,
    isRoasterFieldVisible,
    isSameSidecarStatus,
    LORING_MODEL_HOSTS,
    listProtocols,
    nestAddressMaps,
    networkScanProtocol,
    PROTOCOLS_WITH_ADDRESS_MAP,
    resolveCustomConnectKey,
    snapshotFromSidecar,
    supportedAddressFieldsForProtocol,
    validateAddressMaps,
    validateRoasterFormFields,
    writeMapFormFlags,
} from './lib';
export { isSimulatorMachine, machinesForPicker, useMachines, VIRTUAL_ID, VIRTUAL_READONLY_ID } from './model';
export {
    invalidPhidgetField,
    isPhidgetRtd,
    isPhidgetSingleInput,
    isPhidgetUsb,
    PHIDGET_BRIDGE_GAINS,
    PHIDGET_BRIDGE_RTDS,
    PHIDGET_MODELS,
    PHIDGET_RTDS,
    PHIDGET_THERMOCOUPLES,
    updatePhidgetParam,
} from './phidget';
export {
    canConnectRoaster,
    machineLock,
    type RoasterLock,
    roasterLock,
    roasterLockMessageKey,
    STARTER_BLOCKED_ROASTER_KEYS,
} from './roasterAccess';
export { PROTOCOL_FORM_FIELDS, ROASTER_REGISTRY } from './roasterRegistry';
export type {
    ControlCapability,
    ControlLimit,
    Machine,
    MachineSnapshot,
    NetworkHost,
    RoasterDef,
    RoasterFormField,
    RoastersResponse,
    SerialPort,
    SidecarStatus,
    TemperatureReading,
} from './types';
export { useVisibleMachines } from './useVisibleMachines';
