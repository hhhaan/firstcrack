import type { Machine, RoasterFormField } from '@entities/machine';
import { addressFormFieldsForProtocol, buildProtocolRoasterDef, isPhidgetRtd } from '@entities/machine';
import { useTranslation } from 'react-i18next';

const record = (value: unknown): Record<string, unknown> | null =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const SUMMARY_KEYS = new Set([
    'host',
    'port',
    'comport',
    'device_type',
    'serial_number',
    'bt_device_type',
    'bt_serial_number',
    'et_device_type',
    'et_serial_number',
]);

const ConnectionFields = ({
    params,
    fields,
    prefix = '',
}: {
    params: Record<string, unknown>;
    fields: RoasterFormField[];
    prefix?: string;
}) => (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {Object.entries(params)
            .filter(([, value]) => value !== '' && value != null && typeof value !== 'object')
            .filter(([key]) => key !== 'role')
            .map(([key, value]) => {
                const field = fields.find((field) => field.key === `${prefix}${key}`);
                const display =
                    field?.options?.find((option) => option.value === String(value))?.label ?? String(value);
                return (
                    <div
                        key={key}
                        className="min-w-0 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-2.5 py-1.5 rounded-lg bg-main-bg"
                    >
                        <dt className="text-[11px] text-muted">{field?.label.replace(' (empty = off)', '') ?? key}</dt>
                        <dd className="min-w-0 text-[13px] font-semibold text-primary text-right tabular-nums break-all">
                            {display}
                        </dd>
                    </div>
                );
            })}
    </dl>
);

export const MachineConnectionDetails = ({ machine }: { machine: Machine }) => {
    const { t } = useTranslation();
    const feedbackLabel = (role: string) =>
        ['heater', 'fan', 'drum'].includes(role) ? t(`settings.firescope.feedback.${role}`) : role;
    const fields = buildProtocolRoasterDef(machine.protocol).form_fields;
    const addressFields = addressFormFieldsForProtocol(machine.protocol);
    const connectionEntries = Object.entries(machine.connectionParams).filter(
        ([, value]) => value !== '' && value != null && typeof value !== 'object',
    );
    const visibleEntries =
        machine.protocol !== 'phidget'
            ? connectionEntries
            : connectionEntries.filter(([key]) => {
                  const params = machine.connectionParams;
                  const role = key.startsWith('et_') || key === 'channel_et' ? 'et' : 'bt';
                  if (role === 'et' && 'channel_et' in params && params.channel_et == null) return false;
                  const model = String(params[`${role}_device_type`] ?? params.device_type ?? 'TMP1101');
                  if (key.endsWith('_hub_port') && (model === '1048' || model === '1046')) return false;
                  if (key.endsWith('_thermocouple_type') && (isPhidgetRtd(model) || model === '1046')) return false;
                  if (key.endsWith('_rtd_type') && !isPhidgetRtd(model) && model !== '1046') return false;
                  if (key.endsWith('_rtd_wire_setup') && !isPhidgetRtd(model)) return false;
                  if (
                      key.endsWith('_bridge_polarity') &&
                      (model !== '1046' ||
                          params[`${role}_rtd_type`] !== 'PT1000_3850' ||
                          params[`${role}_bridge_type`] !== 'wheatstone')
                  )
                      return false;
                  if (
                      (key.endsWith('_bridge_type') ||
                          key.endsWith('_bridge_gain') ||
                          key.endsWith('_data_interval')) &&
                      model !== '1046'
                  )
                      return false;
                  return true;
              });
    const summaryParams = Object.fromEntries(visibleEntries.filter(([key]) => SUMMARY_KEYS.has(key)));
    const detailParams = Object.fromEntries(visibleEntries.filter(([key]) => !SUMMARY_KEYS.has(key)));
    const registers = machine.protocol === 'modbus' ? record(machine.connectionParams.modbus_registers) : null;
    const channels = machine.protocol === 's7' ? machine.connectionParams.channels : null;
    const sensors: [string, Record<string, unknown>][] = registers
        ? Object.entries(registers).flatMap(([role, value]) => {
              const params = record(value);
              return params ? [[role, params]] : [];
          })
        : Array.isArray(channels)
          ? channels.flatMap((value) => {
                const params = record(value);
                return params && typeof params.role === 'string' ? [[params.role, params]] : [];
            })
          : [];

    return (
        <section aria-label={t('machines.connection')} className="bg-surface-warm-solid rounded-lg px-4.5 py-3 mb-6">
            <h3 className="text-xs font-semibold text-secondary mb-2.5">{t('machines.connection')}</h3>
            <ConnectionFields params={summaryParams} fields={fields} />
            {(Object.keys(detailParams).length > 0 || sensors.length > 0) && (
                <details key={machine.id} className="mt-3">
                    <summary className="cursor-pointer text-[11px] font-medium text-muted hover:text-primary focus-visible:outline-offset-4">
                        {t('machines.connectionDetails')}
                    </summary>
                    <div className="mt-3">
                        <ConnectionFields params={detailParams} fields={[...fields, ...addressFields]} />
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-3 gap-y-2.5 mt-3">
                            {sensors.map(([role, params]) => (
                                <div key={role} className="min-w-0">
                                    <h4 className="text-xs font-semibold text-secondary mb-1.5">
                                        {feedbackLabel(role)}
                                    </h4>
                                    <ConnectionFields
                                        params={params}
                                        fields={[
                                            ...addressFields,
                                            ...addressFields.flatMap((field) =>
                                                field.key.startsWith('bt_')
                                                    ? [
                                                          {
                                                              ...field,
                                                              key: field.key.replace('bt_', `${role.toLowerCase()}_`),
                                                              label: field.label.replace('BT', feedbackLabel(role)),
                                                          },
                                                      ]
                                                    : [],
                                            ),
                                            {
                                                key: `${role.toLowerCase()}_unit`,
                                                label: t('settings.firescope.sensorUnit'),
                                                type: 'text',
                                                required: false,
                                            },
                                        ]}
                                        prefix={`${role.toLowerCase()}_`}
                                    />
                                </div>
                            ))}
                        </div>
                    </div>
                </details>
            )}
        </section>
    );
};
