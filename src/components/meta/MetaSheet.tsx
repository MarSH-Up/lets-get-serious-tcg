import type { ReactNode } from 'react'
import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { cn } from '@/lib/utils'

/**
 * A meta sheet: a full-screen, scrollable sheet on a phone, a centered dialog on
 * desktop. Its close control is a 40 px target on both.
 */
export function MetaSheet(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
}) {
  const { open, onOpenChange, title, description, children } = props
  const isDesktop = useIsDesktop()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        {...(description ? {} : { 'aria-describedby': undefined })}
        className={cn(
          'max-h-[85vh] overflow-y-auto sm:max-w-lg',
          !isDesktop &&
            'top-0 left-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 content-start overflow-x-hidden rounded-none sm:max-w-none',
        )}
      >
        <DialogHeader className="pr-12">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <DialogClose asChild>
          <Button variant="ghost" size="icon" aria-label="Close" className="absolute top-2 right-2 min-h-10 min-w-10">
            <XIcon />
          </Button>
        </DialogClose>
        {children}
      </DialogContent>
    </Dialog>
  )
}
