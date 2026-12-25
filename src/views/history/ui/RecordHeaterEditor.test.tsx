// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

type EditorProps = { unreadable?: boolean; onApply: (events: unknown) => Promise<void> };
const editor = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@features/machine-control/ui/ProfileHeaterEventsEditor', () => ({
    ProfileHeaterEventsEditor: (props: unknown) => {
        editor.props = props;
        return null;
    },
}));

import { RecordHeaterEditor } from './RecordHeaterEditor';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('marks a plan it could not read, and still lets revert clear it', async () => {
    const onSave = vi.fn(async () => {});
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
                onClose={vi.fn()}
            />,
        ),
    );
    const props = editor.props as EditorProps;
    expect(props.unreadable).toBe(true);
    await props.onApply(null);
    expect(onSave).toHaveBeenCalledExactlyOnceWith(null);
    act(() => root.unmount());
});
