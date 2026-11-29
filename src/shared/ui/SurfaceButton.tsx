import { Button, type ButtonProps } from './Button';

/** Secondary action: `sm` 32px (default), `md` 40px. Alias of `Button variant="secondary"`. */
export const SurfaceButton = ({ size = 'sm', ...props }: Omit<ButtonProps, 'variant' | 'shape'>) => (
    <Button variant="secondary" size={size} {...props} />
);
