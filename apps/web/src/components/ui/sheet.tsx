import * as React from 'react';
import { Dialog as SheetPrimitive } from 'radix-ui';
import { XIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useFitAboveKeyboard } from '@/hooks/useFitAboveKeyboard';

/**
 * A panel that slides in from an edge, such as a drawer on mobile: the left
 * by default, or the right.
 */
function Sheet({ ...props }: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

const SIDES = {
  left: 'left-0 data-open:slide-in-from-left data-closed:slide-out-to-left',
  right: 'right-0 data-open:slide-in-from-right data-closed:slide-out-to-right',
};

/**
 * The window's full height; while a phone's keyboard is open, the height
 * of what's visible above it instead, its top at the top of what's visible,
 * following it as Safari pans (`useFitAboveKeyboard`, #144).
 */
function SheetContent({
  className,
  children,
  side = 'left',
  style,
  ...props
}: Omit<React.ComponentProps<typeof SheetPrimitive.Content>, 'ref'> & {
  side?: keyof typeof SIDES;
}) {
  const { ref, fit } = useFitAboveKeyboard();
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-black/30 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
      />
      <SheetPrimitive.Content
        ref={ref}
        data-slot="sheet-content"
        className={cn(
          'fixed inset-y-0 z-50 flex h-full w-72 max-w-[85vw] flex-col gap-4 p-4 shadow-lg duration-200 outline-none data-open:animate-in data-closed:animate-out',
          'data-keyboard-fit:top-(--keyboard-top) data-keyboard-fit:bottom-auto data-keyboard-fit:h-(--keyboard-room)',
          SIDES[side],
          className,
        )}
        {...props}
        {...fit}
        style={{ ...style, ...fit?.style }}
      >
        {children}
        <SheetPrimitive.Close
          data-slot="sheet-close"
          className="touch-target absolute top-3 right-3 rounded-md p-1 opacity-70 hover:opacity-100"
        >
          <XIcon className="size-4" />
          <span className="sr-only">Close</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn('text-base font-semibold', className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn('text-sm', className)}
      {...props}
    />
  );
}

export { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger };
