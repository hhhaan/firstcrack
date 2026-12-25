// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const editor = vi.hoisted(() => ({ onApply: async (_events: unknown) => {} }));
vi.mock('@features/machine-control/ui/ProfileHeaterEventsEditor', () => ({
    ProfileHeaterEventsEditor: (props: { onApply: typeof editor.onApply }) => {
        editor.onApply = props.onApply;
        return null;
    },
}));

import { RecordHeaterEditor } from './RecordHeaterEditor';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('does not erase a stored plan it could not read unless new steps replace it', async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const root = createRoot(document.createElement('div'));
    const heater_events = Array.from({ length: 1001 }, (_, t) => ({ t, bt: 100, heater: 50 }));
    act(() =>
        root.render(
            <RecordHeaterEditor
                session={{ events: [], heater_events, duration_seconds: 600 } as never}
                points={[]}
                unit="C"
                onSave={onSave}
                errorText={String}
                onClose={onClose}
            />,
        ),
    );
    await editor.onApply(null);
    await editor.onApply([]);
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
    await editor.onApply([{ t: 60, bt: 100, heater: 40 }]);
    expect(onSave).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
});
