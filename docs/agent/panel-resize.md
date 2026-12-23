# Reusable panel resizing

The temperature panel (`data-testid="roast-side-panel"`) uses this handle on its left edge.
It has two widths only: 192px and 256px. A left drag selects 256px. A right drag selects 192px.
Machine Control and the expanded roast log keep their original 160px widths.
The compact log layout and remembered expanded/collapsed state remain active.

Roast buttons sit in `RoastSidePanelLayout`'s `actions` slot, pinned to the panel bottom outside the readings scroller.
Anything that appears only sometimes goes at the top of that slot, so the event buttons and End never move.
The scroller keeps at least 200px. Past that, the event button grid scrolls.

Alerts, reconnecting and held readings show in `RoastNotices`, right of the roast title and out of flow.
Time alarms (after Charge, before First Crack, before and after Drop) are toasts from `useRoastAlerts`. On this screen toasts sit at the top.
Do not add notice rows to the panel or above the title: they push the readings down.
While no new readings arrive, the panel only dims ET, BT, RoR and Δ Target.

## Usage

`src/shared/ui/PanelResizeHandle.tsx` renders the divider and uses
`src/shared/ui/usePanelResize.ts` for pointer and keyboard interactions.
The panel must sit to the **right** of the divider: dragging left increases its width.

```tsx
import { PanelResizeHandle } from '@shared/ui/PanelResizeHandle';
import { useId, useState } from 'react';

const ExamplePanel = () => {
    const id = useId();
    const [width, setWidth] = useState(160);
    return (
        <section id={id} className="relative shrink-0" style={{ width }}>
            <PanelResizeHandle
                label="Resize panel"
                controls={id}
                width={width}
                min={160}
                max={360}
                onWidthChange={setWidth}
            />
            <div className="h-full overflow-y-auto">Panel content</div>
        </section>
    );
};
```

- Keep the outer panel `relative` and `shrink-0`. Put scrolling on an inner container so it does not clip the divider.
- `width`, `min`, and `max` are finite CSS pixel values; provide `min <= width <= max`.
- Pointer capture keeps dragging active outside the divider. Releasing/canceling the pointer ends the drag.
- Focus the divider and use Left/Right for 10px changes; Home/End select the limits. These keys are consumed while the divider has focus.
- `onWidthChange` receives clamped values. The owner controls the width and decides whether to persist it; use the existing debounced settings store when persistence is needed.
- Unmount the handle when its panel is collapsed. Keep equipment/session models mounted independently of panel visibility.
- For custom divider markup, call `usePanelResize({ width, min, max, onWidthChange })` and spread the returned event handlers on the focusable divider. Preserve its separator role, accessible label, orientation, controlled panel ID, and current/min/max ARIA values.

## Verification

`pnpm test src/shared/ui/PanelResizeHandle.test.tsx`
