'use client'

import { useState } from 'react'
import { revalidatePortfolio } from '@/app/admin/actions'
import { IconSelect } from '@/components/admin/IconSelect'
import { type IconOption } from '@/lib/icon-catalog'
import { createClient } from '@/lib/supabase/client'
import type { SkillGroup } from '@/types/content'

export function SkillsAdminForm({
  initialGroups,
  initialIcons,
}: {
  initialGroups: SkillGroup[]
  initialIcons: IconOption[]
}) {
  const [currentGroups, setGroups] = useState(initialGroups)
  const groups = currentGroups
  const [icons, setIcons] = useState(initialIcons)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [dragged, setDragged] = useState<{ group: number; id: string } | null>(null)
  const [dropTarget, setDropTarget] = useState<{ group: number; index: number } | null>(null)

  const save = async () => {
    setSaving(true)
    setMessage('')
    setError('')
    try {
      // Rows left completely empty (e.g. an extra "+ Add skill" click) are dropped, not errors.
      const groups = currentGroups.map((group) => ({
        ...group,
        items: group.items.filter((item) => item.name.trim() || item.icon_id),
      }))
      for (const group of groups) {
        for (const [index, item] of group.items.entries()) {
          const where = `"${group.category}", row ${index + 1}`
          if (!item.icon_id) {
            throw new Error(
              `${where}: "${item.name.trim()}" has no icon. Open its icon picker and click an icon tile.`,
            )
          }
          if (!item.name.trim()) throw new Error(`${where}: enter a display name.`)
        }
      }
      setGroups(groups)
      const supabase = createClient()

      // Write the new set first and remove the old one only once it is fully stored,
      // so a failure part-way through never loses existing skills.
      const newGroupIds: string[] = []
      try {
        if (groups.length) {
          const { data: insertedGroups, error: groupError } = await supabase
            .from('skill_groups')
            .insert(groups.map((group, gi) => ({ category: group.category, sort_order: gi })))
            .select('id, sort_order')
          if (groupError) throw groupError
          newGroupIds.push(...insertedGroups.map((row) => row.id))

          const idByOrder = new Map(insertedGroups.map((row) => [row.sort_order, row.id]))
          const skillRows = groups.flatMap((group, gi) =>
            group.items.map((item, ii) => ({
              group_id: idByOrder.get(gi),
              name: item.name.trim(),
              icon_id: item.icon_id,
              sort_order: ii,
            })),
          )
          if (skillRows.length) {
            const { error: skillError } = await supabase.from('skills').insert(skillRows)
            if (skillError) throw skillError
          }
        }
      } catch (insertError) {
        // Roll back the half-written new set; the previous skills are untouched.
        if (newGroupIds.length) {
          await supabase.from('skill_groups').delete().in('id', newGroupIds)
        }
        throw insertError
      }

      // Deleting a group cascades to its skills. Anything not in the new set goes,
      // which also clears leftovers if an earlier save stopped at this step.
      const removeOld = supabase.from('skill_groups').delete()
      const { error: deleteError } = await (newGroupIds.length
        ? removeOld.not('id', 'in', `(${newGroupIds.join(',')})`)
        : removeOld.neq('id', '00000000-0000-0000-0000-000000000000'))
      if (deleteError) {
        throw new Error(
          `New skills were saved, but removing the old ones failed (${deleteError.message}). Click Save again to finish.`,
        )
      }

      await revalidatePortfolio()
      setMessage('Skills saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  // Moves a skill to `toIndex` in group `toGroup`; works within a group and across groups.
  const moveSkill = (fromGroup: number, skillId: string, toGroup: number, toIndex: number) => {
    setGroups((prev) => {
      const skill = prev[fromGroup]?.items.find((item) => item.id === skillId)
      if (!skill || !prev[toGroup]) return prev
      return prev.map((group, gi) => {
        if (gi !== fromGroup && gi !== toGroup) return group
        let items = group.items
        if (gi === fromGroup) items = items.filter((item) => item.id !== skillId)
        if (gi === toGroup) {
          const at = Math.max(0, Math.min(toIndex, items.length))
          items = [...items.slice(0, at), skill, ...items.slice(at)]
        }
        return { ...group, items }
      })
    })
  }

  const endDrag = () => {
    setDragged(null)
    setDropTarget(null)
  }

  const moveGroup = (from: number, to: number) => {
    if (to < 0 || to >= groups.length) return
    setGroups((prev) => {
      const next = [...prev]
      const [row] = next.splice(from, 1)
      next.splice(to, 0, row)
      return next
    })
  }

  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <div>
          <h1>Skills</h1>
          <p className="admin-lead">Organize technology groups. Pick icons from the library, and drag the grip to reorder skills or move them between groups.</p>
        </div>
        <div className="admin-page-actions">
          <button
            className="admin-btn secondary"
            type="button"
            onClick={() =>
              setGroups((prev) => [
                ...prev,
                { category: 'New group', sort_order: prev.length, items: [] },
              ])
            }
          >
            Add group
          </button>
          <button className="admin-btn" type="button" disabled={saving} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </header>

      {message ? <p className="admin-msg">{message}</p> : null}
      {error ? <p className="admin-msg error">{error}</p> : null}

      <div className="admin-stack">
        {groups.map((group, gi) => (
          <section className="admin-card admin-skill-group" key={gi}>
            <div className="admin-card-toolbar">
              <div className="admin-field admin-field-grow">
                <label>Category</label>
                <input
                  value={group.category}
                  onChange={(e) =>
                    setGroups((prev) =>
                      prev.map((g, i) => (i === gi ? { ...g, category: e.target.value } : g)),
                    )
                  }
                />
              </div>
              <div className="admin-toolbar-aside">
                <span className="admin-meta-pill">{group.items.length} skills</span>
                <button
                  type="button"
                  className="admin-icon-btn"
                  aria-label="Move up"
                  disabled={gi === 0}
                  onClick={() => moveGroup(gi, gi - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="admin-icon-btn"
                  aria-label="Move down"
                  disabled={gi === groups.length - 1}
                  onClick={() => moveGroup(gi, gi + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="admin-icon-btn danger"
                  aria-label="Remove group"
                  onClick={() => setGroups((prev) => prev.filter((_, i) => i !== gi))}
                >
                  ×
                </button>
              </div>
            </div>

            <div
              className="admin-skill-table"
              onDragOver={(event) => {
                // Dropping on the empty part of a group adds the skill at its end.
                if (!dragged) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                setDropTarget({ group: gi, index: group.items.length })
              }}
              onDrop={(event) => {
                if (!dragged) return
                event.preventDefault()
                moveSkill(dragged.group, dragged.id, gi, group.items.length)
                endDrag()
              }}
            >
              <div className="admin-skill-head">
                <span />
                <span>Icon</span>
                <span>Display name</span>
                <span />
              </div>
              {group.items.map((item, ii) => (
                <div
                  className={[
                    'admin-skill-row',
                    Boolean(item.name.trim()) !== Boolean(item.icon_id) ? 'is-incomplete' : '',
                    dragged?.id === item.id ? 'is-dragging' : '',
                    dragged && dragged.id !== item.id && dropTarget?.group === gi && dropTarget.index === ii
                      ? dragged.group === gi && group.items.findIndex((it) => it.id === dragged.id) < ii
                        ? 'is-drop-after'
                        : 'is-drop-before'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  key={item.id}
                  onDragOver={(event) => {
                    if (!dragged) return
                    event.preventDefault()
                    event.stopPropagation()
                    event.dataTransfer.dropEffect = 'move'
                    if (dropTarget?.group !== gi || dropTarget.index !== ii) {
                      setDropTarget({ group: gi, index: ii })
                    }
                  }}
                  onDrop={(event) => {
                    if (!dragged) return
                    event.preventDefault()
                    event.stopPropagation()
                    moveSkill(dragged.group, dragged.id, gi, ii)
                    endDrag()
                  }}
                >
                  <button
                    type="button"
                    className="admin-icon-btn admin-drag-grip"
                    draggable
                    aria-label={`Drag ${item.name || 'skill'} to reorder, or use the up and down arrow keys`}
                    title="Drag to reorder"
                    onDragStart={(event) => {
                      setDragged({ group: gi, id: item.id })
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', item.id)
                      const row = event.currentTarget.parentElement
                      if (row) event.dataTransfer.setDragImage(row, 20, 20)
                    }}
                    onDragEnd={endDrag}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                      event.preventDefault()
                      const to = ii + (event.key === 'ArrowUp' ? -1 : 1)
                      if (to >= 0 && to < group.items.length) moveSkill(gi, item.id, gi, to)
                    }}
                  >
                    ⠿
                  </button>
                  <IconSelect
                    value={item.icon_id}
                    options={icons}
                    onIconCreated={(icon) =>
                      setIcons((previous) =>
                        [...previous.filter((item) => item.id !== icon.id), icon].sort((a, b) =>
                          a.label.localeCompare(b.label),
                        ),
                      )
                    }
                    onChange={(iconId, label) =>
                      setGroups((prev) =>
                        prev.map((g, i) =>
                          i === gi
                            ? {
                                ...g,
                                items: g.items.map((it, j) =>
                                  j === ii
                                    ? {
                                        ...it,
                                        icon_id: iconId,
                                        name: it.name.trim() ? it.name : label,
                                      }
                                    : it,
                                ),
                              }
                            : g,
                        ),
                      )
                    }
                  />
                  <input
                    value={item.name}
                    placeholder="Skill name"
                    onChange={(e) =>
                      setGroups((prev) =>
                        prev.map((g, i) =>
                          i === gi
                            ? {
                                ...g,
                                items: g.items.map((it, j) =>
                                  j === ii ? { ...it, name: e.target.value } : it,
                                ),
                              }
                            : g,
                        ),
                      )
                    }
                  />
                  <button
                    type="button"
                    className="admin-icon-btn danger"
                    aria-label="Remove skill"
                    onClick={() =>
                      setGroups((prev) =>
                        prev.map((g, i) =>
                          i === gi ? { ...g, items: g.items.filter((_, j) => j !== ii) } : g,
                        ),
                      )
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            <div className="admin-card-footer">
              <button
                className="admin-btn secondary admin-btn-sm"
                type="button"
                onClick={() => {
                  setGroups((prev) =>
                    prev.map((g, i) =>
                      i === gi
                        ? {
                            ...g,
                            items: [
                              ...g.items,
                              {
                                id: `tmp-${crypto.randomUUID()}`,
                                name: '',
                                icon_id: '',
                              },
                            ],
                          }
                        : g,
                    ),
                  )
                }}
              >
                + Add skill
              </button>
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
