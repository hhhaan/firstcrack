import { type MouseEvent, type PointerEvent, useCallback, useEffect, useRef } from 'react';

/**
 * ± 버튼: 누를 때마다 정확히 한 번 실행한다. 꾹 눌러도 반복하지 않는다 (기기 명령이 한 번에 크게 움직이지 않도록).
 * 실제 포인터는 pointerdown에서 실행하고 뒤따르는 click은 건너뛴다.
 * click()만 오는 테스트/키보드 활성화(detail 0)는 onClick이 받는다.
 */
export const usePressAction = (action: () => void, disabled: boolean, onStart?: () => void) => {
    const actionRef = useRef(action);
    const startRef = useRef(onStart);

    useEffect(() => {
        actionRef.current = action;
        startRef.current = onStart;
    });

    const run = useCallback(() => {
        startRef.current?.();
        actionRef.current();
    }, []);

    const onPointerDown = useCallback(
        (event: PointerEvent) => {
            if (disabled || event.button !== 0) return;
            run();
        },
        [disabled, run],
    );

    const onClick = useCallback(
        (event: MouseEvent) => {
            // Pointer clicks were handled on pointerdown; keyboard/assistive clicks have detail 0.
            if (disabled || event.detail > 0) return;
            run();
        },
        [disabled, run],
    );

    return { onPointerDown, onClick };
};
