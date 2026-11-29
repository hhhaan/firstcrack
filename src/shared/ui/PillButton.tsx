import { Button, type ButtonProps } from './Button';

/** Primary action: 40px pill. Alias of `Button variant="primary"`. */
export const PillButton = (props: Omit<ButtonProps, 'variant' | 'size' | 'shape'>) => (
    <Button variant="primary" {...props} />
);
