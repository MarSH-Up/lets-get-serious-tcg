import type { JSX } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CONSENT_POINTS } from './copy'

interface ConsentSheetProps {
  open: boolean
  onAccept: () => void
  onClose: () => void
}

/**
 * The opt-in for AI review. A bottom sheet on a phone, a centered dialog on a wide screen. It only reports the
 * choice: the caller stores consent, so nothing is stored by merely opening or dismissing it.
 */
export function ConsentSheet({ open, onAccept, onClose }: ConsentSheetProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={next => (next ? undefined : onClose())}>
      <DialogContent
        showCloseButton={false}
        className="top-auto bottom-0 left-1/2 max-h-[90dvh] max-w-[430px] translate-y-0 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-b-none sm:top-1/2 sm:bottom-auto sm:max-w-lg sm:-translate-y-1/2 sm:rounded-b-xl"
      >
        <DialogHeader>
          <DialogTitle className="text-lg">Turn on AI review</DialogTitle>
          <DialogDescription>Read this before you agree. Nothing is sent until you start a review yourself.</DialogDescription>
        </DialogHeader>
        <ul aria-label="What AI review does with your data" className="grid min-h-0 gap-3 overflow-y-auto pr-1 text-sm">
          {CONSENT_POINTS.map(point => (
            <li key={point} className="break-words">
              {point}
            </li>
          ))}
        </ul>
        <div className="grid gap-2">
          <Button className="h-auto min-h-12 text-base" onClick={onAccept}>
            I agree, turn on AI review
          </Button>
          <Button variant="outline" className="h-auto min-h-10" onClick={onClose}>
            Not now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
