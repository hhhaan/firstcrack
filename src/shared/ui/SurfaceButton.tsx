import { Button, type ButtonProps } from './Button';

export const SurfaceButton = ({ size = 'sm', ...props }: Omit<ButtonProps, 'variant' | 'shape'>) => (
    <Button variant="secondary" size={size} {...props} />
);
