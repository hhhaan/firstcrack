import { Button, type ButtonProps } from './Button';

export const PillButton = (props: Omit<ButtonProps, 'variant' | 'size' | 'shape'>) => (
    <Button variant="primary" {...props} />
);
