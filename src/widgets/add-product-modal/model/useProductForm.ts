import { useBeans } from '@entities/bean';
import { useBlends } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import type { Product } from '@entities/product';
import { useCreateProduct, useUpdateProduct } from '@entities/product';
import { useRoastProfiles } from '@entities/roast-profile';
import { zodResolver } from '@hookform/resolvers/zod';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useForm } from 'react-hook-form';
import { type ProductForm, productFormDefaults, productFormSchema, toProductPayload } from '../lib/schema';

/** Values, rules and saving of the product form. null = a new product. */
export const useProductForm = (editing: Product | null) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(userId);
    const createProduct = useCreateProduct(userId);
    const updateProduct = useUpdateProduct(userId);
    const { register, control, handleSubmit, watch, formState } = useForm<ProductForm>({
        resolver: zodResolver(productFormSchema),
        defaultValues: productFormDefaults(editing),
    });

    return {
        values: watch(),
        errors: formState.errors,
        saving: formState.isSubmitting,
        beans: beans.filter((bean) => !bean.archived_at || bean.id === editing?.bean_id),
        blends: blends.filter((blend) => !blend.archived_at || blend.id === editing?.blend_id),
        profiles,
        register,
        control,
        handleSubmit,
        /** Resolves to the saved product, or null when it failed (the mutation cache already showed the toast). */
        save: async (data: ProductForm): Promise<Product | null> => {
            const payload = toProductPayload(data);
            try {
                return editing
                    ? await updateProduct.mutateAsync({ id: editing.id, patch: payload })
                    : await createProduct.mutateAsync({ ...payload, user_id: userId });
            } catch {
                return null;
            }
        },
    };
};

export type ProductFormState = ReturnType<typeof useProductForm>;
