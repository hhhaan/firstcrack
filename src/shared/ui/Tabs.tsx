import * as TabsPrimitive from '@radix-ui/react-tabs';

/**
 * Tabs that switch a panel below them. Radix owns roving focus (arrows, Home/End) and the tab/panel aria wiring.
 * Style the selected trigger with `data-[state=active]:`.
 */
export const Tabs = TabsPrimitive.Root;
export const TabsList = TabsPrimitive.List;
export const TabsTrigger = TabsPrimitive.Trigger;
export const TabsContent = TabsPrimitive.Content;
