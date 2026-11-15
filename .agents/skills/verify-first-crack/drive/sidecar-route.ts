import type { Route } from '@playwright/test';

const status = {
    connected: true,
    roaster: 'virtual',
    machine_id: '__virtual__',
    connection_epoch: 1,
    reconnecting: false,
    reconnect_attempt: 0,
    display_name: 'Verification mock',
    brand: 'Internal',
    capabilities: ['heater', 'fan', 'drum'],
    read_units: {},
    uptime: 1,
    error: null,
};

const temp = {
    bt: 185.2,
    et: 210.5,
    ror: 8.1,
    ror_et: 5.2,
    heater: 70,
    fan: 40,
    drum: 55,
    timestamp: Date.now() / 1000,
};

/**
 * Answer sidecar calls inside the browser. Nothing is sent to 127.0.0.1:9999,
 * so a user sidecar on that port stays untouched.
 */
export const fulfillSidecar = (route: Route): Promise<void> => {
    const url = route.request().url();
    if (url.includes('/status')) return route.fulfill({ json: status });
    if (url.includes('/temperatures')) return route.fulfill({ json: { ...temp, timestamp: Date.now() / 1000 } });
    if (url.includes('/roasters')) return route.fulfill({ json: { roasters: [{ key: 'virtual', name: 'Virtual' }] } });
    if (url.includes('/serial-ports')) return route.fulfill({ json: [] });
    if (/\/(connect|disconnect|standby|start|reset|settings)(\?|$)/.test(url)) {
        return route.fulfill({ json: { ok: true, ...status } });
    }
    return route.fulfill({ status: 404, json: { error: 'not found' } });
};
