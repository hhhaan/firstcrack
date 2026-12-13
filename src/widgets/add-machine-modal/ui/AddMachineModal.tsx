import { LORING_MODEL_HOSTS } from '@entities/machine';
import { labelCls, modalTitleCls } from '@shared/ui/form-styles';
import { ModalCloseButton } from '@shared/ui/modal-shell/ModalCloseButton';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { useTranslation } from 'react-i18next';
import type { AddMachineFormArgs } from '../model/types';
import { useAddMachineForm } from '../model/useAddMachineForm';
import { ConfirmStepFooter } from './ConfirmStepFooter';
import { ConnectionMethodSection, RoasterModelPicker } from './ConnectionMethodSection';
import { ConnectionTestControl } from './ConnectionTestControl';
import { DriverSettingsSection } from './DriverSettingsSection';

/** The form (state, serial port lookup, connection test) exists only while the modal is open. */
export const AddMachineModal = (props: AddMachineFormArgs) => (props.open ? <AddMachineModalBody {...props} /> : null);

const AddMachineModalBody = (props: AddMachineFormArgs) => {
    const { t } = useTranslation();
    const form = useAddMachineForm(props);

    return (
        <ModalShell
            onClose={form.handleClose}
            labelledBy="add-machine-modal-title"
            contentClassName={`${modalPanel.formXl} max-w-[960px] relative`}
        >
            {/* Same chrome as AddBatchModal: borderless header, floating ghost close. */}
            <ModalCloseButton onClick={() => void form.handleClose()} aria-label={t('common.close')} />
            <div className="shrink-0 px-7 pt-6 pb-5 pe-14">
                <h2 id="add-machine-modal-title" className={modalTitleCls}>
                    {form.isEdit ? t('addMachine.editTitle') : t('addMachine.title')}
                </h2>
            </div>

            {/* Left: roaster and connection. Right: sensor addresses (Phidget: ET). */}
            {/* key: picking a model swaps list for form; remount so the list's scroll offset doesn't carry over. */}
            <ModalScrollBody
                key={!form.selectedDef && !form.isCustom ? 'picker' : 'form'}
                contentClassName="grid grid-cols-2 items-start gap-6 gap-x-14 px-7 pb-6"
            >
                {!form.selectedDef && !form.isCustom ? (
                    <RoasterModelPicker selectRoaster={form.selectRoaster} className="col-span-2" />
                ) : (
                    <DriverSettingsSection
                        roasterPicker={
                            <ConnectionMethodSection
                                isEdit={form.isEdit}
                                isCustom={form.isCustom}
                                tab={form.tab}
                                switchTab={form.switchTab}
                                selectedKey={form.selectedKey}
                                selectRoaster={form.selectRoaster}
                                customName={form.customName}
                                setCustomName={form.setCustomName}
                                customBrand={form.customBrand}
                                setCustomBrand={form.setCustomBrand}
                                customProtocol={form.customProtocol}
                                selectCustomProtocol={form.selectCustomProtocol}
                            />
                        }
                        modelPicker={
                            form.isLoring ? (
                                <div>
                                    <div className={labelCls}>{t('addMachine.loringModel')}</div>
                                    <SegmentedControl
                                        value={form.loringModel}
                                        onValueChange={form.selectLoringModel}
                                        aria-label={t('addMachine.loringModel')}
                                        fill
                                        options={Object.keys(LORING_MODEL_HOSTS).map((model) => ({
                                            value: model,
                                            label: model,
                                        }))}
                                    />
                                    {form.loringModel &&
                                        !Object.keys(LORING_MODEL_HOSTS).includes(form.loringModel) && (
                                            <p className="mt-1 text-xs text-muted">
                                                {t('addMachine.loringSavedModel', { model: form.loringModel })}
                                            </p>
                                        )}
                                </div>
                            ) : undefined
                        }
                        hostHint={
                            form.isLoring
                                ? form.loringHostEdited
                                    ? t('addMachine.loringCustomHost')
                                    : t('addMachine.loringDefaultHost', { model: form.loringModel })
                                : undefined
                        }
                        connectionTestControl={
                            form.isLoring ? (
                                <ConnectionTestControl
                                    connectionTest={form.connectionTest}
                                    disabled={!form.canCommit || form.saving || form.testInFlight}
                                    onTest={() => void form.handleTestConnection()}
                                />
                            ) : undefined
                        }
                        selectedDef={form.selectedDef}
                        isCustom={form.isCustom}
                        params={form.params}
                        setParam={form.setParam}
                        serialPorts={form.serialPorts}
                        onRefreshPorts={form.refreshSerialPorts}
                        networkHosts={form.networkHosts}
                        scanningNetwork={form.scanningNetwork}
                        scannedNetworkOnce={form.scannedNetworkOnce}
                        onScanNetwork={form.scanNetworkHosts}
                        showAddressMap={form.showAddressMap}
                        addressFields={form.addressFields}
                    />
                )}

                {form.error && (
                    <div className="col-span-2 rounded-lg bg-danger-bg px-3 py-2 text-[13px] text-danger">
                        {form.error}
                    </div>
                )}
            </ModalScrollBody>

            <ConfirmStepFooter
                inlineTest={form.isLoring}
                isEdit={form.isEdit}
                connectionTest={form.connectionTest}
                canCommit={form.canCommit}
                saving={form.saving}
                testInFlight={form.testInFlight}
                successActions={form.successActions}
                onTest={() => void form.handleTestConnection()}
                onClose={() => void form.handleClose()}
                onCommit={(action) => void form.commit(action)}
            />
        </ModalShell>
    );
};
