import { useState, type JSX } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { BentoTile } from '@/components/bento'
import { Button } from '@/components/ui/button'
import { deleteSnapshot, SnapshotInUseError } from '@/db/snapshotRepo'
import { snapshotHref } from '@/meta/paths'

/**
 * A stored snapshot whose data is incomplete or damaged (an older or hand-edited copy): it cannot be shown,
 * but it can be deleted after a confirmation, so it never blocks the snapshot pages.
 */
export function UnreadableSnapshot(props: { id: string; onDeleted?: () => void }): JSX.Element {
  const { id, onDeleted } = props
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)

  async function remove() {
    setBusy(true)
    try {
      await deleteSnapshot(id)
    } catch (error) {
      setBusy(false)
      setAsked(false)
      toast.error(error instanceof SnapshotInUseError ? error.message : 'Could not delete the snapshot')
      return
    }
    onDeleted?.()
  }

  return (
    <BentoTile size="2x1" title="This snapshot cannot be read">
      <span className="text-sm text-muted-foreground">Its saved data is incomplete or damaged, so it cannot be shown.</span>
      {asked ? (
        <div className="mt-3 grid gap-2">
          <span className="text-sm">Delete it? This cannot be undone.</span>
          <div className="flex gap-3">
            <Button variant="outline" className="min-h-10 flex-1" disabled={busy} onClick={() => setAsked(false)}>
              Cancel
            </Button>
            <Button variant="destructive" className="min-h-10 flex-1" disabled={busy} onClick={remove}>
              Delete for good
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" className="mt-3 min-h-10 self-start" onClick={() => setAsked(true)}>
          Delete
        </Button>
      )}
    </BentoTile>
  )
}

/** The same notice where a damaged snapshot is used (matrix, benchmark): it links to the snapshot, where it can be deleted. */
export function UnreadableSnapshotLink({ id }: { id: string }): JSX.Element {
  return (
    <BentoTile size="2x1" title="This snapshot cannot be read">
      <span className="text-sm text-muted-foreground">Its saved data is incomplete or damaged, so it cannot be shown.</span>
      <Link to={snapshotHref(id)} className="mt-3 inline-flex min-h-10 items-center self-start text-sm font-medium underline underline-offset-4">
        Open the snapshot
      </Link>
    </BentoTile>
  )
}
