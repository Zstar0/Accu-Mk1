import { useId, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { apiErrorMessage } from '@/lib/api'
import type { FlagVisibility } from '@/lib/flags-api'
import { notifications } from '@/lib/notifications'
import { useCreateFlag } from '@/hooks/use-flags'
import { useFlagTypes } from '@/services/flag-types'
import { useItemKinds, BUILTIN_ITEM_KINDS } from '@/services/item-kinds'
import { useFlagUsers, nameForUser } from '@/components/flags/flag-users'
import { entityLabel } from '@/components/flags/flag-entity'
import { AI_REQUEST_UI } from '@/components/flags/ai-request-ui'
import { VisibilitySelect } from '@/components/flags/VisibilitySelect'
import { useLabAnchored } from '@/components/flags/use-lab-anchored'

const TEAM_LEVEL: { visibility: FlagVisibility; groupId: number | null } = {
  visibility: 'team',
  groupId: null,
}

/**
 * Raise-flag compose. Prop-driven so any entity surface can drop it in with a
 * preset target (`entityType`/`entityId` locked), or render generically (the
 * flyout header) with manual entity fields.
 *
 * The success toast + fly-home are NOT fired here — the create triggers a
 * `raised` SSE event that the app-scope stream glue turns into the toast / glow
 * / badge bump (one code path for my raises and others' relevant raises alike).
 *
 * Deferred: the "Undo" grace window (toast-animation.html) needs a delete-flag
 * endpoint, which Plan 1 does not provide — noted, not implemented.
 */
/** One pickable target for the order-scope create flow. */
export interface FlagCandidate {
  entityType: string
  entityId: string
  label: string
}

export function RaiseFlagButton({
  entityType,
  entityId,
  candidates,
  defaultAssigneeId = null,
  variant = 'default',
  trigger,
  targetLabel,
}: {
  entityType?: string
  entityId?: string
  /** Order scope (Plan 6): the samples this order spans. With >1 the compose
   *  opens on a "Which sample?" select; with exactly one it's prefilled. Ignored
   *  when an explicit `entityType`/`entityId` is given. */
  candidates?: FlagCandidate[]
  defaultAssigneeId?: number | null
  variant?: 'default' | 'compact'
  /** Custom popover trigger (e.g. EntityFlagButton's outline affordance). When
   *  provided it replaces the built-in variant buttons. */
  trigger?: ReactNode
  /** Human label of the preset target — renders "on {label}" under the
   *  compose heading so it's obvious what the flag will attach to. */
  targetLabel?: string
}) {
  const create = useCreateFlag()
  const users = useFlagUsers()
  // Active item kinds a general task can anchor to (General Task, Purchase
  // Task, …). Falls back to the general_task builtin so the compose always has
  // at least one kind before the query resolves.
  const { data: kindRows } = useItemKinds({ active_only: true })
  const kinds = [...(kindRows?.length ? kindRows : BUILTIN_ITEM_KINDS)].sort(
    (a, b) => a.sort_order - b.sort_order
  )
  const presetEntity = entityType != null && entityId != null
  const hasCandidates =
    !presetEntity && candidates != null && candidates.length > 0

  const [open, setOpen] = useState(false)
  const [modal, setModal] = useState(false)
  const [type, setType] = useState<string>('blocker')
  const [title, setTitle] = useState('')
  const [assigneeId, setAssigneeId] = useState<number | null>(defaultAssigneeId)
  const [firstComment, setFirstComment] = useState('')
  const [entityTypeInput, setEntityTypeInput] = useState('sub_sample')
  const [entityIdInput, setEntityIdInput] = useState('')
  const [candidateId, setCandidateId] = useState<string>(
    candidates?.[0]?.entityId ?? ''
  )
  // Anchor mode: 'item' (preset entity), 'manual' (free item form), or
  // 'kind:<slug>' (a virtual item kind — a general task with no id). Preset
  // defaults to its item; otherwise the compose defaults to a General Task.
  // The candidate (order-scope) flow keeps its own picker and ignores this.
  const [anchor, setAnchor] = useState<string>(
    presetEntity ? 'item' : 'kind:general_task'
  )
  // Optional deadline as a native date string ('YYYY-MM-DD').
  const [due, setDue] = useState('')
  const [level, setLevel] = useState(TEAM_LEVEL)
  // `Group` is on screen but `level` still holds the previous choice.
  const [pickingGroup, setPickingGroup] = useState(false)
  const [aiRequested, setAiRequested] = useState(false)
  const aiSwitchId = useId()

  // The chosen candidate (order scope), defaulting to the first.
  const selectedCandidate = hasCandidates
    ? (candidates.find(c => c.entityId === candidateId) ?? candidates[0])
    : undefined

  // A kind anchor ('kind:<slug>') posts a general task on that kind (no id).
  // Only meaningful outside the candidate (order-scope) flow.
  const kindSlug =
    !hasCandidates && anchor.startsWith('kind:') ? anchor.slice(5) : null
  const isKind = kindSlug != null

  const reset = () => {
    setType('blocker')
    setTitle('')
    setAssigneeId(defaultAssigneeId)
    setFirstComment('')
    setEntityIdInput('')
    setCandidateId(candidates?.[0]?.entityId ?? '')
    setAnchor(presetEntity ? 'item' : 'kind:general_task')
    setDue('')
    setLevel(TEAM_LEVEL)
    setPickingGroup(false)
    setAiRequested(false)
  }

  const resolvedEntityType: string | null = isKind
    ? kindSlug
    : presetEntity
      ? (entityType ?? '')
      : selectedCandidate
        ? selectedCandidate.entityType
        : entityTypeInput
  const resolvedEntityId: string | null = isKind
    ? null
    : presetEntity
      ? (entityId ?? '')
      : selectedCandidate
        ? selectedCandidate.entityId
        : entityIdInput.trim()

  // A lab item only takes the lab team, however the anchor came to be one.
  const labAnchored = useLabAnchored(resolvedEntityType)
  if (labAnchored && (level.visibility !== 'team' || pickingGroup)) {
    setLevel(TEAM_LEVEL)
    setPickingGroup(false)
  }

  // Only types active AND allowed for this anchor, ordered by sort_order (the
  // backend returns them ordered). A kind slug joins the scoping vocabulary, so
  // the same rule applies to code entities and kinds alike: keep globals plus
  // types scoped to the current anchor. Filtered client-side too so a broader
  // cached list never offers a type the anchor can't carry.
  const typesQuery = useFlagTypes({
    entity_type: resolvedEntityType || undefined,
    active_only: true,
  })
  const flagTypes = (typesQuery.data ?? []).filter(
    t =>
      t.entity_types.length === 0 ||
      (resolvedEntityType != null && t.entity_types.includes(resolvedEntityType))
  )
  // Keep the selection valid as the anchor (and thus the allowed set) changes.
  const selectedType = flagTypes.some(t => t.slug === type)
    ? type
    : (flagTypes[0]?.slug ?? type)

  const canSubmit =
    title.trim().length > 0 &&
    (isKind || (resolvedEntityId != null && resolvedEntityId.length > 0)) &&
    !pickingGroup &&
    !create.isPending

  const submit = () => {
    if (!canSubmit) return
    create.mutate(
      {
        entity_type: resolvedEntityType,
        entity_id: resolvedEntityId,
        type: selectedType,
        title: title.trim(),
        assignee_id: assigneeId,
        first_comment: firstComment.trim() || null,
        // 5pm local = end-of-workday semantics for a date-only picker.
        due_at: due ? new Date(`${due}T17:00:00`).toISOString() : null,
        visibility: level.visibility,
        group_id: level.groupId,
        ai_requested: aiRequested,
      },
      {
        onSuccess: () => {
          setOpen(false)
          reset()
        },
        onError: err =>
          notifications.error('Could not raise flag', apiErrorMessage(err)),
      }
    )
  }

  return (
    <Popover
      modal={modal}
      open={open}
      onOpenChange={o => {
        // A modal sheet or dialog locks scrolling, which also stops the wheel in
        // a popover opened from it, unless that popover is modal too. Radix marks
        // the lock on the body. On a page there is none: stay non-modal, so
        // people can still scroll behind this.
        if (o) setModal(document.body.hasAttribute('data-scroll-locked'))
        setOpen(o)
        if (!o) reset()
      }}
    >
      <PopoverTrigger asChild>
        {trigger ??
          (variant === 'compact' ? (
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label="Raise a flag"
            >
              <Plus className="h-4 w-4" />
            </Button>
          ) : (
            <Button size="sm" className="gap-1.5">
              <Plus className="h-4 w-4" /> Raise a flag
            </Button>
          ))}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="max-h-(--radix-popover-content-available-height) w-80 space-y-3 overflow-y-auto"
      >
        <div>
          <p className="text-sm font-semibold">Raise a flag</p>
          {targetLabel && (
            <p className="text-xs text-muted-foreground">on {targetLabel}</p>
          )}
        </div>

        {presetEntity && (
          <div className="space-y-1">
            <Label className="text-xs">Attach to</Label>
            <Select value={anchor} onValueChange={setAnchor}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="item">
                  {targetLabel ?? entityLabel(entityType, entityId)}
                </SelectItem>
                {kinds.map(k => (
                  <SelectItem key={k.slug} value={`kind:${k.slug}`}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {!presetEntity && !hasCandidates && (
          <div className="space-y-1">
            <Label className="text-xs">Attach to</Label>
            <Select value={anchor} onValueChange={setAnchor}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kinds.map(k => (
                  <SelectItem key={k.slug} value={`kind:${k.slug}`}>
                    {k.label}
                  </SelectItem>
                ))}
                <SelectItem value="manual">Specific item…</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}

        {hasCandidates && candidates.length > 1 && (
          <div className="space-y-1">
            <Label className="text-xs">Which sample?</Label>
            <Select
              value={selectedCandidate?.entityId}
              onValueChange={setCandidateId}
            >
              <SelectTrigger className="h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {candidates.map(c => (
                  <SelectItem key={c.entityId} value={c.entityId}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {!presetEntity && !hasCandidates && anchor === 'manual' && (
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Item type</Label>
              <Select
                value={entityTypeInput}
                onValueChange={setEntityTypeInput}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sub_sample">Sub Sample</SelectItem>
                  <SelectItem value="sample">Sample</SelectItem>
                  <SelectItem value="worksheet">Worksheet</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Item id</Label>
              <Input
                value={entityIdInput}
                onChange={e => setEntityIdInput(e.target.value)}
                placeholder="e.g. 42"
                className="h-8 text-xs"
              />
            </div>
          </div>
        )}

        <div className="space-y-1">
          <Label className="text-xs">Type</Label>
          <Select value={selectedType} onValueChange={setType}>
            <SelectTrigger className="h-8 gap-1.5 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {flagTypes.map(t => (
                <SelectItem key={t.slug} value={t.slug}>
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: t.color }}
                    />
                    {t.label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label htmlFor="flag-due" className="text-xs">
            Due date (optional)
          </Label>
          <Input
            id="flag-due"
            type="date"
            value={due}
            onChange={e => setDue(e.target.value)}
            className="h-8 w-40 text-xs"
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Title</Label>
          <Input
            value={title}
            onChange={e => setTitle(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
            placeholder="What needs attention?"
            className="h-8 text-xs"
            autoFocus
          />
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Assignee (optional)</Label>
          <Select
            value={assigneeId == null ? 'unassigned' : String(assigneeId)}
            onValueChange={v =>
              setAssigneeId(v === 'unassigned' ? null : Number(v))
            }
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue placeholder="Unassigned" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="unassigned">Unassigned</SelectItem>
              {[...users.values()].map(u => (
                <SelectItem key={u.id} value={String(u.id)}>
                  {nameForUser(users, u.id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <Label className="text-xs">Who can see it</Label>
          <VisibilitySelect
            // Remounts on a flip so a half-made Group choice does not survive it.
            key={String(labAnchored)}
            value={level.visibility}
            groupId={level.groupId}
            onChange={(visibility, groupId) =>
              setLevel({ visibility, groupId })
            }
            onPickingGroup={setPickingGroup}
            labAnchored={labAnchored}
          />
        </div>

        {AI_REQUEST_UI && (
          <div className="flex items-center gap-2">
            <Switch
              id={aiSwitchId}
              checked={aiRequested}
              onCheckedChange={setAiRequested}
            />
            <Label htmlFor={aiSwitchId} className="text-xs">
              AI do it
            </Label>
          </div>
        )}

        <div className="space-y-1">
          <Label className="text-xs">First comment (optional)</Label>
          <Textarea
            value={firstComment}
            onChange={e => setFirstComment(e.target.value)}
            placeholder="Add context…"
            className="min-h-16 text-xs"
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false)
              // The select unmounts with the popover and forgets it too.
              setPickingGroup(false)
            }}
          >
            Cancel
          </Button>
          <Button size="sm" disabled={!canSubmit} onClick={submit}>
            Raise flag
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

export default RaiseFlagButton
